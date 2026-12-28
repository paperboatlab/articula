// The workspace: open a folder or hub, recent.json, settings, the hub's other apps, Simplicial and the Launcher.
#include "support.hpp"

#include "../src/state.hpp"

TEST_CASE("an export stays in a hub, sets only name = number", "[transfer]") {
  mo::Omc omc;  // never started: each refusal comes before omc is asked
  const auto root = std::filesystem::temp_directory_path() / "articula_transfer_test";
  using Catch::Matchers::ContainsSubstring;
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "flat"}, {"model", "M"}, {"out", "../../etc/x.mo"}}, root, true),
      ContainsSubstring("inside the hub"));
  REQUIRE_THROWS_WITH(mo::transfer_export(omc, {{"kind", "flat"}, {"model", "M"}, {"out", "/etc/x.mo"}}, root, true),
                      ContainsSubstring("inside the hub"));
  // a folder lets it go anywhere: the refusal is then the kind's own, past the path check
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "nope"}, {"model", "M"}, {"out", "../elsewhere/x.mo"}}, root, false),
      ContainsSubstring("unknown kind"));
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "linear"}, {"model", "M"}, {"out", "m.jl"}, {"set", {{"a", "1\" -s=x"}}}},
                          root),
      ContainsSubstring("a needs a number"));
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "linear"}, {"model", "M"}, {"out", "m.jl"}, {"set", {{"a,b", "1"}}}}, root),
      ContainsSubstring("not a parameter name: a,b"));
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "flat"}, {"model", "Modelica.Blocks.Math.Gain"}, {"out", "g.mo"}}, root),
      ContainsSubstring("not a model"));
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "linear"}, {"model", "M"}, {"out", "m.x"}, {"lang", "fortran"}}, root),
      ContainsSubstring("julia, python, matlab or modelica"));
  // a file there already: say so, write nothing (omc isn't asked), unless replace
  std::filesystem::create_directories(root / "out");
  std::ofstream(root / "out" / "m.mo") << "mine";
  CHECK(mo::transfer_export(omc, {{"kind", "flat"}, {"model", "M"}, {"out", "out/m.mo"}}, root) ==
        nlohmann::json{{"exists", "out/m.mo"}});
  std::string kept;
  std::ifstream(root / "out" / "m.mo") >> kept;
  CHECK(kept == "mine");
  REQUIRE_THROWS(mo::transfer_export(omc, {{"kind", "flat"}, {"model", "M"}, {"out", "out/m.mo"}, {"replace", true}},
                                     root));  // went on to omc
  // the transfer op needs a workspace to export into
  mo::handle(omc, R"({"id": 1, "op": "close_workspace"})");  // an earlier test may have left one open
  CHECK(mo::handle(omc, R"({"id": 1, "op": "transfer", "kind": "flat", "model": "M", "out": "m.mo"})")
            .find("open a folder or a hub first") != std::string::npos);
  std::filesystem::remove_all(root);
}

// Inside the open folder or hub an export is written the way Boards and pins are: through no link.
TEST_CASE("an export of any kind goes through no link in the folder or hub", "[transfer]") {
#ifdef _WIN32
  SKIP("making a link needs a right of its own on Windows");
#endif
  namespace fs = std::filesystem;
  using Catch::Matchers::ContainsSubstring;
  using nlohmann::json;
  mo::Omc omc;  // never started: a link is refused before omc is asked
  const fs::path base = fs::canonical(fs::temp_directory_path()) / "articula-export-link-test";
  fs::remove_all(base);
  const fs::path root = base / "hub", away = base / "away";
  fs::create_directories(root / "real");
  fs::create_directories(away);
  std::ofstream(away / "other.csv") << "other";
  fs::create_directory_symlink(away, root / "out");
  fs::create_symlink(away / "other.csv", root / "real" / "named.csv");
  fs::create_directory_symlink(away, base / "shortcut");  // one of the person's own, outside the folder

  auto& kept = mo::server_state().kept;
  const int run =
      kept.add(kept.began(), {.model = "M"}, {{"t", {0.0}}, {"series", {{"x", {1.0}}}}, {"names", {"x"}}})["run"];
  const auto exported = [&](const std::string& kind, const std::string& out, bool confined, bool replace = true) {
    return mo::transfer_export(omc, {{"kind", kind}, {"model", "M"}, {"out", out}, {"run", run}, {"replace", replace}},
                               root, confined);
  };
  for (const std::string kind : {"station", "linear", "linear-station", "fmu", "flat", "equations", "results"})
    for (const bool hub : {true, false}) {
      INFO(kind << (hub ? " in a hub" : " in a folder"));
      CHECK_THROWS_WITH(exported(kind, "out/x", hub), ContainsSubstring("out is a link"));
      CHECK_THROWS_WITH(exported(kind, "out/new/x", hub), ContainsSubstring("out is a link"));
      CHECK_THROWS_WITH(exported(kind, "real/named.csv", hub), ContainsSubstring("real/named.csv is a link"));
      // the same without replace, where a file is there by that name
      CHECK_THROWS_WITH(exported(kind, "out/other.csv", hub, false), ContainsSubstring("out is a link"));
    }
  CHECK(read_text(away / "other.csv") == "other");
  CHECK(std::distance(fs::directory_iterator(away), fs::directory_iterator{}) == 1);

  // a real folder, made as it is named: the file and nothing beside it
  CHECK(exported("results", "real/deep/run.csv", true)["bytes"] == 11);
  CHECK(read_text(root / "real" / "deep" / "run.csv") == "time,x\n0,1\n");
  CHECK(std::distance(fs::directory_iterator(root / "real" / "deep"), fs::directory_iterator{}) == 1);
  // outside the folder, a path the person typed goes as they typed it
  exported("results", (base / "shortcut" / "run.csv").string(), false);
  CHECK(read_text(away / "run.csv") == "time,x\n0,1\n");
  fs::remove_all(base);
}

TEST_CASE("Articula's own folder is where a model goes without a workspace", "[articula]") {
  CHECK(articula::default_workspace().filename() ==
        (std::getenv("ARTICULA_WORKSPACE") ? articula::default_workspace().filename() : "articula"));
}
#ifndef _WIN32
// The one file workflow: the workspace switched at runtime, and the shared store under $PAPERBOAT_HOME.
TEST_CASE("open_folder, connect and close switch the workspace and record it", "[articula]") {
  const Store store;
  const fs::path dir = store.home.parent_path() / "projects" / "tank-level";
  fs::create_directories(dir);
  std::ofstream(dir / "Tank.mo") << "model Tank\nend Tank;\n";
  mo::Omc omc;  // never started: switching only moves its project

  CHECK(op(omc, {{"op", "workspace"}})["result"]["kind"] == nullptr);
  const json opened = op(omc, {{"op", "open_folder"}, {"path", dir.string() + "/"}});
  INFO(opened.dump());
  CHECK(opened["result"] == json{{"kind", "folder"}, {"root", dir.string()}, {"name", "tank-level"}});
  CHECK(op(omc, {{"op", "workspace"}})["result"]["root"] == dir.string());
  CHECK(op(omc, {{"op", "open_folder"}, {"path", (dir / "nope").string()}})["ok"] == false);

  // a hub Malachite knows (the fake paperboat lists it): connect by id; its folder opened is the hub too
  const json hub = op(omc, {{"op", "connect"}, {"hub", "h1"}});
  INFO(hub.dump());
  CHECK(hub["result"] == json{{"kind", "hub"}, {"root", store.hub.string()}, {"name", "tank-lab"}, {"hub", "h1"}});
  CHECK(op(omc, {{"op", "connect"}, {"hub", "nope"}})["ok"] == false);
  CHECK(op(omc, {{"op", "open_folder"}, {"path", store.hub.string()}})["result"]["kind"] == "hub");

  CHECK(op(omc, {{"op", "close_workspace"}})["result"] == json{{"kind", nullptr}});
  CHECK(op(omc, {{"op", "workspace"}})["result"]["kind"] == nullptr);

  // recent.json: newest first, one entry per kind and path, written whole
  const json recent = json::parse(read_text(store.home / "recent.json"));
  REQUIRE(recent["version"] == 1);
  std::vector<std::string> seen;
  for (const auto& e : recent["recent"])
    seen.push_back(e["kind"].get<std::string>() + ":" + e["path"].get<std::string>());
  CHECK(seen == std::vector<std::string>{"hub:" + store.hub.string(), "folder:" + dir.string()});
  CHECK(recent["recent"][0]["hub"] == "h1");
  CHECK(recent["recent"][0]["app"] == "articula");
  CHECK(op(omc, {{"op", "recent"}})["result"]["recent"].size() == 2);
  CHECK(op(omc, {{"op", "recent_forget"}, {"kind", "hub"}, {"path", store.hub.string()}})["result"]["recent"].size() ==
        1);
  CHECK(op(omc, {{"op", "recent_forget"}})["result"]["recent"].empty());
}

TEST_CASE("a hub reached through a link is the hub, not a plain folder (#460)", "[articula]") {
  const Store store;
  // a home folder linked to a drive, say: the hub list holds the folder's own path
  const fs::path drive = store.home.parent_path() / "drive";
  fs::create_directory_symlink(store.hub.parent_path(), drive);
  std::ofstream(store.hub / "Tank.mo") << "model Tank\nend Tank;\n";
  mo::Omc omc;  // never started: these ops only move the workspace and touch the disk

  const json opened = op(omc, {{"op", "open_folder"}, {"path", (drive / "tank-lab").string()}});
  INFO(opened.dump());
  CHECK(opened["result"] == json{{"kind", "hub"}, {"root", store.hub.string()}, {"name", "tank-lab"}, {"hub", "h1"}});
  // deleted by the path it was reached by, it goes to the hub's trash
  const json gone = op(omc, {{"op", "delete_class"}, {"file", (drive / "tank-lab" / "Tank.mo").string()}});
  INFO(gone.dump());
  CHECK(gone["ok"] == true);
  CHECK(fs::exists(store.hub / ".paperboat" / "trash"));
  CHECK_FALSE(fs::exists(store.hub / ".articula"));
}

TEST_CASE("a hub's model opened through a link opens as the hub's (#460)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  Store store;
  store.runtime_dir.reset();  // omc is the sandbox's paperboatd's; the hub list stays the stand-in's
  const fs::path drive = store.home.parent_path() / "drive";
  fs::create_directory_symlink(store.hub.parent_path(), drive);
  std::ofstream(store.hub / "Tank.mo") << "model Tank\nend Tank;\n";
  mo::Omc omc;

  const json opened = op(omc, {{"op", "open"}, {"file", (drive / "tank-lab" / "Tank.mo").string()}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["workspace"]["kind"] == "hub");
  CHECK(opened["result"]["file"] == (store.hub / "Tank.mo").string());  // omc was given the hub's folder
  CHECK(opened["result"]["model"] == "Tank");
}

TEST_CASE("recent.json keeps 40 entries and drops what isn't one", "[articula]") {
  const Store store;
  json list = json::array({json{{"kind", "folder"}}, json("junk")});
  for (int i = 0; i < 45; ++i)
    list.push_back({{"kind", "file"}, {"path", "/m/" + std::to_string(i) + ".mo"}, {"app", "julix"}, {"at", 1000 - i}});
  fs::create_directories(store.home);
  std::ofstream(store.home / "recent.json") << json{{"version", 1}, {"recent", list}}.dump();
  mo::Omc omc;
  const fs::path dir = store.home.parent_path() / "p";
  fs::create_directories(dir);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  const json recent = op(omc, {{"op", "recent"}})["result"]["recent"];
  CHECK(recent.size() == 40);
  CHECK(recent[0]["path"] == dir.string());
  CHECK(recent[1]["path"] == "/m/0.mo");  // another app's files stay, in order
}

TEST_CASE("no Malachite, no hubs: the list is null, not empty", "[articula]") {
  const Store store;
  mo::Omc omc;
  CHECK(op(omc, {{"op", "hubs"}})["result"].size() == 1);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "hubs"}})["result"] == nullptr);
  CHECK(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == false);
}

TEST_CASE("a hub that can't be used says why: notHub, problem, or only missing when its folder is gone", "[articula]") {
  const Store store;
  mo::Omc omc;
  const fs::path base = store.home.parent_path();
  fs::create_directories(base / "plain");
  fs::create_directories(base / "broken");
  // what `paperboat hub list --json` gives: missing with notHub (the folder is there, no hub.toml), missing with a
  // problem (its hub.toml can't be read), missing alone (the folder is gone), and a hub that works
  const json list = json::array(
      {{{"id", "h1"}, {"name", "tank-lab"}, {"path", store.hub.string()}, {"place", "local"}},
       {{"id", "hp"}, {"name", "plain"}, {"path", (base / "plain").string()}, {"missing", true}, {"notHub", true}},
       {{"id", "hb"},
        {"name", "broken"},
        {"path", (base / "broken").string()},
        {"missing", true},
        {"problem", "hub.toml: expected a value on line 2"}},
       {{"id", "hg"}, {"name", "gone"}, {"path", (base / "gone").string()}, {"missing", true}}});
  std::ofstream(base / "hub-list.json") << list.dump();
  std::ofstream(base / "paperboat") << "#!/bin/sh\n[ \"$1 $2\" = \"hub list\" ] && cat \""
                                    << (base / "hub-list.json").string() << "\"\n";
  fs::permissions(base / "paperboat", fs::perms::owner_all);

  const json hubs = op(omc, {{"op", "hubs"}})["result"];
  REQUIRE(hubs.size() == 4);
  CHECK(hubs[0]["missing"] == false);
  CHECK_FALSE(hubs[0].contains("notHub"));
  CHECK_FALSE(hubs[0].contains("problem"));
  CHECK(hubs[1]["missing"] == true);
  CHECK(hubs[1].value("notHub", false) == true);
  CHECK_FALSE(hubs[1].contains("problem"));
  CHECK(hubs[2]["missing"] == true);
  CHECK(hubs[2].value("problem", "") == "hub.toml: expected a value on line 2");
  CHECK_FALSE(hubs[2].contains("notHub"));
  CHECK(hubs[3]["missing"] == true);
  CHECK_FALSE(hubs[3].contains("notHub"));
  CHECK_FALSE(hubs[3].contains("problem"));
  // none of the three can be connected to
  for (const char* id : {"hp", "hb", "hg"}) CHECK(op(omc, {{"op", "connect"}, {"hub", id}})["ok"] == false);
}

TEST_CASE("a hub whose hub.toml can't be read isn't a plain folder; one that is open stays (paperboat#751)",
          "[articula]") {
  const Store store;
  const fs::path base = store.home.parent_path(), model = store.hub / "models" / "Tank.mo";
  fs::create_directories(model.parent_path());
  std::ofstream(model) << "model Tank\nend Tank;\n";
  std::ofstream(base / "paperboat") << "#!/bin/sh\n[ \"$1 $2\" = \"hub list\" ] && cat \""
                                    << (base / "hub-list.json").string() << "\"\n";
  fs::permissions(base / "paperboat", fs::perms::owner_all);
  const std::string why = "can't read .paperboat/hub.toml: the file is empty";
  const auto listed = [&](bool readable) {  // as `paperboat hub list --json` gives it
    json h = {{"id", "h1"}, {"name", readable ? "Furuta Lab" : "tank-lab"}, {"path", store.hub.string()}};
    if (!readable) h.update({{"missing", true}, {"problem", why}});
    std::ofstream(base / "hub-list.json") << json::array({h}).dump();
  };
  mo::Omc omc;  // never started: these ops only move the workspace and touch the disk
  const std::vector<json> ways = {{{"op", "connect"}, {"hub", "h1"}},
                                  {{"op", "open_folder"}, {"path", store.hub.string()}}};
  const json open_model = {{"op", "open"}, {"file", model.string()}};

  listed(false);
  for (const json& way : {ways[0], ways[1], open_model}) {
    const json said = op(omc, way);
    INFO(way.dump() << ": " << said.dump());
    CHECK(said["ok"] == false);
    CHECK(said["error"] == why);
  }
  CHECK(op(omc, {{"op", "delete_class"}, {"file", model.string()}})["ok"] == false);
  CHECK(fs::exists(model));
  CHECK(op(omc, {{"op", "workspace"}})["result"]["kind"] == nullptr);
  CHECK(op(omc, {{"op", "recent"}})["result"]["recent"].empty());
#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
  for (const fs::path& on : {store.hub, model}) {  // a start on it says why and ends
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' '" + on.string() + "' 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    INFO(out);
    CHECK(WIFEXITED(status));
    CHECK(WEXITSTATUS(status) == 1);
    CHECK_THAT(out, Catch::Matchers::ContainsSubstring("articula: " + why));
  }
#endif
  CHECK_FALSE(fs::exists(store.hub / ".articula"));

  // open, and then its hub.toml can't be read: it stays the hub it is
  listed(true);
  CHECK(op(omc, ways[0])["result"]["name"] == "Furuta Lab");
  listed(false);
  for (const json& way : ways) {
    const json said = op(omc, way);
    INFO(way.dump() << ": " << said.dump());
    CHECK(said["result"] == json{{"kind", "hub"}, {"root", store.hub.string()}, {"name", "Furuta Lab"}, {"hub", "h1"}});
  }
  CHECK(op(omc, {{"op", "delete_class"}, {"file", model.string()}})["ok"] == true);
  CHECK(fs::exists(store.hub / ".paperboat" / "trash"));  // the hub's trash, not a plain folder's
  CHECK_FALSE(fs::exists(store.hub / ".articula"));
}

TEST_CASE("open_simplicial: Simplicial's page on a started station, or why not", "[articula]") {
  const Store store;
  mo::Omc omc;
  CHECK(op(omc, {{"op", "open_simplicial"}, {"port", 52431}})["result"]["url"] ==
        "http://127.0.0.1:30471/?station=ws://localhost:52431");
  CHECK(op(omc, {{"op", "open_simplicial"}})["ok"] == false);  // no port
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK_THAT(op(omc, {{"op", "open_simplicial"}, {"port", 52431}})["error"].get<std::string>(),
             Catch::Matchers::ContainsSubstring("paperboat app install simplicial"));
}

TEST_CASE("the hub's other apps: the CLI's apps and sessions, another app's page at a file, [] without paperboat",
          "[articula]") {
  const Store store;
  mo::Omc omc;
  CHECK(op(omc, {{"op", "apps"}})["result"][0]["name"] == "malachite");
  CHECK(op(omc, {{"op", "sessions"}})["result"][0]["project"] == "/w");
  fs::create_directories(store.hub / "notes");
  std::ofstream(store.hub / "notes" / "step 1.md") << "# Step\n";
  const std::string root = store.hub.string();
  CHECK(op(omc,
           {{"op", "app_open"}, {"app", "malachite"}, {"root", root}, {"path", "notes/step 1.md"}})["result"]["url"] ==
        "http://127.0.0.1:30474/?open=notes/step%201.md");
  std::string asked;
  std::getline(std::ifstream(store.home.parent_path() / "app-open-root"), asked);
  CHECK(asked == root);
  // a name that isn't an app's, a file outside the workspace or not there: refused
  CHECK(op(omc, {{"op", "app_open"}, {"app", "x; rm"}, {"root", root}, {"path", "notes/step 1.md"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"root", root}, {"path", "../x.md"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"root", root}, {"path", "gone.md"}})["ok"] == false);
  // with no file, the app on the folder; with no folder either, its Start page
  fs::remove(store.home.parent_path() / "app-open-root");
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"root", root}})["result"]["url"] ==
        "http://127.0.0.1:30474");
  std::getline(std::ifstream(store.home.parent_path() / "app-open-root"), asked);
  CHECK(asked == root);
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}})["result"]["url"] == "http://127.0.0.1:30475");
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"path", "notes/step 1.md"}})["ok"] == false);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "apps"}})["result"] == json::array());
  CHECK(op(omc, {{"op", "sessions"}})["result"] == json::array());
}

TEST_CASE("list: Paperboat's list for Ctrl K, null from a Paperboat that has none", "[articula]") {
  const Store store;
  mo::Omc omc;
  CHECK(op(omc, {{"op", "list"}})["result"][0]["id"] == "app:malachite");
  const fs::path older = store.home.parent_path() / "older-paperboat";
  std::ofstream(older) << "#!/bin/sh\n"
                       << "echo '{\"error\": \"no command '\\''list'\\'' \", \"msg\": \"paperboat.msg.no-command\"}'\n"
                       << "exit 2\n";
  fs::permissions(older, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", older.c_str(), 1);
  CHECK(op(omc, {{"op", "list"}})["result"].is_null());
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "list"}})["result"].is_null());
}

TEST_CASE("results_app: the app that wrote a results file, as Paperboat reads it", "[articula]") {
  const Store store;
  mo::Omc omc;
  const auto app = [&](const std::string& path) { return op(omc, {{"op", "results_app"}, {"path", path}}); };
  CHECK(app("swing 1.pbr")["ok"] == false);  // the Start page: no folder
  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  for (const char* name : {"swing 1.pbr", "script.pbr", "notes.pbr"}) std::ofstream(store.hub / name) << "x";
  std::ofstream(store.hub.parent_path() / "outside.pbr") << "x";
  CHECK(app("swing 1.pbr")["result"] == json{{"app", "simplicial"}});
  CHECK(app("script.pbr")["result"] == json::object());  // it doesn't say
  CHECK(app("notes.pbr")["ok"] == false);                // not a results file
  CHECK(app("gone.pbr")["ok"] == false);
  CHECK(app("../outside.pbr")["ok"] == false);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(app("swing 1.pbr")["ok"] == false);
}

TEST_CASE("manage_runtimes: the Launcher on Runtimes › omc, or why not", "[articula]") {
  const Store store;
  mo::Omc omc;
  // the temp folder is everybody's: what another user of the computer has there is not in the way
  const fs::path temp = store.base / "temp";
  fs::create_directories(temp / "articula-launcher.log");
  const SetEnv everybodys("TMPDIR", temp.string());
  REQUIRE(op(omc, {{"op", "manage_runtimes"}})["ok"] == true);
  std::string args;
  std::getline(std::ifstream(store.home.parent_path() / "launcher-args"), args);
  CHECK(args == "launcher --page runtimes --runtime omc");
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  const json refused = op(omc, {{"op", "manage_runtimes"}});
  CHECK(refused["ok"] == false);
  CHECK_THAT(refused.value("error", ""), Catch::Matchers::ContainsSubstring("cannot run /nonexistent/paperboat"));
  for (const auto& e : fs::directory_iterator(store.socket.parent_path()))  // what it said is read, and gone after
    CHECK_FALSE(e.path().filename().string().starts_with("articula-"));
}

TEST_CASE("settings: the file as it is; a patch written by paperboat settings set, on its stdin", "[articula]") {
  const Store store;
  mo::Omc omc;
  CHECK(op(omc, {{"op", "settings"}})["result"] == json::object());
  fs::create_directories(store.home);
  std::ofstream(store.home / "settings.json") << R"({"version": 1, "theme": "light", "editor.keymap": "vim"})";
  CHECK(op(omc, {{"op", "settings"}})["result"]["editor.keymap"] == "vim");  // as it is: the kit's schema reads it
  std::ofstream(store.home.parent_path() / "settings-next")
      << R"({"version": 1, "rev": 2, "theme": "dark", "editor.keymap": "vim"})";
  const json r = op(omc, {{"op", "settings_write"}, {"patch", {{"theme", "dark"}}}});
  CHECK(r["ok"] == true);
  CHECK(r["result"]["theme"] == "dark");  // the file as the CLI left it
  CHECK(read_text(store.home.parent_path() / "settings-args") == "settings set --json\n");
  CHECK(json::parse(read_text(store.home.parent_path() / "settings-patch")) == json{{"theme", "dark"}});
  CHECK(read_text(store.home.parent_path() / "settings-mode") == "600\n");  // the patch: the user's alone
  for (const auto& e : fs::directory_iterator(store.socket.parent_path()))  // in the runtime dir, and gone after
    CHECK_FALSE(e.path().filename().string().starts_with("articula-"));
  // the CLI refuses: said, the file as it was
  const json no = op(omc, {{"op", "settings_write"}, {"patch", {{"refuse", true}}}});
  CHECK(no["ok"] == false);
  CHECK_THAT(no.value("error", ""), Catch::Matchers::ContainsSubstring("refused"));
  CHECK(op(omc, {{"op", "settings_write"}, {"theme", "dark"}})["ok"] == false);  // no patch
  // a CLI that never answers (a lock held for ever): the write fails in 10 s, and says why; the page isn't held
  const auto t0 = std::chrono::steady_clock::now();
  const json hung = op(omc, {{"op", "settings_write"}, {"patch", {{"hang", true}}}});
  CHECK(hung["ok"] == false);
  CHECK_THAT(hung.value("error", ""), Catch::Matchers::ContainsSubstring("no answer in 10 s"));
  CHECK(std::chrono::steady_clock::now() - t0 < std::chrono::seconds(15));
  CHECK(op(omc, {{"op", "config_write"}, {"text", "x"}})["ok"] == false);  // gone: the editor's are settings.json's
}

TEST_CASE("a model from outside the workspace switches to its folder or its hub", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path dir = store.home.parent_path() / "outside";
  fs::create_directories(dir);
  std::ofstream(dir / "Quick.mo") << "model Quick\nend Quick;\n";
  std::ofstream(store.hub / "InHub.mo") << "model InHub\nend InHub;\n";
  mo::Omc omc(in_tmp());
  const json a = op(omc, {{"op", "open"}, {"file", (dir / "Quick.mo").string()}});
  INFO(a.dump());
  CHECK(a["result"]["workspace"]["root"] == dir.string());
  const json b = op(omc, {{"op", "open"}, {"file", (store.hub / "InHub.mo").string()}});
  INFO(b.dump());
  CHECK(b["result"]["workspace"]["kind"] == "hub");
  CHECK(json::parse(read_text(store.home / "recent.json"))["recent"][0]["hub"] == "h1");
}
// A page is on one folder or hub and names it with every request. For another than the open one nothing is read or
// written; a program that names none is served, and open_folder and connect are how a page gets its own back.
TEST_CASE("a page on another folder or hub than the open one reads and writes nothing", "[articula]") {
  const Store store;
  const fs::path base = store.home.parent_path(), a = base / "alpha", b = base / "beta";
  for (const fs::path& d : {a, b}) {
    fs::create_directories(d);
    std::ofstream(d / "Tank.mo") << "model Tank \"" << d.filename().string() << "\"\nend Tank;\n";
  }
  mo::Omc omc;  // never started: a refusal asks it nothing
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", b.string()}})["ok"] == true);
  const std::string tank = (b / "Tank.mo").string(), was = read_text(tank);
  const std::vector<json> asked = {
      {{"op", "save"}, {"model", "Tank"}},
      {{"op", "save"}, {"model", "Tank"}, {"file", tank}, {"content", "model Tank end Tank;\n"}},  // the Text view's
      {{"op", "set_icon"}, {"model", "Tank"}, {"icon", json::object()}},
      {{"op", "set_graphic"}, {"model", "Tank"}, {"graphic", {{"tool", "rect"}, {"x", 0}, {"y", 0}}}},
      {{"op", "omc"}, {"expr", "addComponent(probe, Real, Tank)"}},
      {{"op", "open"}, {"file", (a / "Tank.mo").string()}},  // it would switch back under the other window
      {{"op", "read_file"}, {"file", tank}},
      {{"op", "tree"}},
      {{"op", "create_class"}, {"file", (b / "Pipe.mo").string()}, {"name", "Pipe"}, {"kind", "model"}},
      {{"op", "delete_class"}, {"file", tank}, {"name", "Tank"}},
      {{"op", "close_workspace"}},
  };
  for (json request : asked) {
    request["id"] = 1;
    request["workspace"] = a.string();
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    CHECK(r["ok"] == false);
    CHECK(r["msg"] == "articula.msg.other-hub");
    CHECK(r["workspace"]["root"] == b.string());
  }
  CHECK(read_text(tank) == was);
  CHECK_FALSE(fs::exists(b / "Pipe.mo"));
  CHECK(op(omc, {{"op", "workspace"}})["result"]["root"] == b.string());

  // named right, or not at all (a program): served; and what asks nothing of it, the way back among them
  CHECK(op(omc, {{"op", "read_file"}, {"file", tank}, {"workspace", b.string()}})["ok"] == true);
  CHECK(op(omc, {{"op", "read_file"}, {"file", tank}})["ok"] == true);
  CHECK(op(omc, {{"op", "workspace"}, {"workspace", a.string()}})["ok"] == true);
  CHECK(op(omc, {{"op", "recent"}, {"workspace", a.string()}})["ok"] == true);
  CHECK(op(omc, {{"op", "open_folder"}, {"path", a.string()}, {"workspace", a.string()}})["ok"] == true);
  // the Start page is a place of its own
  REQUIRE(op(omc, {{"op", "close_workspace"}, {"workspace", a.string()}})["ok"] == true);
  CHECK(op(omc, {{"op", "tree"}, {"workspace", a.string()}})["msg"] == "articula.msg.other-hub");
  CHECK(op(omc, {{"op", "tree"}, {"workspace", ""}})["msg"] != "articula.msg.other-hub");
}

// omc holds one class of a name: another window's open of another file's Tank takes this one's place. Every edit and
// save names the file its class was read from, and does nothing when the class is another file's by now.
TEST_CASE("an edit or a save names the file its class was read from", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path w = store.home.parent_path() / "w";
  const std::string a = (w / "a" / "Tank.mo").string(), b = (w / "b" / "Tank.mo").string();
  for (const std::string& file : {a, b}) {
    fs::create_directories(fs::path(file).parent_path());
    std::ofstream(file) << "model Tank\n  Real level;\nequation\n  level = 1;\nend Tank;\n";
  }
  const std::string was = read_text(a);
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", w.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", a}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", b}})["ok"] == true);  // the other window

  const json icon = op(omc, {{"op", "icon"}, {"class", "Tank"}})["result"]["icon"];
  const std::vector<json> asked = {
      {{"op", "omc"}, {"expr", "addComponent(probe, Real, Tank)"}},
      {{"op", "set_graphic"}, {"graphic", {{"tool", "rect"}, {"x", 0}, {"y", 0}}}},
      {{"op", "set_icon"}, {"icon", {{"was", icon}, {"now", icon}}}},
      {{"op", "save"}},
  };
  for (json request : asked) {
    request["id"] = 1;
    request["model"] = "Tank";
    request["from"] = a;
    const json r = op(omc, request);
    INFO(request.dump() << " -> " << r.dump());
    CHECK(r["ok"] == false);
    CHECK(r["msg"] == "articula.msg.other-file");
  }
  CHECK(read_text(a) == was);
  CHECK(read_text(b) == was);

  // from the file the class is: done, into that file
  const json edit =
      op(omc, {{"op", "omc"}, {"expr", "addComponent(probe, Real, Tank)"}, {"model", "Tank"}, {"from", b}});
  INFO(edit.dump());
  CHECK(edit["result"] == "true");
  CHECK(op(omc, {{"op", "save"}, {"model", "Tank"}, {"from", b}})["ok"] == true);
  CHECK(read_text(b).find("probe") != std::string::npos);
  CHECK(read_text(a) == was);
}

// OpenModelica makes variables of its own, as $cse9 or $STATESET1.x: no page is told of one, and the run keeps them. A
// name in quotes is a person's, whatever is in it.
TEST_CASE("a page is told of no variable that OpenModelica made for itself", "[articula]") {
  const Store store;
  mo::Omc omc;  // never started
  auto& kept = mo::server_state().kept;
  kept.clear();
  json run{{"t", {0.0, 1.0}}, {"series", json::object()}, {"names", json::array()}, {"units", json::object()}};
  for (const char* name : {"x", "'a$b'", "$cse9", "$DER.x", "$whenCondition1", "$STATESET1.x", "der($STATESET1.x)"})
    run["names"].push_back(name), run["series"][name] = {1.0, 2.0}, run["units"][name] = "m";
  kept.add(kept.began(), {.model = "Rig"}, run);
  const json read = op(omc, {{"op", "run_result"}, {"file", "Rig"}, {"run", 1}, {"about", true}});
  REQUIRE(read["ok"] == true);
  CHECK(read["result"]["names"] == json{"x", "'a$b'"});
  CHECK(read["result"]["series"].size() == 2);
  CHECK(read["result"]["units"].size() == 2);
  CHECK(kept.result("Rig", 1, {})["names"].size() == 7);
  kept.clear();
}

// A pendulum on its rod: OpenModelica chooses its states as it runs, with variables of its own for that.
TEST_CASE("a run of a real build names none of OpenModelica's own variables", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path w = store.home.parent_path() / "w";
  fs::create_directories(w);
  const std::string file = (w / "Rod.mo").string();
  std::ofstream(file) << "model Rod\n  Real x(start = 0.5), y(start = -0.8), vx, vy, F;\nequation\n  der(x) = vx;\n"
                         "  der(y) = vy;\n  der(vx) = -F * x;\n  der(vy) = -F * y - 9.81;\n  x ^ 2 + y ^ 2 = 1;\n"
                         "end Rod;\n";
  mo::server_state().kept.clear();
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", w.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", file}})["ok"] == true);
  const json ran = op(omc, {{"op", "simulate"}, {"model", "Rod"}, {"from", file}});
  INFO(ran.dump().substr(0, 2000));
  REQUIRE(ran["ok"] == true);
  const json read = op(omc, {{"op", "run_result"}, {"file", file}, {"run", 1}, {"about", true}});
  REQUIRE(read["ok"] == true);
  for (const json& answer : {ran["result"], read["result"]}) {
    CHECK(std::ranges::find(answer["names"], "x") != answer["names"].end());
    for (const json& name : answer["names"]) CHECK(name.get<std::string>().find('$') == std::string::npos);
    for (const auto& [name, _] : answer["series"].items()) CHECK(name.find('$') == std::string::npos);
  }
  const json had = mo::server_state().kept.result(file, 1, {})["names"];
  CHECK(std::ranges::any_of(had, [](const json& n) { return n.get<std::string>().find('$') != std::string::npos; }));
}

// Two files that say the same: what was built from the one is no build of the other, and a run is of the file it names.
TEST_CASE("a run and its build belong to the file of the class", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path w = store.home.parent_path() / "w";
  const std::string a = (w / "a" / "Tank.mo").string(), b = (w / "b" / "Tank.mo").string();
  for (const std::string& file : {a, b}) {
    fs::create_directories(fs::path(file).parent_path());
    std::ofstream(file) << "model Tank\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Tank;\n";
  }
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", w.string()}})["ok"] == true);
  const auto open = [&](const std::string& file) { REQUIRE(op(omc, {{"op", "open"}, {"file", file}})["ok"] == true); };
  const auto run = [&](const std::string& from) {
    return op(omc, {{"op", "simulate"}, {"model", "Tank"}, {"from", from}, {"vars", {"h"}}, {"rerun", true}});
  };
  const auto fresh = [&] { return op(omc, {{"op", "build_fresh"}, {"model", "Tank"}})["result"]["fresh"]; };
  open(a);
  CHECK(run(a)["result"]["rebuilt"] == true);
  CHECK(fresh() == true);
  open(b);
  CHECK(fresh() == false);
  CHECK(run(a)["msg"] == "articula.msg.other-file");
  CHECK(run(b)["result"]["rebuilt"] == true);
  CHECK(run(b)["result"]["rebuilt"] == false);
  // the same for what else the page asks of a class
  for (const char* asked : {"check_model", "instantiate_model", "build_fresh", "inputs"}) {
    INFO(asked);
    CHECK(op(omc, {{"op", asked}, {"model", "Tank"}, {"from", a}})["msg"] == "articula.msg.other-file");
    CHECK(op(omc, {{"op", asked}, {"model", "Tank"}, {"from", b}})["ok"] == true);
  }
}

// A switch while a diagram's save is on its way: the save lands whole in its own hub before the switch, or not at all
// after it; the other hub's Tank is as it was either way.
TEST_CASE("a switch during a save writes nothing into the other folder", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path base = store.home.parent_path(), a = base / "alpha", b = base / "beta";
  for (const fs::path& d : {a, b}) {
    fs::create_directories(d);
    std::ofstream(d / "Tank.mo") << "model Tank \"" << d.filename().string()
                                 << "\"\n  Real level;\nequation\n  level = 1;\nend Tank;\n";
  }
  const std::string alpha = read_text(a / "Tank.mo"), beta = read_text(b / "Tank.mo");
  const std::string tank = (a / "Tank.mo").string();
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", a.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "open"}, {"file", tank}})["ok"] == true);
  REQUIRE(op(omc, {{"op", "omc"}, {"expr", "addComponent(probe, Real, Tank)"}, {"workspace", a.string()}})["result"] ==
          "true");
  const json save{{"op", "save"}, {"model", "Tank"}, {"from", tank}, {"workspace", a.string()}};
  auto saving = std::async(std::launch::async, [&] { return op(omc, save); });
  const json switched = op(omc, {{"op", "open_folder"}, {"path", b.string()}, {"workspace", a.string()}});
  REQUIRE(op(omc, {{"op", "open"}, {"file", (b / "Tank.mo").string()}, {"workspace", b.string()}})["ok"] == true);
  const json saved = saving.get();
  INFO(saved.dump() << " " << switched.dump());
  CHECK(switched["ok"] == true);
  CHECK(read_text(b / "Tank.mo") == beta);
  if (saved["ok"] == true) CHECK(read_text(a / "Tank.mo").find("probe") != std::string::npos);
  else {
    CHECK(saved["msg"] == "articula.msg.other-hub");
    CHECK(read_text(a / "Tank.mo") == alpha);
  }
  // and once it has switched, the save is refused
  CHECK(op(omc, save)["msg"] == "articula.msg.other-hub");
  CHECK(read_text(b / "Tank.mo") == beta);
}

// #382: New model writes the file, then loads it in omc. When omc can't start (macOS QA: no podman, docker's daemon
// stopped, no omc), the open fails with paperboatd's words and leaves nothing behind: no file, no folder made for it. A
// file that was there already stays as it was, and so does one saved into while omc took its time to fail.
TEST_CASE("a new model whose omc can't start leaves no file behind (#382)", "[articula]") {
  const Store store;
  const fs::path dir = store.home.parent_path() / "lab";
  fs::create_directories(dir);
  std::ofstream(dir / "Kept.mo") << "model Kept\nend Kept;\n";
  // a fake paperboatd that runs no omc: every request refused, as with no backend
  const std::string why = "no backend can run omc@1.27.1: podman: podman is not installed; native: omc is not on PATH";
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", store.socket.c_str());
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(listener, 4) == 0);
  std::atomic<bool> done{false};
  const std::string saved = "model Saved\n  Real x;\nend Saved;\n";
  struct Into {
    std::mutex m;
    fs::path p;
    fs::path load() {
      std::lock_guard l(m);
      return p;
    }
    void store(fs::path v) {
      std::lock_guard l(m);
      p = std::move(v);
    }
  } save_into;
  std::thread daemon([&] {
    for (pollfd p{listener, POLLIN, 0}; !done.load(); p.revents = 0) {
      if (::poll(&p, 1, 100) != 1) continue;
      const int c = ::accept(listener, nullptr, nullptr);
      if (c < 0) continue;
      std::string line;
      for (char ch; ::read(c, &ch, 1) == 1;) {
        if (ch != '\n') {
          line += ch;
          continue;
        }
        const json m = json::parse(line);
        line.clear();
        // while omc takes its time to fail, another window saves into the new model
        if (const fs::path f = save_into.load(); !f.empty()) std::ofstream(f) << saved;
        const std::string reply = json{{"id", m["id"]}, {"ok", false}, {"error", why}}.dump() + "\n";
        if (::write(c, reply.data(), reply.size()) < 0) break;
      }
      ::close(c);
    }
  });
  {
    mo::Omc omc;
    REQUIRE(op(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
    for (const std::string file : {"Decay.mo", "models/Decay.mo", "models/deeper/Decay.mo"}) {
      INFO(file);
      const json made = op(omc, {{"op", "open"}, {"file", file}, {"new", true}});
      CHECK(made["ok"] == false);
      CHECK_THAT(made.value("error", ""), Catch::Matchers::ContainsSubstring("no backend can run omc"));
      CHECK_FALSE(fs::exists(dir / file));
      CHECK_FALSE(fs::exists(dir / "models"));
    }
    // saved into while omc took its time to fail: the user's work now, kept with its folders, as it was saved
    save_into.store(dir / "work" / "Decay.mo");
    const json changed = op(omc, {{"op", "open"}, {"file", "work/Decay.mo"}, {"new", true}});
    save_into.store({});
    CHECK(changed["ok"] == false);
    REQUIRE(fs::exists(dir / "work" / "Decay.mo"));
    CHECK(read_text(dir / "work" / "Decay.mo") == saved);
    // a file that was there: kept, as it was
    CHECK(op(omc, {{"op", "open"}, {"file", "Kept.mo"}})["ok"] == false);
    CHECK(read_text(dir / "Kept.mo") == "model Kept\nend Kept;\n");
    // New model with a name that is there: refused with the file's name, not opened as if it had been made
    const json taken = op(omc, {{"op", "open"}, {"file", "Kept.mo"}, {"new", true}});
    CHECK(taken["ok"] == false);
    CHECK_THAT(taken.value("error", ""), Catch::Matchers::ContainsSubstring("Kept.mo already exists"));
    CHECK(read_text(dir / "Kept.mo") == "model Kept\nend Kept;\n");
    op(omc, {{"op", "close_workspace"}});
  }
  done = true;
  daemon.join();
  ::close(listener);
}
#endif
