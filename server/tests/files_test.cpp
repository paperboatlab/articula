// Class files: the tree, create, rename, duplicate and delete, read and save, and that every write stays in the workspace.
#include "support.hpp"

TEST_CASE("an import reads a data file whole, or says that it is too large", "[server]") {
  mo::Omc omc;  // never started: read_data only reads the disk
  const auto dir = fs::temp_directory_path() / "articula_read_data_test";
  fs::create_directories(dir);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const auto read = [&](const std::string& bytes) {
    std::ofstream(dir / "run.csv", std::ios::binary) << bytes;
    return op(omc, {{"id", 1}, {"op", "read_data"}, {"file", "run.csv"}});
  };
  std::string rows = "time,u\n";
  for (int i = 0; rows.size() < 200'000; ++i) rows += std::to_string(i) + ",0.12345\n";
  CHECK(read(rows)["result"]["text"] == rows);
  CHECK(read("").at("result") == json{{"text", ""}});
  const std::string most(16u << 20, '1');
  CHECK(read(most)["result"]["text"] == most);
  const json more = read(most + "1");
  CHECK(more["ok"] == false);
  CHECK(more["msg"] == "articula.msg.file-too-large");
  CHECK(more["error"] == "run.csv is too large: 16.1 MB, and an import reads at most 16 MB");
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("the text editor reads a .mo as UTF-8; a Latin-1 one shows, and never ends the server", "[server]") {
  mo::Omc omc;  // never started: read_file only reads the disk
  const auto dir = fs::temp_directory_path() / "articula_utf8_test";
  fs::create_directories(dir);
  const auto call = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  REQUIRE(call({{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);  // read_file reads the workspace
  const auto read = [&](const std::string& name, const std::string& bytes) {
    std::ofstream(dir / name, std::ios::binary) << bytes;
    const json in{{"id", 1}, {"op", "read_file"}, {"file", (dir / name).string()}};
    return json::parse(mo::handle(omc, in.dump()));
  };
  const std::string utf8 = "model U \"Temp\xC3\xA9rature \xE2\x80\x93 \xCE\xA9 \xF0\x9F\x98\x80\"\r\nend U;\r\n";
  const json u = read("U.mo", "\xEF\xBB\xBF" + utf8);  // a BOM, CRLF and an emoji: kept byte for byte
  REQUIRE(u["ok"] == true);
  CHECK(u["result"]["text"] == "\xEF\xBB\xBF" + utf8);
  // Latin-1: once a crash (dump() threw on the é), now its text as UTF-8
  const json l = read("L.mo",
                      "model L \"Temp\xE9rature \xB0"
                      "C\"\nend L;\n");
  REQUIRE(l["ok"] == true);
  CHECK(l["result"]["text"] ==
        "model L \"Temp\xC3\xA9rature \xC2\xB0"
        "C\"\nend L;\n");
  // a stray byte that isn't valid UTF-8 after a valid sequence: still Latin-1, never half of each
  CHECK(read("M.mo", "\xC3\xA9\xFF")["result"]["text"] == "\xC3\x83\xC2\xA9\xC3\xBF");
  call({{"op", "close_workspace"}});
  fs::remove_all(dir);
}

// The Text view reads its file on a connection of its own while omc works on a big model: the disk answers, not omc.
TEST_CASE("read_file answers while omc is busy", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-busy-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo";
  std::ofstream(file) << "model Slow\n  Real x[400];\nequation\n  for i in 1:400 loop\n"
                         "    der(x[i]) = sum(i * j * x[j] for j in 1:400);\n  end for;\nend Slow;\n";
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  using clock = std::chrono::steady_clock;
  const auto began = clock::now();
  clock::time_point done;
  std::jthread work([&] {
    op(omc, {{"op", "instantiate_model"}, {"model", "Slow"}});
    done = clock::now();
  });
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  const json read = op(omc, {{"op", "read_file"}, {"file", file.string()}});
  const auto answered = clock::now();
  work.join();
  CHECK(read["result"]["text"].get<std::string>().starts_with("model Slow"));
  CHECK((answered - began) * 2 < done - began);
  fs::remove_all(dir);
}

// A save asked for while omc reads a big model again is worked out before that read, and written beside it (#597).
TEST_CASE("a save worked out ahead is written while omc is busy, and omc takes it for its own", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-ahead-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Tank.mo", slow = dir / "Slow.mo";
  std::ofstream(file) << "model Tank\n  parameter Real k = 1;\n  Real x;\nequation\n  der(x) = k;\nend Tank;\n";
  std::ofstream(slow) << "model Slow\n  Real x[400];\nequation\n  for i in 1:400 loop\n"
                         "    der(x[i]) = sum(i * j * x[j] for j in 1:400);\n  end for;\nend Slow;\n";
  const auto text = [&] {
    std::ifstream in(file, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(in), {});
  };
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", slow.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json of{{"model", "Tank"}, {"from", file.string()}};
  const auto asked = [&](const std::string& name, const json& more = json::object()) {
    json in = of;
    in.update(more);
    in["op"] = name;
    return op(omc, in);
  };
  const auto set_k = [&](int k) {
    const std::string expr = "setElementModifierValue(Tank, k, $Code(=" + std::to_string(k) + "))";
    REQUIRE(asked("omc", {{"expr", expr}})["result"] == "true");
  };
  const auto prepare = [&] { return asked("prepare_save")["result"].value("token", ""); };

  set_k(2);
  const std::string before = text();
  const std::string token = prepare();
  REQUIRE(!token.empty());
  CHECK(text() == before);  // worked out, not written

  using clock = std::chrono::steady_clock;
  const auto began = clock::now();
  clock::time_point done;
  std::jthread work([&] {
    op(omc, {{"op", "instantiate_model"}, {"model", "Slow"}});
    done = clock::now();
  });
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  const json wrote = op(omc, {{"op", "save_prepared"}, {"token", token}});
  const auto answered = clock::now();
  work.join();
  REQUIRE(wrote["ok"] == true);
  CHECK((answered - began) * 2 < done - began);
  CHECK(wrote["result"]["was"] != wrote["result"]["now"]);  // both texts are kept, as of any save
  CHECK(text().find("k = 2") != std::string::npos);
  REQUIRE(op(omc, {{"op", "saved_prepared"}, {"token", token}})["ok"] == true);
  CHECK(asked("catch_up")["result"]["state"] == "same");  // no change from outside, to omc
  CHECK(omc.edits(file).made.empty());

  // what was changed after it was worked out stays unsaved
  set_k(3);
  const std::string third = prepare();
  set_k(4);
  REQUIRE(op(omc, {{"op", "save_prepared"}, {"token", third}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "saved_prepared"}, {"token", third}})["ok"] == true);
  CHECK(text().find("k = 3") != std::string::npos);
  CHECK(omc.edits(file).made.size() == 1);
  REQUIRE(asked("save")["ok"] == true);
  CHECK(text().find("k = 4") != std::string::npos);

  // never over what was written meanwhile
  set_k(5);
  const std::string late = prepare();
  std::ofstream(file, std::ios::app) << "// by another program\n";
  const std::string theirs = text();
  CHECK(op(omc, {{"op", "save_prepared"}, {"token", late}})["msg"] == "articula.msg.changed-on-disk");
  CHECK(text() == theirs);
  CHECK(prepare().empty());  // only the save itself can say what goes over it
  // switching or closing the workspace clears any prepared tokens
  op(omc, {{"op", "close_workspace"}});
  CHECK(op(omc, {{"op", "save_prepared"}, {"token", token}})["msg"] == "articula.msg.changed-on-disk");
  fs::remove_all(dir);
}

TEST_CASE("the other pages hear which files came, went or got another name, and no more (#639)", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-files-news";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Amp.mo") << "model Amp\nend Amp;\n";
  mo::Omc omc;  // never started: these only touch the disk
  std::vector<json> told;
  const mo::Session ada{{}, {}, {"a1", "Ada", 2}, [&](const std::string& text) { told.push_back(json::parse(text)); }};
  const auto at = [&](const char* rel) { return (dir / rel).string(); };
  // what the others hear of `request`: null when nothing
  const auto news = [&](const json& request, bool ok = true) {
    told.clear();
    const json reply = op(omc, request, ada);
    INFO(reply.dump());
    CHECK(reply["ok"] == ok);
    REQUIRE(told.size() <= 1);
    return told.empty() ? json() : told[0];
  };
  const auto gone = [](const json& files) { return json{{"op", "files"}, {"by", "Ada"}, {"gone", files}}; };
  const json came = gone(json::array());
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);

  CHECK(news({{"op", "tree"}}).is_null());
  CHECK(news({{"op", "create_class"}, {"name", "Fresh"}, {"file", at("Fresh.mo")}}) == came);
  CHECK(news({{"op", "create_class"}, {"name", "Fresh"}, {"file", at("Fresh.mo")}}, false).is_null());
  CHECK(news({{"op", "new_package"}, {"parent", dir.string()}, {"name", "More"}}) == came);
  CHECK(news({{"op", "duplicate_class"}, {"file", at("Amp.mo")}, {"name", "Amp"}, {"newName", "Amp2"}}) == came);
  CHECK(news({{"op", "rename_class"}, {"file", at("Amp.mo")}, {"name", "Amp"}, {"newName", "Gain"}}) ==
        gone({{{"file", at("Amp.mo")}, {"to", at("Gain.mo")}}}));
  CHECK(
      news({{"op", "move_class"}, {"file", at("Gain.mo")}, {"targetDir", (dir / "Pkg").string()}, {"within", "Pkg"}}) ==
      gone({{{"file", at("Gain.mo")}, {"to", at("Pkg/Gain.mo")}}}));
  CHECK(news({{"op", "delete_class"}, {"file", at("Fresh.mo")}, {"name", "Fresh"}}) ==
        gone({{{"file", at("Fresh.mo")}}}));
  const std::string entry = op(omc, {{"op", "trash_list"}})["result"]["list"][0]["id"];
  CHECK(news({{"op", "trash_restore"}, {"entry", entry}}) == came);
  CHECK(news({{"op", "delete_package"}, {"dir", (dir / "Pkg").string()}}) ==
        gone({{{"file", (dir / "Pkg").string()}}}));
  CHECK(news({{"op", "trash_empty"}}) == came);

  // a class that somebody removed isn't made anew by a page that still lists it (New model alone makes one)
  const json reply = op(omc, {{"op", "open"}, {"file", at("Amp.mo")}}, ada);
  CHECK(reply["ok"] == false);
  CHECK(reply["reason"] == "missing");
  CHECK_FALSE(fs::exists(dir / "Amp.mo"));
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("tree lists the workspace's classes and packages", "[articula]") {
#ifndef _WIN32
  const Store store;
#endif
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-workspace";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg" / "Sub");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "A.mo") << "model A\nend A;\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.mo") << "package Sub\nend Sub;\n";
  std::ofstream(dir / "Pkg" / "Sub" / "B.mo") << "model B\nend B;\n";
  std::ofstream(dir / "Pkg" / "Port.mo") << "within Pkg;\nconnector Port\n  Real p;\nend Port;\n";
  std::ofstream(dir / "Pkg" / "F.mo")
      << "within Pkg;\nfunction F\n  input Real u;\n  output Real y;\nalgorithm\n  y := u;\nend F;\n";
  std::ofstream(dir / "Quick.mo") << "type Quick = enumeration(off, on);\n";
  std::ofstream(dir / "notes.txt") << "not Modelica\n";

  mo::Omc omc;  // never started: the tree reads the disk
  CHECK(op(omc, {{"op", "tree"}})["error"] == "no folder open");
  // a package's folder opens the folder holding its top package
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", (dir / "Pkg" / "Sub").string()}})["result"]["root"] == dir.string());
  const json nested = op(omc, {{"op", "tree"}});
  REQUIRE(nested["ok"] == true);
  INFO(nested.dump());
  CHECK(nested["result"]["root"] == dir.string());
  std::vector<std::string> seen;
  for (const auto& entry : nested["result"]["entries"])
    seen.push_back(entry["kind"].get<std::string>() + ":" + entry["name"].get<std::string>() + ":" +
                   std::to_string(entry["depth"].get<int>()));
  CHECK(seen == std::vector<std::string>{"package:Pkg:0", "class:A:1", "class:F:1", "class:Port:1", "package:Sub:1",
                                         "class:B:2", "class:Quick:0"});
  CHECK(nested["result"]["others"].size() == 1);  // notes.txt: below the classes, in `others`
  CHECK(nested["result"]["others"][0]["name"] == "notes.txt");
  for (const auto& entry : nested["result"]["entries"]) {
    if (entry["name"] == "A") CHECK(entry["classKind"] == "model");
    if (entry["name"] == "Port") CHECK(entry["classKind"] == "connector");
    if (entry["name"] == "F") CHECK(entry["classKind"] == "function");
    if (entry["name"] == "Quick") CHECK(entry["classKind"] == "type");
  }

  fs::remove_all(dir);
}

TEST_CASE("tree lists a deep library whole, and marks a package the walk stops in", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-tree-deep";
  fs::remove_all(dir);
  fs::path at = dir;
  for (int i = 0; i < 70; ++i) {  // once cut at 7 levels; now 64 (a guard against link loops)
    at /= "P" + std::to_string(i);
    fs::create_directories(at);
    std::ofstream(at / "package.mo") << "package P" << i << "\nend P" << i << ";\n";
  }
  std::ofstream(at / "Leaf.mo") << "model Leaf\nend Leaf;\n";

  mo::Omc omc;  // never started: the tree reads the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json tree = op(omc, {{"op", "tree"}});
  REQUIRE(tree["ok"] == true);
  const json& entries = tree["result"]["entries"];
  REQUIRE(entries.size() == 65);  // P0 at depth 0 down to P64 at depth 64
  CHECK(entries[12]["name"] == "P12");
  CHECK(!entries[12].contains("cut"));
  CHECK(entries[64]["name"] == "P64");
  CHECK(entries[64]["cut"] == true);  // its packages are not listed: the open row says so
  CHECK(!tree["result"].contains("cut"));
  fs::remove_all(dir);
}

TEST_CASE("tree lists the other folders and files below the classes of theirs, hidden ones left out (#448)",
          "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-tree-others";
  fs::remove_all(dir);
  // a hub's own folder, and the one an earlier Malachite left: both hidden, by their leading dot
  for (const fs::path& d : {dir / "Pkg" / "Resources", dir / "node_modules", dir / "design", dir / "pedal" / "Lib",
                            dir / ".paperboat", dir / ".malachite", dir / "build", dir / "notes" / ".hidden"})
    fs::create_directories(d);
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "A\n";
  std::ofstream(dir / "Pkg" / "A.mo") << "model A\nend A;\n";
  std::ofstream(dir / "Pkg" / "Resources" / "pic.png") << "x";
  std::ofstream(dir / "Pkg" / "README.md") << "# Pkg\n";
  std::ofstream(dir / "Pkg" / ".A.mo.tmp") << "x\n";
  std::ofstream(dir / "Quick.mo") << "model Quick\nend Quick;\n";
  std::ofstream(dir / "design" / "lqr.jl") << "K = 1\n";
  std::ofstream(dir / "design" / "step.png") << "x";
  std::ofstream(dir / "pedal" / "ToneFilter.mo") << "model ToneFilter\nend ToneFilter;\n";
  std::ofstream(dir / "pedal" / "Lib" / "package.mo") << "package Lib\nend Lib;\n";
  std::ofstream(dir / "notes" / "intro.md") << "# Intro\n";
  std::ofstream(dir / "notes" / ".hidden" / "x.md") << "x\n";
  std::ofstream(dir / ".paperboat" / "hub.toml") << "x\n";
  std::ofstream(dir / ".malachite" / "hub.toml") << "x\n";
  std::ofstream(dir / "build" / "out.txt") << "x\n";
  std::ofstream(dir / "rig.psf") << "x\n";
  std::ofstream(dir / ".env") << "x\n";
  std::ofstream(dir / "node_modules" / "x.js") << "x\n";
  std::ofstream(dir / "rig.psf.tmp") << "x\n";  // a write in progress

  mo::Omc omc;  // never started: the tree reads the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json tree = op(omc, {{"op", "tree"}});
  REQUIRE(tree["ok"] == true);
  INFO(tree.dump());
  std::vector<std::string> classes, others;
  for (const auto& e : tree["result"]["entries"]) classes.push_back(e["name"].get<std::string>());
  for (const auto& e : tree["result"]["others"]) {
    others.push_back(e["kind"].get<std::string>() + ":" + e["name"].get<std::string>() + ":" +
                     std::to_string(e["depth"].get<int>()) + ":" + std::to_string(e["at"].get<int>()));
    CHECK(fs::path(e["path"].get<std::string>()).is_absolute());
  }
  CHECK(classes == std::vector<std::string>{"Pkg", "A", "Quick"});
  // a plain folder whole (a .mo and a package in it too), folders before files, each by name; the package's own come
  // before Quick (the entry 2), the top folder's after it
  CHECK(others == std::vector<std::string>{"folder:Resources:1:2", "file:pic.png:2:2", "file:README.md:1:2",
                                           "folder:build:0:3", "file:out.txt:1:3", "folder:design:0:3",
                                           "file:lqr.jl:1:3", "file:step.png:1:3", "folder:notes:0:3",
                                           "file:intro.md:1:3", "folder:pedal:0:3", "folder:Lib:1:3",
                                           "file:package.mo:2:3", "file:ToneFilter.mo:1:3", "file:rig.psf:0:3"});
  fs::remove_all(dir);
}

TEST_CASE("tree follows a package's package.order, unlisted classes after it by name", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-tree-order";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg" / "Sub");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "Tank\n Sub \r\nRoute\n";
  for (const char* name : {"Route", "Tank", "Alpha", "Zeta"})
    std::ofstream(dir / "Pkg" / (std::string(name) + ".mo")) << "model " << name << "\nend " << name << ";\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.mo") << "package Sub\nend Sub;\n";

  mo::Omc omc;  // never started: the tree reads the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json tree = op(omc, {{"op", "tree"}});
  REQUIRE(tree["ok"] == true);
  std::vector<std::string> names;
  for (const auto& entry : tree["result"]["entries"]) names.push_back(entry["name"].get<std::string>());
  CHECK(names == std::vector<std::string>{"Pkg", "Tank", "Sub", "Route", "Alpha", "Zeta"});
  fs::remove_all(dir);
}

TEST_CASE("create_class writes a class and keeps package.order in step", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-new-class";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "A\n";
  std::ofstream(dir / "Pkg" / "A.mo") << "within Pkg;\nmodel A\nend A;\n";

  mo::Omc omc;  // never started: create_class writes files
  // only into the workspace: none open, nothing is written
  op(omc, {{"op", "close_workspace"}});
  CHECK(
      op(omc, {{"op", "create_class"}, {"file", (dir / "N.mo").string()}, {"name", "N"}, {"kind", "model"}})["error"] ==
      "open a folder first: that goes into the workspace");
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json made = op(omc, {{"op", "create_class"},
                             {"file", (dir / "Pkg" / "B.mo").string()},
                             {"name", "B"},
                             {"kind", "block"},
                             {"within", "Pkg"},
                             {"base", "Modelica.Blocks.Icons.Block"}});
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["model"] == "Pkg.B");
  const std::string text = read_text(dir / "Pkg" / "B.mo");
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("within Pkg;"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("block B"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("extends Modelica.Blocks.Icons.Block;"));
  CHECK(read_text(dir / "Pkg" / "package.order") == "A\nB\n");

  // Extend… on a library class (gap 08): the class's comment, the extends alone, a quote in the comment dropped
  const json ext = op(omc, {{"op", "create_class"},
                            {"file", (dir / "MyRevolute.mo").string()},
                            {"name", "MyRevolute"},
                            {"kind", "model"},
                            {"base", "Modelica.Mechanics.MultiBody.Joints.Revolute"},
                            {"comment", "Revolute \"joint\", extended"},
                            {"bare", true}});
  REQUIRE(ext["ok"] == true);
  CHECK(read_text(dir / "MyRevolute.mo") ==
        "model MyRevolute\n  \"Revolute joint, extended\"\n  extends "
        "Modelica.Mechanics.MultiBody.Joints.Revolute;\nend MyRevolute;\n");

  // A name that is taken, a bad name, and a bad kind are refused without touching the disk.
  CHECK(op(omc, {{"op", "create_class"},
                 {"file", (dir / "Pkg" / "A.mo").string()},
                 {"name", "A"},
                 {"kind", "model"},
                 {"within", "Pkg"}})["ok"] == false);
  CHECK(op(omc, {{"op", "create_class"},
                 {"file", (dir / "Pkg" / "1B.mo").string()},
                 {"name", "1B"},
                 {"kind", "model"}})["ok"] == false);
  CHECK(op(omc, {{"op", "create_class"},
                 {"file", (dir / "Pkg" / "C.mo").string()},
                 {"name", "C"},
                 {"kind", "package"}})["ok"] == false);

  // A quick class at the root has no within and no package.order.
  const json quick =
      op(omc, {{"op", "create_class"}, {"file", (dir / "Q.mo").string()}, {"name", "Q"}, {"kind", "function"}});
  REQUIRE(quick["ok"] == true);
  CHECK(quick["result"]["model"] == "Q");
  CHECK_THAT(read_text(dir / "Q.mo"), Catch::Matchers::StartsWith("function Q"));
  CHECK_FALSE(fs::exists(dir / "package.order"));

  // out of the workspace: `..`, another place, a symlinked folder leading out of it, a symlink itself
  const fs::path out = fs::temp_directory_path() / "paperboat-squero-new-class-out";
  fs::remove_all(out);
  fs::create_directories(out);
  fs::create_directory_symlink(out, dir / "Away");
  fs::create_symlink(out / "Target.mo", dir / "Link.mo");
  const auto outside = [&](const fs::path& file, const std::string& name) {
    const json r = op(omc, {{"op", "create_class"}, {"file", file.string()}, {"name", name}, {"kind", "model"}});
    return r["ok"] == false && r["error"].get<std::string>().find("is outside the workspace") != std::string::npos;
  };
  CHECK(outside(dir / ".." / "paperboat-squero-new-class-out" / "Up.mo", "Up"));
  CHECK(outside(out / "Elsewhere.mo", "Elsewhere"));
  CHECK(outside(dir / "Away" / "Through.mo", "Through"));
  CHECK(outside(dir / "Link.mo", "Link"));
  CHECK(fs::is_empty(out));
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(dir);
  fs::remove_all(out);
}

TEST_CASE("rename_class renames the file and the class and keeps its package.order place", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-rename";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "A\nB\nC\n";
  std::ofstream(dir / "Pkg" / "B.mo") << "within Pkg;\nmodel B\n  Real x;\nend B;\n";
  std::ofstream(dir / "Pkg" / "C.mo") << "within Pkg;\nmodel C\nend C;\n";

  mo::Omc omc;  // never started: rename_class writes files
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);  // it renames in the workspace
  const json made = op(omc, {{"op", "rename_class"},
                             {"file", (dir / "Pkg" / "B.mo").string()},
                             {"name", "B"},
                             {"newName", "Bee"},
                             {"within", "Pkg"}});
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["model"] == "Pkg.Bee");
  CHECK_FALSE(fs::exists(dir / "Pkg" / "B.mo"));
  CHECK(read_text(dir / "Pkg" / "Bee.mo") == "within Pkg;\nmodel Bee\n  Real x;\nend Bee;\n");
  CHECK(read_text(dir / "Pkg" / "package.order") == "A\nBee\nC\n");

  // A taken name is refused without touching the disk.
  CHECK(op(omc, {{"op", "rename_class"},
                 {"file", (dir / "Pkg" / "Bee.mo").string()},
                 {"name", "Bee"},
                 {"newName", "C"},
                 {"within", "Pkg"}})["ok"] == false);
  CHECK(fs::exists(dir / "Pkg" / "Bee.mo"));
  fs::remove_all(dir);
}

TEST_CASE("moving a class rewrites its within line, however long the file goes without a `;`", "[articula][within]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-move-within";
  fs::remove_all(dir);
  fs::create_directories(dir / "Sub");
  mo::Omc omc;  // never started: a move only touches the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const std::string endless = "within " + std::string(1 << 22, 'x') + "\n";
  const std::vector<std::pair<std::string, std::string>> cases = {
      {"  within Pkg;\n\n\nmodel A\nend A;\n", "within Sub;\n\nmodel A\nend A;\n"},
      {"within;\nmodel A\nend A;\n", "within Sub;\n\nmodel A\nend A;\n"},
      {"withinness;\n", "within Sub;\n\nwithinness;\n"},
      {endless, "within Sub;\n\n" + endless}};
  for (const auto& [text, moved] : cases) {
    std::ofstream(dir / "A.mo", std::ios::binary) << text;
    const json r = op(omc, {{"op", "move_class"},
                            {"file", (dir / "A.mo").string()},
                            {"targetDir", (dir / "Sub").string()},
                            {"within", "Sub"}});
    REQUIRE(r["ok"] == true);
    CHECK((read_text(dir / "Sub" / "A.mo") == moved));
    fs::remove(dir / "Sub" / "A.mo");
  }
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("Duplicate of a class in a file with two copies that class alone (#421)", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-duplicate-one-of-two";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const std::string two =
      "// the file's words\nwithin;\nmodel Tank\n  Real x;\nend Tank; // the tank's\n\n// over the pipe\n"
      "model Pipe\n  Real q;\nend Pipe;\n";
  std::ofstream(dir / "Two.mo") << two;

  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const auto duplicate = [&](const std::string& name, const std::string& copy) {
    const json r =
        op(omc, {{"op", "duplicate_class"}, {"file", (dir / "Two.mo").string()}, {"name", name}, {"newName", copy}});
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
    return read_text(dir / (copy + ".mo"));
  };
  CHECK(duplicate("Tank", "Vessel") == "// the file's words\nwithin;\nmodel Vessel\n  Real x;\nend Vessel;\n");
  CHECK(duplicate("Pipe", "Hose") ==
        "// the file's words\nwithin;\n// over the pipe\nmodel Hose\n  Real q;\nend Hose;\n");
  CHECK(read_text(dir / "Two.mo") == two);
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("packages and class files can be created, duplicated and deleted", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-package-ops";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "A\n";
  std::ofstream(dir / "Pkg" / "A.mo") << "within Pkg;\nmodel A\n  Real x;\nend A;\n";

  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);  // they work in the workspace
  const json pkg = op(omc, {{"op", "new_package"}, {"parent", dir.string()}, {"name", "Sub"}, {"within", "Pkg"}});
  INFO(pkg.dump());
  REQUIRE(pkg["ok"] == true);
  CHECK(fs::exists(dir / "Sub" / "package.mo"));
  CHECK(fs::exists(dir / "Sub" / "package.order"));

  const json dup = op(omc, {{"op", "duplicate_class"},
                            {"file", (dir / "Pkg" / "A.mo").string()},
                            {"name", "A"},
                            {"newName", "B"},
                            {"within", "Pkg"}});
  INFO(dup.dump());
  REQUIRE(dup["ok"] == true);
  CHECK(dup["result"]["model"] == "Pkg.B");
  const std::string text = read_text(dir / "Pkg" / "B.mo");
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("model B"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("end B;"));
  CHECK(read_text(dir / "Pkg" / "package.order") == "A\nB\n");

  // Read the file's own text, then move it to another package and rewrite its within.
  const json read = op(omc, {{"op", "read_file"}, {"file", (dir / "Pkg" / "A.mo").string()}});
  REQUIRE(read["ok"] == true);
  CHECK_THAT(read["result"]["text"].get<std::string>(), Catch::Matchers::ContainsSubstring("model A"));
  const json moved = op(omc, {{"op", "move_class"},
                              {"file", (dir / "Pkg" / "A.mo").string()},
                              {"targetDir", (dir / "Sub").string()},
                              {"within", "Pkg.Sub"}});
  INFO(moved.dump());
  REQUIRE(moved["ok"] == true);
  CHECK(moved["result"]["model"] == "Pkg.Sub.A");
  CHECK_FALSE(fs::exists(dir / "Pkg" / "A.mo"));
  CHECK_THAT(read_text(dir / "Sub" / "A.mo"), Catch::Matchers::ContainsSubstring("within Pkg.Sub;"));
  CHECK(read_text(dir / "Sub" / "package.order") == "A\n");
  CHECK(read_text(dir / "Pkg" / "package.order") == "B\n");

  CHECK(op(omc, {{"op", "delete_class"}, {"file", (dir / "Pkg" / "B.mo").string()}, {"name", "B"}})["ok"] == true);
  CHECK_FALSE(fs::exists(dir / "Pkg" / "B.mo"));
  CHECK(read_text(dir / "Pkg" / "package.order") == "");

  // A package goes with everything under it, but never the workspace root or a folder outside it.
  CHECK(op(omc, {{"op", "delete_package"}, {"dir", dir.string()}, {"root", dir.string()}})["ok"] == false);
  const json removed_pkg = op(omc, {{"op", "delete_package"}, {"dir", (dir / "Sub").string()}, {"root", dir.string()}});
  INFO(removed_pkg.dump());
  REQUIRE(removed_pkg["ok"] == true);
  CHECK_FALSE(fs::exists(dir / "Sub"));
  CHECK(fs::exists(dir / "Pkg" / "B.mo") == false);

  fs::remove_all(dir);
}
#ifndef _WIN32

TEST_CASE(
    "read_file reads the workspace and the libraries; save writes the workspace, Save as a user's .mo (articula#141)",
    "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;  // PAPERBOAT_HOME: Paperboat's own folder, never written by a save
  add_msl();          // its own user scope
  const fs::path dir = store.home.parent_path() / "ws", out = store.home.parent_path() / "away";
  fs::create_directories(dir);
  fs::create_directories(out);
  std::ofstream(dir / "Tank.mo") << "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n";
  std::ofstream(out / "Secret.mo") << "model Secret\nend Secret;\n";
  fs::create_directory_symlink(out, dir / "Away");
  fs::create_symlink(out / "Secret.mo", dir / "Link.mo");
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", (dir / "Tank.mo").string()}})["ok"] == true);
  const auto refused = [&](const json& request) {
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    return r["ok"] == false;
  };

  // read_file: the workspace, and an installed library's file (the MSL's), read-only
  CHECK(op(omc, {{"op", "read_file"}, {"file", (dir / "Tank.mo").string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "omc"}, {"expr", "loadModel(Modelica)"}})["ok"] == true);
  const std::string nonlinear =
      op(omc, {{"op", "omc"}, {"expr", "getSourceFile(Modelica.Blocks.Nonlinear)"}})["result"].get<std::string>();
  const std::string msl = nonlinear.substr(1, nonlinear.size() - 2);  // omc's string, quoted
  INFO(msl);
  // installed for you, in every workspace (the owner, 2026-12-06): the runtime's user volume, as the host has it
  // whichever version omc has: the index's package since #294 (4.0.0+maint.om), not a fixed one
  const std::string version = op(omc, {{"op", "omc"}, {"expr", "getVersion(Modelica)"}})["result"].get<std::string>();
  REQUIRE(version.size() > 2);
  CHECK_THAT(msl, Catch::Matchers::ContainsSubstring("/user/.openmodelica/libraries/Modelica " +
                                                     version.substr(1, version.size() - 2)));
  CHECK(fs::is_regular_file(msl));
  const json lib = op(omc, {{"op", "read_file"}, {"file", msl}});
  CHECK_THAT(lib["result"]["text"].get<std::string>(), Catch::Matchers::ContainsSubstring("Limiter"));
  // never anything else on the host: `..`, an absolute path elsewhere, a symlinked folder out, a symlink out
  CHECK(refused({{"op", "read_file"}, {"file", (dir / ".." / "away" / "Secret.mo").string()}}));
  CHECK(refused({{"op", "read_file"}, {"file", (out / "Secret.mo").string()}}));
  CHECK(refused({{"op", "read_file"}, {"file", (dir / "Away" / "Secret.mo").string()}}));
  CHECK(refused({{"op", "read_file"}, {"file", (dir / "Link.mo").string()}}));

  // a content save stays in the workspace: not out by `..`, elsewhere, a symlinked folder or a symlink, not the MSL
  const std::string secret = read_text(out / "Secret.mo"), library = read_text(msl);
  for (const fs::path& f : {dir / ".." / "away" / "Secret.mo", out / "Secret.mo", dir / "Away" / "Secret.mo",
                            dir / "Link.mo", fs::path(msl)})
    CHECK(refused({{"op", "save"}, {"model", "Tank"}, {"file", f.string()}, {"content", "model Secret end Secret;"}}));
  CHECK(read_text(out / "Secret.mo") == secret);
  CHECK(read_text(msl) == library);
  // Save as out of the workspace: not a file that isn't .mo, not a symlink, not in the MSL, not in Paperboat's folder
  fs::create_symlink(out / "Secret.mo", out / "Pointer.mo");
  CHECK(refused({{"op", "save"}, {"model", "Tank"}, {"file", (out / "Tank.txt").string()}}));
  CHECK(refused({{"op", "save"}, {"model", "Tank"}, {"file", (out / "Pointer.mo").string()}}));
  CHECK(refused({{"op", "save"}, {"model", "Tank"}, {"file", (fs::path(msl).parent_path() / "Tank.mo").string()}}));
  CHECK(refused({{"op", "save"}, {"model", "Tank"}, {"file", (store.home / "Tank.mo").string()}}));
  CHECK(read_text(out / "Secret.mo") == secret);
  CHECK_FALSE(fs::exists(out / "Tank.txt"));
  CHECK_FALSE(fs::exists(store.home / "Tank.mo"));
  // a user's .mo elsewhere (the system's Save dialog's): written, and opening it moves the workspace there
  REQUIRE(op(omc, {{"op", "save"}, {"model", "Tank"}, {"file", (out / "Tank.mo").string()}})["ok"] == true);
  CHECK_THAT(read_text(out / "Tank.mo"), Catch::Matchers::ContainsSubstring("der(h) = -h"));
  CHECK(op(omc, {{"op", "open"}, {"file", (out / "Tank.mo").string()}})["result"]["workspace"]["root"] == out.string());
  CHECK(op(omc, {{"op", "read_file"}, {"file", (out / "Secret.mo").string()}})["ok"] == true);  // now the workspace's
  CHECK(refused({{"op", "read_file"}, {"file", (dir / "Tank.mo").string()}}));                  // and the old one isn't
}
#endif

TEST_CASE("every op that writes, moves or deletes a file stays in the workspace (item 76)", "[articula]") {
  const fs::path base = fs::temp_directory_path() / "paperboat-squero-confine";
  fs::remove_all(base);
  const fs::path ws = base / "ws", out = base / "out";
  fs::create_directories(ws / "Pkg");
  fs::create_directories(ws / "Lib");
  fs::create_directories(out / "OutPkg");
  std::ofstream(ws / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(ws / "Pkg" / "A.mo") << "within Pkg;\nmodel A\nend A;\n";
  std::ofstream(ws / "Lib" / "package.mo") << "package Lib\nend Lib;\n";
  std::ofstream(ws / "Lib" / "L.mo") << "within Lib;\nmodel L\nend L;\n";
  std::ofstream(out / "order.txt") << "untouched\n";
  fs::create_symlink(out / "order.txt", ws / "Lib" / "package.order");  // a package.order that leads out
  std::ofstream(out / "Out.mo") << "model Out\nend Out;\n";
  std::ofstream(out / "OutPkg" / "package.mo") << "package OutPkg\nend OutPkg;\n";

  mo::Omc omc;  // never started: these ops only touch the disk
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ws.string()}})["ok"] == true);
  const auto refused = [&](const json& in) {
    const json r = op(omc, in);
    INFO(r.dump());
    return r["ok"] == false;
  };
  const std::string o = (out / "Out.mo").string();
  // create_class: through a symlinked package.order (nothing written), and a NUL in the path
  CHECK(refused({{"op", "create_class"},
                 {"file", (ws / "Lib" / "N.mo").string()},
                 {"name", "N"},
                 {"kind", "model"},
                 {"within", "Lib"}}));
  CHECK_FALSE(fs::exists(ws / "Lib" / "N.mo"));
  CHECK(refused({{"op", "create_class"},
                 {"file", (ws / "Pkg").string() + std::string("/B\0.mo", 6)},
                 {"name", "B"},
                 {"kind", "model"}}));
  // the rest, each with a path out of the workspace
  CHECK(refused({{"op", "new_package"}, {"parent", out.string()}, {"name", "P"}}));
  CHECK(refused({{"op", "new_package"}, {"parent", (ws / ".." / "out").string()}, {"name", "P"}}));
  CHECK(refused({{"op", "duplicate_class"}, {"file", o}, {"name", "Out"}, {"newName", "Out2"}}));
  CHECK(refused({{"op", "rename_class"}, {"file", o}, {"name", "Out"}, {"newName", "Out3"}}));
  CHECK(refused({{"op", "delete_class"}, {"file", o}, {"name", "Out"}}));
  CHECK(refused({{"op", "delete_package"},
                 {"dir", (out / "OutPkg").string()},
                 {"root", out.string()}}));  // a root the page names isn't trusted
  CHECK(refused({{"op", "move_class"}, {"file", (ws / "Pkg" / "A.mo").string()}, {"targetDir", out.string()}}));
  CHECK(refused({{"op", "move_class"}, {"file", o}, {"targetDir", ws.string()}}));
  CHECK(refused({{"op", "rename_class"},
                 {"file", (ws / "Lib" / "L.mo").string()},
                 {"name", "L"},
                 {"newName", "L2"}}));  // its order leads out
  CHECK(fs::exists(ws / "Lib" / "L.mo"));
  // nothing outside changed
  CHECK(read_text(out / "order.txt") == "untouched\n");
  CHECK(fs::exists(out / "Out.mo"));
  CHECK(fs::exists(out / "OutPkg" / "package.mo"));
  CHECK_FALSE(fs::exists(out / "P"));
  CHECK_FALSE(fs::exists(out / "Out2.mo"));
  CHECK_FALSE(fs::exists(out / "A.mo"));
  CHECK_FALSE(fs::exists(ws / "Out.mo"));
  // inside, they still work
  CHECK(op(omc, {{"op", "new_package"}, {"parent", ws.string()}, {"name", "Q"}})["ok"] == true);
  CHECK(op(omc, {{"op", "duplicate_class"},
                 {"file", (ws / "Pkg" / "A.mo").string()},
                 {"name", "A"},
                 {"newName", "A2"},
                 {"within", "Pkg"}})["ok"] == true);
  op(omc, {{"op", "close_workspace"}});
  fs::remove_all(base);
}

TEST_CASE("Delete moves a class or a package to the trash; restore puts it back (#213, #661)", "[server][trash]") {
  mo::Omc omc;  // never started: the trash ops only touch the disk
  const auto dir = fs::temp_directory_path() / "articula_trash_test";
  fs::remove_all(dir);
  fs::create_directories(dir / "P");
  std::ofstream(dir / "P" / "package.mo") << "package P\nend P;\n";
  std::ofstream(dir / "P" / "package.order") << "A\nB\n";
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A\nend A;\n";
  std::ofstream(dir / "P" / "B.mo") << "within P;\nmodel B\nend B;\n";
  const auto call = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  REQUIRE(call({{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);

  // Delete… of a class: to .articula/trash/<id>/P/A.mo with trashed.json beside it, out of package.order
  const json gone = call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}});
  REQUIRE(gone["ok"] == true);
  const std::string id = gone["result"]["id"];
  CHECK(gone["result"]["path"] == "P/A.mo");
  CHECK_FALSE(fs::exists(dir / "P" / "A.mo"));
  CHECK(read_text(dir / ".articula" / "trash" / id / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  const json meta = json::parse(read_text(dir / ".articula" / "trash" / id / "trashed.json"));
  CHECK(meta["path"] == "P/A.mo");
  CHECK(meta["kind"] == "file");
  CHECK(meta["actor"] == "Articula");
  CHECK(read_text(dir / "P" / "package.order") == "B\n");
  const json listed = call({{"op", "trash_list"}})["result"];
  REQUIRE(listed["list"].size() == 1);
  CHECK(listed["list"][0]["id"] == id);
  CHECK(listed["keep"] == 30LL * 86400000LL);

  // restore: back where it was, into package.order again; the entry leaves. The entry is `entry`: the reply carries
  // the message's own id, which the page matches it by (articula#236)
  const json back = call({{"id", 41}, {"op", "trash_restore"}, {"entry", id}});
  REQUIRE(back["ok"] == true);
  CHECK(back["id"] == 41);
  CHECK(back["result"]["path"] == "P/A.mo");
  CHECK(read_text(dir / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  CHECK(read_text(dir / "P" / "package.order") == "B\nA\n");
  CHECK_FALSE(fs::exists(dir / ".articula" / "trash" / id));
  const json twice = call({{"op", "trash_restore"}, {"entry", id}});
  CHECK(twice["ok"] == false);
  CHECK(twice["reason"] == "trash-gone");

  // beside a newcomer that took its name: "A (restored).mo", which isn't a class name, so not in package.order
  const std::string again =
      call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}})["result"]["id"];
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A \"new\"\nend A;\n";
  CHECK(call({{"op", "trash_restore"}, {"entry", again}})["result"]["path"] == "P/A (restored).mo");
  CHECK(read_text(dir / "P" / "A.mo") == "within P;\nmodel A \"new\"\nend A;\n");
  CHECK(read_text(dir / "P" / "package.order") == "B\n");
  // the restored one is renamed by its class's name, A: the list's line A stays the newcomer's
  std::ofstream(dir / "P" / "package.order") << "B\nA\n";
  const json renamed = call({{"op", "rename_class"},
                             {"file", (dir / "P" / "A (restored).mo").string()},
                             {"name", "A"},
                             {"newName", "C"},
                             {"within", "P"}});
  REQUIRE(renamed["ok"] == true);
  CHECK(read_text(dir / "P" / "C.mo") == "within P;\nmodel C\nend C;\n");
  CHECK(read_text(dir / "P" / "package.order") == "B\nA\nC\n");

  // a rename the disk no longer allows: something is in the way, and the reason says so
  const json taken = call({{"op", "rename_class"},
                           {"file", (dir / "P" / "B.mo").string()},
                           {"name", "B"},
                           {"newName", "A"},
                           {"within", "P"}});
  CHECK(taken["ok"] == false);
  CHECK(taken["reason"] == "taken");

  // a package goes whole, and comes back whole
  const json pkg = call({{"op", "delete_package"}, {"dir", (dir / "P").string()}});
  REQUIRE(pkg["ok"] == true);
  CHECK(pkg["result"]["kind"] == "folder");
  CHECK_FALSE(fs::exists(dir / "P"));
  REQUIRE(call({{"op", "trash_restore"}, {"entry", pkg["result"]["id"]}})["ok"] == true);
  CHECK(fs::exists(dir / "P" / "package.mo"));
  CHECK(fs::exists(dir / "P" / "B.mo"));

  // an entry whose trashed.json names a path out of it: refused, nothing moves
  fs::create_directories(dir / ".articula" / "trash" / "bad-1");
  std::ofstream(dir / ".articula" / "trash" / "bad-1" / "trashed.json")
      << R"({"path":"../../../P/B.mo","kind":"file","time":"2026-12-06T00:00:00.000Z"})";
  const json bad = call({{"op", "trash_restore"}, {"entry", "bad-1"}});
  CHECK(bad["ok"] == false);
  CHECK(bad["reason"] == "refused");
  CHECK(fs::exists(dir / "P" / "B.mo"));
  CHECK(call({{"op", "trash_restore"}, {"entry", "../../etc"}})["reason"] == "trash-gone");

  // Delete forever and Empty trash (an empty entry id never empties the whole trash)
  call({{"op", "delete_class"}, {"file", (dir / "P" / "B.mo").string()}, {"name", "B"}});
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 2);
  CHECK(call({{"op", "trash_delete"}, {"entry", ""}})["reason"] == "trash-gone");
  const json purged = call({{"id", 42}, {"op", "trash_delete"}, {"entry", "bad-1"}});
  REQUIRE(purged["ok"] == true);
  CHECK(purged["id"] == 42);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 1);
  REQUIRE(call({{"op", "trash_empty"}})["ok"] == true);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].empty());
  call({{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("items trashed by Articula 0.11.2 and 0.12.0 restore cleanly (#661)", "[server][trash]") {
  mo::Omc omc;  // never started: the trash ops only touch the disk
  const auto dir = fs::temp_directory_path() / "articula_trash_old_format";
  fs::remove_all(dir);
  const fs::path trash_dir = dir / ".articula" / "trash";
  // Articula 0.11.2 / 0.12.0 wrote { path, kind, time, actor } with no seq field
  const fs::path e_file = trash_dir / "2026-12-01T10-00-00-000Z";
  fs::create_directories(e_file / "P");
  std::ofstream(e_file / "P" / "Old.mo") << "within P;\nmodel Old\nend Old;\n";
  std::ofstream(e_file / "trashed.json")
      << R"({"path":"P/Old.mo","kind":"file","time":"2026-12-01T10:00:00.000Z","actor":"Articula"})" << "\n";
  // package folder from 0.11.2 / 0.12.0
  const fs::path e_pkg = trash_dir / "2026-12-02T11-00-00-000Z";
  fs::create_directories(e_pkg / "OldPkg");
  std::ofstream(e_pkg / "OldPkg" / "package.mo") << "package OldPkg\nend OldPkg;\n";
  std::ofstream(e_pkg / "OldPkg" / "Sub.mo") << "within OldPkg;\nmodel Sub\nend Sub;\n";
  std::ofstream(e_pkg / "trashed.json")
      << R"({"path":"OldPkg","kind":"folder","time":"2026-12-02T11:00:00.000Z","actor":"Articula"})" << "\n";
  // stored: "_/trashed.json" from 0.11.2 / 0.12.0
  const fs::path e_stored = trash_dir / "2026-12-03T12-00-00-000Z";
  fs::create_directories(e_stored / "_");
  std::ofstream(e_stored / "_" / "trashed.json") << R"({"mine":true})";
  std::ofstream(e_stored / "trashed.json")
      << R"({"path":"trashed.json","stored":"_/trashed.json","kind":"file","time":"2026-12-03T12:00:00.000Z","actor":"Articula"})"
      << "\n";

  fs::create_directories(dir / "P");
  std::ofstream(dir / "P" / "package.mo") << "package P\nend P;\n";
  std::ofstream(dir / "P" / "package.order") << "Keep\n";

  const auto call = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  REQUIRE(call({{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json listed = call({{"op", "trash_list"}})["result"]["list"];
  REQUIRE(listed.size() == 3);
  CHECK(listed[0]["id"] == "2026-12-03T12-00-00-000Z");
  CHECK(listed[1]["id"] == "2026-12-02T11-00-00-000Z");
  CHECK(listed[2]["id"] == "2026-12-01T10-00-00-000Z");

  REQUIRE(call({{"op", "trash_restore"}, {"entry", "2026-12-01T10-00-00-000Z"}})["ok"] == true);
  CHECK(read_text(dir / "P" / "Old.mo") == "within P;\nmodel Old\nend Old;\n");
  CHECK(read_text(dir / "P" / "package.order") == "Keep\nOld\n");

  REQUIRE(call({{"op", "trash_restore"}, {"entry", "2026-12-02T11-00-00-000Z"}})["ok"] == true);
  CHECK(read_text(dir / "OldPkg" / "package.mo") == "package OldPkg\nend OldPkg;\n");
  CHECK(read_text(dir / "OldPkg" / "Sub.mo") == "within OldPkg;\nmodel Sub\nend Sub;\n");

  REQUIRE(call({{"op", "trash_restore"}, {"entry", "2026-12-03T12-00-00-000Z"}})["ok"] == true);
  CHECK(read_text(dir / "trashed.json") == R"({"mine":true})");
  CHECK(call({{"op", "trash_list"}})["result"]["list"].empty());
  call({{"op", "close_workspace"}});
  fs::remove_all(dir);
}
