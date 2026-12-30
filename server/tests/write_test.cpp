#include <future>
#include <regex>

#include "support.hpp"

#include "articula/allow.hpp"
#include "articula/write.hpp"

#ifndef _WIN32
#include <sys/resource.h>

namespace {

// No file of this process grows past `bytes` while this lives: a write fills the disk half way through, with no root.
struct FileLimit {
  rlimit was{};
  void (*handler)(int);
  explicit FileLimit(rlim_t bytes) : handler(std::signal(SIGXFSZ, SIG_IGN)) {
    getrlimit(RLIMIT_FSIZE, &was);
    const rlimit now{bytes, was.rlim_max};
    setrlimit(RLIMIT_FSIZE, &now);
  }
  FileLimit(const FileLimit&) = delete;
  FileLimit& operator=(const FileLimit&) = delete;
  ~FileLimit() {
    setrlimit(RLIMIT_FSIZE, &was);
    std::signal(SIGXFSZ, handler);
  }
};

void put(const fs::path& file, const std::string& text) { std::ofstream(file, std::ios::binary) << text; }

void read_only(const fs::path& file) {
  fs::permissions(file, fs::perms::owner_read | fs::perms::group_read | fs::perms::others_read);
}
void writable(const fs::path& file) { fs::permissions(file, fs::perms::owner_write, fs::perm_options::add); }

// What a save left behind of its own: nothing, whatever became of it.
bool no_leftovers(const fs::path& dir) {
  for (const auto& entry : fs::recursive_directory_iterator(dir))
    if (const std::string name = entry.path().filename().string();
        name.starts_with(".saving") || name.ends_with(".writing"))
      return false;
  return true;
}

bool refused(const json& reply, const std::string& why) {
  INFO(reply.dump());
  if (reply["ok"] != false) return false;
  const std::string error = reply["error"].get<std::string>();
  return error.starts_with("cannot write ") && error.find(why) != std::string::npos;
}

// `then` once, right before a write of `file` takes its place: what another program does in that moment.
struct Meanwhile {
  Meanwhile(const fs::path& file, std::function<void()> then) {
    mo::about_to_replace = [file, then = std::move(then)](const fs::path& at) {
      if (at != file) return;
      const auto now = then;
      mo::about_to_replace = nullptr;
      now();
    };
  }
  ~Meanwhile() { mo::about_to_replace = nullptr; }
  Meanwhile(const Meanwhile&) = delete;
  Meanwhile& operator=(const Meanwhile&) = delete;
};

// The share of a hub writes what a guest typed under the line `after`, as share/live.ts does: it holds the file from
// reading it to writing it. False: there is no file to type in, and the guest's page keeps the words.
bool types(const fs::path& file, const std::string& after, const std::string& line) {
  const mo::FileHold held(file);
  if (!fs::exists(file)) return false;
  std::string text = read_text(file);
  text.insert(text.find(after) + after.size(), line);
  put(file, text);
  return true;
}

// A class long enough that a file limit of 4 KiB cuts it.
std::string long_class(const std::string& name, const std::string& within = "") {
  std::string text = within.empty() ? "" : "within " + within + ";\n\n";
  text += "model " + name + "\n";
  for (int i = 0; i < 400; ++i) text += "  // line " + std::to_string(i) + " of the user's own words\n";
  return text + "  Real h(start = 1);\nequation\n  der(h) = -h;\nend " + name + ";\n";
}

}  // namespace

TEST_CASE("a file that isn't there is not read as an empty one", "[articula]") {
  const Store store;
  put(store.base / "Empty.mo", "");
  CHECK(mo::open_file(store.base / "Empty.mo").good());
  CHECK(mo::read_whole(store.base / "Empty.mo").empty());
  for (const fs::path& none : {store.base / "None.mo", store.base / "none" / "Tank.mo"}) {
    CHECK(mo::open_file(none).fail());
    CHECK_THROWS_WITH(mo::read_whole(none),
                      Catch::Matchers::ContainsSubstring("None.mo") || Catch::Matchers::ContainsSubstring("Tank.mo"));
  }
}

TEST_CASE("a write over a read-only file is refused, and the file stays as it was (#412)", "[articula]") {
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws / "Pkg" / "Sub");
  put(ws / "Tank.mo", "model Tank\nend Tank;\n");
  put(ws / "Pkg" / "package.mo", "package Pkg\nend Pkg;\n");
  put(ws / "Pkg" / "A.mo", "within Pkg;\nmodel A\nend A;\n");
  put(ws / "Pkg" / "package.order", "A\n");
  put(ws / "Pkg" / "Sub" / "package.mo", "within Pkg;\npackage Sub\nend Sub;\n");
  fs::permissions(ws / "Pkg" / "A.mo", fs::perms::owner_read | fs::perms::group_read);
  read_only(ws / "Tank.mo");
  read_only(ws / "Pkg" / "package.order");

  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);

  CHECK(refused(
      op(omc, {{"op", "rename_class"}, {"file", (ws / "Tank.mo").string()}, {"name", "Tank"}, {"newName", "Tub"}}),
      "read-only"));
  CHECK(read_text(ws / "Tank.mo") == "model Tank\nend Tank;\n");
  CHECK_FALSE(fs::exists(ws / "Tub.mo"));

  CHECK(refused(op(omc, {{"op", "move_class"},
                         {"file", (ws / "Pkg" / "A.mo").string()},
                         {"targetDir", (ws / "Pkg" / "Sub").string()},
                         {"within", "Pkg.Sub"}}),
                "read-only"));
  CHECK(read_text(ws / "Pkg" / "A.mo") == "within Pkg;\nmodel A\nend A;\n");
  CHECK_FALSE(fs::exists(ws / "Pkg" / "Sub" / "A.mo"));

  // a package.order that can't be written: no class is made that it wouldn't list
  CHECK(refused(op(omc, {{"op", "create_class"},
                         {"file", (ws / "Pkg" / "N.mo").string()},
                         {"name", "N"},
                         {"kind", "model"},
                         {"within", "Pkg"}}),
                "read-only"));
  CHECK_FALSE(fs::exists(ws / "Pkg" / "N.mo"));
  CHECK(read_text(ws / "Pkg" / "package.order") == "A\n");
  CHECK(no_leftovers(ws));

  // a writable file keeps its mode through a rewrite
  writable(ws / "Tank.mo");
  fs::permissions(ws / "Tank.mo", fs::perms::owner_read | fs::perms::owner_write | fs::perms::group_write);
  const fs::perms mode = fs::status(ws / "Tank.mo").permissions();
  REQUIRE(
      op(omc,
         {{"op", "rename_class"}, {"file", (ws / "Tank.mo").string()}, {"name", "Tank"}, {"newName", "Tub"}})["ok"] ==
      true);
  CHECK(fs::status(ws / "Tub.mo").permissions() == mode);
  op(omc, {{"op", "close_workspace"}});
}

TEST_CASE("a write in a read-only folder says the folder is read-only, and the file stays as it was (#439)",
          "[articula]") {
  // an administrator writes in any folder
  if (::geteuid() == 0) SKIP("running as root");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  put(ws / "Tank.mo", "model Tank\nend Tank;\n");
  const auto folder = fs::status(ws).permissions();
  fs::permissions(ws, fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                  fs::perm_options::remove);

  std::string said;
  try {
    articula::write_file(ws / "Tank.mo", "model Tank\n  // typed\nend Tank;\n");
  } catch (const articula::Unwritten& e) {
    said = e.what();
  }
  fs::permissions(ws, folder);
  CHECK(said == "cannot write " + (ws / "Tank.mo").string() + ": its folder is read-only");
  CHECK(read_text(ws / "Tank.mo") == "model Tank\nend Tank;\n");
  CHECK(no_leftovers(ws));
}

TEST_CASE("a write that fails half way leaves the old file whole and nothing beside it (#412)", "[articula]") {
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws / "Pkg" / "Sub");
  const std::string tank = long_class("Tank"), part = long_class("Part", "Pkg");
  put(ws / "Tank.mo", tank);
  put(ws / "Pkg" / "package.mo", "package Pkg\nend Pkg;\n");
  put(ws / "Pkg" / "Part.mo", part);
  put(ws / "Pkg" / "package.order", "Part\n");
  put(ws / "Pkg" / "Sub" / "package.mo", "within Pkg;\npackage Sub\nend Sub;\n");

  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  json renamed, duplicated, moved;
  {
    const FileLimit full(4096);
    renamed =
        op(omc, {{"op", "rename_class"}, {"file", (ws / "Tank.mo").string()}, {"name", "Tank"}, {"newName", "Tub"}});
    duplicated =
        op(omc, {{"op", "duplicate_class"}, {"file", (ws / "Tank.mo").string()}, {"name", "Tank"}, {"newName", "Two"}});
    moved = op(omc, {{"op", "move_class"},
                     {"file", (ws / "Pkg" / "Part.mo").string()},
                     {"targetDir", (ws / "Pkg" / "Sub").string()},
                     {"within", "Pkg.Sub"}});
  }
  CHECK(refused(renamed, "File too large"));
  CHECK(refused(duplicated, "File too large"));
  CHECK(refused(moved, "File too large"));
  CHECK(read_text(ws / "Tank.mo") == tank);
  CHECK(read_text(ws / "Pkg" / "Part.mo") == part);
  CHECK(read_text(ws / "Pkg" / "package.order") == "Part\n");
  CHECK_FALSE(fs::exists(ws / "Tub.mo"));
  CHECK_FALSE(fs::exists(ws / "Two.mo"));
  CHECK_FALSE(fs::exists(ws / "Pkg" / "Sub" / "Part.mo"));
  CHECK(no_leftovers(ws));
  op(omc, {{"op", "close_workspace"}});
}

TEST_CASE("a link to one of the server's own files is written through, not replaced (#412)", "[articula]") {
  const Store store;
  const fs::path ws = store.base / "ws", kept = store.base / "kept";
  fs::create_directories(ws);
  fs::create_directories(kept);
  fs::create_directories(store.home);
  put(kept / "recent.json", "{}\n");
  fs::create_symlink(kept / "recent.json", store.home / "recent.json");

  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  CHECK(fs::is_symlink(store.home / "recent.json"));
  CHECK_THAT(read_text(kept / "recent.json"), Catch::Matchers::ContainsSubstring(ws.string()));
  op(omc, {{"op", "close_workspace"}});
}

TEST_CASE("a save that can't be written says why, and the file stays whole (#412)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string was =
      "model Tank\n  // the user's own words\n  parameter Real k = 1;\n  Real h(start = 1);\nequation\n"
      "  der(h) = -k*h;\nend Tank;\n";
  put(ws / "Tank.mo", was);
  mo::Omc omc(in_tmp());
  const std::string file = (ws / "Tank.mo").string();
  REQUIRE(op(omc, {{"op", "open"}, {"file", file}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "omc"}, {"expr", "setComponentModifierValue(Tank, k, $Code(=3))"}})["ok"] == true);
  // the Text view saves what was typed, the Diagram view what omc holds
  const json text{{"op", "save"}, {"model", "Tank"}, {"file", file}, {"content", was + "// typed\n"}};
  const json diagram{{"op", "save"}, {"model", "Tank"}, {"file", file}};

  read_only(ws / "Tank.mo");
  CHECK(refused(op(omc, text), "read-only"));
  CHECK(refused(op(omc, diagram), "read-only"));
  CHECK(read_text(file) == was);
  writable(ws / "Tank.mo");

  json typed, drawn;
  {
    const FileLimit full(16);
    typed = op(omc, text);
    drawn = op(omc, diagram);
  }
  CHECK(refused(typed, "File too large"));
  CHECK(refused(drawn, "File too large"));
  CHECK(read_text(file) == was);
  CHECK(no_leftovers(ws));

  // omc's model still is the user's file's, and the save then lands
  CHECK_THAT(op(omc, {{"op", "omc"}, {"expr", "getSourceFile(Tank)"}})["result"].get<std::string>(),
             Catch::Matchers::ContainsSubstring("ws/Tank.mo"));
  const json saved = op(omc, diagram);
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK_THAT(read_text(file),
             Catch::Matchers::ContainsSubstring("k = 3") && Catch::Matchers::ContainsSubstring("the user's own words"));
}

TEST_CASE("a save through a link writes what it points to, and the link stays (#412)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws / "real");
  const std::string was = "model Tank\n  parameter Real k = 1;\nend Tank;\n";
  put(ws / "real" / "Tank.mo", was);
  fs::create_symlink(fs::path("real") / "Tank.mo", ws / "Tank.mo");
  mo::Omc omc(in_tmp());
  const std::string link = (ws / "Tank.mo").string();
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", link}})["ok"] == true);

  json saved = op(omc, {{"op", "save"}, {"model", "Tank"}, {"file", link}, {"content", was + "// typed\n"}});
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(fs::is_symlink(link));
  CHECK(read_text(ws / "real" / "Tank.mo") == was + "// typed\n");

  REQUIRE(op(omc, {{"op", "omc"}, {"expr", "setComponentModifierValue(Tank, k, $Code(=3))"}})["ok"] == true);
  saved = op(omc, {{"op", "save"}, {"model", "Tank"}, {"file", link}});
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(fs::is_symlink(link));
  CHECK_THAT(read_text(ws / "real" / "Tank.mo"), Catch::Matchers::ContainsSubstring("k = 3"));
}

TEST_CASE("a save writes the class's whole file: a nested class, a package.mo, a package's member", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws / "Pkg");
  put(ws / "Pkg" / "package.mo", "package Pkg\n  model Inner\n    parameter Real k = 1;\n  end Inner;\nend Pkg;\n");
  const std::string member = "within Pkg;\nmodel A\n  parameter Real k = 1;\nend A;\n";
  put(ws / "Pkg" / "A.mo", member);
  put(ws / "One.mo",
      "package One\n  model First\n  end First;\n  model Second\n    parameter Real k = 1;\n  end Second;\n  model 'a "
      "name'\n  end 'a name';\nend One;\n");
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto change = [&](const std::string& cls) {
    run({{"op", "omc"}, {"expr", "setComponentModifierValue(" + cls + ", k, $Code(=3))"}});
  };
  const auto source = [&](const std::string& cls) {
    return run({{"op", "omc"}, {"expr", "getSourceFile(" + cls + ")"}}).get<std::string>();
  };
  using Catch::Matchers::ContainsSubstring;

  run({{"op", "open"}, {"file", (ws / "One.mo").string()}});
  change("One.Second");
  run({{"op", "save"}, {"model", "One.Second"}});
  CHECK_THAT(read_text(ws / "One.mo"), ContainsSubstring("package One") && ContainsSubstring("model First") &&
                                           ContainsSubstring("k = 3") && ContainsSubstring("end 'a name';") &&
                                           ContainsSubstring("end One;"));

  run({{"op", "open"}, {"file", (ws / "Pkg" / "package.mo").string()}});
  change("Pkg.Inner");
  run({{"op", "save"}, {"model", "Pkg.Inner"}});
  CHECK_THAT(read_text(ws / "Pkg" / "package.mo"), ContainsSubstring("package Pkg") && ContainsSubstring("k = 3") &&
                                                       ContainsSubstring("end Pkg;") && !ContainsSubstring("model A"));
  CHECK(read_text(ws / "Pkg" / "A.mo") == member);
  CHECK_THAT(source("Pkg.Inner"), ContainsSubstring("Pkg/package.mo"));
  CHECK_THAT(source("Pkg.A"), ContainsSubstring("Pkg/A.mo"));

  change("Pkg.A");
  run({{"op", "save"}, {"model", "Pkg.A"}});
  CHECK_THAT(read_text(ws / "Pkg" / "A.mo"), ContainsSubstring("within Pkg;") && ContainsSubstring("k = 3"));
}

namespace {

// `text` with the first `k = 1` after `from` made 3: what a save of that change leaves of a file written as omc writes.
std::string with_three(std::string text, const std::string& from) {
  const std::size_t at = text.find("k = 1", text.find(from));
  REQUIRE(at != std::string::npos);
  return text.replace(at, 5, "k = 3");
}

}  // namespace

TEST_CASE("a save changes the class that was edited and keeps everything else in the file (#414)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string two =
      "// Tanks of the plant\nwithin;\n\nmodel Tank \"the tank\"\n  parameter Real k = 1;\nend Tank; // after Tank\n\n"
      "/* between\n   the two */\n\npartial model Pipe\n  parameter Real k = 1;\nend Pipe;\n\n// the end\n";
  const std::string mixed =
      "model Heater\n  parameter Real k = 1;\nend Heater;\n\n// its parts\n"
      "package Lib\n  model In\n    parameter Real k = 1;\n  end In;\nend Lib;\n";
  // a file within a package, with a BOM and CRLF
  const std::string pkg = "package Pkg\nend Pkg;\n";
  const std::string inside =
      "\xEF\xBB\xBFwithin Pkg;\r\n\r\n// one\r\nmodel T\r\n  parameter Real k = 1;\r\nend T;\r\n\r\n// two\r\n"
      "model U\r\n  parameter Real k = 1;\r\nend U;\r\n";
  put(ws / "Two.mo", two);
  put(ws / "Mixed.mo", mixed);
  put(ws / "Pkg.mo", pkg);
  put(ws / "Inside.mo", inside);
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto save = [&](const std::string& cls, const std::string& owner) {
    run({{"op", "omc"}, {"expr", "setComponentModifierValue(" + cls + ", k, $Code(=3))"}});
    run({{"op", "save"}, {"model", owner}});
  };

  run({{"op", "open"}, {"file", (ws / "Two.mo").string()}});
  save("Tank", "Tank");
  CHECK(read_text(ws / "Two.mo") == with_three(two, "model Tank"));
  // the second class, into the file the first save left: its place is read from the disk, not from when it was loaded
  save("Pipe", "Pipe");
  CHECK(read_text(ws / "Two.mo") == with_three(with_three(two, "model Tank"), "model Pipe"));

  run({{"op", "open"}, {"file", (ws / "Mixed.mo").string()}});
  save("Lib.In", "Lib.In");
  CHECK(read_text(ws / "Mixed.mo") == with_three(mixed, "model In"));
  save("Heater", "Heater");
  CHECK(read_text(ws / "Mixed.mo") == with_three(with_three(mixed, "model In"), "model Heater"));

  run({{"op", "open"}, {"file", (ws / "Pkg.mo").string()}});
  run({{"op", "open"}, {"file", (ws / "Inside.mo").string()}});
  save("Pkg.U", "Pkg.U");
  CHECK(read_text(ws / "Inside.mo") == with_three(inside, "model U"));
  CHECK(read_text(ws / "Pkg.mo") == pkg);

  // the file changed under omc, and no longer holds the class: nothing is written over it
  const std::string other = "model Elsewhere\nend Elsewhere;\n";
  put(ws / "Two.mo", other);
  const json lost = op(omc, {{"op", "save"}, {"model", "Tank"}});
  INFO(lost.dump());
  REQUIRE(lost["ok"] == false);
  CHECK(lost["msg"] == "articula.msg.save-unplaced");
  CHECK(read_text(ws / "Two.mo") == other);
  CHECK(no_leftovers(ws));
}

TEST_CASE("a save of moves alone changes their Placements and no other byte (#533)", "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string by_hand =
      "within ;\n// by hand\nmodel Q Real x(start=0,fixed=true)=2; end Q;\nmodel Rig \"a \\\"rig\\\", 5 \xC2\xB5m\"\n"
      "  Q a   annotation (Dialog(group=\"x\"), Placement(transformation(extent={{-60,-20},{-20,20}}),\n"
      "        iconTransformation(origin={0,100}), iconVisible=true));  // held \xC3\xA0 la main\n"
      "  Q n, m \"two in one\";  Real k=1.50; // same line\n\n\nequation\n  // last\nend Rig;\n";
  const std::string call =
      "updateComponent(a, Q, Rig, annotate=Placement(transformation(extent={{-50, -20}, {-10, 20}})))";
  const std::string there = "updateComponent(n, Q, Rig, annotate=Placement(transformation(extent={{0, 0}, {20, 20}})))";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  for (const bool windows : {false, true}) {  // with a BOM and CRLF
    std::string text = by_hand;
    if (windows) text = "\xEF\xBB\xBF" + std::regex_replace(text, std::regex("\n"), "\r\n");
    const fs::path file = ws / (windows ? "Win.mo" : "Rig.mo");
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    for (const std::string& one : {call, there}) CHECK(run({{"op", "omc"}, {"expr", one}}) == "true");
    // omc's own copy keeps the rest of the annotation too
    CHECK_THAT(run({{"op", "omc"}, {"expr", "getElementAnnotation(Rig.a)"}}).get<std::string>(),
               ContainsSubstring("Dialog(") && ContainsSubstring("{{-50, -20}, {-10, 20}}") &&
                   ContainsSubstring("iconVisible = true"));
    run({{"op", "save"}, {"model", "Rig"}, {"calls", {call, there}}});
    std::string want = text;
    want.replace(want.find("{{-60,-20},{-20,20}}"), 20, "{{-50,-20},{-10,20}}");
    const std::string placed = std::string(" annotation(") + (windows ? "\r\n" : "\n") +
                               "    Placement(transformation(extent = {{0, 0}, {20, 20}})))";
    want.insert(want.find("Q n,") + 3, placed);
    CHECK(read_text(file) == want);
  }
  // calls that aren't all that changed: omc's text is written, with all of it
  run({{"op", "omc"}, {"expr", "setComponentModifierValue(Rig, k, $Code(=7))"}});
  run({{"op", "omc"}, {"expr", call}});
  run({{"op", "save"}, {"model", "Rig"}, {"calls", {call}}});
  CHECK_THAT(read_text(ws / "Win.mo"), ContainsSubstring("k = 7"));
  // a move is unsaved work: a file that changes outside is not read over it
  run({{"op", "omc"}, {"expr", there}});
  put(ws / "Win.mo", by_hand);
  omc.read_again();
  CHECK_THAT(omc.call("getElementAnnotation(Rig.n)"), ContainsSubstring("{{0, 0}, {20, 20}}"));
}

TEST_CASE("a part moves by the Placement after its constrainedby, and gets no second one (#539)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string by_hand =
      "package Lab\n  model G\n    parameter Real k=1;\n  end G;\n\n  // the rig\n  model Rig\n"
      "    replaceable G a(k=2)   constrainedby G \"why\"\n"
      "      annotation (Dialog(group=\"x\"), Placement(transformation(extent={{-60,-20},{-20,20}})));\n"
      "    G b   annotation (Placement(transformation(extent={{0,0},{20,20}})));\n  end Rig;\nend Lab;\n";
  const std::string text = "\xEF\xBB\xBF" + std::regex_replace(by_hand, std::regex("\n"), "\r\n");
  const fs::path file = ws / "Lab.mo";
  put(file, text);
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto place = [&](const std::string& part) {
    const json asked = {{"op", "omc"}, {"expr", "getElementAnnotation(Lab.Rig." + part + ")"}};
    return mo::parse_value(run(asked).get<std::string>()).atom;
  };
  const auto move = [](const std::string& part, const std::string& extent) {
    return "updateComponent(" + part + ", Lab.G, Lab.Rig, annotate=Placement(transformation(extent=" + extent + ")))";
  };
  run({{"op", "open"}, {"file", file.string()}});
  CHECK(place("a") ==
        "(\n     Dialog(group = \"x\"),\n     Placement(transformation(extent = {{-60, -20}, {-20, 20}})))");
  const std::string a = move("a", "{{-10, -20}, {30, 20}}"), b = move("b", "{{5, 0}, {25, 20}}");
  for (const std::string& one : {b, a}) CHECK(run({{"op", "omc"}, {"expr", one}}) == "true");
  CHECK(place("a").find("{{-10, -20}, {30, 20}}") != std::string::npos);
  const std::string listed = mo::parse_value(omc.call("list(Lab.Rig)")).atom;
  CHECK(std::ranges::count(listed, 'P') == 2);
  run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {b, a}}});
  std::string want = text;
  want.replace(want.find("{{-60,-20},{-20,20}}"), 20, "{{-10,-20},{30,20}}");
  want.replace(want.find("{{0,0},{20,20}}"), 15, "{{5,0},{25,20}}");
  CHECK(read_text(file) == want);
}

TEST_CASE("a move in a class that goes back to public, or has comments anywhere, changes no other byte (#545)",
          "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  // `public` again, with a class in it; a comment among the values, one over two lines and a description over two, beside
  // other classes
  const std::string by_hand =
      "package Lab\n  model G\n    parameter Real k=1;\n  end G;\n  /* over Rig,\n       two lines */\n  model Rig\n"
      "    G a(k=2 /* tuned */)   annotation (Placement(transformation(extent={{0,0},{20,20}}))); // a\n"
      "  protected\n    G  p;\n    /* under p,\n         two lines */\n  public\n    model In\n      Real  y;\n    end "
      "In;\n"
      "    G b(k=1.50) \"the\n      second\"\n      annotation (Placement(transformation(extent={{40,0},{60,20}})));\n"
      "  end Rig;\n\n  model Other\n    Real   o=1; /* kept,\n      too */\n  end Other;\nend Lab;\n";
  const std::string text = "\xEF\xBB\xBF" + std::regex_replace(by_hand, std::regex("\n"), "\r\n");
  const fs::path file = ws / "Lab.mo";
  put(file, text);
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto list = [&](const std::string& cls) { return mo::parse_value(omc.call("list(" + cls + ")")).atom; };
  const auto move = [](const std::string& part, const std::string& extent) {
    return "updateComponent(" + part + ", Lab.G, Lab.Rig, annotate=Placement(transformation(extent=" + extent + ")))";
  };
  run({{"op", "open"}, {"file", file.string()}});
  const std::string was = list("Lab.Rig");
  const std::string there = move("b", "{{45, 0}, {65, 20}}"), a = move("a", "{{5, 0}, {25, 20}}");
  // a move and its undo leave the class as it was, its sections too
  for (const std::string& one : {there, move("b", "{{40, 0}, {60, 20}}")})
    CHECK(run({{"op", "omc"}, {"expr", one}}) == "true");
  CHECK(list("Lab.Rig") == was);
  for (const std::string& one : {there, a}) CHECK(run({{"op", "omc"}, {"expr", one}}) == "true");
  run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {there, a}}});
  std::string want = text;
  want.replace(want.find("{{40,0},{60,20}}"), 16, "{{45,0},{65,20}}");
  want.replace(want.find("{{0,0},{20,20}}"), 15, "{{5,0},{25,20}}");
  CHECK(read_text(file) == want);
  // more than moves, in the class or in another of the file: omc's text is written, with all of it
  const std::string value = "setComponentModifierValue(Lab.Rig, p.k, $Code(=7))",
                    other = "setParameterValue(Lab.Other, o, 2)";
  for (const std::string& more : {value, other}) {
    INFO(more);
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    for (const std::string& one : {more, a}) run({{"op", "omc"}, {"expr", one}});
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {a}}});
    for (const std::string& says : {read_text(file), list("Lab")})
      CHECK_THAT(says, ContainsSubstring("{{5, 0}, {25, 20}}") && ContainsSubstring(more == value ? "k = 7" : "o = 2"));
  }
}

TEST_CASE("an undo of a Delete gives the class back as it was (#538)", "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  // in a package beside another class, goes back to public, and with a comment and a description over two lines
  const std::string by_hand =
      "package Lab\n  // the rig\n  replaceable model Rig \"by hand\"\n    /* over a,\n         two lines */\n"
      "    Real a[3](start={1, /* tuned */ 2,3}) if true \"the\n  three\" annotation (Dialog(group=\"x\"));\n"
      "  protected\n    Real p;\n  public\n    Real b=1.50; // same line\n  equation\n    p = 1;\n"
      "    for i in 1:1 loop\n      connect(a, b); // inside\n    end for;\n  end Rig;\n"
      "  model Other\n    Real o=1;\n  end Other;\nend Lab;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto list = [&](const std::string& cls) { return mo::parse_value(omc.call("list(" + cls + ")")).atom; };
  const auto line = [&] { return mo::parse_value(omc.call("getClassInformation(Lab.Rig)"))[7].atom; };
  for (const bool windows : {false, true}) {
    const std::string text = windows ? "\xEF\xBB\xBF" + std::regex_replace(by_hand, std::regex("\n"), "\r\n") : by_hand;
    const fs::path file = ws / "Lab.mo";
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    const std::string whole = list("Lab"), was = list("Lab.Rig");
    const auto deleted = [&] {
      for (const char* call : {"deleteConnection(a, b, Lab.Rig)", "deleteComponent(a, Lab.Rig)"})
        CHECK(run({{"op", "omc"}, {"expr", call}}) == "true");
      const std::string after = list("Lab.Rig");
      CHECK_THAT(after, !ContainsSubstring("Real a[") && !ContainsSubstring("connect(a, b)"));
      return json{{"op", "put_back"},
                  {"model", "Lab.Rig"},
                  {"from", file.string()},
                  {"was", was},
                  {"after", after},
                  {"parts", json::array({"a"})},
                  {"wires", json::array({json::array({"a", "b"})})}};
    };
    // the file says all of it: omc has the class from there, and its lines
    json back = deleted();
    back["calls"] = json::array();
    CHECK(run(back)["own"] == true);
    CHECK(list("Lab") == whole);
    CHECK(line() == "3");
    // saved meanwhile, it doesn't: the class is the same, from the text it had
    back = deleted();
    CHECK(run(back)["own"] == false);
    CHECK(list("Lab") == whole);
    // the other class changed, and this one: both stay
    back = deleted();
    run({{"op", "omc"}, {"expr", "setElementModifierValue(Lab.Other, o, $Code(=2))"}});
    run({{"op", "omc"}, {"expr", "setElementModifierValue(Lab.Rig, b, $Code(=7))"}});
    CHECK(run(back)["own"] == false);
    CHECK_THAT(list("Lab.Rig"), ContainsSubstring("for i in 1:1 loop\n    connect(a, b);"));
    CHECK_THAT(list("Lab.Other"), ContainsSubstring("o = 2"));
    CHECK_THAT(list("Lab.Rig"), ContainsSubstring("b = 7") &&
                                    ContainsSubstring("Real a[3](start = {1, /* tuned */2, 3}) if true \"the"));
    CHECK(read_text(file) == text);  // nothing of it is written
    // it is unsaved work: a file that changes outside is not read over it
    put(file, text + "// changed\n");
    omc.read_again();
    CHECK_THAT(list("Lab.Rig"), ContainsSubstring("b = 7"));
  }
  const json bad = op(omc, {{"op", "put_back"},
                            {"model", "Lab.Rig"},
                            {"was", "model Rig end Rig;"},
                            {"parts", {"a"}},
                            {"wires", json::array()}});
  CHECK(bad["msg"] == "articula.msg.draw-gone");
}

TEST_CASE("a Delete of one of several parts takes that one out of the statement and no other byte (#564)",
          "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string by_hand =
      "package Lab\n  model G\n    parameter Real k=1;\n  end G;\n  model Rig\n    // three of them\n"
      "    G a(k=2)  \"one\",   b(k=3.0) annotation (Placement(transformation(extent={{0,0},{20,20}}))),\n"
      "      c( k = 4 ); // and no more\n    G  other(k=1.50);\n  equation\n    // on\n    connect(b,  c);\n"
      "    other.k = 1;\n  end Rig;\n  model Other\n    Real   o=1; // kept\n  end Other;\nend Lab;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto list = [&](const std::string& cls) { return mo::parse_value(omc.call("list(" + cls + ")")).atom; };
  for (const bool windows : {false, true}) {
    INFO(windows);
    const auto as_file = [&](const std::string& text) {
      return windows ? std::regex_replace(text, std::regex("\n"), "\r\n") : text;
    };
    const auto but = [&](std::string text, const std::string& from, const std::string& to) {
      REQUIRE(text.find(from) != std::string::npos);
      return text.replace(text.find(from), from.size(), to);
    };
    const fs::path file = ws / "Lab.mo";
    put(file, as_file(by_hand));
    run({{"op", "open"}, {"file", file.string()}});
    const std::string whole = list("Lab"), was = list("Lab.Rig");
    const json calls = {"deleteConnection(b, c, Lab.Rig)", "deleteComponent(b, Lab.Rig)"};
    const json took = {{"was", was}, {"parts", {"b"}}, {"wires", json::array({json::array({"b", "c"})})}};
    const auto deleted = [&] {
      for (const json& call : calls) CHECK(run({{"op", "omc"}, {"expr", call}}) == "true");
      CHECK_THAT(list("Lab.Rig"), ContainsSubstring("G a(k = 2) \"one\", c(k = 4);") &&
                                      !ContainsSubstring("protected") && !ContainsSubstring("connect("));
      return list("Lab.Rig");
    };
    const auto undone = [&](const std::string& after, json more) {
      more.update({{"op", "put_back"}, {"model", "Lab.Rig"}, {"after", after}});
      more.update(took);
      const bool own = run(more)["own"];
      CHECK(list("Lab") == whole);
      return own;
    };
    CHECK(undone(deleted(), {{"calls", json::array()}}));  // the file says all of it again
    const std::string after = deleted();
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", calls}});
    const std::string less =
        but(but(by_hand, "b(k=3.0) annotation (Placement(transformation(extent={{0,0},{20,20}}))),\n      ", ""),
            "    connect(b,  c);\n", "");
    CHECK(read_text(file) == as_file(less));
    // undone after that, and saved: the part and its wire as omc lists them, and the rest as it is in the file
    CHECK_FALSE(undone(after, json::object()));
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {took}}});
    CHECK(read_text(file) ==
          as_file(but(
              but(less, "c( k = 4 )",
                  "b(k = 3.0) annotation(\n      Placement(transformation(extent = {{0, 0}, {20, 20}}))), c( k = 4 )"),
              "    // on\n", "    // on\n    connect(b, c);\n")));
    CHECK(list("Lab") == whole);
  }
}

TEST_CASE("a Delete takes a connection inside an `if`, and what is left checks (#565)", "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string text =
      "package Lab\n  connector C\n    Real v;\n    flow Real i;\n  end C;\n  model P\n    C p,q;\n  equation\n"
      "    p.v = q.v;\n    p.i + q.i = 0;\n  end P;\n  model G\n    C p;\n  equation\n    p.v = 0;\n  end G;\n"
      "  model Rig\n    parameter Boolean on=true;\n    G  g;\n    P  a;\n    P  b; // the last\n  equation\n"
      "    connect(g.p,  a.p);\n    if on then // the switch\n      connect(a.q,  b.p);\n    end if;\n  end Rig;\n"
      "end Lab;\n";
  const std::string wire = "    if on then // the switch\n      connect(a.q,  b.p);\n    end if;\n";
  const fs::path file = ws / "Lab.mo";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto list = [&] { return mo::parse_value(omc.call("list(Lab.Rig)")).atom; };
  const auto but = [](std::string from, const std::string& old, const std::string& now) {
    REQUIRE(from.find(old) != std::string::npos);
    return from.replace(from.find(old), old.size(), now);
  };
  const std::string less = but(text, wire, "    // the switch\n");
  // the wire by itself, then its part: with the wire, and by itself where the page can't show what stands in the `if`
  const std::string cut = "deleteConnection(b.p, a.q, Lab.Rig)", part = "deleteComponent(b, Lab.Rig)";
  for (const std::vector<std::string>& calls : {std::vector<std::string>{cut}, {cut, part}, {part}}) {
    INFO(calls.front() << " " << calls.size());
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    const std::string was = list();
    for (const std::string& call : calls) CHECK(run({{"op", "omc"}, {"expr", call}}) == "true");
    const std::string after = list();
    CHECK_THAT(after, !ContainsSubstring("b.p") && !ContainsSubstring("if on"));
    CHECK_THAT(omc.call("checkModel(Lab.Rig)"), ContainsSubstring("completed successfully"));
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", calls}});
    CHECK(read_text(file) == (calls.back() == cut ? less : but(less, "    P  b; // the last\n", "    // the last\n")));
    json parts = json::array(), wires = json::array({json::array({"a.q", "b.p"})});
    if (calls.back() == part) parts.push_back("b");
    if (calls.front() == part) wires = json::array();
    run({{"op", "put_back"}, {"model", "Lab.Rig"}, {"was", was}, {"after", after}, {"parts", parts}, {"wires", wires}});
    CHECK(list() == was);
    // and into the file's own text
    run({{"op", "save"},
         {"model", "Lab.Rig"},
         {"calls", json::array({{{"was", was}, {"parts", parts}, {"wires", wires}}})}});
    const std::string again = read_text(file);
    CHECK_THAT(again, ContainsSubstring("    G  g;\n    P  a;\n") && ContainsSubstring("connect(g.p,  a.p);\n"));
    CHECK_THAT(again, ContainsSubstring("    if on then\n") && ContainsSubstring("      connect(a.q, b.p);\n"));
    CHECK(list() == was);
  }
}

TEST_CASE("a parameter made private moves alone with all it says, and no other byte changes (#591)",
          "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path file = store.base / "ws" / "Lab.mo";
  fs::create_directories(file.parent_path());
  const std::string text =
      "package Lab\n  model Rig\n    parameter Integer n=3 \"how many\",  m = 4; // both\n"
      "    final parameter Real r(unit=\"m\")= 1.50 \"odd\";\n    inner parameter Real T0=300;\n    Real x;\n"
      "  equation\n    x = n*r;\n  end Rig;\nend Lab;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto but = [](std::string from, const std::string& old, const std::string& now) {
    REQUIRE(from.find(old) != std::string::npos);
    return from.replace(from.find(old), old.size(), now);
  };
  const auto call = [](const std::string& name, bool hide) {
    return "setComponentProperties(Lab.Rig, " + name + ", {false, false, false, " + (hide ? "true" : "false") +
           ", false}, {\"parameter\"}, {false, false}, {\"\"})";
  };
  const std::string fixed = "    final parameter Real r(unit=\"m\")= 1.50 \"odd\";\n",
                    inner = "    inner parameter Real T0=300;\n";
  const std::vector<std::array<std::string, 4>> all = {
      // its name, what stood there, what does then, its own statement
      {"n", "n=3 \"how many\",  m = 4;", "m = 4;", "    parameter Integer n=3 \"how many\";\n"},
      {"m", "\"how many\",  m = 4;", "\"how many\";", "    parameter Integer m = 4;\n"},
      {"r", fixed, "", fixed},
      {"T0", inner, "", inner}};
  for (const auto& [name, was, left, own] : all) {
    INFO(name);
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    CHECK(run({{"op", "omc"}, {"expr", call(name, true)}}) == "true");
    CHECK_THAT(omc.call("checkModel(Lab.Rig)"), ContainsSubstring("completed successfully"));
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {call(name, true)}}});
    const std::string without = but(text, was, left);
    CHECK(read_text(file) == but(without, "    Real x;\n", "    Real x;\n  protected\n" + own));
    CHECK(run({{"op", "omc"}, {"expr", call(name, false)}}) == "true");
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {call(name, false)}}});
    CHECK(read_text(file) == but(without, "    Real x;\n", "    Real x;\n" + own));
  }
  // what can't be done says so, where omc would have changed the others of the statement
  put(file,
      but(but(text, "parameter Integer", "replaceable parameter Integer"), "4;", "4 constrainedby Integer(min = 1);"));
  run({{"op", "open"}, {"file", file.string()}});
  CHECK(op(omc, {{"op", "omc"}, {"expr", call("n", true)}})["msg"] == "articula.msg.draw-refused");
}

TEST_CASE("a parameter with a comment on its line is made private, and no other byte changes (#625)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path file = store.base / "ws" / "Rig.mo";
  fs::create_directories(file.parent_path());
  const std::string own = "  parameter Real mass=0.1; // both\n", before = "model Rig   \"by hand\"\n",
                    after = "  parameter Real  g=9.81,  n=2; /* two\n     lines */\n  Real x; // read\n",
                    rest = "equation\n  x = mass*g;   // here\nend Rig;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto call = [](const std::string& name, bool hide) {
    return "setComponentProperties(Rig, " + name + ", {false, false, false, " + (hide ? "true" : "false") +
           ", false}, {\"parameter\"}, {false, false}, {\"\"})";
  };
  for (const std::string eol : {"\n", "\r\n"}) {
    const auto lines = [&](const std::string& text) { return std::regex_replace(text, std::regex("\n"), eol); };
    put(file, lines(before + own + after + "\n" + rest));
    run({{"op", "open"}, {"file", file.string()}});
    for (const bool hide : {true, false}) {
      CHECK(run({{"op", "omc"}, {"expr", call("mass", hide)}}) == "true");
      run({{"op", "save"}, {"model", "Rig"}, {"calls", {call("mass", hide)}}});
      CHECK(read_text(file) == lines(before + after + (hide ? "\nprotected\n" + own : own + "\n") + rest));
    }
  }
}

TEST_CASE("an undo of a saved edit, and its redo, leave the file as it was written (#624)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path file = store.base / "ws" / "Lab.mo";
  fs::create_directories(file.parent_path());
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto list = [&] { return mo::parse_value(omc.call("list(Lab.Rig)")).atom; };
  const auto but = [](std::string from, const std::string& old, const std::string& now) {
    REQUIRE(from.find(old) != std::string::npos);
    return from.replace(from.find(old), old.size(), now);
  };
  const std::string load = "setElementModifierValue(Lab.Rig, mass, $Code(=0.5))",
                    more = "setElementModifierValue(Lab.Rig, g, $Code(=1))";
  // an undo past a save
  const auto past = [](const json& on, const json& file, const json& calls) {
    json out = json::object();
    out["on"] = on, out["file"] = file, out["calls"] = calls;
    return out;
  };
  for (const std::string eol : {"\n", "\r\n"}) {
    const std::string text = std::regex_replace(
        std::string(
            "package Lab\n  model Rig   \"by hand\"\n    parameter Real mass = 0.1; // both\n"
            "    parameter Real g=9.81,  h = 2;\n\n\n  end Rig;\n  model Other   Real o=1; end Other;\nend Lab;\n"),
        std::regex("\n"), eol);
    const std::string heavy = but(text, "mass = 0.1", "mass = 0.5"), both = but(heavy, "g=9.81", "g=1");
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
    const auto save = [&](const json& calls) { return run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", calls}}); };
    const auto edit = [&](const std::string& call) { CHECK(run({{"op", "omc"}, {"expr", call}}) == "true"); };
    // back from what omc has now to `was`, which the file's own text with `calls` says or doesn't
    const auto back = [&](const std::string& was, const json& calls) {
      json ask = {{"op", "put_back"}, {"model", "Lab.Rig"},     {"from", file.string()},  {"was", was},
                  {"after", list()},  {"parts", json::array()}, {"wires", json::array()}, {"calls", calls}};
      const bool own = run(ask)["own"];
      CHECK(list() == was);
      return own;
    };
    const std::string first = list();
    // undone and redone before any save
    edit(load);
    const std::string second = list();
    CHECK(back(first, json::array()));
    CHECK(back(second, json::array({load})));
    const json one = save(json::array({load}));
    CHECK(read_text(file) == heavy);
    // undone after the save, and made again after that one
    const json undone = json::array({past(one["was"], one["now"], json::array())});
    CHECK(back(first, undone));
    save(undone);
    CHECK(read_text(file) == text);
    CHECK(back(second, json::array({load})));
    const json again = save(json::array({load}));
    CHECK(read_text(file) == heavy);
    // another edit saved over it, and the first of the two taken back alone
    edit(more);
    const std::string third = list();
    const json two = save(json::array({more}));
    CHECK(read_text(file) == both);
    const json alone = json::array({past(again["was"], two["now"], json::array({more}))});
    CHECK(back(but(third, "0.5", "0.1"), alone));
    save(alone);
    CHECK(read_text(file) == but(text, "g=9.81", "g=1"));
    // calls that don't say what omc then has, and a save the server doesn't know: the file is laid out by omc
    CHECK_FALSE(back(first, json::array({load})));
    CHECK_FALSE(back(third, json::array({past("gone", two["now"], json::array())})));
    put(file, text);
    run({{"op", "open"}, {"file", file.string()}});
  }
}

TEST_CASE("a parameter gets a new name wherever its model reads it, and no other byte changes (#592)",
          "[articula][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path file = store.base / "ws" / "Lab.mo";
  fs::create_directories(file.parent_path());
  const std::string marked =
      "package Lab\n  model Gain\n    parameter Real k=1;\n  end Gain;\n  model Rig\n"
      "    parameter Real @(unit=\"1/s\",  min=0) = 1.50 \"the k\"; // as measured\n    Gain g(k=@*2);\n"
      "    Real x(start=@,  fixed=true);\n  equation\n    der(x) = -@*x; /* k */\n"
      "    annotation (Icon(graphics={Text(extent={{-9,-9},{9,9}},  textString=\"%@\")}));\n  end Rig;\nend Lab;\n";
  const auto named = [&](const std::string& name) {
    std::string out = marked;
    for (std::size_t at = 0; (at = out.find('@', at)) != std::string::npos;) out.replace(at, 1, name);
    return out;
  };
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  put(file, named("k"));
  run({{"op", "open"}, {"file", file.string()}});
  const std::string call = "renameComponentInClass(Lab.Rig, k, rate)";
  CHECK(run({{"op", "omc"}, {"expr", call}}) == "true");
  CHECK_THAT(omc.call("checkModel(Lab.Rig)"), ContainsSubstring("completed successfully"));
  CHECK_THAT(omc.call("instantiateModel(Lab.Rig)"), ContainsSubstring("g.k = rate * 2.0"));
  run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", {call}}});
  CHECK(read_text(file) == named("rate"));
  // a name that is there already: nothing changes, and the words say so
  const std::string was = omc.call("list(Lab.Rig)");
  CHECK(op(omc, {{"op", "omc"}, {"expr", "renameComponentInClass(Lab.Rig, rate, x)"}})["error"] ==
        "Nothing changed: x is taken");
  CHECK(omc.call("list(Lab.Rig)") == was);
}

TEST_CASE("a save of the icon and of a graphic changes them and no other byte (#433)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string by_hand =
      "package Lab\n  // the filter\n  model Low \"by hand\"\n    parameter Real k=1.50; // gain\n    Real   x,y;\n"
      "  equation\n    x = k; y=x; // on\n    annotation (experiment(StopTime=1), // a run\n"
      "      Icon(coordinateSystem(preserveAspectRatio=false), graphics={\n"
      "        Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,127}), // the frame\n"
      "        Line(points={{-60.5,60},{-60.5,-55},{65,-55}}, color={28,108,200}),\n"
      "        Text(extent={{-100,-82},{100,-100}}, textString=\"%name\")}));\n  end Low;\n"
      "  model Other\n    Real o=1; // kept\n  end Other;\nend Lab;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto but = [](std::string from, const std::string& old, const std::string& now) {
    REQUIRE(from.find(old) != std::string::npos);
    return from.replace(from.find(old), old.size(), now);
  };
  for (const bool windows : {false, true}) {
    INFO(windows);
    const auto as_file = [&](const std::string& text) {
      return windows ? "\xEF\xBB\xBF" + std::regex_replace(text, std::regex("\n"), "\r\n") : text;
    };
    const fs::path file = ws / "Lab.mo";
    put(file, as_file(by_hand));
    run({{"op", "open"}, {"file", file.string()}});
    json calls = json::array(), old = json::array();
    const auto draw = [&](const std::string& what, const auto& change) {
      const json was = run({{"op", "icon"}, {"class", "Lab.Low"}})["icon"];
      json now = was;
      for (std::size_t i = 0; i < now["g"].size(); ++i) now["g"][i]["from"] = i;
      change(now["g"]);
      const json icon = {{"was", was}, {"now", now}, {"old", old}};
      const json reply = run({{"op", "set_icon"}, {"model", "Lab.Low"}, {"icon", icon}, {"calls", calls}});
      for (const json& one : reply["gone"]) old.push_back(one);
      calls.push_back({{"icon", icon}});
      INFO(what);
    };
    const auto saved = [&] {
      run({{"op", "save"}, {"model", "Lab.Low"}, {"calls", calls}});
      calls = json::array();
      return read_text(file);
    };
    const json first = run({{"op", "icon"}, {"class", "Lab.Low"}})["icon"]["g"];
    // moved and in another colour, and one more
    draw("moved", [](json& g) { g[1]["p"] = {{25, 20}, {25, 80}, {90, 80}}; });
    std::string want = but(by_hand, "{-60.5,60},{-60.5,-55},{65,-55}", "{-50.5,60},{-50.5,-55},{75,-55}");
    CHECK(saved() == as_file(want));
    draw("red", [](json& g) { g[0]["stroke"] = "thermal"; });
    want = but(want, "{0,0,127}", "{185, 28, 28}");
    CHECK(saved() == as_file(want));
    // back to what they were, both at once: the file as it was
    draw("back", [&](json& g) {
      g[0]["stroke"] = first[0]["stroke"];
      g[1]["p"] = first[1]["p"];
    });
    CHECK(saved() == as_file(by_hand));

    // with other edits nobody saved: a parameter, a part, a graphic on the diagram
    const std::string set = "setElementModifierValue(Lab.Low, k, $Code(=2))", add = "addComponent(z, Real, Lab.Low)";
    for (const std::string& call : {set, add}) {
      run({{"op", "omc"}, {"expr", call}});
      calls.push_back(call);
    }
    const json rect = {{"tool", "rect"}, {"x", 0}, {"y", 0}};
    run({{"op", "set_graphic"}, {"model", "Lab.Low"}, {"graphic", rect}, {"calls", calls}});
    calls.push_back({{"graphic", rect}});
    draw("less", [](json& g) { g.erase(1); });
    CHECK(omc.call("list(Lab.Low)").find("k = 2") != std::string::npos);
    want = but(but(by_hand, "k=1.50", "k=2"),
               "        Line(points={{-60.5,60},{-60.5,-55},{65,-55}}, color={28,108,200}),\n", "");
    want = but(want, "    Real   x,y;\n", "    Real   x,y;\n    Real z;\n");
    want = but(want, "\"%name\")})", "\"%name\")}), Diagram(graphics = {Rectangle(extent = {{0, 0}, {60, -35}})})");
    CHECK(saved() == as_file(want));

    // edits the page can't name: omc's text is written, with all of it
    run({{"op", "omc"}, {"expr", "setElementModifierValue(Lab.Low, k, $Code(=3))"}});
    draw("moved", [](json& g) { g[0]["x"] = 20; });
    const std::string all = saved();
    CHECK(all.find("k = 3") != std::string::npos);
    CHECK(all.find("extent = {{-60, 80}, {100, -80}}") != std::string::npos);

    // the file is gone meanwhile: the save says so and makes none; a yes writes it again, with the edit (#639)
    fs::remove(file);
    draw("moved", [](json& g) { g[0]["x"] = 15; });
    json save = {{"op", "save"}, {"model", "Lab.Low"}, {"calls", calls}};
    CHECK(op(omc, save)["msg"] == "articula.msg.file-removed");
    CHECK_FALSE(fs::exists(file));
    save["base"] = nullptr;
    run(save);
    CHECK(read_text(file).find("extent = {{-70, 80}, {90, -80}}") != std::string::npos);
  }
}

TEST_CASE("an arrangement is written in one go: places, wires and drawings, and no other byte", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const std::string by_hand =
      "within ;\n// by hand\npackage Lab\n  connector In = input Real;\n  connector Out = output Real;\n"
      "  block A\n    Out y = 1;\n  end A;\n  block B\n    In u;\n  end B;\n  model Rig\n"
      "    Lab.A a annotation(Placement(transformation(extent={{-60,-10},{-40,10}}))); // the source\n"
      "    Lab.B b annotation(Placement(transformation(extent={{40,-10},{60,10}})), Dialog(group=\"x\"));\n"
      "  equation\n    // the signal\n"
      "    connect(a.y, b.u) annotation(Line(points={{-39,0},{39,0}}, color={0,0,127}, thickness=0.5),\n"
      "      Text(string=\"signal\"));\n"
      "    annotation(Diagram(graphics={\n"
      "      Text(extent={{-10,2},{10,12}}, textString=\"u\"), // beside it\n"
      "      Line(points={{-30,0},{30,0}}, color={28,108,200})}));\n"
      "  end Rig;\nend Lab;\n";
  mo::Omc omc(in_tmp());
  const auto run = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto but = [](std::string from, const std::string& old, const std::string& now) {
    REQUIRE(from.find(old) != std::string::npos);
    return from.replace(from.find(old), old.size(), now);
  };
  const json diagram = {
      {"exprs",
       {"updateComponent(a, Lab.A, Lab.Rig, annotate=Placement(transformation(extent={{-60, 10}, {-40, 30}})))",
        "updateConnection(Lab.Rig, \"a.y\", \"b.u\", annotate=Line(points={{-39, 20}, {0, 20}, {0, 0}, {39, 0}}))"}},
      {"graphics",
       {{{"at", 0}, {"was", "Text(extent={{-10,2},{10,12}}, textString=\"u\")"}, {"points", {{-10, 22}, {10, 32}}}},
        {{"at", 1}, {"was", "Line(points={{-30,0},{30,0}}, color={28,108,200})"}, {"points", {{-30, 20}, {30, 20}}}}}}};
  for (const bool windows : {false, true}) {  // with a BOM and CRLF
    INFO(windows);
    const auto as_file = [&](const std::string& text) {
      return windows ? "\xEF\xBB\xBF" + std::regex_replace(text, std::regex("\n"), "\r\n") : text;
    };
    const fs::path file = ws / "Lab.mo";
    put(file, as_file(by_hand));
    run({{"op", "open"}, {"file", file.string()}});
    const std::string was = mo::parse_value(omc.call("list(Lab.Rig)")).atom;
    run({{"op", "set_diagram"}, {"model", "Lab.Rig"}, {"diagram", diagram}, {"calls", json::array()}});
    CHECK(read_text(file) == as_file(by_hand));  // nothing is written before a save
    const json calls = json::array({{{"diagram", diagram}}});
    run({{"op", "save"}, {"model", "Lab.Rig"}, {"calls", calls}});
    std::string want = but(by_hand, "{{-60,-10},{-40,10}}", "{{-60,10},{-40,30}}");
    want = but(want, "{{-39,0},{39,0}}", "{{-39, 20}, {0, 20}, {0, 0}, {39, 0}}");
    want = but(want, "{{-10,2},{10,12}}", "{{-10,22},{10,32}}");
    want = but(want, "{{-30,0},{30,0}}", "{{-30,20},{30,20}}");
    CHECK(read_text(file) == as_file(want));
    // one undo of it puts the class's text back, all at once
    const std::string now = mo::parse_value(omc.call("list(Lab.Rig)")).atom;
    json back = {{"op", "put_back"}, {"model", "Lab.Rig"}, {"was", was}, {"after", now}};
    back["parts"] = back["wires"] = json::array();
    run(back);
    CHECK(mo::parse_value(omc.call("list(Lab.Rig)")).atom == was);
  }
}

TEST_CASE("a text save over a file that changed since it was read is refused (#418)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const fs::path tank = ws / "Tank.mo";
  const std::string read = "model Tank\n  Real h = 1;\nend Tank;\n";
  const std::string typed = "model Tank\n  Real h = 2;\nend Tank;\n";
  const std::string elsewhere = "model Tank\n  Real h = 3;\nend Tank;\n";
  put(tank, read);
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", tank.string()}})["ok"] == true);
  const auto save = [&](const std::string& base) {
    return op(omc, {{"op", "save"}, {"model", "Tank"}, {"file", tank.string()}, {"content", typed}, {"base", base}});
  };

  put(tank, elsewhere);  // another view, or another program
  const json stale = save(read);
  INFO(stale.dump());
  CHECK(stale["ok"] == false);
  CHECK(stale["msg"] == "articula.msg.changed-on-disk");
  CHECK(read_text(tank) == elsewhere);
  CHECK(save(elsewhere)["ok"] == true);  // made from what is there
  CHECK(read_text(tank) == typed);
}

TEST_CASE("what a guest types while the window saves stays in the file", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const fs::path tank = fs::canonical(ws) / "Tank.mo";
  put(tank, "model Tank\n  parameter Real k = 1; // by hand\n  Real h = 1;\nend Tank;\n");
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", tank.string()}})["ok"] == true);
  const auto edit = [&](const std::string& value) {
    const std::string expr = "setElementModifierValue(Tank, k, $Code(=" + value + "))";
    REQUIRE(op(omc, {{"op", "omc"}, {"model", "Tank"}, {"from", tank.string()}, {"expr", expr}})["ok"] == true);
  };
  const auto save = [&](json more = json::object()) {
    more.update({{"op", "save"}, {"model", "Tank"}, {"file", tank.string()}, {"from", tank.string()}});
    return op(omc, more);
  };

  // the window's edit is on its way into the file when the guest's line goes there
  edit("2");
  {
    const Meanwhile guest(tank, [&] { CHECK(types(tank, "model Tank\n", "  Real first;\n")); });
    const json reply = save();
    INFO(reply.dump());
    CHECK(reply["ok"] == true);
  }
  std::string now = "model Tank\n  Real first;\n  parameter Real k = 2; // by hand\n  Real h = 1;\nend Tank;\n";
  CHECK(read_text(tank) == now);
  CHECK(omc.call("list(Tank)").find("first") != std::string::npos);

  // the same when the save goes into what the guest wrote before, and more comes
  edit("3");
  CHECK(types(tank, "model Tank\n", "  Real second;\n"));
  {
    const Meanwhile guest(tank, [&] { CHECK(types(tank, "model Tank\n", "  Real third;\n")); });
    CHECK(save()["ok"] == true);
  }
  now.insert(now.find("  Real first"), "  Real third;\n  Real second;\n");
  now.replace(now.find("k = 2"), 5, "k = 3");
  CHECK(read_text(tank) == now);

  // text typed in the window is never put over it: the person is asked
  {
    const Meanwhile guest(tank, [&] { CHECK(types(tank, "model Tank\n", "  Real fourth;\n")); });
    const json reply = save({{"content", "model Tank\nend Tank;\n"}, {"base", now}});
    INFO(reply.dump());
    CHECK(reply.value("msg", "") == "articula.msg.changed-on-disk");
  }
  now.insert(now.find("  Real third"), "  Real fourth;\n");
  CHECK(read_text(tank) == now);
  CHECK(no_leftovers(ws));
}

TEST_CASE("a class that is made, renamed, moved or deleted takes nothing back that a guest typed", "[articula]") {
  const Store store;
  fs::create_directories(store.base / "ws" / "Rigs");
  const fs::path ws = fs::canonical(store.base / "ws");
  put(ws / "package.mo", "package Lab\nend Lab;\n");
  put(ws / "package.order", "A\nB\nC\n");
  put(ws / "Rigs" / "package.mo", "within Lab;\npackage Rigs\nend Rigs;\n");
  const auto text = [](const std::string& name) { return "within Lab;\nmodel " + name + "\nend " + name + ";\n"; };
  for (const std::string name : {"A", "B", "C"}) put(ws / (name + ".mo"), text(name));
  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);

  // `other` does its step while `request` is in the middle of its own: what `other` says of it
  const auto beside = [&](const json& request, const fs::path& file, const std::function<bool()>& other) {
    std::future<bool> its;
    const Meanwhile then(file, [&] {
      its = std::async(std::launch::async, other);
      its.wait_for(std::chrono::milliseconds(300));  // done by then, unless it has to wait
    });
    const json reply = op(omc, request);
    INFO(reply.dump());
    CHECK(reply["ok"] == true);
    return its.get();
  };
  const std::string line = "  Real typed;\n";
  const auto has = [&](const fs::path& file) { return read_text(file).find(line) != std::string::npos; };

  // renamed, and moved: the guest's line goes with the class, or was never taken
  const bool a = beside({{"op", "rename_class"}, {"file", (ws / "A.mo").string()}, {"name", "A"}, {"newName", "Arm"}},
                        ws / "A.mo", [&] { return types(ws / "A.mo", "model A\n", line); });
  CHECK(has(ws / "Arm.mo") == a);
  CHECK_FALSE(fs::exists(ws / "A.mo"));
  const bool b = beside({{"op", "move_class"},
                         {"file", (ws / "B.mo").string()},
                         {"targetDir", (ws / "Rigs").string()},
                         {"within", "Lab.Rigs"}},
                        ws / "B.mo", [&] { return types(ws / "B.mo", "model B\n", line); });
  CHECK(has(ws / "Rigs" / "B.mo") == b);
  CHECK_FALSE(fs::exists(ws / "B.mo"));

  // deleted while the line is being written: it is in the trash, and the class isn't back
  std::promise<void> reading;
  std::future<void> its = std::async(std::launch::async, [&] {
    const mo::FileHold held(ws / "C.mo");
    std::string now = read_text(ws / "C.mo");
    reading.set_value();
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    put(ws / "C.mo", now.insert(now.find("end C"), line));
  });
  reading.get_future().wait();
  const json gone = op(omc, {{"op", "delete_class"}, {"file", (ws / "C.mo").string()}, {"name", "C"}});
  its.get();
  INFO(gone.dump());
  REQUIRE(gone["ok"] == true);
  CHECK_FALSE(fs::exists(ws / "C.mo"));
  REQUIRE(op(omc, {{"op", "trash_restore"}, {"entry", gone["result"]["id"]}})["ok"] == true);
  CHECK(has(ws / "C.mo"));

  // two make a class of one name, and two list one in package.order: neither is written over
  const json made = {{"op", "create_class"}, {"file", (ws / "D.mo").string()}, {"name", "D"}, {"within", "Lab"}};
  const bool d = beside(made, ws / "D.mo", [&] {
    const mo::FileHold held(ws / "D.mo");
    if (fs::exists(ws / "D.mo")) return false;
    put(ws / "D.mo", text("D") + line);
    return true;
  });
  CHECK(has(ws / "D.mo") == d);
  json next = made;
  next.update({{"file", (ws / "E.mo").string()}, {"name", "E"}});
  CHECK(beside(next, ws / "package.order", [&] { return types(ws / "package.order", "", "F\n"); }));
  const std::string order = "\n" + read_text(ws / "package.order");
  INFO(order);
  for (const std::string name : {"Arm", "C", "D", "E", "F"}) CHECK(order.find("\n" + name + "\n") != std::string::npos);
  CHECK(no_leftovers(ws));
}

TEST_CASE("what comes back from the trash isn't written over by a class that is being made (#661)", "[articula]") {
  const Store store;
  fs::create_directories(store.base / "ws");
  const fs::path ws = fs::canonical(store.base / "ws"), tank = ws / "Tank.mo";
  const std::string old = "model Tank\n  Real kept;\nend Tank;\n";
  put(tank, old);
  mo::Omc omc, other;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  const json gone = op(omc, {{"op", "delete_class"}, {"file", tank.string()}, {"name", "Tank"}});
  REQUIRE(gone["ok"] == true);
  // the first such request looks the libraries up, which takes a while: not between the two below
  REQUIRE(op(other, {{"op", "trash_restore"}, {"entry", "none"}})["ok"] == false);

  // New model has seen that there is no Tank.mo, and is about to write it when another person takes the old one back
  std::future<json> back;
  json made;
  {
    const Meanwhile then(tank, [&] {
      back = std::async(std::launch::async,
                        [&] { return op(other, {{"op", "trash_restore"}, {"entry", gone["result"]["id"]}}); });
      back.wait_for(std::chrono::seconds(2));  // done by then, unless it has to wait (a hold is left after 5 s)
    });
    made = op(omc, {{"op", "create_class"}, {"file", tank.string()}, {"name", "Tank"}});
  }
  REQUIRE(made["ok"] == true);
  const json restored = back.get();
  INFO(restored.dump());
  REQUIRE(restored["ok"] == true);
  CHECK(restored["result"]["path"] == "Tank (restored).mo");
  CHECK(read_text(ws / "Tank (restored).mo") == old);
  CHECK(read_text(tank) != old);
  CHECK(no_leftovers(ws));
  op(omc, {{"op", "close_workspace"}});
}

TEST_CASE("a file is held by one at a time, and a hold that stays behind is taken away", "[articula]") {
  const Store store;
  const fs::path file = store.base / "Tank.mo", mark = store.base / ".Tank.mo.writing";
  put(file, "model Tank\nend Tank;\n");
  {
    const mo::FileHold held(file);
    CHECK(fs::exists(mark));
    mo::write_file(file, "model Tank end Tank;\n");  // by the one who holds it
    CHECK(fs::exists(mark));
  }
  CHECK_FALSE(fs::exists(mark));
  CHECK_FALSE(mo::write_over(file, "model Tank\nend Tank;\n", "lost"));
  CHECK_FALSE(mo::write_over(file, std::nullopt, "lost"));
  CHECK(mo::write_over(file, "model Tank end Tank;\n", "model Tank\nend Tank;\n"));
  CHECK(mo::write_over(store.base / "New.mo", std::nullopt, "model New\nend New;\n"));
  CHECK_FALSE(mo::write_over(store.base / "Gone.mo", "was", "lost"));
  // a name that leaves no room for the hold's own
  const fs::path longest = store.base / (std::string(125, 'x') + "\u00e4\u00e4\u00e4" + std::string(120, 'x') + ".mo");
  mo::write_file(longest, "model Long end Long;\n");
  CHECK(read_text(longest) == "model Long end Long;\n");

  // of a program that crashed. The disk's clock is an hour behind, or the hold was just made: both wait the whole time,
  // as nobody can tell one from the other. Beside it, one that can't be taken away: that is said, and nothing waits on
  const fs::path stuck = store.base / "Stuck.mo";
  fs::create_directories(store.base / ".Stuck.mo.writing" / "in the way");
  std::future<std::string> said = std::async(std::launch::async, [&] {
    try {
      mo::write_file(stuck, "lost");
    } catch (const mo::Unwritten& e) {
      return std::string(e.what());
    }
    return std::string();
  });
  put(mark, "123-4");
  fs::last_write_time(mark, fs::file_time_type::clock::now() - std::chrono::hours(1));
  const auto start = std::chrono::steady_clock::now();
  mo::write_file(file, "model Tank end Tank;\n");
  CHECK(std::chrono::steady_clock::now() - start >= mo::FileHold::kLeft);
  CHECK_FALSE(fs::exists(mark));
  CHECK(said.get().starts_with("cannot write " + stuck.string()));
  CHECK_FALSE(fs::exists(stuck));
}

TEST_CASE("a hold is let go though its folder was away for a moment", "[articula]") {
  // a folder of this case's own: no_links_in is for the whole program
  const fs::path base = fs::canonical(fs::temp_directory_path()) / ("articula-hold-away-" + std::to_string(getpid()));
  const fs::path folder = base / "parts", file = folder / "Tank.mo", mark = folder / ".Tank.mo.writing";
  fs::remove_all(base);
  fs::create_directories(folder);
  put(file, "model Tank\nend Tank;\n");
  paperboat::files::no_links_in(base);  // as a shared server has its hub: the mark is reached from there
  std::optional<mo::FileHold> held(std::in_place, file);
  REQUIRE(fs::exists(mark));
  fs::rename(folder, base / "away");
  std::thread back([&] {
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    fs::rename(base / "away", folder);
  });
  held.reset();
  back.join();
  CHECK_FALSE(fs::exists(mark));
  fs::remove_all(base);
}
TEST_CASE("a results file goes to the trash and back while its writer's folder stays", "[articula]") {
  const Store store;
  fs::create_directories(store.base / "ws" / ".run.pbr.writing");
  const fs::path ws = fs::canonical(store.base / "ws"), folder = ws / ".run.pbr.writing";
  put(ws / "run.pbr", "a run");
  put(folder / "manifest.toml", "the next one");
  trash::Folder bin(ws, ws / ".trash", "Articula");
  const auto start = std::chrono::steady_clock::now();
  const json gone = bin.put("run.pbr");
  CHECK_FALSE(fs::exists(ws / "run.pbr"));
  CHECK(bin.restore(gone["id"])["path"] == "run.pbr");
  CHECK(mo::FileHold(ws / "run.pbr").stands());
  CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds(2));
  CHECK(read_text(folder / "manifest.toml") == "the next one");
}

TEST_CASE("a save that lost its hold in the middle changes nothing", "[articula]") {
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  // spelled as the folder is opened below, through a link or not: the rename writes it by that path
  const fs::path tank = ws / "Tank.mo", mark = tank.parent_path() / ".Tank.mo.writing";
  const std::string was = "model Tank\nend Tank;\n", typed = "model Tank\n  Real typed;\nend Tank;\n";
  put(tank, was);
  // it was so slow that a guest's line took its hold for a crashed one's
  const auto taken = [&] { put(mark, "456-7"), put(tank, typed); };
  {
    const mo::FileHold held(tank);
    CHECK(held.stands());
    taken();
    CHECK_FALSE(held.stands());
    CHECK_FALSE(mo::write_over(tank, typed, "lost"));
    CHECK_THROWS_WITH(mo::write_file(tank, "lost"), Catch::Matchers::ContainsSubstring("changed on disk"));
  }
  CHECK(read_text(tank) == typed);
  CHECK(read_text(mark) == "456-7");  // the guest's own hold stays
  fs::remove(mark);

  // the same in the middle of a rename
  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  put(tank, was);
  {
    const Meanwhile guest(tank, taken);
    const json reply = op(omc, {{"op", "rename_class"}, {"file", tank.string()}, {"name", "Tank"}, {"newName", "Tub"}});
    INFO(reply.dump());
    CHECK(reply.value("msg", "") == "articula.msg.changed-on-disk");
  }
  CHECK(read_text(tank) == typed);
  CHECK_FALSE(fs::exists(tank.parent_path() / "Tub.mo"));
  fs::remove(mark);
  CHECK(no_leftovers(ws));
}

TEST_CASE("a save that can't hold its file says why, at once", "[articula]") {
  const Store store;
  const fs::path ws = store.base / "ws";
  fs::create_directories(ws);
  const fs::path tank = fs::canonical(ws) / "Tank.mo";
  const std::string was = "model Tank\nend Tank;\n";
  put(tank, was);
  const auto why = [&]() -> std::string {
    const auto start = std::chrono::steady_clock::now();
    std::string said = "it holds the file";
    try {
      const mo::FileHold held(tank);
    } catch (const mo::Unwritten& e) {
      said = e.what();
    }
    CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds(1));
    return said;
  };
  {
    const FileLimit full(0);  // the file beside it is made, and has no room for its words
    CHECK(why().starts_with("cannot write " + tank.string() + ": "));
  }
  CHECK(no_leftovers(ws));
  // an administrator writes in any folder
  if (::geteuid() != 0) {
    const auto folder = fs::status(ws).permissions();
    fs::permissions(ws, fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                    fs::perm_options::remove);
    const std::string said = why();
    fs::permissions(ws, folder);
    CHECK(said == "cannot write " + tank.string() + ": its folder is read-only");
  }
  CHECK(why() == "it holds the file");
  CHECK(read_text(tank) == was);
}

TEST_CASE("the file of a hold is in no list", "[articula]") {
  const Store store;
  fs::create_directories(store.base / "ws" / "Lab");
  const fs::path ws = fs::canonical(store.base / "ws");
  const std::vector<fs::path> files = {ws / "Tank.mo", ws / "Lab" / "package.mo", ws / "Lab" / "package.order",
                                       ws / "Lab" / "Pump.mo", ws / "notes.md"};
  put(files[0], "model Tank\nend Tank;\n");
  put(files[1], "package Lab\nend Lab;\n");
  put(files[2], "Pump\n");
  put(files[3], "within Lab;\nmodel Pump\nend Pump;\n");
  put(files[4], "# Furuta Lab\n");
  mo::Omc omc;  // never started: these ops only read the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  const auto lists = [&] {
    json files_of_hub = op(omc, {{"op", "hub_files"}, {"root", ws.string()}});
    return json{op(omc, {{"op", "tree"}})["result"], files_of_hub["result"]};
  };
  // what a run asks the person to allow, by name and by content
  const auto code = [&] { return mo::allow::key(ws, mo::allow::contents(ws, {}), {}); };
  const json listed = lists();
  const std::string allowed = code();
  REQUIRE(listed.dump().find("Pump.mo") != std::string::npos);
  std::vector<std::unique_ptr<mo::FileHold>> held;
  for (const fs::path& file : files) held.push_back(std::make_unique<mo::FileHold>(file));
  CHECK_FALSE(no_leftovers(ws));
  CHECK(lists() == listed);
  CHECK(code() == allowed);
  // one with a program in it is no hold
  put(ws / ".notes.writing", "int main(void) { return 0; }\n");
  CHECK(code() != allowed);
}

TEST_CASE("Save as writes the Text view's text into the new file, out of the workspace too (#436)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ws = store.base / "ws", out = store.base / "elsewhere";
  fs::create_directories(ws);
  fs::create_directories(out);
  const std::string was = "model Tank\n  Real h = 1;\nend Tank;\n";
  const std::string typed = "model Tank\n  Real h = 2;\n  // typed\nend Tank;\n";
  put(ws / "Tank.mo", was);
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", (ws / "Tank.mo").string()}})["ok"] == true);
  const auto save = [&](const fs::path& file, bool save_as) {
    return op(omc,
              {{"op", "save"}, {"model", "Tank"}, {"file", file.string()}, {"content", typed}, {"save_as", save_as}});
  };

  // the Text view's own Save stays in the workspace; Save as has Save as's rules
  CHECK(save(out / "Tank.mo", false)["ok"] == false);
  CHECK_FALSE(fs::exists(out / "Tank.mo"));
  CHECK(save(out / "Tank.txt", true)["ok"] == false);
  CHECK_FALSE(fs::exists(out / "Tank.txt"));

  const json saved = save(out / "new" / "Tank.mo", true);
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(read_text(out / "new" / "Tank.mo") == typed);
  CHECK(read_text(ws / "Tank.mo") == was);
}
#endif
