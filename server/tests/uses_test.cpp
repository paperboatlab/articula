// A rename of a class goes along in the models that use it (#631): where a name is a use of the class, and where it isn't.

#include "support.hpp"

#include <random>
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

TEST_CASE("in a drawing, its records and enumerations are Modelica's own, whatever a class is called (#631)",
          "[articula][uses]") {
  const std::string drawing =
      "Icon(coordinateSystem(preserveAspectRatio=false), graphics={Line(points={{-90,0},{90,0}}, "
      "pattern=LinePattern.Dash, arrow={Arrow.None, Arrow.Open}, smooth=Smooth.Bezier), "
      "Rectangle(extent={{-1,1},{1,-1}}, fillPattern=FillPattern.Solid, borderPattern=BorderPattern.Raised), "
      "Ellipse(extent={{-1,1},{1,-1}}, closure=EllipseClosure.Chord), Polygon(points={{0,0},{1,1},{1,0}}), "
      "Text(textString=\"%name\", textStyle={TextStyle.Bold}, horizontalAlignment=TextAlignment.Left), "
      "Bitmap(fileName=\"modelica://«Line|Pipe»/x.png\")})";
  for (const std::string name : {"Line", "Text", "Rectangle", "Ellipse", "Polygon", "Bitmap", "Smooth", "Arrow",
                                 "LinePattern", "FillPattern", "TextStyle"}) {
    INFO(name);
    std::string drawn = drawing;
    drawn.replace(drawn.find("«Line|Pipe»"), std::string("«Line|Pipe»").size(), "«" + name + "|Pipe»");
    const std::string cls = "«" + name + "|Pipe»";
    const Files files = {
        {name + ".mo", "model " + cls + "\n  constant Real k = 1;\n  annotation(" + drawn +
                           ", Diagram(graphics={Line(" + "points={{0,0},{1,1}})}));\nend " + cls + ";\n"},
        // the class's own uses beside and inside a drawing: a part, what a text shows, when a shape is seen
        {"M.mo", "model M\n  " + cls +
                     " p annotation(Placement(transformation(extent={{-10,-10},{10,10}})), "
                     "Dialog(enable=" +
                     cls + ".k > 0));\n  Real y = " + cls +
                     ".k;\nequation\n  connect(p.a, p.b) "
                     "annotation(Line(points={{0,0},{1,1}}, smooth=Smooth.None), Text(extent={{0,0},{1,1}}, "
                     "textString=\"a\"));\n  annotation(" +
                     drawn +
                     ", Diagram(graphics={Text(extent={{0,0},{1,1}}, "
                     "textString=DynamicSelect(\"0\", String(" +
                     cls + ".k)), visible=" + cls + ".k > 0)}));\nend M;\n"},
    };
    same(renamed(side(files, false), name + ".mo", name, "Pipe"), side(files, true));
  }
}

TEST_CASE("what an external function is given is renamed, the other language's own names are not (#631)",
          "[articula][uses]") {
  const Files files = {
      {"Pump.mo", "model «Pump|Impeller»\n  constant Real k = 2;\nend «Pump|Impeller»;\n"},
      {"g.mo",
       "function g\n  output Real y;\nexternal \"C\" y = sin(«Pump|Impeller».k) annotation(Include=\"#include "
       "<math.h>\");\n"
       "end g;\n"},
      {"h.mo",
       "function h\n  output Real y;\nprotected\n  Real z[«Pump|Impeller».k];\n"
       "external \"C\" Pump(«Pump|Impeller».k, size(z, 1), y);\nend h;\n"},
  };
  same(renamed(side(files, false), "Pump.mo", "Pump", "Impeller"), side(files, true));
}

TEST_CASE("a for's name is its own from the loop's start to its end, and in its array or reduction (#631)",
          "[articula][uses]") {
  const Files files = {
      {"Pump.mo", "model «Pump|Impeller»\n  constant Integer k = 2;\nend «Pump|Impeller»;\n"},
      {"M.mo",
       "model M\n  Real x[3], y, z;\n  Real a[2] = {Pump for Pump in 1:«Pump|Impeller».k};\n"
       "  Real b = sum(Pump * j for Pump in 1:«Pump|Impeller».k, j in 1:Pump) + «Pump|Impeller».k;\n"
       "  Real c[2] = {«Pump|Impeller».k + i for i in 1:2};\nequation\n"
       "  for Pump in 1:«Pump|Impeller».k loop\n    x[Pump] = Pump annotation(Line(points={{0,0},{1,1}}));\n"
       "    x[Pump] = Pump;\n  end for;\n  y = «Pump|Impeller».k;\n"
       "  for i in 1:3 loop\n    for Pump in 1:i loop\n      z = Pump;\n    end for;\n    z = «Pump|Impeller».k;\n"
       "  end for;\nalgorithm\n  for Pump loop\n    y := x[Pump];\n  end for;\n  y := «Pump|Impeller».k;\nend M;\n"},
  };
  same(renamed(side(files, false), "Pump.mo", "Pump", "Impeller"), side(files, true));
  // the new name may not be a loop's where the class is used inside it
  for (const std::string inside :
       {"equation\n  for i in 1:3 loop\n    x[i] = Pump.k;\n  end for;\n", "  Real y = sum(i * Pump.k for i in 1:3);\n",
        "  Real y[3] = {Pump.k for i in 1:3};\n"}) {
    INFO(inside);
    const Files one = {{"Pump.mo", "model Pump\n  constant Real k = 2;\nend Pump;\n"},
                       {"Z.mo", "model Z\n  Real x[3];\n" + inside + "end Z;\n"}};
    std::set<std::string> taken;
    renamed(one, "Pump.mo", "Pump", "i", {}, &taken);
    CHECK(taken == std::set<std::string>{"Z.mo"});
  }
}

namespace {

// A model of loops and reductions whose names are drawn from the class's, its new one and two others, and what the
// rename from Pump to Impeller must make of it.
struct Loops {
  std::mt19937 rng;
  std::vector<std::string> own;  // the names that loops hold where the writing stands
  std::string text;              // each use of the class as «Pump|Impeller»
  // a use of the class stands where Impeller is a loop's, or Impeller stands where it would come to mean the class
  bool taken = false;

  explicit Loops(unsigned seed) : rng(seed) {
    text = "model M\n  Real x;\nequation\n";
    for (int n = 2 + pick(3); n > 0; --n) equation(0);
    text += "end M;\n";
  }
  int pick(int of) { return static_cast<int>(rng() % static_cast<unsigned>(of)); }
  bool held(const std::string& name) const { return std::ranges::find(own, name) != own.end(); }
  std::string name() { return std::array{"Pump", "Impeller", "i", "j"}[static_cast<std::size_t>(pick(4))]; }
  std::string use() {
    if (pick(12) == 0) {  // the new name, said already: a loop's own, or nobody's
      taken = taken || !held("Impeller");
      return "Impeller";
    }
    if (held("Pump")) return "Pump";  // the loop's own
    taken = taken || held("Impeller");
    return "«Pump|Impeller».k";
  }
  std::string term(int depth) {
    const int which = pick(depth > 2 ? 3 : 5);
    if (which == 0) return "1";
    if (which == 1 && !own.empty()) return own[static_cast<std::size_t>(pick(static_cast<int>(own.size())))];
    if (which <= 2) return use();
    if (which == 3) return term(depth + 1) + " + " + term(depth + 1);
    const std::string range = "1:" + use(), it = name();  // the range stands outside
    own.push_back(it);
    const std::string body = term(depth + 1);
    own.pop_back();
    return "sum(" + body + " for " + it + " in " + range + ")";
  }
  void equation(int depth) {
    if (depth < 3 && pick(3) == 0) {
      const std::string range = "1:" + use(), it = name();
      text += "for " + it + " in " + range + " loop\n";
      own.push_back(it);
      for (int n = 1 + pick(2); n > 0; --n) equation(depth + 1);
      own.pop_back();
      text += "end for;\n";
    } else {
      text += "x = " + term(depth) + ";\n";
    }
  }
};

const std::string kCounted = "model «Pump|Impeller»\n  constant Integer k = 2;\nend «Pump|Impeller»;\n";

}  // namespace

TEST_CASE("random loops: each use of the class is renamed and turned round byte for byte, or refused (#631)",
          "[articula][uses]") {
  int refused = 0, renamed_to = 0;
  for (unsigned seed = 0; seed < 2000; ++seed) {
    const Loops model(seed);
    INFO("seed " << seed << "\n" << model.text);
    const Files files = {{"Pump.mo", kCounted}, {"M.mo", model.text}};
    std::set<std::string> taken;
    const Files got = renamed(side(files, false), "Pump.mo", "Pump", "Impeller", {}, &taken);
    REQUIRE(taken.empty() == !model.taken);
    if (model.taken) {
      ++refused;
    } else {
      ++renamed_to;
      REQUIRE(got == side(files, true));
      REQUIRE(renamed(got, "Pump.mo", "Impeller", "Pump") == side(files, false));
    }
  }
  CHECK(refused > 100);
  CHECK(renamed_to > 100);
}

TEST_CASE("a rename is refused where the new name stands already, also where nothing is called that (#631)",
          "[articula][uses]") {
  const Files files = {{"R/package.mo", "package R\nend R;\n"},
                       {"R/Pump.mo", "within R;\nmodel Pump\n  constant Real k = 2;\nend Pump;\n"}};
  // in a model that uses the class, and in one that doesn't
  for (const std::string text : {"model N\n  Pump p;\n  Impeller x;\nend N;\n", "model N\n  Impeller x;\nend N;\n",
                                 "model N\n  extends Impeller;\nend N;\n", "model N\n  Real y = Impeller.k;\nend N;\n",
                                 "model N\n  import R.Impeller;\nend N;\n", "model N\n  R.Impeller x;\nend N;\n",
                                 "package N\n  extends R(redeclare model Impeller = Real);\nend N;\n",
                                 "model N\n  annotation(Documentation(info=\"modelica://R.Impeller\"));\nend N;\n"}) {
    INFO(text);
    Files with = files;
    with["R/N.mo"] = "within R;\n" + text;
    std::set<std::string> taken;
    renamed(with, "R/Pump.mo", "Pump", "Impeller", {}, &taken);
    CHECK(taken == std::set<std::string>{"R/N.mo"});
  }
  // where the word means the model's own, the class takes nothing from it
  Files with = files;
  with["R/N.mo"] = "within R;\nmodel N\n  Real Impeller;\nequation\n  Impeller = 1;\nend N;\n";
  CHECK(renamed(with, "R/Pump.mo", "Pump", "Impeller").at("R/N.mo") == with.at("R/N.mo"));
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
  void write(const std::string& name, const std::string& text) {
    fs::create_directories((dir / name).parent_path());
    std::ofstream(dir / name, std::ios::binary) << text;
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
  CHECK(used["result"] ==
        json{{"uses",
              {{{"file", "Pkg/CoolingLoop.mo"}, {"name", "CoolingLoop"}, {"kind", "class"}, {"classKind", "model"}},
               {{"file", "Pkg/Plant.mo"}, {"name", "Plant"}, {"kind", "class"}, {"classKind", "model"}}}},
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
  CHECK(used["result"]["uses"] ==
        json::array(
            {{{"file", "Pkg/CoolingLoop.mo"}, {"name", "CoolingLoop"}, {"kind", "class"}, {"classKind", "model"}}}));
  CHECK(used["result"]["left"] == json::array({{{"file", "Pkg/Plant.mo"},
                                                {"name", "Plant"},
                                                {"kind", "class"},
                                                {"classKind", "model"},
                                                {"why", "read-only"}}}));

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

  // the model that was left says the old name, which finds the class again: it was told to be left, so no refusal
  const json back = rig.rename("Impeller", "Pump", json::array({"Pkg/Plant.mo"}));
  INFO(back.dump());
  REQUIRE(back["ok"] == true);
  rig.is(false);
}

TEST_CASE("a model with a mistake is told apart, and a name that is taken stops the rename (#631)",
          "[articula][uses][omc]") {
  if (!have_omc()) SKIP("no omc");
  Rig rig;
  const std::string half = "within Pkg;\nmodel Plant\n  Pump p(\n  Real x\nend Plant;\n";
  std::ofstream(rig.dir / "Pkg" / "Plant.mo", std::ios::binary) << half;
  const json used = rig.uses("Pump");
  INFO(used.dump());
  CHECK(used["result"]["left"] == json::array({{{"file", "Pkg/Plant.mo"},
                                                {"name", "Plant"},
                                                {"kind", "class"},
                                                {"classKind", "model"},
                                                {"why", "mistake"}}}));
  const json refused = rig.rename("Pump", "Impeller");
  CHECK(refused["error"] == "Nothing is renamed: Plant can't be changed, as it has a mistake in it");

  std::ofstream(rig.dir / "Pkg" / "Plant.mo", std::ios::binary)
      << "within Pkg;\nmodel Plant\n  Real Impeller;\n  Pump p;\nend Plant;\n";
  const json taken = rig.rename("Pump", "Impeller");
  CHECK(taken["error"] == "Nothing is renamed: Impeller is already used in Plant");
  CHECK(fs::exists(rig.dir / "Pkg" / "Pump.mo"));
  CHECK(read_text(rig.dir / "Pkg" / "CoolingLoop.mo") == side(rig.files.at("Pkg/CoolingLoop.mo"), false));
}

TEST_CASE("renaming back gives every file its text again, byte for byte (#631)", "[articula][uses]") {
  Rig rig;
  // as another program may have left it
  const std::string order = "Pump\r\n CoolingLoop\r\n\r\nPlant";
  rig.write("Pkg/package.order", order);
  rig.write("Pkg/N.mo", "within Pkg;\r\nmodel N\r\n  Pump  p; // Pump, Impeller\r\nend N;");
  REQUIRE(rig.rename("Pump", "Impeller")["ok"] == true);
  CHECK(read_text(rig.dir / "Pkg" / "package.order") == "Impeller\r\n CoolingLoop\r\n\r\nPlant");
  const json made = rig.rename("Impeller", "Pump");
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(read_text(rig.dir / "Pkg" / "package.order") == order);
  CHECK(read_text(rig.dir / "Pkg" / "N.mo") == "within Pkg;\r\nmodel N\r\n  Pump  p; // Pump, Impeller\r\nend N;");
  for (const std::string name : {"Pkg/Pump.mo", "Pkg/CoolingLoop.mo", "Pkg/Plant.mo"})
    CHECK(read_text(rig.dir / name) == side(rig.files.at(name), false));

  // where the new name stands and nothing is called that, in a model that uses the class and in one that doesn't
  for (const std::string name : {"N", "M"}) {
    INFO(name);
    rig.write("Pkg/N.mo", "within Pkg;\nmodel N\n  Pump p;\nend N;\n");
    rig.write("Pkg/" + name + ".mo", "within Pkg;\nmodel " + name + "\n  Impeller x;\nend " + name + ";\n");
    const json refused = rig.rename("Pump", "Impeller");
    CHECK(refused.value("error", "") == "Nothing is renamed: Impeller is already used in " + name);
    CHECK(fs::exists(rig.dir / "Pkg" / "Pump.mo"));
    CHECK(read_text(rig.dir / "Pkg" / "CoolingLoop.mo") == side(rig.files.at("Pkg/CoolingLoop.mo"), false));
    fs::remove(rig.dir / "Pkg" / (name + ".mo"));
  }
}

TEST_CASE("renaming back is refused where the old name is somebody else's since (#631)", "[articula][uses]") {
  Rig rig;
  rig.write("Pkg/Base.mo", "within Pkg;\nmodel Base\nend Base;\n");
  rig.write("Pkg/User.mo", "within Pkg;\nmodel User\n  extends Base;\n  Pump p;\nend User;\n");
  rig.write("Pkg/S/package.mo", "within Pkg;\npackage S\nend S;\n");
  rig.write("Pkg/S/Far.mo", "within Pkg.S;\nmodel Far\n  Pump p;\nend Far;\n");
  REQUIRE(rig.rename("Pump", "Impeller")["ok"] == true);
  const std::string far = "within Pkg.S;\nmodel Far\n  Impeller p;\nend Far;\n";
  CHECK(read_text(rig.dir / "Pkg" / "S" / "Far.mo") == far);
  const auto refused = [&](const std::string& where) {
    const json back = rig.rename("Impeller", "Pump");
    CHECK(back.value("error", "") == "Nothing is renamed: Pump is already used in " + where);
    CHECK(fs::exists(rig.dir / "Pkg" / "Impeller.mo"));
    CHECK(read_text(rig.dir / "Pkg" / "S" / "Far.mo") == far);
  };
  // a class of the old name in a package inside: a use there would mean that one
  rig.write("Pkg/S/Pump.mo", "within Pkg.S;\nmodel Pump\nend Pump;\n");
  refused("Far");
  fs::remove(rig.dir / "Pkg" / "S" / "Pump.mo");
  // a component of the old name in a base class: a use in what inherits it would mean that one
  rig.write("Pkg/Base.mo", "within Pkg;\nmodel Base\n  Real Pump;\nend Base;\n");
  refused("User");
  rig.write("Pkg/Base.mo", "within Pkg;\nmodel Base\nend Base;\n");
  // the old name said for something that isn't there
  rig.write("Pkg/N.mo", "within Pkg;\nmodel N\n  Pump x;\nend N;\n");
  refused("N");
  fs::remove(rig.dir / "Pkg" / "N.mo");
  CHECK(rig.rename("Impeller", "Pump")["ok"] == true);
}

TEST_CASE("Modelica's own words are no new name for a class (#631)", "[articula][uses]") {
  Rig rig;
  for (const std::string word : {"Real", "Integer", "Boolean", "String", "time", "model", "end", "der", "initial",
                                 "StateSelect", "AssertionLevel", "Clock", "ExternalObject", "equation", "true"}) {
    INFO(word);
    const json refused = rig.rename("Pump", word);
    CHECK(refused["msg"] == "articula.msg.names-identifiers");
    rig.is(false);
  }
  // a function of Modelica's is a name for a class where no file calls it
  rig.write("Pkg/N.mo", "within Pkg;\nmodel N\n  Real y = hold(1);\nend N;\n");
  CHECK(rig.rename("Pump", "hold")["error"] == "Nothing is renamed: hold is already used in N");
  CHECK(rig.rename("Pump", "cat")["ok"] == true);
}

TEST_CASE("a folder's results don't count against a rename, and past 20,000 models it changes none (#631)",
          "[articula][uses]") {
  Rig rig;
  fs::create_directories(rig.dir / "results");
  for (int i = 0; i < 20'001; ++i) std::ofstream(rig.dir / "results" / (std::to_string(i) + ".csv"));
  for (int i = 0; i < 40; ++i)
    rig.write("Pkg/sub" + std::to_string(i) + "/Far.mo",
              "model Far" + std::to_string(i) + "\n  Pkg.Pump p;\nend Far" + std::to_string(i) + ";\n");
  const json made = rig.rename("Pump", "Impeller");
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["also"].size() == 42);
  rig.is(true);

  fs::create_directories(rig.dir / "many");
  for (int i = 0; i < 20'000; ++i) std::ofstream(rig.dir / "many" / ("M" + std::to_string(i) + ".mo"));
  const json refused = rig.rename("Impeller", "Pump");
  CHECK(refused["msg"] == "articula.msg.rename-too-many");
  rig.is(true);
}

// OpenModelica renames nothing, but it says whether what a rename wrote still checks.
TEST_CASE("what a rename writes still checks in OpenModelica (#631)", "[articula][uses][omc]") {
  if (!have_omc()) SKIP("no omc");
  const fs::path dir = fs::temp_directory_path() / ("articula-uses-check-" + std::to_string(::getpid()));
  fs::create_directories(dir);
  mo::Omc omc(mo::Omc::Options{.project = dir});
  // whether `cls` of these files checks
  const auto checks = [&](const Files& files, const std::string& cls) {
    for (const auto& e : fs::directory_iterator(dir)) fs::remove_all(e.path());
    omc.call("clear()");
    for (const auto& [name, text] : files) {
      std::ofstream(dir / name, std::ios::binary) << text;
      omc.call("loadFile(\"" + (dir / name).string() + "\")");
    }
    return omc.call("checkModel(" + cls + ")").find("completed successfully") != std::string::npos;
  };
  int checked = 0;
  for (unsigned seed = 0; seed < 200 && checked < 25; ++seed) {
    const Loops model(seed);
    if (model.taken) continue;
    INFO("seed " << seed << "\n" << model.text);
    const Files files = {{"Pump.mo", kCounted}, {"M.mo", model.text}};
    if (!checks(side(files, false), "M")) continue;  // a shape that OpenModelica doesn't take either way
    ++checked;
    Files after = renamed(side(files, false), "Pump.mo", "Pump", "Impeller");
    after["Impeller.mo"] = after["Pump.mo"];
    after.erase("Pump.mo");
    CHECK(checks(after, "M"));
  }
  CHECK(checked >= 25);
  const std::string
      line =
          "model Line\n  constant Real k = 2;\n  annotation(Icon(graphics={Line(points={{0,0},{1,1}})}));\n"
          "end Line;\n",
      uses =
          "model M\n  Line l;\n  Real y = sum(Line.k * i for i in 1:3);\n  annotation(Icon(graphics={"
          "Line(points={{0,0},{1,1}}, smooth=Smooth.Bezier)}));\nend M;\n";
  REQUIRE(checks({{"Line.mo", line}, {"M.mo", uses}}, "M"));
  Files after = renamed({{"Line.mo", line}, {"M.mo", uses}}, "Line.mo", "Line", "Pipe");
  after["Pipe.mo"] = after["Line.mo"];
  after.erase("Line.mo");
  CHECK(checks(after, "M"));
  fs::remove_all(dir);
}
