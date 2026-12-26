// A rename of a class goes along in the models that use it (#631): where a name is a use of the class, and where it isn't.

#include "support.hpp"

#include <regex>

#include "articula/uses.hpp"
#include "articula/write.hpp"

namespace {

// Files as a test writes them, by their path from the folder; "Pkg/" is a package's folder.
using Files = std::map<std::string, std::string>;

// The folder as uses::rename takes it: the place of a file in a package is the folder that holds the package.
std::vector<mo::uses::Source> sources(const Files& files) {
  std::vector<mo::uses::Source> out;
  for (const auto& [name, text] : files) {
    fs::path dir = fs::path("/ws") / fs::path(name).parent_path();
    while (dir != "/ws" && files.contains((dir.lexically_relative("/ws") / "package.mo").generic_string()))
      dir = dir.parent_path();
    out.push_back({fs::path("/ws") / name, dir, text});
  }
  return out;
}

// Every file's text after `of`, the class that `file` declares, is renamed; the files of `taken` alone when there are any.
Files renamed(const Files& files, const std::string& file, const std::string& of, const std::string& to,
              const mo::uses::Libraries& libraries = {}, std::set<std::string>* taken = nullptr) {
  const std::vector<mo::uses::Source> in = sources(files);
  std::size_t target = 0;
  while (in.at(target).file != fs::path("/ws") / file) ++target;
  const mo::uses::Found found = mo::uses::rename(in, target, of, to, libraries);
  Files out = files;
  for (const auto& [f, text] : found.texts) out[in[f].file.lexically_relative("/ws").generic_string()] = text;
  if (taken)
    for (const std::size_t f : found.taken) taken->insert(in[f].file.lexically_relative("/ws").generic_string());
  else CHECK(found.taken.empty());
  return out;
}

// `text` with each «Old|New» as its old or its new side: a file before and after, written once.
std::string side(const std::string& text, bool after) {
  static const std::regex pair("«([^|»]*)\\|([^»]*)»");
  return std::regex_replace(text, pair, after ? "$2" : "$1");
}
Files side(const Files& files, bool after) {
  Files out;
  for (const auto& [name, text] : files) out[name] = side(text, after);
  return out;
}

void same(const Files& got, const Files& want) {
  REQUIRE(got.size() == want.size());
  for (const auto& [name, text] : want) {
    INFO(name);
    CHECK(got.at(name) == text);
  }
}

const std::string kPump = R"mo(within Rig;
model «Pump|Impeller» "A Pump" // the Pump of the rig
  constant Real k = 2;
  parameter Real N = 1500 "speed of the Pump";
  Real w;
equation
  w = N*k;
  annotation(Documentation(info="<html><a href=\"modelica://Rig.«Pump|Impeller»\">the Pump</a>
    <img src=\"modelica://Rig/Images/Pump.png\"/> Pump</html>"));
end «Pump|Impeller»; // Pump
)mo";

}  // namespace

TEST_CASE("a rename changes the class's name where Modelica finds that class (#631)", "[articula][uses]") {
  const Files files = {
      {"Rig/package.mo",
       "package Rig \"Pump rig\"\n  annotation(Documentation(info=\"<html>"
       "<a href='Modelica://Rig.«Pump|Impeller»#speed'>speed</a></html>\"));\nend Rig;\n"},
      {"Rig/Pump.mo", kPump},
      // a part, an array, a full name, a constant, a modification; CRLF and a BOM stay
      {"Rig/CoolingLoop.mo",
       "\xEF\xBB\xBFwithin Rig;\r\nmodel CoolingLoop\r\n  «Pump|Impeller» p(N = 900) \"Pump\";\r\n"
       "  «Pump|Impeller»[2] both;\r\n  Rig.«Pump|Impeller» far;\r\n  .Rig.«Pump|Impeller» top;\r\n"
       "  parameter Real k = «Pump|Impeller».k /* Pump.k */ + Rig.«Pump|Impeller».k;\r\nequation\r\n"
       "  der(p.w) = if «Pump|Impeller».k > 1 then p.w else 0;\r\nend CoolingLoop;\r\n"},
      // extends, a short class, constrainedby, redeclarations of a part and of a class
      {"Rig/Plant.mo",
       "within Rig;\nmodel Plant\n  extends «Pump|Impeller»(N = 2);\n"
       "  model Fast = «Pump|Impeller»(N = 3000) \"fast\";\n"
       "  replaceable model Machine = «Pump|Impeller» constrainedby «Pump|Impeller»;\n"
       "  replaceable «Pump|Impeller» main constrainedby Rig.«Pump|Impeller»(k = 2);\n"
       "  Loop one(redeclare «Pump|Impeller» main);\n"
       "  Loop two(redeclare model Machine = «Pump|Impeller»(N = 1), redeclare replaceable Rig.«Pump|Impeller» main);\n"
       "  annotation(choices(choice(redeclare model Machine = Rig.«Pump|Impeller» \"Pump\")));\nend Plant;\n"},
      {"Rig/Loop.mo", "within Rig;\nmodel Loop\n  replaceable model Machine = Spare.Pump;\n  Real main;\nend Loop;\n"},
      // imports: the class's, one that gives it another name, several at once, all of its package
      {"Rig/Tests.mo",
       "within Rig;\npackage Tests\n  model One\n    import Rig.«Pump|Impeller»;\n    «Pump|Impeller» p;\n  end One;\n"
       "  model Two\n    import P = Rig.«Pump|Impeller»;\n    P p;\n  end Two;\n"
       "  model Three\n    import Rig.{Tank, «Pump|Impeller»};\n    «Pump|Impeller» p;\n    Tank t;\n  end Three;\n"
       "  model Four\n    import Rig.*;\n    «Pump|Impeller» p;\n  end Four;\nend Tests;\n"},
      {"Rig/Tank.mo", "within Rig;\nmodel Tank\nend Tank;\n"},
      // another folder of the workspace names it by its full name
      {"Bench.mo", "model Bench\n  Rig.«Pump|Impeller» p;\nequation\n  p.w = 1;\nend Bench;\n"},
      // none of these is the class: a library's, another package's own, a part or a variable of that name, comments
      {"Spare.mo",
       "package Spare\n  model Pump\n    Real w;\n  end Pump;\n  model Use\n    Pump p;\n    Spare.Pump q;\n"
       "  end Use;\nend Spare;\n"},
      {"Odd.mo",
       "model Odd\n  Real Pump \"Pump\"; // Rig.Pump\n  Real y;\nequation\n  y = Pump;\n  y = Pump.k;\n"
       "  y = sum(Pump for Pump in 1:3);\nend Odd;\n"},
  };
  same(renamed(side(files, false), "Rig/Pump.mo", "Pump", "Impeller"), side(files, true));
  // and back, byte for byte
  Files back = side(files, true);
  back["Rig/Impeller.mo"] = back["Rig/Pump.mo"];
  back.erase("Rig/Pump.mo");
  Files before = side(files, false);
  before["Rig/Impeller.mo"] = before["Rig/Pump.mo"];
  before.erase("Rig/Pump.mo");
  same(renamed(back, "Rig/Impeller.mo", "Impeller", "Pump"), before);
}

TEST_CASE("a library's class of the same name is not the renamed one (#631)", "[articula][uses]") {
  const fs::path dir = fs::temp_directory_path() / "articula-uses-library";
  fs::remove_all(dir);
  fs::create_directories(dir / "Lib 2.0.0" / "Machines");
  std::ofstream(dir / "Lib 2.0.0" / "package.mo") << "within;\npackage Lib\nend Lib;\n";
  std::ofstream(dir / "Lib 2.0.0" / "Machines" / "package.mo") << "within Lib;\npackage Machines\nend Machines;\n";
  std::ofstream(dir / "Lib 2.0.0" / "Machines" / "Pump.mo") << "within Lib.Machines;\nmodel Pump\nend Pump;\n";
  const Files files = {
      {"Rig/package.mo", "package Rig\nend Rig;\n"},
      {"Rig/Pump.mo", "within Rig;\nmodel «Pump|Impeller»\n  Lib.Machines.Pump inside;\nend «Pump|Impeller»;\n"},
      // the library's Pump, by an import of all or one of its classes, or through what a class extends
      {"Rig/All.mo", "within Rig;\nmodel All\n  import Lib.Machines.*;\n  Pump p;\nend All;\n"},
      {"Rig/One.mo", "within Rig;\nmodel One\n  import Lib.Machines.Pump;\n  Pump p;\nend One;\n"},
      {"Rig/Sub.mo", "within Rig;\nmodel Sub\n  extends Lib.Machines;\n  Pump p;\nend Sub;\n"},
      // an import of a library that isn't installed still says what the name means
      {"Rig/Gone.mo", "within Rig;\nmodel Gone\n  import Nowhere.Pump;\n  Pump p;\nend Gone;\n"},
      {"Rig/Own.mo", "within Rig;\nmodel Own\n  Lib.Machines.Pump theirs;\n  «Pump|Impeller» own;\nend Own;\n"},
  };
  same(renamed(side(files, false), "Rig/Pump.mo", "Pump", "Impeller", [&] { return std::vector<fs::path>{dir}; }),
       side(files, true));
  fs::remove_all(dir);
}

TEST_CASE("a redeclaration of the renamed class goes along (#631)", "[articula][uses]") {
  const Files files = {
      {"Pkg.mo", "package Pkg\n  replaceable model Pump\n    Real w;\n  end Pump;\nend Pkg;\n"},
      {"Rig/package.mo", "package Rig\nend Rig;\n"},
      {"Rig/Pump.mo", "within Rig;\nmodel «Pump|Impeller»\nend «Pump|Impeller»;\n"},
      {"Rig2/package.mo",
       "package Rig2\n  extends Rig;\n  redeclare model extends «Pump|Impeller»\n    Real more;\n"
       "  end «Pump|Impeller»;\nend Rig2;\n"},
      {"Uses.mo",
       "model Uses\n  Rig2.«Pump|Impeller» p;\n  package P = Rig(redeclare model «Pump|Impeller» = Pkg.Pump);\n"
       "  P.«Pump|Impeller» q;\nend Uses;\n"},
  };
  same(renamed(side(files, false), "Rig/Pump.mo", "Pump", "Impeller"), side(files, true));
}

TEST_CASE("what the trash put beside a newcomer is renamed without the newcomer's uses (#631)", "[articula][uses]") {
  // the name means the class of the file that is named after it
  const Files files = {
      {"Tank (restored).mo", "model «Tank|Pond»\nend «Tank|Pond»;\n"},
      {"Tank.mo", "model Tank\nend Tank;\n"},
      {"Uses.mo", "model Uses\n  Tank t;\nend Uses;\n"},
  };
  same(renamed(side(files, false), "Tank (restored).mo", "Tank", "Pond"), side(files, true));
}

TEST_CASE("a rename that would make a name mean something else is told (#631)", "[articula][uses]") {
  const Files files = {
      {"Rig/package.mo", "package Rig\nend Rig;\n"},
      {"Rig/Pump.mo", "within Rig;\nmodel Pump\nend Pump;\n"},
      {"Rig/Loop.mo", "within Rig;\nmodel Loop\n  Real Impeller;\n  Pump p;\nend Loop;\n"},
      {"Impeller.mo", "model Impeller\nend Impeller;\n"},
      {"Rig/Far.mo", "within Rig;\nmodel Far\n  Impeller i \"the one outside Rig\";\nend Far;\n"},
  };
  std::set<std::string> taken;
  renamed(files, "Rig/Pump.mo", "Pump", "Impeller", {}, &taken);
  CHECK(taken == std::set<std::string>{"Rig/Far.mo", "Rig/Loop.mo"});
}

namespace {

// A folder with a class and two models that use it.
struct Rig {
  const fs::path dir = fs::temp_directory_path() / ("articula-uses-" + std::to_string(::getpid()));
  const Files files = {
      {"Pkg/package.mo", "package Pkg\nend Pkg;\n"},
      {"Pkg/package.order", "Pump\nCoolingLoop\nPlant\n"},
      {"Pkg/Pump.mo",
       "within Pkg;\nmodel «Pump|Impeller» // Pump\n  Real w;\nequation\n  w = 1;\nend «Pump|Impeller»;\n"},
      {"Pkg/CoolingLoop.mo", "within Pkg;\nmodel CoolingLoop\n  «Pump|Impeller» p;\nend CoolingLoop;\n"},
      {"Pkg/Plant.mo", "within Pkg;\nmodel Plant\n  extends «Pump|Impeller»;\nend Plant;\n"},
  };
  mo::Omc omc;

  Rig() {
    fs::remove_all(dir);
    for (const auto& [name, text] : files) {
      fs::create_directories((dir / name).parent_path());
      std::ofstream(dir / name, std::ios::binary) << side(text, false);
    }
    REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  }
  ~Rig() {
    op(omc, {{"op", "close_workspace"}});
    std::error_code ec;
    for (const auto& e : fs::recursive_directory_iterator(dir, ec))
      fs::permissions(e.path(), fs::perms::owner_write, fs::perm_options::add, ec);
    fs::remove_all(dir);
  }

  std::string at(const std::string& name) const { return (dir / name).string(); }
  json rename(const std::string& from, const std::string& to, const json& leave = json::array()) {
    return op(omc, {{"op", "rename_class"},
                    {"file", at("Pkg/" + from + ".mo")},
                    {"name", from},
                    {"newName", to},
                    {"within", "Pkg"},
                    {"leave", leave}});
  }
  json uses(const std::string& name) {
    return op(omc, {{"op", "class_uses"}, {"file", at("Pkg/" + name + ".mo")}, {"name", name}});
  }
  // Every file is as `files` has it before (or after) the rename.
  void is(bool after) const {
    for (const auto& [name, text] : files) {
      const std::string path = after && name == "Pkg/Pump.mo" ? "Pkg/Impeller.mo" : name;
      INFO(path);
      if (name == "Pkg/package.order")
        CHECK(read_text(dir / path) == (after ? "Impeller\nCoolingLoop\nPlant\n" : "Pump\nCoolingLoop\nPlant\n"));
      else CHECK(read_text(dir / path) == side(text, after));
    }
    CHECK(fs::exists(dir / "Pkg" / "Pump.mo") == !after);
    CHECK(fs::exists(dir / "Pkg" / "Impeller.mo") == after);
  }
};

}  // namespace

TEST_CASE("rename_class renames the class in the models that use it, in one step (#631)", "[articula][uses]") {
  Rig rig;
  const json used = rig.uses("Pump");
  INFO(used.dump());
  REQUIRE(used["ok"] == true);
  CHECK(used["result"] == json{{"uses",
                                {{{"file", "Pkg/CoolingLoop.mo"}, {"name", "CoolingLoop"}},
                                 {{"file", "Pkg/Plant.mo"}, {"name", "Plant"}}}},
                               {"left", json::array()}});
  const json made = rig.rename("Pump", "Impeller");
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["model"] == "Pkg.Impeller");
  CHECK(made["result"]["also"] == json{"CoolingLoop", "Plant"});
  CHECK(made["result"]["changed"] == json{rig.at("Pkg/CoolingLoop.mo"), rig.at("Pkg/Plant.mo")});
  rig.is(true);
  // Undo in Files renames it back, Redo again
  REQUIRE(rig.rename("Impeller", "Pump")["ok"] == true);
  rig.is(false);
  REQUIRE(rig.rename("Pump", "Impeller")["ok"] == true);
  rig.is(true);
}

TEST_CASE("a rename is all or nothing: a model that changes meanwhile stops it (#631)", "[articula][uses]") {
  Rig rig;
  const std::string theirs = "within Pkg;\nmodel Plant\n  extends Pump; // written meanwhile\nend Plant;\n";
  bool written = false;
  articula::about_to_replace = [&](const fs::path& file) {
    if (file.filename() != "CoolingLoop.mo" || written) return;
    written = true;
    std::ofstream(rig.dir / "Pkg" / "Plant.mo", std::ios::binary) << theirs;
  };
  const json reply = rig.rename("Pump", "Impeller");
  articula::about_to_replace = nullptr;
  INFO(reply.dump());
  CHECK(written);
  CHECK(reply["ok"] == false);
  CHECK(reply["msg"] == "articula.msg.changed-on-disk");
  CHECK(read_text(rig.dir / "Pkg" / "Plant.mo") == theirs);
  CHECK(read_text(rig.dir / "Pkg" / "CoolingLoop.mo") == side(rig.files.at("Pkg/CoolingLoop.mo"), false));
  CHECK(read_text(rig.dir / "Pkg" / "Pump.mo") == side(rig.files.at("Pkg/Pump.mo"), false));
  CHECK_FALSE(fs::exists(rig.dir / "Pkg" / "Impeller.mo"));
}

TEST_CASE("a model that can't be changed is left when the question said so, and stops the rename else (#631)",
          "[articula][uses]") {
  // an administrator writes a read-only file all the same, but the server refuses it by its mode
  Rig rig;
  fs::permissions(rig.dir / "Pkg" / "Plant.mo",
                  fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write, fs::perm_options::remove);
  const json used = rig.uses("Pump");
  INFO(used.dump());
  CHECK(used["result"]["uses"] == json::array({{{"file", "Pkg/CoolingLoop.mo"}, {"name", "CoolingLoop"}}}));
  CHECK(used["result"]["left"] == json::array({{{"file", "Pkg/Plant.mo"}, {"name", "Plant"}, {"why", "read-only"}}}));

  const json refused = rig.rename("Pump", "Impeller");
  CHECK(refused["ok"] == false);
  CHECK(refused["error"] == "Nothing is renamed: Plant can't be changed, as the file is read-only");
  rig.is(false);

  const json made = rig.rename("Pump", "Impeller", json::array({"Pkg/Plant.mo"}));
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["also"] == json::array({"CoolingLoop"}));
  CHECK(read_text(rig.dir / "Pkg" / "Plant.mo") == side(rig.files.at("Pkg/Plant.mo"), false));
  CHECK(read_text(rig.dir / "Pkg" / "CoolingLoop.mo") == side(rig.files.at("Pkg/CoolingLoop.mo"), true));
}

TEST_CASE("a model with a mistake is told apart, and a name that is taken stops the rename (#631)",
          "[articula][uses][omc]") {
  if (!have_omc()) SKIP("no omc");
  Rig rig;
  const std::string half = "within Pkg;\nmodel Plant\n  Pump p(\n  Real x\nend Plant;\n";
  std::ofstream(rig.dir / "Pkg" / "Plant.mo", std::ios::binary) << half;
  const json used = rig.uses("Pump");
  INFO(used.dump());
  CHECK(used["result"]["left"] == json::array({{{"file", "Pkg/Plant.mo"}, {"name", "Plant"}, {"why", "mistake"}}}));
  const json refused = rig.rename("Pump", "Impeller");
  CHECK(refused["error"] == "Nothing is renamed: Plant can't be changed, as it has a mistake in it");

  std::ofstream(rig.dir / "Pkg" / "Plant.mo", std::ios::binary)
      << "within Pkg;\nmodel Plant\n  Real Impeller;\n  Pump p;\nend Plant;\n";
  const json taken = rig.rename("Pump", "Impeller");
  CHECK(taken["error"] == "Nothing is renamed: Impeller already means something else in Plant");
  CHECK(fs::exists(rig.dir / "Pkg" / "Pump.mo"));
  CHECK(read_text(rig.dir / "Pkg" / "CoolingLoop.mo") == side(rig.files.at("Pkg/CoolingLoop.mo"), false));
}
