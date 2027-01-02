// What a guest of a shared hub may do: every op of the server, the files a guest names, HTTP, and what writes.
#include "support.hpp"

#include <atomic>
#include <condition_variable>
#include <functional>
#include <future>
#include <regex>
#include <utility>

#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>

#include <catch2/generators/catch_generators.hpp>
#include <ixwebsocket/IXHttpClient.h>
#include <ixwebsocket/IXHttpServer.h>
#include <paperboat/files/files.hpp>

#include "../src/runs.hpp"
#include "../src/shared.hpp"
#include "../src/state.hpp"
#include "articula/posix.hpp"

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
          {"example", "modelica/tank"},
          {"expr", "getClassNames()"}};
}

// The host's Paperboat, which answers `list --guest <the hub>` with `rows` (none: 0.15.1, which has no list and says so in
// these words, on stdout, with 2), the examples and the packages that bring a library
struct HostPaperboat {
  fs::path cli;
  SetEnv bin;
  HostPaperboat(const Hub& hub, const std::optional<json>& rows, const json& examples = json::array())
      : cli(hub.base / "paperboat"), bin("PAPERBOAT_BIN", cli.string()) {
    const json owned = json::array({{{"kind", "modelica-library"}, {"name", "Named"}, {"owner", "named-in-hub"}},
                                    {{"kind", "modelica-library"}, {"name", "Heat"}, {"owner", "heat"}},
                                    {{"kind", "modelica-library"}, {"name", "Thesis"}, {"owner", "thesis"}}});
    std::ofstream(hub.base / "no-command.json") << R"({
  "error": "no command 'list' · paperboat help lists them",
  "msg": "paperboat.msg.no-command"
}
)";
    std::ofstream(cli) << "#!/bin/sh\ncase \"$*\" in\n"
                       << (rows
                               ? "  \"list --guest " + hub.root.string() + " --json\") echo '" + rows->dump() + "' ;;\n"
                               : "")
                       << "  \"example list --app articula --index --json\") echo '" << examples.dump() << "' ;;\n"
                       << "  \"addon list modelica-library --json\") echo '" << owned.dump() << "' ;;\n"
                       << "  *) cat '" << (hub.base / "no-command.json").string() << "'; exit 2 ;;\nesac\n";
    fs::permissions(cli, fs::perms::owner_all);
  }
};

json row_of(const std::string& id, bool installed = true) {
  const std::string kind = id.substr(0, id.find(':')), rest = id.substr(id.find(':') + 1);
  json row = {{"id", id}, {"kind", kind}, {"installed", installed}};
  if (kind != "runtime") row["package"] = rest.substr(0, rest.find('/'));
  return row;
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
    {"",
     {"about",
      "build_fresh",
      "cancel",
      "check_model",
      "class_uses",
      "code",
      "config",
      "create_class",
      "delete_class",
      "delete_package",
      "diagram",
      "draw",
      "duplicate_class",
      "example_copy",
      "examples",
      "folder_parts",
      "git",
      "icon",
      "instantiate_model",
      "library_parts",
      "load_part",
      "move_class",
      "new_package",
      "omc",
      "open",
      "packages",
      "parse_text",
      "parts",
      "read_data",
      "read_file",
      "recent",
      "rename_class",
      "run_result",
      "settings",
      "trash_delete",
      "trash_empty",
      "trash_list",
      "trash_restore",
      "tree",
      "uses",
      "workspace",
      "inputs",
      "components",
      "catch_up",
      "runs",
      "boards",
      "board_put",
      "board_rename",
      "board_remove",
      "board_pin",
      "board_keep_pin",
      "board_forget_pin",
      "added",
      "delete_file"}},
    {"needs-run", {"allow_code", "export", "generate", "run_pin", "runs_remove", "simulate", "transfer"}},
    {"use-draw", {"put_back", "save", "set_diagram", "set_graphic", "set_icon"}},
    {"host-only",
     {"app_open",
      "app_reopen",
      "apps",
      "close_workspace",
      "connect",
      "example_open",
      "hub_files",
      "hubs",
      "list",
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
      "package_pack",
      "package_plan",
      "prepare_save",
      "recent_forget",
      "save_prepared",
      "save_typed",
      "saved_prepared",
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
  std::set<std::string> server;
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
  for (const Hub* hub : {&closed, &open}) {
    const HostPaperboat host(*hub, json::array({row_of("example:modelica/tank")}),
                             json::array({{{"id", "modelica/tank"}}}));
    for (const auto& [answer, ops] : kOps)
      for (const std::string& op : ops) {
        INFO(op);
        // running, and allowing what runs, are for guests of a hub shared for that
        const bool runs = hub == &open && answer == "needs-run";
        CHECK(refusal(hub->shared, request_of(*hub, op)) == (runs ? "" : answer));
      }
  }
  CHECK(refusal(open.shared, {{"op", "a_new_one"}}) == "host-only");
  CHECK(refusal(open.shared, json::object()) == "host-only");
  json install = request_of(closed, "packages");
  for (const char* action : {"install", "upgrade", "index", "msl-offer", "msl-answer"}) {
    install["action"] = action;
    CHECK(refusal(open.shared, install) == "host-only");
  }
}

TEST_CASE("a guest's omc calls only read", "[shared]") {
  for (const char* expr :
       {"getClassNames()", "getClassNames(Modelica.Blocks, recursive=true)", "getNthConnection(Furuta.Rig, 1)",
        "getParameterValue(Rig, \"a.b\")", "getComponentModifierValue(Rig, r1.R.start)", "getModelInstance(Rig)",
        " getClassRestriction ( 'Odd name'.Part ) ", "isReplaceable(Furuta.Rig)",
        "uriToFilename(\"modelica://Furuta/a \\\" ).png\")", "getErrorString()"}) {
    INFO(expr);
    CHECK(mo::reads_only(expr));
  }
  for (const char* expr :
       {"", "getClassNames", "addComponent(r, Modelica.Blocks.Math.Gain, Rig)", "setParameterValue(Rig, p, 1)",
        "loadFile(\"/etc/passwd\")", "loadModel(Modelica)", "buildModelFMU(Rig)", "dumpXMLDAE(Rig)",
        "getClassNames(loadModel(Rig))", "getParameterValue(Rig, f())", "getModelInstance(Rig, \"(p = f())\")",
        "getModelInstance(Rig, prettyPrint=true)", "getModelInstance(\"Rig\")", "list(Rig); system(\"x\")",
        "getClassNames(x := 1)", "getClassNames({Rig})", "getClassNames(1 + f(2))", "getClassNames(Rig) list(Rig)",
        "OpenModelica.Scripting.getClassNames()", "getClassNames(\"open)", "system(\"getClassNames()\")",
        // what stands in a matrix, and behind it
        "getClassNames([Rig; Tank])", "getClassNames([Rig; system(\"x\")])", "getClassNames(Rig]; system(\"x\")",
        "getClassNames('\"'); system(\"x\") //\"", "getClassNames(Rig /*\"*/); system(\"x\") /*\"*/",
        "getClassNames('['); system(\"x\"); getClassNames(']')"}) {
    INFO(expr);
    CHECK_FALSE(mo::reads_only(expr));
  }
  CHECK_FALSE(mo::reads_only("list(\"" + std::string(1 << 20, 'x')));  // however long, it is read once through

  // a check and a load run nothing of the model's: any guest's, as omc screens what a check evaluates (guard.hpp)
  const Hub closed, open(true);
  const std::string load = "loadFile(\"" + closed.root.generic_string() + "/parts/Arm.mo\")";
  for (const std::string& expr : {std::string("checkModel(Rig)"), std::string("instantiateModel(Furuta.Rig)"),
                                  std::string("loadModel(Modelica)"), load}) {
    INFO(expr);
    CHECK(refusal(closed.shared, {{"op", "omc"}, {"expr", expr}}).empty());
  }
  for (const json& expr : {json("checkModel(Rig, additionalFlags=\"x\")"), json("addClassAnnotation(Rig)"), json(7),
                           json("loadModel(f())"), json("loadModel(Modelica, {\"4.0.0\"})")})
    CHECK(refusal(open.shared, {{"op", "omc"}, {"expr", expr}}) == "use-draw");
}

// A guest's page draws a matrix into the live text (`draw`), which asks omc nothing; omc itself takes none from it.
TEST_CASE("a guest's matrix goes into the text, and into no call of omc", "[shared]") {
  const Hub hub(true);
  struct Served {  // as a shared server is, for this test alone
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  mo::server_state().shared = hub.shared;
  mo::Omc omc;  // never started: each is refused before it is asked
  const std::string text = "model Rig\n  S s;\nend Rig;\n";
  const auto draws = [&](const std::string& expr) {
    return op(omc, {{"id", 1},
                    {"op", "draw"},
                    {"path", hub.at("Rig.mo")},
                    {"model", "Rig"},
                    {"text", text},
                    {"edit", {{"exprs", {expr}}}}});
  };
  const std::string set = "setComponentModifierValue(Rig, s.A, $Code(=";
  const json drawn = draws(set + "[0, 1; -2, -3]))");
  INFO(drawn.dump());
  REQUIRE(drawn["ok"] == true);
  CHECK(drawn["result"]["text"] == "model Rig\n  S s(A = [0, 1; -2, -3]);\nend Rig;\n");
  CHECK(op(omc, {{"id", 1}, {"op", "omc"}, {"expr", set + "[0, 1; -2, -3]))"}})["msg"] == "articula.msg.use-draw");

  for (const std::string& call : {"system(\"touch x\")", "loadString(\"model X end X;\")"})
    for (const std::string& expr :
         {set + "[0, 1; 2, 3]; " + call + "))", set + "[0, 1; 2, 3])); " + call, set + "[0, 1; 2, 3)]; " + call,
          set + "[0; 1] /*\"*/)); " + call + " /*\"*/", set + "'\"')); " + call + " //\""}) {
      INFO(expr);
      CHECK(op(omc, {{"id", 1}, {"op", "omc"}, {"expr", expr}})["msg"] == "articula.msg.use-draw");
      CHECK(draws(expr)["ok"] == false);
    }
}

TEST_CASE("a guest's loadFile reads a model file of the hub and no other", "[shared]") {
  const Hub hub(true);
  std::ofstream(hub.root / "notes.txt") << "n";
  std::ofstream(hub.root / ".paperboat" / "Own.mo") << "model Own end Own;";
  fs::create_directory_symlink(hub.outside, hub.root / "away");
  const auto load = [&](const std::string& file) {
    return refusal(hub.shared, {{"op", "omc"}, {"expr", "loadFile(" + file + ")"}});
  };
  const std::string root = hub.root.generic_string();
  CHECK(load("\"" + root + "/Tank.mo\"").empty());
  CHECK(load("\"" + root + "/notes.txt\"") == "not-mo");
  for (const std::string& file :
       {"\"" + hub.outside.generic_string() + "/Secret.mo\"", "\"" + root + "/away/Secret.mo\"",
        "\"" + root + "/../outside/Secret.mo\"", "\"" + root + "/.paperboat/Own.mo\"", std::string("\"Tank.mo\""),
        std::string("\"\""), std::string("Tank"), "\"" + root + "/Tank.mo\\x2f..\""}) {
    INFO(file);
    CHECK(load(file) == "host-only");
  }
  // more than the one file is not loadFile as the page calls it
  CHECK(load("\"" + root + "/Tank.mo\", \"UTF-8\"") == "use-draw");
}

TEST_CASE("what omc read of the hub is loaded again once it changed, and kept while it doesn't parse",
          "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Hub hub;
  const fs::path package = hub.root / "Rig" / "package.mo", part = hub.root / "Rig" / "Part.mo";
  fs::create_directories(package.parent_path());
  std::ofstream(package) << "package Rig end Rig;\n";
  const auto write = [&](const std::string& value) {
    std::ofstream(part) << "within Rig;\nmodel Part\n  parameter Real x = " << value << ";\nend Part;\n";
  };
  write("1");
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  struct Served {  // as a shared server is, for this test alone
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  mo::server_state().shared = hub.shared;
  REQUIRE(omc.call("loadFile(" + mo::quote(package.string()) + ")") == "true");
  const auto x = [&] {  // as a page asks: every job that reads classes loads again first
    return op(omc, {{"id", 1}, {"op", "omc"}, {"expr", "getParameterValue(Rig.Part, \"x\")"}})["result"];
  };
  std::vector<std::string> logged;  // the Console's
  omc.on_log([&](const mo::OmcMessage& message) { logged.push_back(message.text); });
  CHECK(x() == "\"1\"");
  write("22");  // a file of the package, loaded with it: as the live text's writer leaves it
  CHECK(x() == "\"22\"");
  logged.clear();
  write("(");  // half typed
  CHECK(x() == "\"22\"");
  CHECK(logged.empty());
  write("333");
  CHECK(x() == "\"333\"");
}

TEST_CASE("while one person's run goes, another's run is refused at once, and what the folder's code asks of omc waits",
          "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Hub hub(true);
  const fs::path slow = hub.root / "Slow.mo", tank = hub.root / "Tank.mo", rig = hub.root / "Rig" / "package.mo";
  std::ofstream(slow) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  fs::create_directories(rig.parent_path());
  // code that runs a program, another text each time this test runs: allowed only by what the test does
  std::ofstream(rig) << "package Rig \"" << std::chrono::system_clock::now().time_since_epoch().count()
                     << "\"\n  function Read\n    output Integer n;\n"
                        "    external \"C\" n = system(\"touch ran\") annotation(Include=\"#include <stdlib.h>\");\n"
                        "  end Read;\n  model M\n    Real y[Read() + 1] = {1};\n  end M;\nend Rig;\n";
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  for (const fs::path& file : {slow, tank, rig})
    REQUIRE(omc.call("loadFile(" + mo::quote(file.string()) + ")") == "true");
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  fs::remove(marker);

  mo::server_state().shared = hub.shared;
  std::atomic<bool> simulating = false;
  const mo::Session ada{[&](const std::string& text) {
                          if (json::parse(text).value("stage", "") == "simulating") simulating = true;
                        },
                        {},
                        {"a1", "Ada", 2}},
      bo{{}, {}, {"b1", "Bo", 3}};
  const auto asks = [&](json request) {
    return std::async(std::launch::async, [&omc, &bo, request = std::move(request)] { return op(omc, request, bo); });
  };
  auto run = std::async(std::launch::async, [&] {
    return op(
        omc,
        {{"id", 1}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e9}, {"intervals", 1000000}, {"tolerance", 1e-10}},
        ada);
  });
  for (int i = 0; i < 1200 && !simulating; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(simulating);

  // another's run is refused and never started, also when a file of the hub changed meanwhile, and told so at once
  auto second = asks({{"id", 2}, {"op", "simulate"}, {"model", "Rig.M"}, {"stop", 1}});
  REQUIRE(second.wait_for(std::chrono::seconds(20)) == std::future_status::ready);
  CHECK(second.get().value("msg", "") == "articula.msg.run-busy");
  const std::string was = read_text(tank);
  std::ofstream(tank) << "model Tank \"typed during the run\"\nend Tank;\n";
  auto third = asks({{"id", 3}, {"op", "simulate"}, {"model", "Rig.M"}, {"stop", 1}});
  REQUIRE(third.wait_for(std::chrono::seconds(20)) == std::future_status::ready);
  CHECK(third.get().value("msg", "") == "articula.msg.run-busy");
  std::ofstream(tank) << was;
  // the folder's code waits for the run as every other call does: whoever ran has allowed it for the share
  auto read = asks({{"id", 5}, {"op", "omc"}, {"expr", "getModelInstance(Rig.M)"}});
  CHECK(read.wait_for(std::chrono::seconds(2)) == std::future_status::timeout);
  REQUIRE(op(omc, {{"id", 6}, {"op", "cancel"}}, ada)["ok"] == true);
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json ended = run.get();  // stopped before its first row, or after some
  CHECK((ended.value("msg", "") == "articula.msg.cancelled" || ended["result"]["failure"]["kind"] == "stopped"));
  REQUIRE(read.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json reply = read.get();
  INFO(reply.dump().substr(0, 400));
  CHECK(reply["ok"] == true);
  CHECK(fs::exists(marker));
}

TEST_CASE("the live text isn't held while a write waits for a run", "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  ix::initNetSystem();
  const Hub hub(true);
  const fs::path slow = hub.root / "Slow.mo", tank = hub.root / "Tank.mo";
  std::ofstream(slow) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  std::mutex mutex;
  std::vector<std::string> heard;  // what the writer of the live text was told of the hold
  const int port = mo::free_port();
  ix::HttpServer writer(port, "127.0.0.1");
  writer.setOnConnectionCallback([&](ix::HttpRequestPtr request, std::shared_ptr<ix::ConnectionState>) {
    std::lock_guard lock(mutex);
    if (json::parse(request->body).contains("held")) heard.push_back(request->body);
    return std::make_shared<ix::HttpResponse>(200, "", ix::HttpErrorCode::Ok, ix::WebSocketHttpHeaders{}, "");
  });
  REQUIRE(writer.listen().first);
  writer.start();
  const auto said = [&] {
    std::lock_guard lock(mutex);
    return heard;
  };
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", hub.root.string()}})["ok"] == true);
  for (const fs::path& file : {slow, tank}) REQUIRE(omc.call("loadFile(" + mo::quote(file.string()) + ")") == "true");
  mo::server_state().shared = hub.shared;
  mo::server_state().shared->hold_url = "http://127.0.0.1:" + std::to_string(port) + "/_hold";
  std::atomic<bool> simulating = false;
  const mo::Session ada{[&](const std::string& text) {
                          if (json::parse(text).value("stage", "") == "simulating") simulating = true;
                        },
                        {},
                        {"a1", "Ada", 2, {}, "s1"}},
      bo{{}, {}, {"b1", "Bo", 3}};
  auto run = std::async(std::launch::async, [&] {
    return op(
        omc,
        {{"id", 1}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e9}, {"intervals", 1000000}, {"tolerance", 1e-10}},
        ada);
  });
  for (int i = 0; i < 1200 && !simulating; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(simulating);

  auto renames = std::async(std::launch::async, [&] {
    return op(omc, {{"id", 2}, {"op", "rename_class"}, {"file", tank.string()}, {"name", "Tank"}, {"newName", "Pond"}},
              bo);
  });
  CHECK(renames.wait_for(std::chrono::seconds(2)) == std::future_status::timeout);
  CHECK(said().empty());  // held, it would take nobody's typing until the run ends
  REQUIRE(op(omc, {{"id", 3}, {"op", "cancel"}}, ada)["ok"] == true);
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  run.get();
  REQUIRE(renames.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json renamed = renames.get();
  INFO(renamed.dump().substr(0, 400));
  CHECK(renamed["ok"] == true);
  CHECK(said() == std::vector<std::string>{R"({"held":true})", R"({"held":false,"moved":[["Tank.mo","Pond.mo"]]})"});
  mo::server_state().shared.reset();
  op(omc, {{"op", "close_workspace"}});
  writer.stop();
}

TEST_CASE("a shared hub's simulation ends with the sign-in of who started it", "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  ix::initNetSystem();
  const Hub hub(true);
  const fs::path slow = hub.root / "Slow.mo";
  std::ofstream(slow) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  std::atomic<int> status = 200, asked = 0;  // the front's answer to `may`, and how often it was asked about Ada's
  const int port = mo::free_port();
  ix::HttpServer front(port, "127.0.0.1");
  front.setOnConnectionCallback([&](ix::HttpRequestPtr request, std::shared_ptr<ix::ConnectionState>) {
    const bool may = request->body == R"({"may":"a1","session":"s1"})";
    if (may) ++asked;
    const int code = may ? status.load() : 200;
    return std::make_shared<ix::HttpResponse>(code, "", ix::HttpErrorCode::Ok, ix::WebSocketHttpHeaders{}, "");
  });
  REQUIRE(front.listen().first);
  front.start();
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  REQUIRE(omc.call("loadFile(" + mo::quote(slow.string()) + ")") == "true");
  mo::server_state().shared = hub.shared;
  mo::server_state().shared->hold_url = "http://127.0.0.1:" + std::to_string(port) + "/_hold";
  std::atomic<bool> simulating = false;
  const mo::Session ada{[&](const std::string& text) {
                          if (json::parse(text).value("stage", "") == "simulating") simulating = true;
                        },
                        {},
                        {"a1", "Ada", 2, {}, "s1"}};
  auto run = std::async(std::launch::async, [&] {
    return op(
        omc,
        {{"id", 1}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e9}, {"intervals", 1000000}, {"tolerance", 1e-10}},
        ada);
  });
  for (int i = 0; i < 1200 && !simulating; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(simulating);

  // a front that fails to answer says nothing: the run goes on
  status = 500;
  const int before = asked;
  CHECK(run.wait_for(std::chrono::seconds(4)) == std::future_status::timeout);
  CHECK(asked > before + 1);
  status = 403;
  const bool ends = run.wait_for(std::chrono::seconds(60)) == std::future_status::ready;
  CHECK(ends);
  if (!ends) op(omc, {{"id", 2}, {"op", "cancel"}}, ada);
  const json ended = run.get();  // stopped before its first row, or after some
  INFO(ended.dump().substr(0, 400));
  CHECK((ended.value("msg", "") == "articula.msg.cancelled" || ended["result"]["failure"]["kind"] == "stopped"));
  front.stop();
}

// OpenModelica holds one class of a name, whatever file the last page to open one had it from.
TEST_CASE("in a shared hub a run is of the file it names", "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Hub hub(true);
  const auto tank = [&](const char* folder, int area) {
    const fs::path file = hub.root / folder / "Tank.mo";
    fs::create_directories(file.parent_path());
    std::ofstream(file) << "model Tank\n  parameter Real A = " << area
                        << ";\n  Real h(start = 1, fixed = true);\nequation\n  A * der(h) = -sqrt(h);\nend Tank;\n";
    return file.string();
  };
  const std::string one = tank("one", 2), two = tank("two", 5);
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", hub.root.string()}})["ok"] == true);
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  mo::server_state().shared = hub.shared;
  const mo::Session ada{{}, {}, {"a1", "Ada", 2}};
  const auto level = [&](const std::string& file) {
    const json run =
        op(omc, {{"id", 1}, {"op", "simulate"}, {"model", "Tank"}, {"stop", 1}, {"from", file}, {"vars", {"h"}}}, ada);
    INFO(run.dump().substr(0, 400));
    REQUIRE(run["ok"] == true);
    return run["result"]["series"]["h"].back().get<double>();
  };
  for (const std::string& file : {one, two})
    REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", file}}, ada)["ok"] == true);
  CHECK(level(one) == Catch::Approx(0.5625).epsilon(0.001));
  CHECK(level(two) == Catch::Approx(0.81).epsilon(0.001));
  // so is all else that a page asks of a class: no page has its file loaded again, and takes the class from the other's
  for (const auto& [file, area] : {std::pair{one, "A = 2"}, std::pair{two, "A = 5"}, std::pair{one, "A = 2"}}) {
    const auto ask = [&](json in) {
      in["id"] = 3, in["model"] = "Tank", in["from"] = file;
      const json said = op(omc, in, ada);
      INFO(said.dump());
      REQUIRE(said["ok"] == true);
      return said["result"];
    };
    INFO(file);
    CHECK(ask({{"op", "omc"}, {"expr", "list(Tank)"}}).get<std::string>().find(area) != std::string::npos);
    CHECK(ask({{"op", "catch_up"}})["state"] == "same");
    CHECK(ask({{"op", "check_model"}})["equations"] == 1);
  }
  // but for a file that is gone, or without the class
  fs::remove(two);
  std::ofstream(hub.root / "one" / "Rod.mo") << "model Rod\nend Rod;\n";
  for (const std::string& file : {two, (hub.root / "one" / "Rod.mo").string()})
    CHECK(op(omc, {{"id", 4}, {"op", "check_model"}, {"model", "Tank"}, {"from", file}}, ada)["msg"] ==
          "articula.msg.other-file");
}

// Two people of a shared hub with sizes of their own don't take each other's build (#636).
TEST_CASE("in a shared hub each person's size gets its own build", "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Hub hub(true);
  const std::string file = (hub.root / "Sizes.mo").string();
  std::ofstream(file) << "model Sizes\n  parameter Integer n = 2;\n  Real x[n](each start = 1, each fixed = true);\n"
                         "equation\n  der(x) = -x;\nend Sizes;\n";
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", hub.root.string()}})["ok"] == true);
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  mo::server_state().shared = hub.shared;
  const mo::Session ada{{}, {}, {"a1", "Ada", 2}}, bo{{}, {}, {"b1", "Bo", 3}};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file}}, ada)["ok"] == true);
  const auto with = [&](const mo::Session& who, int n) {
    const json r = op(omc,
                      {{"id", 2},
                       {"op", "simulate"},
                       {"model", "Sizes"},
                       {"stop", 1},
                       {"from", file},
                       {"overrides", {{"n", n}}},
                       {"rerun", true}},
                      who);
    INFO(who.person.name << " " << n << " " << r.dump().substr(0, 600));
    REQUIRE(r["ok"] == true);
    const json& series = r["result"]["series"];
    CHECK(series.contains("x[" + std::to_string(n) + "]"));
    CHECK_FALSE(series.contains("x[" + std::to_string(n + 1) + "]"));
    return r["result"]["rebuilt"].get<bool>();
  };
  CHECK(with(ada, 3));
  CHECK_FALSE(with(bo, 3));  // the same size: the same build
  CHECK(with(bo, 4));
  CHECK(with(ada, 3));
}

// OpenModelica does one thing at a time, so one person's export or run waits for the other's (#651).
TEST_CASE("each person stops their own export or run, never the one it waits for", "[shared][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Hub hub(true);
  const fs::path slow = hub.root / "Slow.mo";
  // simulated until a late time tick by tick: for far longer than a test waits
  std::ofstream(slow)
      << "model Slow\n  Real x(start = 1, fixed = true);\n  discrete Integer n(start = 0, fixed = true);\n"
         "equation\n  der(x) = -x;\n  when sample(0, 0.01) then\n    n = pre(n) + 1;\n  end when;\nend "
         "Slow;\n";
  mo::Omc omc(mo::Omc::Options{.project = hub.root});
  struct Served {
    ~Served() { mo::server_state().shared.reset(); }
  } served;
  REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", hub.root.string()}})["ok"] == true);
  REQUIRE(omc.call("loadFile(" + mo::quote(slow.string()) + ")") == "true");
  mo::server_state().shared = hub.shared;
  const mo::Session ada{{}, {}, {"a1", "Ada", 2}}, bo{{}, {}, {"b1", "Bo", 3}};
  const auto running = [&] {
    return std::ranges::any_of(mo::posix::processes_in(omc.workdir()),
                               [](const auto& p) { return p.exe.starts_with(p.cwd + "/"); });
  };
  auto theirs = std::async(std::launch::async, [&] {
    return op(omc,
              {{"id", 2},
               {"op", "transfer"},
               {"kind", "linear"},
               {"model", "Slow"},
               {"out", "slow.jl"},
               {"at", 1e9},
               {"job", "j"}},
              ada);
  });
  for (int i = 0; i < 1200 && !running(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(running());

  // Bo's Stop, also with the name of Ada's export
  CHECK(op(omc, {{"id", 3}, {"op", "cancel"}, {"job", "j"}}, bo)["result"]["stopped"] == 0);
  // Bo's run waits for the export, and Bo's Stop ends that wait alone
  auto run =
      std::async(std::launch::async, [&] { return op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Slow"}}, bo); });
  CHECK(run.wait_for(std::chrono::seconds(2)) == std::future_status::timeout);
  CHECK(op(omc, {{"id", 5}, {"op", "cancel"}}, bo)["result"]["stopped"] == 0);
  REQUIRE(run.wait_for(std::chrono::seconds(20)) == std::future_status::ready);
  CHECK(run.get().value("msg", "") == "articula.msg.cancelled");
  CHECK(running());
  CHECK(theirs.wait_for(std::chrono::seconds(0)) == std::future_status::timeout);

  CHECK(op(omc, {{"id", 6}, {"op", "cancel"}, {"job", "j"}}, ada)["result"]["stopped"].get<int>() > 0);
  REQUIRE(theirs.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  CHECK(theirs.get().value("msg", "") == "articula.msg.export-stopped");
  CHECK_FALSE(fs::exists(hub.root / "slow.jl"));
  // the hub's run goes on when the page that asked for it is gone: the others watch it (#415)
  const mo::Session went{.push = [](const std::string&) {}, .person = bo.person, .there = [] { return false; }};
  CHECK(op(omc, {{"id", 7}, {"op", "simulate"}, {"model", "Slow"}}, went)["ok"] == true);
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
                                  hub.at(".Tank.mo.writing"),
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
    for (const char* op : {"simulate", "check_model", "catch_up", "transfer"})
      CHECK(refusal(hub.shared, {{"op", op}, {"model", "Secret"}, {"from", file}}) == "outside-workspace");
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

// A guest's Save as is `open` with the text, and their example a copy into a folder.
TEST_CASE("a guest writes no copy outside the hub, through a link or into an app's own folder", "[shared]") {
  const Hub hub(true);
  std::error_code linked;
  fs::create_directory_symlink(hub.outside, hub.root / "away", linked);
  std::vector<std::string> folders = {hub.outside.string(), hub.at("../outside"), hub.at(".paperboat"),
                                      hub.at(".malachite")};
  if (!linked) folders.push_back(hub.at("away"));
  for (const std::string& folder : folders) {
    INFO(folder);
    CHECK(refusal(hub.shared, {{"op", "open"}, {"file", folder + "/Copy.mo"}, {"content", "model Copy end Copy;"}}) ==
          "outside-workspace");
    CHECK(refusal(hub.shared, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", folder}}) ==
          "outside-workspace");
  }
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
  trash::Folder bin(hub.root, hub.root / ".paperboat" / "trash", "Articula");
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
  // a drop from outside writes where a new model may: no hidden place, nothing outside, nothing of the host's
  CHECK(http("POST", "/api/add", "parts/arm.stl").empty());
  CHECK(http("POST", "/api/add", ".paperboat/hub.toml") == "drop-name");
  CHECK(http("POST", "/api/add", "parts/.gitignore") == "drop-name");
  CHECK(http("POST", "/api/add", "../outside/x.stl") == "outside-workspace");
  CHECK(http("POST", "/api/add", "packages/x.stl") == "hub-packages");
  CHECK(http("GET", "/api/add", "parts/arm.stl") == "host-only");
  // nor through a link into Git's, Paperboat's or Articula's: not the drop, and not its Undo
  for (const std::string kept : {".git", ".paperboat", ".articula"}) {
    INFO(kept);
    const std::string via = "to-" + kept.substr(1);
    fs::create_directories(hub.root / kept / "in");
    std::ofstream(hub.root / kept / "in" / "theirs") << "kept";
    fs::create_directory_symlink(fs::path(kept) / "in", hub.root / via);
    CHECK(http("POST", "/api/add", via + "/a") == "outside-workspace");
    CHECK(refusal(hub.shared, {{"op", "delete_file"}, {"file", hub.at(via + "/theirs")}}) == "outside-workspace");
    CHECK(refusal(hub.shared, {{"op", "delete_file"}, {"file", hub.at(kept + "/in/theirs")}}) == "outside-workspace");
  }
  CHECK(http("GET", "/api/library-picture").empty());  // what of it is a guest's, library_picture says (#866)
  CHECK(http("POST", "/api/library-picture") == "host-only");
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

std::vector<std::string> words_of(const json& list, const char* key) {
  std::vector<std::string> out;
  for (const json& x : list) out.push_back(x.value(key, ""));
  return out;
}

TEST_CASE("a guest hears of Paperboat's libraries, the hub's own, those its files use and those omc has loaded",
          "[shared]") {
  const Hub hub;
  const json rows =
      json::array({row_of("modelica-library:pumps/Pumps"), row_of("package:heat"), row_of("runtime:julia")});
  std::ofstream(hub.root / ".paperboat" / "hub.toml") << "id = \"furuta\"\n[packages]\nnamed-in-hub = \"^1.0\"\n";
  std::ofstream(hub.root / "parts" / "Arm.mo") << "model Arm \"uses(NotThis)\"\n  // uses(NorThis)\n  "
                                                  "annotation(uses(Modelica(version = \"4.0.0\"), Buildings(\n"
                                                  "    version = \"10.0.0\")));\nend Arm;\n";
  fs::create_directories(hub.root / "Lab" / "Inner");
  std::ofstream(hub.root / "Lab" / "package.mo") << "package Lab annotation(uses(AixLib)); end Lab;\n";
  std::ofstream(hub.root / "Lab" / "Inner" / "package.mo") << "within Lab; package Inner end Inner;\n";

  const bool lists = GENERATE(true, false);
  CAPTURE(lists);
  const HostPaperboat host(hub, lists ? std::optional(rows) : std::nullopt);
  json libraries = json::array();
  for (const char* name :
       {"AixLib", "Buildings", "Heat", "Loose", "Modelica", "Named", "NorThis", "NotThis", "Open", "Pumps", "Thesis"})
    libraries.push_back({{"name", name}, {"versions", {"1.0.0"}}});
  const json status{{"version", "1.27"}, {"path", "yours"}, {"libraries", libraries}};
  const json told = mo::guest_result(hub.shared, "packages", status, {"Open"});
  CHECK(told["version"] == "1.27");
  CHECK(words_of(told["libraries"], "name") ==
        (lists ? std::vector<std::string>{"AixLib", "Buildings", "Heat", "Modelica", "Named", "Open", "Pumps"}
               : std::vector<std::string>{"AixLib", "Buildings", "Modelica", "Named", "Open"}));

  // the news of a change, for the same ones
  const auto change = [](const std::vector<std::string>& added, const std::string& package) {
    json m{{"op", "packages"},
           {"added", json::array()},
           {"removed", json::array()},
           {"from", "launcher"},
           {"package", {{"name", package}, {"version", "1.0.0"}, {"was", ""}}}};
    for (const auto& name : added) m["added"].push_back({{"name", name}, {"version", "1.0.0"}});
    return m;
  };
  CHECK_FALSE(mo::guest_news(hub.shared, change({"Thesis"}, "thesis")));
  const auto news = mo::guest_news(hub.shared, change({"Thesis", "Buildings"}, "thesis"));
  REQUIRE(news);
  CHECK(words_of((*news)["added"], "name") == std::vector<std::string>{"Buildings"});
  CHECK((*news)["package"].is_null());
  CHECK((*news)["from"] == "launcher");
  const auto named = mo::guest_news(hub.shared, change({"Named"}, "named-in-hub"));
  REQUIRE(named);
  CHECK((*named)["package"]["name"] == "named-in-hub");
  // its package says whose it is once it is gone, and no one owns it any more
  json gone = change({}, "heat");
  gone["removed"].push_back({{"name", "HeatTransfer"}, {"version", ""}});
  CHECK(mo::guest_news(hub.shared, gone).has_value() == lists);
}

TEST_CASE("a guest hears how the container engine does, not why it failed nor what it ran for", "[shared]") {
  const Hub hub;
  const HostPaperboat host(hub, json::array({row_of("runtime:julia")}));
  const auto told = [&](const json& event) {
    const auto m = mo::guest_news(hub.shared, {{"op", "runtime"}, {"event", event}});
    return m ? (*m)["event"] : json();
  };
  const std::string secret = "/srv/thesis";
  CHECK(told({{"event", "engine.start_failed"}, {"engine", "podman"}, {"machine", "ada"}, {"error", secret}}) ==
        json{{"event", "engine.start_failed"}, {"engine", "podman"}});
  CHECK(told({{"event", "runtime.pull_failed"}, {"runtime", "omc@1.27"}, {"error", secret}}) ==
        json{{"event", "runtime.pull_failed"}, {"runtime", "omc@1.27"}});
  CHECK(told({{"event", "runtime.pulling"}, {"runtime", "julia@1.11.9"}, {"backend", "podman"}}) ==
        json{{"event", "runtime.pulling"}, {"runtime", "julia@1.11.9"}, {"backend", "podman"}});
  CHECK(told({{"event", "runtime.pulling"}, {"runtime", "fortran@1.0"}}).is_null());
  CHECK(told({{"event", "packages.native_only"}, {"runtime", "omc@1.27"}, {"project", secret}}).is_null());
  CHECK(told({{"event", "list.changed"}}).is_null());
}

TEST_CASE("a guest's examples are Paperboat's and the hub's own, and Copy takes no other", "[shared]") {
  const Hub hub;
  // as 0.15.1 gives them: one of a package that isn't installed has no path, and Paperboat's own are in no package
  const auto example = [](const std::string& id, const std::string& path, const std::string& source) {
    json row = {{"app", "articula"}, {"description", "A model"}, {"id", id}, {"kind", ""}, {"name", id}};
    row["source"] = source;
    row["path"] = path.empty() ? json() : json(path);
    row["root"] = path.empty() ? json() : json("/srv");
    row["package"] = source == "examples" ? json() : json(id.substr(0, id.find('/')));
    row["version"] = source == "examples" ? json() : json("0.2.3");
    if (source == "index")
      row.update({{"cache", false}, {"index", "group"}, {"install", "paperboat package install " + id}});
    return row;
  };
  const json all = json::array({example("modelica/tank", "/srv/examples/tank", "examples"),
                                example("rig/stand", hub.at("parts"), "local"),
                                example("thesis/pole", "/srv/thesis/pole", "package"),
                                example("optim/sweep", "", "index"), example("group/draft", "", "index")});
  const json rows =
      json::array({row_of("example:modelica/tank"), row_of("example:rig/stand"), row_of("example:optim/sweep", false)});
  const bool lists = GENERATE(true, false);
  CAPTURE(lists);
  const HostPaperboat host(hub, lists ? std::optional(rows) : std::nullopt, all);
  const json told = mo::guest_result(hub.shared, "examples", all);
  CHECK(words_of(told, "id") == (lists ? std::vector<std::string>{"modelica/tank", "rig/stand", "optim/sweep"}
                                       : std::vector<std::string>{"modelica/tank", "rig/stand"}));
  for (const char* key : {"path", "root", "index", "install"}) CHECK_FALSE(told[0].contains(key));

  const auto copy = [&](const std::string& id) {
    return refusal(hub.shared, {{"op", "example_copy"}, {"example", id}, {"to", hub.root.string()}});
  };
  CHECK(copy("modelica/tank").empty());
  CHECK(copy("thesis/pole") == "no-example");
  CHECK(copy("no/such") == "no-example");
  json copied = example("modelica/tank", hub.at("tank"), "examples");
  copied["root"] = "/data/ada/paperboat/cache/examples";
  CHECK(mo::guest_result(hub.shared, "example_copy", copied) == json{{"path", hub.at("tank")}});
}

TEST_CASE("the writer is told to wait before a write and to go on after it", "[shared]") {
  ix::initNetSystem();
  Hub hub;
  const int port = mo::free_port();
  std::mutex mutex;
  std::vector<std::string> heard;
  std::atomic<int> answer{200};
  ix::HttpServer writer(port, "127.0.0.1");
  writer.setOnConnectionCallback([&](ix::HttpRequestPtr request, std::shared_ptr<ix::ConnectionState>) {
    std::lock_guard lock(mutex);
    heard.push_back(request->uri + " " + request->headers["X-Articula-Shared"] + " " + request->body);
    return std::make_shared<ix::HttpResponse>(answer, "answer", ix::HttpErrorCode::Ok, ix::WebSocketHttpHeaders{}, "");
  });
  REQUIRE(writer.listen().first);
  writer.start();
  hub.shared.hold_url = "http://127.0.0.1:" + std::to_string(port) + "/_hold";
  const std::string held = "/_hold token-1 {\"held\":true}", gone = "/_hold token-1 {\"held\":false}";
  const auto said = [&] {
    std::lock_guard lock(mutex);
    return std::exchange(heard, {});
  };

  {
    const mo::Held one(hub.shared);
    CHECK(said() == std::vector<std::string>{held});
  }
  CHECK(said() == std::vector<std::string>{gone});
  CHECK_THROWS([&] {
    const mo::Held one(hub.shared);
    throw std::runtime_error("the write failed");
  }());
  CHECK(said() == std::vector<std::string>{held, gone});

  // two ops side by side each hold it: the writer counts them
  {
    const mo::Held first(hub.shared), second(hub.shared);
    CHECK(said() == std::vector<std::string>{held, held});
  }
  CHECK(said() == std::vector<std::string>{gone, gone});

  // the other pages hear of a class that went by the path they know, never the host's (#639)
  {
    mo::Omc omc;  // never started: the trash only touches the disk
    REQUIRE(op(omc, {{"op", "open_folder"}, {"path", hub.root.string()}})["ok"] == true);
    struct Served {
      ~Served() { mo::server_state().shared.reset(); }
    } served;
    mo::server_state().shared = hub.shared;
    json told;
    const mo::Session ada{{}, {}, {"a1", "Ada", 2}, [&](const std::string& text) { told = json::parse(text); }};
    const json binned = op(omc, {{"op", "delete_class"}, {"file", "/furuta-lab/Tank.mo"}, {"name", "Tank"}}, ada);
    REQUIRE(binned["ok"] == true);
    CHECK(told == json{{"op", "files"}, {"by", "Ada"}, {"gone", {{{"file", "/furuta-lab/Tank.mo"}}}}});
    // what went to the trash, what came back and what left it for good is said with the release, for the windows on it
    const std::string entry = binned["result"]["id"];
    const auto released = [](const std::string& item) {
      return "/_hold token-1 {\"by\":\"Ada\",\"held\":false,\"moved\":[" + item + "]}";
    };
    CHECK(said() == std::vector<std::string>{held, released("[\"Tank.mo\",null,\"" + entry + "\"]")});
    REQUIRE(op(omc, {{"op", "trash_restore"}, {"entry", entry}}, ada)["ok"] == true);
    CHECK(said() == std::vector<std::string>{held, released("[\"Tank.mo\",\"Tank.mo\",\"" + entry + "\"]")});
    const std::string again =
        op(omc, {{"op", "delete_class"}, {"file", "/furuta-lab/Tank.mo"}, {"name", "Tank"}}, ada)["result"]["id"];
    said();
    REQUIRE(op(omc, {{"op", "trash_delete"}, {"entry", again}}, ada)["ok"] == true);
    CHECK(said() == std::vector<std::string>{held, released("[null,null,\"" + again + "\"]")});
    mo::server_state().shared.reset();
    op(omc, {{"op", "close_workspace"}});
  }

  // a writer that doesn't take the hold, or isn't there: nothing is written, and nothing is given back
  answer = 500;
  CHECK(refusal([&] { const mo::Held one(hub.shared); }) == "hold-failed");
  CHECK(said() == std::vector<std::string>{held});
  writer.stop();
  CHECK(refusal([&] { const mo::Held one(hub.shared); }) == "hold-failed");
}

TEST_CASE("a guest sees paths from the hub's root and the host's home as ~", "[shared]") {
  Hub hub;
  const std::string root = hub.root.string(), home = hub.root.parent_path().string(), file = hub.at("Tank.mo");
  hub.shared.home = {home};  // the hub is in it, as a hub usually is

  const auto shown = [&](json result, const std::string& op = "diagram") {
    return mo::guest_paths(hub.shared, {{"result", std::move(result)}}, op)["result"];
  };
  CHECK(shown({{"file", file}, {"root", root}, {"list", {root + "/parts"}}}) ==
        json{{"file", "/furuta-lab/Tank.mo"}, {"root", "/furuta-lab"}, {"list", {"/furuta-lab/parts"}}});
  CHECK(shown(home + "/notes.txt") == "~/notes.txt");
  CHECK(shown(root + "-old/a.mo and " + home) == "~/furuta-lab-old/a.mo and ~");  // another folder, not the hub
  CHECK(shown(home + "2/a.mo") == home + "2/a.mo");                               // and not the home
  CHECK(shown("\"" + file + "\" is read-only in " + root + ".") ==
        "\"/furuta-lab/Tank.mo\" is read-only in /furuta-lab.");
  CHECK(mo::guest_paths(hub.shared, {{"error", file + " isn't there"}})["error"] == "/furuta-lab/Tank.mo isn't there");

  // a file's own text is what its writer typed
  const std::string typed = "parameter String data = \"" + root + "/d.csv\";";
  for (const char* op : {"read_file", "read_data", "config", "draw"})
    CHECK(shown({{"text", typed}, {"path", file}}, op) == json{{"text", typed}, {"path", "/furuta-lab/Tank.mo"}});
  CHECK(shown({{"text", typed}}, "omc")["text"] != typed);
  CHECK(shown({{"head", {{file, typed}}}}, "git") == json{{"head", {{"/furuta-lab/Tank.mo", typed}}}});
}

TEST_CASE("a guest's paths are the hub's again in a request, and nothing that goes into a file", "[shared]") {
  Hub hub;
  const std::string root = hub.root.string(), home = hub.root.parent_path().string(), file = hub.at("Tank.mo");
  hub.shared.home = {home};
  const json written = {{"text", "/furuta-lab/d.csv"}, {"edit", {{"exprs", {"\"/furuta-lab/d.csv\""}}}}};
  json request = {{"op", "move_class"},         {"file", "/furuta-lab/Tank.mo"}, {"targetDir", "/furuta-lab"},
                  {"workspace", "/furuta-lab"}, {"parent", "/furuta-lab-old"},   {"name", "/furuta-lab"}};
  request.update(written);
  json asked = {{"op", "move_class"},          {"file", file},         {"targetDir", root}, {"workspace", root},
                {"parent", "/furuta-lab-old"}, {"name", "/furuta-lab"}};
  asked.update(written);
  CHECK(mo::host_paths(hub.shared, request) == asked);
  CHECK(mo::host_paths(hub.shared, {{"op", "omc"}, {"expr", "loadFile(\"/furuta-lab/Tank.mo\")"}})["expr"] ==
        "loadFile(\"" + hub.root.generic_string() + "/Tank.mo\")");
  // a library's file is read by the ~ it was shown with; nothing else takes a ~
  CHECK(mo::host_paths(hub.shared, {{"op", "read_file"}, {"file", "~/lib/a.mo"}})["file"] == home + "/lib/a.mo");
  CHECK(mo::host_paths(hub.shared, {{"op", "save"}, {"file", "~/lib/a.mo"}})["file"] == "~/lib/a.mo");
}

TEST_CASE("a shared hub simulates one model at a time, and each page hears whose run it is", "[shared]") {
  mo::Runs runs;
  int told = 0;
  runs.changed = [&] { ++told; };
  const mo::Person ada{"a1", "Ada", 2}, bo{"b1", "Bo", 3};
  CHECK_FALSE(runs.message(ada));
  CHECK_FALSE(runs.stop(ada, std::nullopt));

  const int n = runs.begin(ada, "Furuta.Rig", 10);
  CHECK(refusal([&] { runs.begin(bo, "Furuta.Arm", 1); }) == "run-busy");
  runs.stage(n, "compiling");
  runs.stage(n, "compiling");  // said once
  CHECK(told == 2);
  json said = (*runs.message(bo))["run"];
  CHECK(said["seconds"] >= 0);
  said.erase("seconds");
  CHECK(said == json{{"n", n},
                     {"model", "Furuta.Rig"},
                     {"stop", 10.0},
                     {"stage", "compiling"},
                     {"who", {{"name", "Ada"}, {"color", 2}}},
                     {"mine", false}});
  CHECK((*runs.message(ada))["run"]["mine"] == true);
  runs.stage(n, "simulating", 1.2);  // how far it is
  runs.stage(n, "simulating", 1.2);
  CHECK(told == 3);
  CHECK((*runs.message(bo))["run"]["time"] == 1.2);

  // another's run stops only when the page names it, having asked
  CHECK_FALSE(runs.stop(bo, std::nullopt));
  CHECK_FALSE(runs.stop(bo, n + 1));
  CHECK(runs.stop(bo, n));
  runs.end(n, "cancelled");
  CHECK((*runs.message(ada))["run"]["stoppedBy"] == json{{"name", "Bo"}, {"color", 3}});
  CHECK_FALSE((*runs.message(ada))["run"].contains("time"));
  CHECK_FALSE(runs.going());
  CHECK_FALSE(runs.stop(ada, n));
  runs.stage(n, "simulating");  // ended: nothing more of it
  runs.end(n, "done");
  CHECK(told == 4);

  // one's own run stops unnamed
  const int m = runs.begin(bo, "Furuta.Arm", 1, "/hub/Arm.mo");
  CHECK(m != n);
  CHECK(runs.stop(bo, std::nullopt));
  runs.end(m, "done");
  CHECK((*runs.message(ada))["run"]["stage"] == "done");
  CHECK((*runs.message(ada))["run"]["file"] == "/hub/Arm.mo");  // another file may have a model of its name
  CHECK_FALSE((*runs.message(ada))["run"].contains("stoppedBy"));
  // a run that fails says why
  const int k = runs.begin(ada, "Furuta.Rig", 1);
  runs.end(k, "failed", "omc said no");
  CHECK((*runs.message(bo))["run"]["error"] == "omc said no");
}

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
namespace {

// A page's socket through the front (`token`; "": not through it): `ask` sends one request and gives its reply.
struct Page {
  std::mutex mutex;
  std::condition_variable heard;
  std::map<int, json> replies;
  int closed = 0, last = 0;
  bool open = false;
  std::vector<json> runs;    // the `run` of each run message
  std::vector<json> news;    // each `packages` and `runtime` message
  std::vector<json> boards;  // each `boards` and `board_write` message
  ix::WebSocket ws;

  Page(int port, const std::string& token, const std::string& name = "", const std::string& may = "") {
    ws.setUrl("ws://127.0.0.1:" + std::to_string(port));
    ws.disableAutomaticReconnection();
    ix::WebSocketHttpHeaders headers;
    if (!token.empty()) headers["X-Articula-Shared"] = token;
    if (!name.empty())  // as the share's front says who a page is
      headers["X-Articula-Person"] = name, headers["X-Articula-Name"] = name + "%20B",
      headers["X-Articula-Color"] = "2", headers["X-Articula-Session"] = name + "-signed-in";
    if (!may.empty()) headers["X-Articula-May"] = may;
    ws.setExtraHeaders(headers);
    ws.setOnMessageCallback([this](const ix::WebSocketMessagePtr& m) {
      std::lock_guard lock(mutex);
      if (m->type == ix::WebSocketMessageType::Close) closed = m->closeInfo.code;
      if (m->type == ix::WebSocketMessageType::Message) {
        const json j = json::parse(m->str, nullptr, false);
        if (j.is_object() && j.value("type", "") == "server") open = true;
        if (j.is_object() && j.contains("ok") && j.contains("id") && j["id"].is_number()) replies[j["id"]] = j;
        if (j.is_object() && j.value("op", "") == "run") runs.push_back(j["run"]);
        if (j.is_object() && !j.contains("id") && (j.value("op", "") == "packages" || j.value("op", "") == "runtime"))
          news.push_back(j);
        if (j.is_object() && !j.contains("id") && (j.value("op", "") == "boards" || j.value("op", "") == "board_write"))
          boards.push_back(j);
      }
      heard.notify_all();
    });
    ws.start();
    std::unique_lock lock(mutex);
    heard.wait_for(lock, std::chrono::seconds(10), [&] { return open || closed; });
  }
  ~Page() { ws.stop(); }

  // The first run message of that stage, waited for; null when none comes.
  json run(const std::string& stage) {
    std::unique_lock lock(mutex);
    const auto found = [&] { return std::ranges::find_if(runs, [&](const json& r) { return r["stage"] == stage; }); };
    heard.wait_for(lock, std::chrono::seconds(10), [&] { return found() != runs.end(); });
    return found() == runs.end() ? json() : *found();
  }

  // The Boards' news so far, once there is one like `wanted` ({op: "boards"}, or a Board that couldn't be written).
  std::vector<json> heard_of_boards(const std::string& wanted) {
    std::unique_lock lock(mutex);
    heard.wait_for(lock, std::chrono::seconds(10),
                   [&] { return std::ranges::any_of(boards, [&](const json& b) { return b["op"] == wanted; }); });
    return std::exchange(boards, {});
  }

  json ask(json request) {
    const int id = ++last;
    request["id"] = id;
    ws.sendText(request.dump());
    std::unique_lock lock(mutex);
    heard.wait_for(lock, std::chrono::seconds(10), [&] { return replies.contains(id); });
    return replies[id];
  }
};

// The server as the share's front starts it: its stdin is a pipe, and it ends with it.
struct Server {
  pid_t pid = -1;
  int stdin_pipe = -1;
  Server(const Hub& hub, int port, int writer, bool run = false) {
    const fs::path cli = hub.base / "paperboat";
    std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
    fs::permissions(cli, fs::perms::owner_all);
    fs::create_directories(hub.base / "dist");
    fs::create_directories(hub.base / "run");
    std::ofstream(hub.base / "dist" / "index.html") << "<!doctype html><html></html>";
    int ends[2];
    REQUIRE(::pipe(ends) == 0);
    pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
      ::dup2(ends[0], 0);
      ::close(ends[0]);
      ::close(ends[1]);
      unsetenv("PAPERBOATD");  // no omc, and none waited for: what is asked here only touches the disk
      setenv("PATH", "/nonexistent", 1);
      setenv("PAPERBOAT_RUNTIME_DIR", (hub.base / "run").c_str(), 1);
      setenv("PAPERBOAT_HOME", (hub.base / "home").c_str(), 1);
      setenv("PAPERBOAT_BIN", cli.c_str(), 1);
      setenv("ARTICULA_SHARED_TOKEN", "token-1", 1);
      setenv("ARTICULA_SHARED_RUN", run ? "1" : "0", 1);
      setenv("ARTICULA_HOLD_URL", ("http://127.0.0.1:" + std::to_string(writer) + "/_hold").c_str(), 1);
      std::freopen("/dev/null", "w", stdout);
      execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, hub.root.c_str(), "--port", std::to_string(port).c_str(), "--app",
            (hub.base / "dist").c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    ::close(ends[0]);
    stdin_pipe = ends[1];
  }
  // Whether it ends once its stdin closes.
  bool ends_with_its_front() {
    ::close(std::exchange(stdin_pipe, -1));
    for (int i = 0; i < 100; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(100)))
      if (::waitpid(pid, nullptr, WNOHANG) == pid) return pid = -1, true;
    return false;
  }
  ~Server() {
    if (stdin_pipe >= 0) ::close(stdin_pipe);
    if (pid > 0) ::kill(pid, SIGKILL), ::waitpid(pid, nullptr, 0);
  }
};

}  // namespace

TEST_CASE("a shared server answers its front alone, holds a page to the table and ends with its front", "[shared]") {
  ix::initNetSystem();
  const Hub hub;
  const int port = mo::free_port(), writer_port = mo::free_port();
  Server server(hub, port, writer_port);

  std::mutex mutex;
  std::vector<std::string> heard;
  ix::HttpServer writer(writer_port, "127.0.0.1");
  writer.setOnConnectionCallback([&](ix::HttpRequestPtr request, std::shared_ptr<ix::ConnectionState>) {
    std::lock_guard lock(mutex);
    heard.push_back(request->body);
    return std::make_shared<ix::HttpResponse>(200, "OK", ix::HttpErrorCode::Ok, ix::WebSocketHttpHeaders{}, "");
  });
  REQUIRE(writer.listen().first);
  writer.start();
  const auto said = [&] {
    std::lock_guard lock(mutex);
    return std::exchange(heard, {});
  };

  const auto get = [&](const std::string& path, const std::string& token) {
    ix::HttpClient client;
    const auto args = client.createRequest();
    if (!token.empty()) args->extraHeaders["X-Articula-Shared"] = token;
    args->connectTimeout = 5;
    args->transferTimeout = 5;
    return client.get("http://127.0.0.1:" + std::to_string(port) + path, args);
  };
  for (int i = 0; i < 100 && get("/", "")->statusCode == 0; ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));

  // without the token nothing: the front checks this very answer before it shares anything
  CHECK(get("/api/file", "")->statusCode == 403);
  CHECK(get("/api/file?path=Tank.mo", "")->statusCode == 403);
  CHECK(get("/", "token-2")->statusCode == 403);
  CHECK(Page(port, "").closed == 4403);
  CHECK(get("/", "token-1")->statusCode == 200);
  CHECK(get("/api/file?path=Tank.mo", "token-1")->body.starts_with("model Tank"));
  CHECK(get("/api/file?path=.paperboat%2Fhub.toml", "token-1")->statusCode == 403);
  CHECK(get("/api/settings", "token-1")->statusCode == 403);

  Page page(port, "token-1");
  CHECK(page.ask({{"op", "about"}})["result"]["shared"] == json{{"execute", false}});
  const json place = page.ask({{"op", "workspace"}})["result"];
  CHECK(place["kind"] == "hub");
  CHECK(place["root"] == "/furuta-lab");  // no path of the host's
  CHECK(page.ask({{"op", "tree"}, {"workspace", "/furuta-lab"}}).dump().find(hub.root.string()) == std::string::npos);
  CHECK(page.ask({{"op", "read_file"}, {"file", "/furuta-lab/Tank.mo"}})["result"]["text"] == "model Tank end Tank;\n");
  CHECK(page.ask({{"op", "save"}, {"model", "Tank"}, {"file", hub.at("Tank.mo")}})["msg"] == "articula.msg.use-draw");
  for (const char* op : {"open_folder", "close_workspace", "settings_write", "make_machine"})
    CHECK(page.ask({{"op", op}})["msg"] == "articula.msg.host-only");
  CHECK_FALSE(page.ask({{"op", "recent"}})["result"].contains("home"));
  CHECK(said().empty());

  // what writes runs with the writer held, and a renamed file is named as it lets go
  const json renamed =
      page.ask({{"op", "rename_class"}, {"file", "/furuta-lab/Tank.mo"}, {"name", "Tank"}, {"newName", "Pond"}});
  CHECK(renamed["ok"] == true);
  CHECK(renamed["result"]["file"] == "/furuta-lab/Pond.mo");
  CHECK(said() == std::vector<std::string>{R"({"held":true})", R"({"held":false,"moved":[["Tank.mo","Pond.mo"]]})"});
  // a write that fails lets go too, with nothing moved
  CHECK(page.ask({{"op", "rename_class"}, {"file", hub.at("Tank.mo")}, {"name", "Tank"}, {"newName", "Sea"}})["ok"] ==
        false);
  CHECK(said() == std::vector<std::string>{R"({"held":true})", R"({"held":false})"});

  CHECK(server.ends_with_its_front());
  writer.stop();
}

TEST_CASE("a shared server goes by each person's right, and asks its front again as a run's turn comes", "[shared]") {
  ix::initNetSystem();
  const Hub hub;
  const int port = mo::free_port(), writer_port = mo::free_port();
  Server server(hub, port, writer_port);

  std::mutex mutex;
  std::vector<std::string> heard;
  ix::HttpServer writer(writer_port, "127.0.0.1");
  writer.setOnConnectionCallback([&](ix::HttpRequestPtr request, std::shared_ptr<ix::ConnectionState>) {
    std::lock_guard lock(mutex);
    heard.push_back(request->body);
    // Ada's right was taken away since her page was opened
    const bool no = request->body == R"({"may":"Ada","session":"Ada-signed-in"})";
    return std::make_shared<ix::HttpResponse>(no ? 403 : 200, no ? "Forbidden" : "OK", ix::HttpErrorCode::Ok,
                                              ix::WebSocketHttpHeaders{}, "");
  });
  REQUIRE(writer.listen().first);
  writer.start();
  for (int i = 0; i < 100 && Page(port, "token-1").closed != 0; ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));

  Page ada(port, "token-1", "Ada", "run"), ben(port, "token-1", "Ben", "edit"), older(port, "token-1", "Cleo");
  CHECK(ada.ask({{"op", "about"}})["result"]["shared"] == json{{"execute", true}});
  CHECK(ben.ask({{"op", "about"}})["result"]["shared"] == json{{"execute", false}});
  CHECK(older.ask({{"op", "about"}})["result"]["shared"] == json{{"execute", false}});  // the share's one word
  const json run{{"op", "simulate"}, {"model", "Tank"}, {"file", "/furuta-lab/Tank.mo"}, {"stop", 1}};
  CHECK(ben.ask(run)["msg"] == "articula.msg.needs-run");
  CHECK(ben.ask({{"op", "cancel"}, {"run", 1}})["result"]["stopped"] == 0);
  CHECK(older.ask(run)["msg"] == "articula.msg.needs-run");
  CHECK(ada.ask(run)["msg"] == "articula.msg.needs-run");  // by the front's word, as its turn came
  CHECK(std::ranges::count(heard, std::string(R"({"may":"Ada","session":"Ada-signed-in"})")) == 1);

  CHECK(server.ends_with_its_front());
  writer.stop();
}

namespace {

// A hub whose folder `parts` changes places with `away`, a link that leads out of it, and the server that shares it.
struct Moving {
  static constexpr int kRounds = 400;
  Hub hub;
  int port = mo::free_port(), writer_port = mo::free_port();
  ix::HttpServer writer{writer_port, "127.0.0.1"};
  std::optional<Server> server;
  std::optional<Page> page;
  std::map<std::string, std::string> outside;  // what is in the folder the link leads to
  std::atomic<bool> over = false;
  std::atomic<int> asked = 0;
  std::mutex turn;
  std::thread places;

  // `there`: the files the link's folder has, each of which says it is another's
  explicit Moving(const std::vector<std::string>& there) {
    ix::initNetSystem();
    for (const std::string& name : there) std::ofstream(hub.outside / name) << "elsewhere\n";
    fs::create_directory_symlink(hub.outside, hub.root / "away");
    outside = files_of(hub.outside);
    // the front's writer, which lets go of the live text before the server writes
    writer.setOnConnectionCallback([](ix::HttpRequestPtr, std::shared_ptr<ix::ConnectionState>) {
      return std::make_shared<ix::HttpResponse>(200, "OK", ix::HttpErrorCode::Ok, ix::WebSocketHttpHeaders{}, "");
    });
    REQUIRE(writer.listen().first);
    writer.start();
    server.emplace(hub, port, writer_port);
    for (int i = 0; i < 100 && get("/")->statusCode == 0; ++i)
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    page.emplace(port, "token-1");
  }
  ~Moving() {
    stop();
    page.reset();
    writer.stop();
  }
  void start() {
    using paperboat::files::Beneath;
    const auto parts = Beneath::under(hub.root, "parts"), away = Beneath::under(hub.root, "away");
    if (!parts.exchange(away) || !parts.exchange(away)) SKIP("this disk swaps no names");
    places = std::thread([this, parts, away] {
      while (!over) {
        while (asked > 0) std::this_thread::yield();
        const std::lock_guard mine(turn);
        (void)(parts.exchange(away) && parts.exchange(away));  // at rest where it began
      }
    });
  }
  void stop() {
    over = true;
    if (places.joinable()) places.join();
  }
  // `round`, again and again while the folder changes places; every 20th time it is still, and is told so.
  void rounds(const std::function<void(int, bool still)>& round) {
    start();
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(20);
    for (int i = 0; i < kRounds && std::chrono::steady_clock::now() < until; ++i) {
      std::unique_lock<std::mutex> still(turn, std::defer_lock);
      if (i % 20 == 0) {
        ++asked;
        still.lock();
        --asked;
      }
      round(i, still.owns_lock());
    }
    stop();
  }
  ix::HttpResponsePtr get(const std::string& path) const {
    ix::HttpClient client;
    const auto args = client.createRequest();
    args->extraHeaders["X-Articula-Shared"] = "token-1";
    args->connectTimeout = 5;
    args->transferTimeout = 5;
    return client.get("http://127.0.0.1:" + std::to_string(port) + path, args);
  }
  static std::map<std::string, std::string> files_of(const fs::path& folder) {
    std::map<std::string, std::string> all;
    for (const auto& e : fs::directory_iterator(folder)) all[e.path().filename().string()] = read_text(e.path());
    return all;
  }
};

}  // namespace

TEST_CASE("what a shared server reads and writes is beneath the hub", "[shared]") {
  Moving m({"Arm.mo", "Leg.mo", "rows.csv", "package.order"});
  std::ofstream(m.hub.root / "parts" / "rows.csv") << "t,x\n0,1\n";
  const auto rename = [&](bool back) {
    return m.page
        ->ask({{"op", "rename_class"},
               {"file", back ? "/furuta-lab/parts/Leg.mo" : "/furuta-lab/parts/Arm.mo"},
               {"name", back ? "Leg" : "Arm"},
               {"newName", back ? "Arm" : "Leg"}})
        .value("ok", false);
  };
  bool renamed = false;
  std::string foreign;
  m.rounds([&](int, bool still) {
    const std::string file = renamed ? "Leg.mo" : "Arm.mo";
    const auto got = m.get("/api/file?path=parts%2F" + file);
    if (got->body.find("elsewhere") != std::string::npos) foreign = "/api/file";
    if (still) CHECK(got->statusCode == 200);
    for (const auto& [op, name] : {std::pair{std::string("read_file"), file}, {std::string("read_data"), "rows.csv"}}) {
      const json said = m.page->ask({{"op", op}, {"file", "/furuta-lab/parts/" + name}});
      if (said.dump().find("elsewhere") != std::string::npos) foreign = op;
      INFO(op);
      if (still) CHECK(said["ok"] == true);
    }
    const bool done = rename(renamed);
    if (still) CHECK(done);
    if (done) renamed = !renamed;
  });
  CHECK(foreign.empty());
  CHECK(Moving::files_of(m.hub.outside) == m.outside);
}

TEST_CASE("what a shared server moves to the trash, and back, is beneath the hub", "[shared][trash]") {
  Moving m({"Arm.mo", "Arm (restored).mo", "package.order"});
  const std::string text = read_text(m.hub.root / "parts" / "Arm.mo");
  std::string path = "parts/Arm.mo", entry;  // where the model is, or the trash's entry that holds it
  const auto step = [&] {
    const json said = entry.empty() ? m.page->ask({{"op", "delete_class"}, {"file", "/furuta-lab/" + path}})
                                    : m.page->ask({{"op", "trash_restore"}, {"entry", entry}});
    INFO(said.dump());
    if (!said.value("ok", false)) return false;
    if (entry.empty()) entry = said["result"]["id"];
    else path = said["result"]["path"], entry.clear();
    return true;
  };
  m.rounds([&](int, bool still) {
    const bool first = step();
    if (still) CHECK(first);
    if (still) CHECK(step());
  });
  if (!entry.empty()) CHECK(step());
  CHECK(path.starts_with("parts/Arm"));
  CHECK(read_text(m.hub.root / path) == text);
  std::string left;
  for (const auto& [name, _] : Moving::files_of(m.hub.root / "parts")) left += " " + name;
  INFO("in parts:" << left);
  CHECK(Moving::files_of(m.hub.root / "parts").size() == 1);
  CHECK(Moving::files_of(m.hub.outside) == m.outside);
}

TEST_CASE("a new model that a shared server can't open goes again, and no other file", "[shared]") {
  // no omc is there, so none opens
  std::vector<std::string> names;
  for (int i = 0; i < Moving::kRounds; ++i) names.push_back("New" + std::to_string(i) + ".mo");
  Moving m(names);
  m.rounds([&](int i, bool still) {
    const std::string& name = names[static_cast<std::size_t>(i)];
    const fs::path file = m.hub.root / "parts" / name;
    json said;
    std::atomic<bool> answered = false;
    // the folder is still until the file is there, and changes places while it goes again
    std::unique_lock<std::mutex> made(m.turn, std::defer_lock);
    if (!still) {
      ++m.asked;
      made.lock();
      --m.asked;
    }
    std::thread page([&] {
      said = m.page->ask({{"op", "open"}, {"file", "/furuta-lab/parts/" + name}, {"new", true}});
      answered = true;
    });
    while (!answered && !fs::exists(file)) std::this_thread::yield();
    if (made.owns_lock()) made.unlock();
    page.join();
    INFO(said.dump());
    CHECK(said["ok"] == false);
    if (still) CHECK_FALSE(fs::exists(file));
  });
  CHECK(Moving::files_of(m.hub.outside) == m.outside);
}

TEST_CASE("a page of a shared server is told of Paperboat's and the hub's own, in answers and in news", "[shared]") {
  ix::initNetSystem();
  const Hub hub;
  // paperboatd's place: who subscribes stays, omc's own connection is let go
  fs::create_directories(hub.base / "run");
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  const std::string at = (hub.base / "run" / "control.sock").string();
  REQUIRE(at.size() < sizeof addr.sun_path);
  std::memcpy(addr.sun_path, at.c_str(), at.size() + 1);
  const int daemon = ::socket(AF_UNIX, SOCK_STREAM, 0);
  REQUIRE(::bind(daemon, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(daemon, 8) == 0);
  const int port = mo::free_port();
  Server server(hub, port, mo::free_port());
  const json all = json::array({{{"id", "modelica/tank"}, {"name", "Tank"}, {"path", "/srv/tank"}},
                                {{"id", "thesis/pole"}, {"name", "Pole"}, {"path", "/srv/thesis/pole"}}});
  const HostPaperboat host(hub, json::array({row_of("example:modelica/tank"), row_of("modelica-library:pumps/Pumps")}),
                           all);
  int watch = -1;
  while (watch < 0) {
    pollfd ready{daemon, POLLIN, 0};
    REQUIRE(::poll(&ready, 1, 10000) > 0);
    const int fd = ::accept(daemon, nullptr, nullptr);
    char asked[512] = {};
    const ssize_t n = ::recv(fd, asked, sizeof asked - 1, 0);
    if (n > 0 && std::string(asked).find("subscribe") != std::string::npos) watch = fd;
    else ::close(fd);
  }
  Page page(port, "token-1");
  REQUIRE(page.open);
  CHECK(words_of(page.ask({{"op", "examples"}})["result"], "id") == std::vector<std::string>{"modelica/tank"});

  const auto tell = [&](const json& event) {
    const std::string line = event.dump() + "\n";
    REQUIRE(::send(watch, line.data(), line.size(), 0) == static_cast<ssize_t>(line.size()));
  };
  const auto library = [](const std::string& name) {
    json event{{"event", "packages.changed"},
               {"from", "terminal"},
               {"removed", json::array()},
               {"packages", json::array()},
               {"added", json::array()}};
    event["added"].push_back({{"kind", "modelica-library"}, {"name", name}, {"version", "1.0.0"}});
    return event;
  };
  tell(library("Thesis"));
  tell({{"event", "packages.native_only"}, {"runtime", "omc@1.27"}, {"project", "/srv/thesis"}});
  tell({{"event", "engine.start_failed"}, {"engine", "podman"}, {"error", "/srv/thesis is not readable"}});
  tell(library("Pumps"));
  {
    std::unique_lock lock(page.mutex);
    page.heard.wait_for(lock, std::chrono::seconds(10), [&] { return page.news.size() >= 2; });
    REQUIRE(page.news.size() == 2);
    CHECK(page.news[0] == json{{"op", "runtime"}, {"event", {{"event", "engine.start_failed"}, {"engine", "podman"}}}});
    CHECK(words_of(page.news[1]["added"], "name") == std::vector<std::string>{"Pumps"});
  }
  // a page that comes later is told the same of the engine
  Page late(port, "token-1");
  {
    std::unique_lock lock(late.mutex);
    late.heard.wait_for(lock, std::chrono::seconds(10), [&] { return !late.news.empty(); });
    REQUIRE(late.news.size() == 1);
    CHECK(late.news[0] == page.news[0]);
  }
  ::close(watch);
  ::close(daemon);
}

TEST_CASE("every page of a shared hub hears a run, as its own or another's", "[shared]") {
  const Hub hub(true);
  const int port = mo::free_port();
  Server server(hub, port, 1, true);
  for (int i = 0; i < 100 && Page(port, "token-1").closed; ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  Page ada(port, "token-1", "ada"), bo(port, "token-1", "bo");
  REQUIRE(ada.open);
  REQUIRE(bo.open);

  // no omc here: the run fails, and both hear it begin and end
  const std::string named = "/" + hub.root.filename().string() + "/Tank.mo";
  CHECK(ada.ask({{"op", "simulate"}, {"model", "Tank"}, {"from", named}})["ok"] == false);
  const json theirs = bo.run("failed");
  REQUIRE_FALSE(theirs.is_null());
  CHECK(theirs["model"] == "Tank");
  CHECK(theirs["file"] == named);
  CHECK(theirs["who"] == json{{"name", "ada B"}, {"color", 2}});
  CHECK(theirs["mine"] == false);
  CHECK(theirs["error"].get<std::string>().find(hub.root.string()) == std::string::npos);
  CHECK(ada.run("failed")["mine"] == true);
  CHECK(bo.run("starting")["n"] == theirs["n"]);
  // none was kept of it, and a guest asks for the runs of this hub's models alone
  CHECK(bo.ask({{"op", "runs"}})["result"] == json::array());
  CHECK(bo.ask({{"op", "run_result"}, {"file", "Tank"}, {"run", 1}})["msg"] == "articula.msg.run-gone");
  CHECK(bo.ask({{"op", "cancel"}})["result"] == json{{"stopped", 0}});
  CHECK(server.ends_with_its_front());
}

TEST_CASE("the people of a shared hub have its Boards together, whoever may run code", "[shared]") {
  const Hub hub;
  const fs::path dir = hub.root / ".paperboat" / "articula" / "boards";
  const int port = mo::free_port();
  Server server(hub, port, 1);
  for (int i = 0; i < 100 && Page(port, "token-1").closed; ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  Page ada(port, "token-1", "ada"), bo(port, "token-1", "bo");
  REQUIRE(ada.open);
  REQUIRE(bo.open);
  const auto files = [&](Page& page) { return page.ask({{"op", "boards"}})["result"]["files"]; };

  // where they are is said from the hub's root, and a Board's text is as its writer typed it
  const std::string text = "name = \"Compare\"\n# " + hub.root.string() + "\n";
  const json made =
      ada.ask({{"op", "board_put"}, {"board", "compare"}, {"text", text}, {"rev", nullptr}, {"fresh", true}});
  REQUIRE(made["ok"] == true);
  const json rev = made["result"]["rev"];
  CHECK(read_text(dir / "compare.toml") == text);
  CHECK(bo.heard_of_boards("boards") == std::vector<json>{{{"op", "boards"}}});
  const json listed = bo.ask({{"op", "boards"}})["result"];
  CHECK(listed["dir"] == "/furuta-lab/.paperboat/articula/boards");
  CHECK(listed["files"] == json::array({{{"file", "compare"}, {"text", text}, {"rev", rev}}}));

  // two at once: the second gets the first's, and nothing is written
  const std::string next = "name = \"Compare\"\ncolumns = 3\n";
  const json second = bo.ask({{"op", "board_put"}, {"board", "compare"}, {"text", next}, {"rev", rev}});
  REQUIRE(second["ok"] == true);
  CHECK(ada.heard_of_boards("boards").size() == 1);  // and not of its own
  const json stale = ada.ask({{"op", "board_put"}, {"board", "compare"}, {"text", text}, {"rev", rev}});
  CHECK(stale["result"] == json{{"conflict", {{"text", next}, {"rev", second["result"]["rev"]}}}});
  CHECK(read_text(dir / "compare.toml") == next);

  for (const char* name : {"../../../../outside/x", "../hub", "/etc/x", ".hidden"}) {
    INFO(name);
    CHECK(ada.ask({{"op", "board_put"}, {"board", name}, {"text", text}, {"fresh", true}})["msg"] ==
          "articula.msg.board-name");
    CHECK(ada.ask({{"op", "board_rename"}, {"board", "compare"}, {"to", name}, {"text", next}, {"rev", rev}})["msg"] ==
          "articula.msg.board-name");
  }
  CHECK(ada.ask({{"op", "board_keep_pin"}, {"board", "compare"}, {"card", "../../c1"}, {"pin", {{"run", 3}}}})["ok"] ==
        true);
  CHECK(fs::exists(dir / "compare" / "..%2F..%2Fc1.json"));
  CHECK(bo.heard_of_boards("boards").size() == 1);  // told when the pin copy lands
  CHECK(bo.ask({{"op", "board_pin"}, {"board", "compare"}, {"card", "../../c1"}})["result"]["pin"] == json{{"run", 3}});

  const json renamed = bo.ask({{"op", "board_rename"},
                               {"board", "compare"},
                               {"to", "damping"},
                               {"text", next},
                               {"rev", second["result"]["rev"]}});
  CHECK(renamed["result"]["file"] == "damping");
  // edited by hand in the hub: both are told
  CHECK(ada.heard_of_boards("boards").size() == 1);
  std::ofstream(dir / "by-hand.toml") << "name = \"By hand\"\n";
  CHECK(ada.heard_of_boards("boards").size() == 1);
  CHECK(bo.heard_of_boards("boards").size() == 1);
  CHECK(ada.ask({{"op", "board_remove"}, {"board", "by-hand"}})["ok"] == true);
  CHECK(ada.ask({{"op", "board_remove"}, {"board", "by-hand"}})["msg"] == "articula.msg.board-unknown");
  CHECK(files(bo).size() == 1);

  // one that can't be written: both are told, by its name, and nothing said holds where the hub is
  if (::geteuid() != 0) {
    fs::permissions(dir, fs::perms::owner_read | fs::perms::owner_exec);
    const json held =
        ada.ask({{"op", "board_put"}, {"board", "damping"}, {"text", text}, {"rev", renamed["result"]["rev"]}});
    CHECK(held["ok"] == true);
    for (Page* page : {&ada, &bo}) {
      const auto news = page->heard_of_boards("board_write");
      CHECK(std::ranges::find(news, json{{"op", "board_write"},
                                         {"file", "damping"},
                                         {"name", "Compare"},
                                         {"error", "its folder is read-only"}}) != news.end());
    }
    const json refused = bo.ask({{"op", "board_remove"}, {"board", "damping"}});
    CHECK(refused["msg"] == "articula.msg.cannot-write");
    CHECK(refused.dump().find(hub.root.string()) == std::string::npos);
    fs::permissions(dir, fs::perms::owner_all);
    const auto news = bo.heard_of_boards("board_write");
    CHECK(std::ranges::find(
              news, json{{"op", "board_write"}, {"file", "damping"}, {"name", "Compare"}, {"error", nullptr}}) !=
          news.end());
    CHECK(read_text(dir / "damping.toml") == text);
  }

  // the hub's Boards folder a link out of it: nothing of what is there, and nothing goes there
  fs::rename(dir, hub.outside / "boards");
  fs::create_directory_symlink(hub.outside / "boards", dir);
  const json out = ada.ask({{"op", "boards"}});
  CHECK(out["msg"] == "articula.msg.board-unread");
  CHECK(out.dump().find(hub.base.string()) == std::string::npos);
  CHECK(ada.ask({{"op", "board_put"}, {"board", "new"}, {"text", text}, {"fresh", true}})["ok"] == false);
  CHECK(ada.ask({{"op", "board_remove"}, {"board", "damping"}})["ok"] == false);
  CHECK_FALSE(fs::exists(hub.outside / "boards" / "new.toml"));
  CHECK(fs::exists(hub.outside / "boards" / "damping.toml"));
  CHECK(server.ends_with_its_front());
}
#endif
