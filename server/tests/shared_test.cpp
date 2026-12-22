// What a guest of a shared hub may do: every op of the server, the files a guest names, HTTP, and what writes.
#include "support.hpp"

#include <functional>
#include <regex>

#include "../src/shared.hpp"

namespace {

// A hub with a model in it and in a folder, a settings file in its hidden folder, and another folder outside it.
struct Hub {
  fs::path base = fs::temp_directory_path() / ("articula-shared-test-" + std::to_string(mo::free_port()));
  fs::path root, outside;
  mo::Shared shared;
  explicit Hub(bool run = false) {
    fs::remove_all(base);
    fs::create_directories(base / "furuta-lab" / "parts");
    fs::create_directories(base / "furuta-lab" / ".paperboat");
    fs::create_directories(base / "outside");
    root = fs::canonical(base / "furuta-lab");
    outside = fs::canonical(base / "outside");
    for (const fs::path& f : {root / "Tank.mo", root / "parts" / "Arm.mo", outside / "Secret.mo"})
      std::ofstream(f) << "model " << f.stem().string() << " end " << f.stem().string() << ";\n";
    std::ofstream(root / ".paperboat" / "hub.toml") << "id = \"furuta\"\n";
    shared = {"token-1", run, "", root};
  }
  ~Hub() { fs::remove_all(base); }
  std::string at(const std::string& rel) const { return (root / rel).string(); }
};

// Every field an op takes a file or a folder by, each a good one: a row reads those of its op.
json request_of(const Hub& hub, const std::string& op) {
  return {{"op", op},
          {"file", hub.at("Tank.mo")},
          {"path", hub.at("Tank.mo")},
          {"root", hub.root.string()},
          {"parent", hub.root.string()},
          {"dir", hub.at("parts")},
          {"targetDir", hub.at("parts")},
          {"to", hub.at("parts")},
          {"folder", hub.at("parts")},
          {"out", hub.at("parts/out")},
          {"files", {hub.at("Tank.mo")}},
          {"expr", "getClassNames()"}};
}

// The refusal's id, "" when the guest may have it.
std::string refusal(const std::function<void()>& asked) {
  try {
    asked();
  } catch (const mo::Said& e) {
    return e.id.substr(std::string("articula.msg.").size());
  }
  return "";
}
std::string refusal(const mo::Shared& shared, const json& request) {
  return refusal([&] { mo::guest_op(shared, request); });
}

// Every op of the server, by what a guest gets where code may not run: "" runs, else the refusal. An op the server
// gains goes here and into the table of shared.cpp.
const std::map<std::string, std::set<std::string>> kOps = {
    {"", {"about",          "build_fresh", "cancel",       "config",          "create_class", "delete_class",
          "delete_package", "diagram",     "draw",         "duplicate_class", "example_copy", "examples",
          "get_messages",   "git",         "icon",         "move_class",      "new_package",  "open",
          "package_pack",   "packages",    "parse_text",   "read_data",       "read_file",    "recent",
          "rename_class",   "settings",    "trash_delete", "trash_empty",     "trash_list",   "trash_restore",
          "tree",           "uses",        "workspace"}},
    {"needs-run", {"check_model", "export", "generate", "instantiate_model", "simulate", "transfer"}},
    {"use-draw", {"add_graphic", "omc", "order_icon", "save", "set_icon"}},
    {"host-only",
     {"app_open",
      "apps",
      "close_workspace",
      "connect",
      "example_open",
      "hub_files",
      "hub_new",
      "hub_open_malachite",
      "hubs",
      "make_machine",
      "manage_runtimes",
      "open_folder",
      "open_packages",
      "open_simplicial",
      "package_check",
      "package_install",
      "package_install_made",
      "package_install_state",
      "package_make",
      "package_plan",
      "recent_forget",
      "sessions",
      "settings_write"}},
};

}  // namespace

TEST_CASE("a shared start is the one with a token", "[shared]") {
  const Hub hub;
  CHECK_FALSE(mo::shared_from_env(hub.root));
  SetEnv token("ARTICULA_SHARED_TOKEN", "s3cret"), run("ARTICULA_SHARED_RUN", "1"),
      hold("ARTICULA_HOLD_URL", "http://127.0.0.1:1/_hold");
  const auto shared = mo::shared_from_env(hub.base / "furuta-lab" / ".");
  REQUIRE(shared);
  CHECK(shared->run);
  CHECK(shared->hold_url == "http://127.0.0.1:1/_hold");
  CHECK(shared->root == hub.root);
  CHECK(mo::token_matches(*shared, "s3cret"));
  for (const char* wrong : {"", "s3cre", "s3cret ", "S3cret", "s3crets3cret"})
    CHECK_FALSE(mo::token_matches(*shared, wrong));
  CHECK_FALSE(mo::token_matches(mo::Shared{}, ""));
}

TEST_CASE("every op of the server has a row in the guest's table", "[shared]") {
  const std::string source = read_text(fs::path(ARTICULA_TEST_DATA) / ".." / ".." / "src" / "server.cpp");
  // the table of ops(), and the ones answered beside it
  static const std::regex name(R"re(\{"([a-z_]+)", \{\.run|(?:\bop|\["op"\]) == "([a-z_]+)")re");
  std::set<std::string> server{"draw"};  // the diagram's edit: its row is here before the server has it
  for (std::sregex_iterator it(source.begin(), source.end(), name), end; it != end; ++it)
    server.insert((*it)[1].matched ? (*it)[1].str() : (*it)[2].str());
  REQUIRE(server.size() > 60);  // the reading of server.cpp still finds them
  std::set<std::string> listed;
  for (const auto& [answer, ops] : kOps) listed.insert(ops.begin(), ops.end());
  CHECK(listed == server);
  const std::vector<std::string> rows = mo::guest_rows();
  CHECK(std::set<std::string>(rows.begin(), rows.end()) == server);
}

TEST_CASE("a guest gets what the table says, and no op it doesn't list", "[shared]") {
  const Hub closed, open(true);
  for (const auto& [answer, ops] : kOps)
    for (const std::string& op : ops) {
      INFO(op);
      CHECK(refusal(closed.shared, request_of(closed, op)) == answer);
      CHECK(refusal(open.shared, request_of(open, op)) == (answer == "needs-run" ? "" : answer));
    }
  CHECK(refusal(open.shared, {{"op", "a_new_one"}}) == "host-only");
  CHECK(refusal(open.shared, json::object()) == "host-only");
  json install = request_of(closed, "packages");
  for (const char* action : {"install", "upgrade", "index", "msl-offer", "msl-answer"}) {
    install["action"] = action;
    CHECK(refusal(open.shared, install) == "host-only");
  }
}

TEST_CASE("a guest names files of the hub only, none hidden and none through a link", "[shared]") {
  const Hub hub(true);
  std::error_code linked;
  fs::create_symlink(hub.outside / "Secret.mo", hub.root / "Link.mo", linked);
  fs::create_directory_symlink(hub.outside, hub.root / "away", linked);

  std::vector<std::string> bad = {(hub.outside / "Secret.mo").string(),
                                  hub.at("../outside/Secret.mo"),
                                  hub.at("parts/../Tank.mo"),
                                  hub.at(".paperboat/x.mo"),
                                  hub.at(".git/hooks/x.mo"),
                                  "~/x.mo",
                                  ""};
  if (!linked) bad.insert(bad.end(), {hub.at("Link.mo"), hub.at("away/Secret.mo"), hub.at("away/New.mo")});
  for (const std::string& file : bad) {
    INFO(file);
    for (const char* op : {"create_class", "duplicate_class", "rename_class", "delete_class", "move_class"}) {
      json in = request_of(hub, op);
      in["file"] = file;
      CHECK(refusal(hub.shared, in) == "outside-workspace");
    }
    if (file.empty()) continue;  // open with no file: the server's own, or none
    CHECK(refusal(hub.shared, {{"op", "open"}, {"file", file}}) == "outside-workspace");
    CHECK(refusal(hub.shared, {{"op", "transfer"}, {"out", file}}) == "outside-workspace");
  }
  // where an op reads a relative path from the server's own directory, only an absolute one is taken
  CHECK(refusal(hub.shared, {{"op", "create_class"}, {"file", "New.mo"}}) == "outside-workspace");
  CHECK(refusal(hub.shared, {{"op", "read_file"}, {"file", "Tank.mo"}}) == "outside-workspace");
  CHECK(refusal(hub.shared, {{"op", "git"}, {"root", hub.outside.string()}}) == "outside-workspace");
  CHECK(refusal(hub.shared, {{"op", "create_class"}, {"file", hub.at("notes.txt")}}) == "not-mo");
  CHECK(refusal(hub.shared, {{"op", "read_file"}, {"file", hub.at(".paperboat/x.mo")}}) == "outside-workspace");
  // a library's file: the op's own check reads nothing else outside the hub
  CHECK(refusal(hub.shared, {{"op", "read_file"}, {"file", (hub.outside / "Secret.mo").string()}}).empty());
}

TEST_CASE("an op says whether it can write a .mo file of the hub", "[shared]") {
  const Hub hub(true);
  const auto writes = [&](const json& in) { return mo::guest_op(hub.shared, in); };
  CHECK_FALSE(writes({{"op", "open"}}));
  CHECK(writes({{"op", "open"}, {"content", "model Tank end Tank;"}}));  // into the file the server was started on
  CHECK_FALSE(writes({{"op", "open"}, {"file", hub.at("Tank.mo")}}));
  CHECK(writes({{"op", "open"}, {"file", "parts/New.mo"}}));
  CHECK(writes({{"op", "open"}, {"file", hub.at("Tank.mo")}, {"content", "model Tank end Tank;"}}));
  CHECK(writes(request_of(hub, "rename_class")));
  CHECK(writes(request_of(hub, "trash_restore")));
  CHECK_FALSE(writes(request_of(hub, "trash_empty")));
  CHECK_FALSE(writes(request_of(hub, "simulate")));
  CHECK(writes({{"op", "transfer"}, {"out", "exports/Tank.flat.mo"}}));
  CHECK_FALSE(writes({{"op", "transfer"}, {"out", "exports/Tank.fmu"}}));
}

TEST_CASE("a guest writes nothing in the hub's packages, nor in a hub inside it", "[shared]") {
  const Hub hub(true);
  for (const char* dir : {"packages/rig", "vendor/lib", "inner/.paperboat", "real-deps", "more/deeper/.paperboat"})
    fs::create_directories(hub.root / dir);
  std::ofstream(hub.root / "inner" / ".paperboat" / "hub.toml") << "id = \"inner\"\n";
  std::ofstream(hub.root / "more" / "deeper" / ".paperboat" / "hub.toml") << "id = \"deeper\"\n";
  std::ofstream(hub.root / "packages" / "rig" / "Gear.mo") << "model Gear end Gear;\n";
  std::error_code linked;
  fs::create_directory_symlink(hub.root / "real-deps", hub.root / "deps", linked);
  const auto names = [&](const std::string& toml) { std::ofstream(hub.root / ".paperboat" / "hub.toml") << toml; };
  names("id = \"furuta\"\n[[package]]\n\"path\" = 'Vendor/lib'\n[[package]]\npath=\"deps/\"\n");
  const auto asked = [&](const char* op, const char* field, const std::string& value) {
    json in = request_of(hub, op);
    in[field] = value;
    return refusal(hub.shared, in);
  };

  std::vector<std::string> theirs = {"packages", "packages/rig", "vendor/lib", "inner"};
  if (!linked) theirs.push_back("real-deps");
  for (const std::string& dir : theirs) {
    INFO(dir);
    const std::string folder = hub.at(dir), file = hub.at(dir + "/New.mo");
    for (const char* op : {"create_class", "duplicate_class", "rename_class", "delete_class", "move_class", "open"})
      CHECK(asked(op, "file", file) == "hub-packages");
    CHECK(asked("move_class", "targetDir", folder) == "hub-packages");
    CHECK(asked("new_package", "parent", folder) == "hub-packages");
    CHECK(asked("delete_package", "dir", folder) == "hub-packages");
    CHECK(asked("example_copy", "to", folder) == "hub-packages");
    CHECK(asked("package_pack", "to", folder) == "hub-packages");
    CHECK(asked("generate", "out", folder) == "hub-packages");
    CHECK(asked("transfer", "out", file) == "hub-packages");
  }
  // a new package that would take a package folder's name, and a folder that goes with one inside it
  json taken = request_of(hub, "new_package");
  taken["name"] = "packages";
  CHECK(refusal(hub.shared, taken) == "hub-packages");
  CHECK(asked("delete_package", "dir", hub.at("vendor")) == "hub-packages");
  CHECK(asked("delete_package", "dir", hub.at("more")) == "hub-packages");
  // reading stays, and so does writing beside them
  CHECK(asked("read_file", "file", hub.at("packages/rig/Gear.mo")).empty());
  CHECK(asked("open", "file", hub.at("packages/rig/Gear.mo")).empty());
  CHECK(asked("create_class", "file", hub.at("vendor/New.mo")).empty());
  CHECK(asked("create_class", "file", hub.at("packages-of-mine.mo")).empty());

  // the trash: what was in a package comes back by the host's hand only
  mo::trash::Folder bin(hub.root, hub.root / ".paperboat" / "trash", "Articula");
  const std::string package = bin.put("packages/rig/Gear.mo")["id"], own = bin.put("parts/Arm.mo")["id"];
  CHECK(asked("trash_restore", "entry", package) == "hub-packages");
  CHECK(asked("trash_restore", "entry", own).empty());

  // while hub.toml is empty (a sync client's placeholder) the last list read stands
  names("");
  CHECK(asked("create_class", "file", hub.at("vendor/lib/New.mo")) == "hub-packages");
  CHECK(asked("create_class", "file", hub.at("parts/New.mo")).empty());
  // with none ever read, a guest writes nothing
  const mo::Shared unread{"token-1", true, "", hub.outside};
  const std::string there = (hub.outside / "New.mo").string();
  CHECK(refusal(unread, {{"op", "create_class"}, {"file", there}}) == "hub-unread");
  CHECK(refusal([&] { mo::guest_http(unread, "POST", "/api/screenshot"); }) == "hub-unread");
  CHECK(refusal(unread, {{"op", "open"}, {"file", (hub.outside / "Secret.mo").string()}}).empty());
}

TEST_CASE("over HTTP a guest gets the app, a hub file's preview and the screenshots", "[shared]") {
  const Hub hub;
  const auto http = [&](const char* method, const char* path, const std::string& name = {}) {
    return refusal([&] { mo::guest_http(hub.shared, method, path, name); });
  };
  CHECK(http("GET", "/").empty());
  CHECK(http("HEAD", "/assets/app.js").empty());
  CHECK(http("GET", "/api/screenshot").empty());
  CHECK(http("POST", "/api/screenshot").empty());
  CHECK(http("GET", "/api/file", "parts/Arm.mo").empty());
  CHECK(http("GET", "/api/file", ".paperboat/hub.toml") == "outside-workspace");
  CHECK(http("GET", "/api/file", "../outside/Secret.mo") == "outside-workspace");
  CHECK(http("GET", "/api/file") == "outside-workspace");
  CHECK(http("POST", "/api/settings") == "host-only");
  CHECK(http("GET", "/api/settings") == "host-only");
  CHECK(http("POST", "/api/file", "Tank.mo") == "host-only");
  CHECK(http("DELETE", "/") == "host-only");
}

TEST_CASE("a guest's recent files are the hub's, without the host's home", "[shared]") {
  const Hub hub;
  const json result{{"version", 1},
                    {"home", "/home/host"},
                    {"recent",
                     {{{"kind", "file"}, {"path", hub.at("Tank.mo")}},
                      {{"kind", "file"}, {"path", (hub.outside / "Secret.mo").string()}},
                      {{"kind", "hub"}, {"path", hub.root.string()}},
                      {{"kind", "folder"}, {"path", hub.base.string()}}}}};
  const json kept = mo::guest_result(hub.shared, "recent", result);
  CHECK_FALSE(kept.contains("home"));
  REQUIRE(kept["recent"].size() == 2);
  CHECK(kept["recent"][0]["path"] == hub.at("Tank.mo"));
  CHECK(kept["recent"][1]["path"] == hub.root.string());
  CHECK(mo::guest_result(hub.shared, "tree", result) == result);
}
