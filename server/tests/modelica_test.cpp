// engine/modelica (#160): the omc bridge's allow-list and answer parser, the expression
// translator, and generate()'s path choice against a real omc.

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>
#include <catch2/catch_approx.hpp>
#include <nlohmann/json.hpp>
#include "articula/said.hpp"
#include "articula/trash.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <iterator>
#include <optional>
#include <numbers>
#include <map>
#include <set>
#include <string>
#include <tuple>
#include <vector>
#ifndef _WIN32
#include <cstdio>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <csignal>
#include <mutex>
#include <unistd.h>
#include <chrono>
#include <thread>
#endif

#include "articula/generate.hpp"
#include "articula/pst.hpp"
#include "articula/import.hpp"
#include "articula/omc.hpp"
#include "articula/server.hpp"
#include <toml++/toml.hpp>
#include <miniz.h>
#include <ixwebsocket/IXNetSystem.h>
#include <ixwebsocket/IXWebSocket.h>

namespace mo = articula;
namespace fs = std::filesystem;
using nlohmann::json;

// A file's text, with the file closed again: Windows will not remove or replace a file a test
// still holds open, which an ifstream left in scope does.
static std::string read_text(const fs::path& file) {
  std::ifstream in(file);
  return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

// omc comes from paperboatd (the omc runtime): $PAPERBOATD, or paperboatd on PATH. A sandbox's own only, never the
// user's daemon, home or podman: with one there, the tests refuse to run outside scripts/sandbox.sh (npm run test:server).
static bool have_omc() {
  static const bool have = [] {
    if (!std::getenv("PAPERBOATD") && std::system("command -v paperboatd >/dev/null 2>&1") != 0) return false;
#ifndef _WIN32
    if (std::system("'" ARTICULA_SANDBOX "' --check") != 0) {
      std::fputs("articula_tests: paperboatd is here but this is not a sandbox: npm run test:server\n", stderr);
      std::exit(2);
    }
#endif
    return true;
  }();
  return have;
}

// The tests write their models under the temp folder: that is the project omc sees.
static mo::Omc::Options in_tmp() { return {.project = fs::temp_directory_path()}; }

// A variable set for a scope, then back as it was: unset, it would leave paperboatd's socket and home at their
// defaults, the user's own, for every test after.
struct SetEnv {
  std::string name;
  std::optional<std::string> was;
  SetEnv(std::string n, const std::string& v) : name(std::move(n)) {
    if (const char* p = std::getenv(name.c_str())) was = p;
    setenv(name.c_str(), v.c_str(), 1);
  }
  ~SetEnv() { was ? setenv(name.c_str(), was->c_str(), 1) : unsetenv(name.c_str()); }
};

#ifndef PAPERBOAT_TEST_DATA
#ifdef ARTICULA_TEST_DATA
#define PAPERBOAT_TEST_DATA ARTICULA_TEST_DATA
#else
#define PAPERBOAT_TEST_DATA "tests/data"
#endif
#endif

TEST_CASE("omc answers parse into lists, strings and atoms", "[modelica]") {
  const auto v = mo::parse_value(R"({{Real, x, "a \"q\"", {}}, (true, "/tmp/f.xml"), Placement(true, -1)})");
  REQUIRE(v.is_list);
  REQUIRE(v.size() == 3);
  CHECK(v[0][1].atom == "x");
  CHECK(v[0][2].is_string);
  CHECK(v[0][2].atom == "a \"q\"");
  CHECK(v[0][3].is_list);
  CHECK(v[1][0].atom == "true");
  CHECK(v[1][1].atom == "/tmp/f.xml");
  CHECK(v[2].atom == "Placement(true, -1)");
  CHECK_THROWS_AS(mo::parse_value("{a, b"), mo::OmcError);
}

#ifndef _WIN32
// #69: an omc session that ends before it serves its socket (paperboatd says "failed") fails the call at once,
// with paperboatd's words and the runtime's last line, instead of waiting minutes for the socket.
TEST_CASE("an omc session that ends at start says why, at once (#69)", "[omc-start]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir / "ipc");
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", (dir / "control.sock").c_str());
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(listener, 4) == 0);
  // a fake paperboatd: the lease's runtime has already ended; after 3 s its socket answers and closes
  std::thread daemon([&] {
    const int c = ::accept(listener, nullptr, nullptr);
    std::thread late([&] {
      std::this_thread::sleep_for(std::chrono::seconds(3));
      const int s = ::socket(AF_UNIX, SOCK_STREAM, 0);
      sockaddr_un r{};
      r.sun_family = AF_UNIX;
      std::snprintf(r.sun_path, sizeof r.sun_path, "%s", (dir / "ipc" / "runtime.sock").c_str());
      pollfd p{s, POLLIN, 0};
      if (::bind(s, reinterpret_cast<sockaddr*>(&r), sizeof r) == 0 && ::listen(s, 1) == 0 && ::poll(&p, 1, 3000) == 1)
        ::close(::accept(s, nullptr, nullptr));
      ::close(s);
    });
    std::string line;
    for (char ch; ::read(c, &ch, 1) == 1;) {
      if (ch != '\n') {
        line += ch;
        continue;
      }
      const json m = json::parse(line);
      line.clear();
      const std::string op = m["op"];
      json result = json::object();
      if (op == "acquire")
        result = {{"id", "x-2"},
                  {"backend", "podman"},
                  {"work", dir.string()},
                  {"deps", dir.string()},
                  {"ipc", (dir / "ipc").string()}};
      if (op == "ps")
        result = json::array({{{"id", "x-2"}, {"state", "failed"}, {"error", "omc@1.27.1 exited with code 0"}}});
      if (op == "logs") result = {{"text", "starting\nomc exited at start\n"}};
      const std::string reply = json{{"id", m["id"]}, {"ok", true}, {"result", result}}.dump() + "\n";
      if (::write(c, reply.data(), reply.size()) < 0) break;
    }
    ::close(c);
    late.join();
  });
  std::optional<SetEnv> runtime_dir(std::in_place, "PAPERBOAT_RUNTIME_DIR", dir.string());
  std::string error;
  {
    mo::Omc omc(mo::Omc::Options{.project = dir, .writable_project = false});
    try {
      omc.call("getVersion()");
    } catch (const mo::OmcError& e) {
      error = e.what();
    }
    CHECK(omc.state() == mo::OmcState::Failed);
  }
  runtime_dir.reset();
  ::shutdown(listener, SHUT_RDWR);
  ::close(listener);
  daemon.join();
  fs::remove_all(dir);
  CHECK(error == "omc@1.27.1 exited with code 0: omc exited at start");
}

// #237: an answer omc gives that can't be read (empty, cut short: an omc the OOM killer took) fails its op, and the next
// op runs on a new session, with the libraries the old one had loaded. A fake paperboatd leases a fake runtime whose
// first session answers getErrorString() with nothing.
TEST_CASE("an omc answer that can't be read restarts the session (#237)", "[omc-start]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-answer-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir / "ipc");
  const auto listen_on = [](const fs::path& path) {
    const int s = ::socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    std::snprintf(a.sun_path, sizeof a.sun_path, "%s", path.c_str());
    REQUIRE(::bind(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0);
    REQUIRE(::listen(s, 4) == 0);
    return s;
  };
  const int control = listen_on(dir / "control.sock");
  const int runtime = listen_on(dir / "ipc" / "runtime.sock");
  std::atomic<int> acquires{0};
  std::mutex seen_mutex;
  std::vector<std::string> seen;  // "<session>: <code>"
  std::thread daemon([&] {
    for (int c; (c = ::accept(control, nullptr, nullptr)) >= 0;) {
      std::string line;
      for (char ch; ::read(c, &ch, 1) == 1;) {
        if (ch != '\n') {
          line += ch;
          continue;
        }
        const json m = json::parse(line);
        line.clear();
        json result = json::object();
        if (m["op"] == "acquire")
          result = {{"id", "x-" + std::to_string(++acquires)},
                    {"backend", "native"},
                    {"work", dir.string()},
                    {"ipc", (dir / "ipc").string()}};
        if (m["op"] == "ps") result = json::array();
        const std::string reply = json{{"id", m["id"]}, {"ok", true}, {"result", result}}.dump() + "\n";
        if (::write(c, reply.data(), reply.size()) < 0) break;
      }
      ::close(c);
    }
  });
  std::thread omc_runtime([&] {
    const auto frame = [](int c, const json& m) {
      const std::string b = m.dump();
      const std::uint32_t n = static_cast<std::uint32_t>(b.size());
      const char len[4] = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                           static_cast<char>(n >> 24)};
      return ::write(c, len, 4) == 4 && ::write(c, b.data(), b.size()) == static_cast<ssize_t>(b.size());
    };
    for (int c, session = 1; (c = ::accept(runtime, nullptr, nullptr)) >= 0; ++session) {
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", "OpenModelica 1.27.1"}}}});
      int drains = 0;
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        const json m = json::parse(body);
        const std::string code = m["args"].value("code", "");
        {
          std::lock_guard lock(seen_mutex);
          seen.push_back(std::to_string(session) + ": " + code);
        }
        // the first session's omc goes after its first drain: its getErrorString() comes back empty
        const std::string text = code != "getErrorString()" ? "true" : session == 1 && drains++ > 0 ? "" : "\"\"";
        if (!frame(c, {{"id", m["id"]}, {"ok", true}, {"result", {{"data", {{"text/plain", text}}}}}})) break;
      }
      ::close(c);
    }
  });
  std::optional<SetEnv> runtime_dir(std::in_place, "PAPERBOAT_RUNTIME_DIR", dir.string());
  {
    mo::Omc omc(mo::Omc::Options{.project = dir});
    const auto op = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
    REQUIRE(op({{"id", 1}, {"op", "omc"}, {"expr", "loadModel(Modelica)"}})["ok"] == true);
    const json broken = op({{"id", 2}, {"op", "get_messages"}});
    CHECK(broken["ok"] == false);
    CHECK_THAT(broken["error"].get<std::string>(), Catch::Matchers::ContainsSubstring("omc answer ended early"));
    CHECK(acquires == 1);
    const json next = op({{"id", 3}, {"op", "get_messages"}});
    CHECK(next["ok"] == true);
    CHECK(acquires == 2);
    omc.shutdown();
  }
  runtime_dir.reset();
  ::shutdown(control, SHUT_RDWR);
  ::shutdown(runtime, SHUT_RDWR);
  ::close(control);
  ::close(runtime);
  daemon.join();
  omc_runtime.join();
  fs::remove_all(dir);
  // the new session loaded again what the old one had
  CHECK(std::ranges::count(seen, std::string("2: loadModel(Modelica)")) == 1);
}
#endif

TEST_CASE("articula/0 passes only allow-listed calls", "[modelica]") {
  CHECK(mo::allowed("getClassNames()"));
  CHECK(mo::allowed("getClassNames(recursive=true)"));
  CHECK(mo::allowed(R"(loadFile("/tmp/a b;c.mo"))"));
  CHECK(mo::allowed("getSimulationOptions(M)"));  // Simulate starts from experiment(StopTime)
  // the model's setup (#111): read its annotations, write experiment(…) and the simulation flags, nothing else inside
  CHECK(mo::allowed(R"(getAnnotationNamedModifiers(M, "__OpenModelica_simulationFlags"))"));
  CHECK(mo::allowed(R"(getAnnotationModifierValue(M, "experiment", "Interval"))"));
  CHECK(mo::allowed(
      R"(addClassAnnotation(M, annotate=experiment(StartTime=0, StopTime=2, Tolerance=1e-06, Interval=0.004)))"));
  CHECK(mo::allowed(R"(addClassAnnotation(M, annotate=__OpenModelica_simulationFlags(s="dassl", lv="LOG_STATS")))"));
  CHECK_FALSE(mo::allowed(R"(addClassAnnotation(M, annotate=experiment(StopTime=system("ls"))))"));
  CHECK_FALSE(mo::allowed(R"(experiment(StopTime=1))"));
  CHECK_FALSE(mo::allowed(R"(addClassAnnotation(M, annotate=Documentation(info="x")))"));
  CHECK_FALSE(mo::allowed(R"(setComponentModifierValue(M, k, $Code(=experiment(StopTime=1))))"));
  CHECK(
      mo::allowed("addComponent(r1, Modelica.Electrical.Analog.Basic.Resistor, M, "
                  "annotate=Placement(transformation(extent={{-10,-10},{10,10}})))"));
  // Import ▸ Data table writes its file as a modelica:// URI through loadResource, nested in the modifier
  CHECK(mo::allowed(
      R"(setComponentModifierValue(M, table.fileName, $Code(=Modelica.Utilities.Files.loadResource("modelica://M/data/x.csv"))))"));
  CHECK(mo::allowed(R"(uriToFilename("modelica://M/"))"));
  CHECK(mo::allowed("setElementModifierValue(M, body.r_0, $Code((each fixed = true)))"));  // the component dialog
  CHECK_FALSE(
      mo::allowed(R"(setComponentModifierValue(M, t.fileName, $Code(=Modelica.Utilities.Files.loadResourceX("x"))))"));
  CHECK_FALSE(mo::allowed(R"(system("ls"))"));
  CHECK_FALSE(mo::allowed(R"(runScript("x.mos"))"));
  CHECK_FALSE(mo::allowed(R"(getClassNames(); system("ls"))"));
  CHECK_FALSE(mo::allowed(R"(loadFile(OpenModelica.Scripting.system("ls")))"));
  CHECK_FALSE(mo::allowed(R"(loadFile(readFile("x")))"));
  CHECK_FALSE(mo::allowed("x := getVersion()"));
  CHECK_FALSE(mo::allowed("getVersion"));
  CHECK_FALSE(mo::allowed(R"(loadFile("unterminated))"));

  mo::Omc omc;  // never started: handle() refuses before calling it
  // outside the macro: MSVC 2022 mis-stringizes a raw string holding \" inside CHECK(...)
  const std::string system_call = R"j({"id": 7, "op": "omc", "expr": "system(\"ls\")"})j";
  CHECK(mo::handle(omc, system_call).find(R"("ok":false)") != std::string::npos);
  CHECK(mo::handle(omc, R"({"id": 7, "op": "nope"})").find("unknown op") != std::string::npos);
  CHECK(mo::handle(omc, R"({"id": 7, "op": "parse_text"})").find("parse_text needs the text") !=
        std::string::npos);  // the Text view's marks

  // a refusal names its message in the catalogue (src/messages.ts), beside the request's own id: the page's toast
  // links Learn more to it
  const auto refused = json::parse(mo::handle(omc, R"({"id": 7, "op": "open_folder", "path": "/no/such/folder"})"));
  CHECK(refused["id"] == 7);
  CHECK(refused["ok"] == false);
  CHECK(refused["msg"] == "articula.msg.no-folder");
  CHECK(refused["error"].get<std::string>().starts_with("no folder "));
  CHECK(json::parse(mo::handle(omc, R"({"id": 7, "op": "nope"})"))["msg"] == "articula.msg.bad-request");
  CHECK(json::parse(mo::handle(omc, system_call))["msg"] == "articula.msg.not-allowed");
  CHECK(articula::words("articula.msg.outside-workspace", {{"path", "/a"}, {"root", "/w"}}) ==
        "/a is outside the workspace /w");
}

TEST_CASE("Delete moves a class or a package to the trash, the format every app writes; restore puts it back (#213)",
          "[server][trash]") {
  mo::Omc omc;  // never started: the trash ops only touch the disk
  const auto dir = fs::temp_directory_path() / "articula_trash_test";
  fs::remove_all(dir);
  fs::create_directories(dir / "P");
  std::ofstream(dir / "P" / "package.mo") << "package P\nend P;\n";
  std::ofstream(dir / "P" / "package.order") << "A\nB\n";
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A\nend A;\n";
  std::ofstream(dir / "P" / "B.mo") << "within P;\nmodel B\nend B;\n";
  const auto call = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  const auto read = [](const fs::path& f) {
    std::ifstream in(f);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  REQUIRE(call({{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);

  // Delete… of a class: to .articula/trash/<id>/P/A.mo with trashed.json beside it, out of package.order
  const json gone = call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}});
  REQUIRE(gone["ok"] == true);
  const std::string id = gone["result"]["id"];
  CHECK(gone["result"]["path"] == "P/A.mo");
  CHECK_FALSE(fs::exists(dir / "P" / "A.mo"));
  CHECK(read(dir / ".articula" / "trash" / id / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  const json meta = json::parse(read(dir / ".articula" / "trash" / id / "trashed.json"));
  CHECK(meta["path"] == "P/A.mo");
  CHECK(meta["kind"] == "file");
  CHECK(meta["actor"] == "Articula");
  CHECK(read(dir / "P" / "package.order") == "B\n");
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
  CHECK(read(dir / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  CHECK(read(dir / "P" / "package.order") == "B\nA\n");
  CHECK_FALSE(fs::exists(dir / ".articula" / "trash" / id));
  // the same id again: not in the trash any more, with its reason
  const json twice = call({{"op", "trash_restore"}, {"entry", id}});
  CHECK(twice["ok"] == false);
  CHECK(twice["reason"] == "trash-gone");

  // beside a newcomer that took its name: "A (restored).mo", which isn't a class name, so not in package.order
  const std::string again =
      call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}})["result"]["id"];
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A \"new\"\nend A;\n";
  CHECK(call({{"op", "trash_restore"}, {"entry", again}})["result"]["path"] == "P/A (restored).mo");
  CHECK(read(dir / "P" / "A.mo") == "within P;\nmodel A \"new\"\nend A;\n");
  CHECK(read(dir / "P" / "package.order") == "B\n");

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

  // an entry whose trashed.json names a path out of it (hand-edited, or another app's bad one): refused, nothing moves
  fs::create_directories(dir / ".articula" / "trash" / "bad-1");
  std::ofstream(dir / ".articula" / "trash" / "bad-1" / "trashed.json")
      << R"({"path":"../../../P/B.mo","kind":"file","time":"2026-12-06T00:00:00.000Z"})";
  const json bad = call({{"op", "trash_restore"}, {"entry", "bad-1"}});
  CHECK(bad["ok"] == false);
  CHECK(bad["reason"] == "refused");
  CHECK(fs::exists(dir / "P" / "B.mo"));
  CHECK(call({{"op", "trash_restore"}, {"entry", "../../etc"}})["reason"] == "trash-gone");

  // Delete forever and Empty trash
  call({{"op", "delete_class"}, {"file", (dir / "P" / "B.mo").string()}, {"name", "B"}});
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 2);  // B, and the bad entry
  const json purged = call({{"id", 42}, {"op", "trash_delete"}, {"entry", "bad-1"}});
  REQUIRE(purged["ok"] == true);
  CHECK(purged["id"] == 42);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 1);
  REQUIRE(call({{"op", "trash_empty"}})["ok"] == true);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].empty());
  call({{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("the trash keeps a user's trashed.json whole, never follows a symlink out, and keeps .tar.gz whole",
          "[trash]") {
  namespace trash = articula::trash;
  const auto root = fs::temp_directory_path() / "articula_trash_rules";
  fs::remove_all(root);
  fs::create_directories(root);
  const auto read = [](const fs::path& f) {
    std::ifstream in(f);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  trash::Folder bin(root, root / ".articula" / "trash", "Articula");
  // a file named trashed.json at the root sits one folder down, and trashed.json says `stored`
  std::ofstream(root / "trashed.json") << R"({"mine":true})";
  const json put = bin.put("trashed.json");
  const fs::path at = root / ".articula" / "trash" / put["id"].get<std::string>();
  CHECK(json::parse(read(at / "trashed.json"))["stored"] == "_/trashed.json");
  CHECK(bin.restore(put["id"])["path"] == "trashed.json");
  CHECK(read(root / "trashed.json") == R"({"mine":true})");
  // never the trash itself, never above the root
  CHECK_THROWS_AS(bin.put(".articula/trash"), trash::Refused);
  CHECK_THROWS_AS(bin.put("../x"), trash::Refused);
  CHECK_THROWS_AS(bin.put("gone.mo"), trash::Refused);
#ifndef _WIN32
  // a symlink that leads out of the folder: nothing outside is trashed
  const auto outside = fs::temp_directory_path() / "articula_trash_outside";
  fs::create_directories(outside);
  std::ofstream(outside / "secret.mo") << "x";
  fs::create_directory_symlink(outside, root / "link");
  CHECK_THROWS_AS(bin.put("link/secret.mo"), trash::Refused);
  CHECK(fs::exists(outside / "secret.mo"));
  fs::remove_all(outside);
#endif
  CHECK(trash::split_ext("a/archive.tar.gz") == std::pair<std::string, std::string>{"a/archive", ".tar.gz"});
  CHECK(trash::split_ext("Tank.mo") == std::pair<std::string, std::string>{"Tank", ".mo"});
  // what is older than it keeps leaves
  std::ofstream(root / "old.mo") << "x";
  bin.put("old.mo", std::chrono::system_clock::now() - std::chrono::hours(24 * 40));
  CHECK(bin.clear(std::chrono::hours(24 * 30)) == 1);
  CHECK(bin.list().empty());
  // a hand-edited entry whose kind or actor isn't a string: the list still reads, and the entry restores
  std::ofstream(root / "odd.mo") << "x";
  const json odd = bin.put("odd.mo");
  std::ofstream(root / ".articula" / "trash" / odd["id"].get<std::string>() / "trashed.json")
      << R"({"path":"odd.mo","kind":3,"time":"2026-12-06T00:00:00.000Z","actor":null})";
  REQUIRE(bin.list().size() == 1);
  CHECK(bin.list()[0]["kind"] == "file");
  CHECK(bin.restore(odd["id"])["path"] == "odd.mo");
  fs::remove_all(root);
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
      ContainsSubstring("name = number"));
  REQUIRE_THROWS_WITH(
      mo::transfer_export(omc, {{"kind", "linear"}, {"model", "M"}, {"out", "m.jl"}, {"set", {{"a,b", "1"}}}}, root),
      ContainsSubstring("name = number"));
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

TEST_CASE("Modelica expressions become C++", "[modelica]") {
  auto name = [](std::string_view n, bool der) { return (der ? "d_" : "") + std::string(n == "load.w" ? "w" : n); };
  CHECK(mo::to_cpp("1/2", name) == "(1.0 / 2.0)");  // Modelica's / is real division
  CHECK(mo::to_cpp("-a^2", name) == "(-std::pow(a, 2.0))");
  CHECK(mo::to_cpp("(-shaft.tau) / load.J", name) == "((-shaft.tau) / load.J)");
  CHECK(mo::to_cpp("1.0 / (x + -1.0)", name) == "(1.0 / (x + (-1.0)))");  // omc's unary minus after an operator
  CHECK(mo::to_cpp("a * -b ^ 2", name) == "(a * (-std::pow(b, 2.0)))");
  CHECK(mo::to_cpp("der(load.w) + time", name) == "(d_w + t)");
  CHECK(mo::to_cpp("if x > 0.5 then -x elseif x < 0 then 0 else 2.0 * x", name) ==
        "((x > 0.5) ? (-x) : ((x < 0.0) ? 0.0 : (2.0 * x)))");
  CHECK(mo::to_cpp("noEvent(abs(x)) + max(a, 1e-3)", name) == "(std::abs(x) + std::max(a, 1e-3))");
  CHECK(mo::to_cpp("t.y[1] * .5", name) == "(t.y[1] * 0.5)");
  CHECK_THROWS_AS(mo::to_cpp("pre(z) + 1", name), mo::GenerateError);
  CHECK_THROWS_AS(mo::to_cpp("a .+ b", name), mo::GenerateError);
}

// The stations shipped in examples/ as generate writes them: each announces its station.toml name as its engine
// (articula#180), and imports only packages Simplicial has.
TEST_CASE("the example stations announce their own names", "[modelica]") {
  const fs::path examples = fs::path(ARTICULA_TEST_DATA) / ".." / ".." / ".." / "examples";
  int stations = 0;
  for (const auto& entry : fs::directory_iterator(examples)) {
    if (!fs::is_regular_file(entry.path() / "station.toml")) continue;
    ++stations;
    INFO(entry.path().filename().string());
    const auto station = toml::parse_file((entry.path() / "station.toml").string());
    const auto name = station["station"]["name"].value<std::string>();
    REQUIRE(name);
    const std::string main = read_text(entry.path() / "main.cpp");
    CHECK(main.find(".engine = \"" + *name + "\"") != std::string::npos);
    CHECK(main.find(".engine = \"cpp-") == std::string::npos);
    const auto desc = toml::parse_file((entry.path() / "descriptor.toml").string());
    if (const auto* imports = desc["import"].as_array())
      for (const auto& p : *imports) CHECK(p.value<std::string>() != "control");  // continuous, since Simplicial 0.1
  }
  CHECK(stations > 0);
}

TEST_CASE("station names come from the class's short name", "[modelica]") {
  CHECK(mo::station_name("DCMotor") == "dc-motor");
  CHECK(mo::station_name("Modelica.Mechanics.Rotational.Components.Inertia") == "inertia");
  CHECK(mo::station_name("PIDController") == "pid-controller");
  CHECK(mo::station_name("mass_spring") == "mass-spring");
}

TEST_CASE("a station exported again loses the native line an FMU-path export wrote (#186)", "[modelica]") {
  const std::string toml = "# mine\n[station]\nformat = 0\nname = \"ends\"\nport = 51311 # my port\n";
  // Articula 0.2 and 0.3 wrote it under [station]; the user's lines stay
  CHECK(mo::without_native(
            "# mine\n[station]\nnative = \"Ends takes the FMU path, which can't be packed into a .pst\"\nformat = 0\n"
            "name = \"ends\"\nport = 51311 # my port\n") == toml);
  CHECK(mo::without_native(toml) == toml);
  CHECK(mo::without_native("[station]\nnative = \"a\"\nnative = \"b\"\nformat = 0") == "[station]\nformat = 0");
}

// A .pst as Simplicial packs one (a zip, PACKAGE.json in it), its members as given.
static void write_pst(const fs::path& file, const std::vector<std::pair<std::string, std::string>>& members) {
  mz_zip_archive zip{};
  REQUIRE(mz_zip_writer_init_file(&zip, file.string().c_str(), 0));
  for (const auto& [name, bytes] : members)
    REQUIRE(mz_zip_writer_add_mem(&zip, name.c_str(), bytes.data(), bytes.size(), MZ_DEFAULT_COMPRESSION));
  REQUIRE(mz_zip_writer_finalize_archive(&zip));
  mz_zip_writer_end(&zip);
}

TEST_CASE("a .pst is read member by member, never outside itself (#186)", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-read-pst-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  write_pst(dir / "old.pst", {{"PACKAGE.json", "{}"},
                              {"station.toml", "[station]\n"},
                              {"modelica/Decay.mo", "model Decay end Decay;"},
                              {"fmu/Decay.fmu", std::string(1000, 'x')}});
  const auto all = mo::read_pst(dir / "old.pst", [](const std::string&) { return true; });
  CHECK(all.size() == 4);
  CHECK(all.at("modelica/Decay.mo") == "model Decay end Decay;");
  CHECK(all.at("fmu/Decay.fmu") == std::string(1000, 'x'));
  CHECK(mo::read_pst(dir / "old.pst", [](const std::string& n) { return n.ends_with(".mo"); }).size() == 1);
  write_pst(dir / "bare.pst", {{"station.toml", "[station]\n"}});
  CHECK_THROWS_WITH(mo::read_pst(dir / "bare.pst", [](const std::string&) { return true; }),
                    Catch::Matchers::EndsWith("isn't a station package (.pst): no PACKAGE.json"));
  write_pst(dir / "out.pst", {{"PACKAGE.json", "{}"}, {"modelica/../../x.mo", "x"}});
  CHECK_THROWS_WITH(mo::read_pst(dir / "out.pst", [](const std::string&) { return false; }),
                    Catch::Matchers::EndsWith("has a member outside the package (modelica/../../x.mo)"));
  std::ofstream(dir / "text.pst") << "not a zip";
  CHECK_THROWS_WITH(mo::read_pst(dir / "text.pst", [](const std::string&) { return true; }),
                    Catch::Matchers::EndsWith("isn't a station package (.pst): not a zip"));
  fs::remove_all(dir);
}

// export --from-pst (F6, #186): what it refuses before omc runs
TEST_CASE("export --from-pst refuses a package with no Modelica source, and another's file (#186)", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-from-pst-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc;  // never started
  write_pst(dir / "py.pst", {{"PACKAGE.json", "{}"}, {"station.toml", "[station]\n"}, {"domain/x.py", ""}});
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "py.pst"),
                    Catch::Matchers::EndsWith(
                        "py.pst carries no Modelica source (modelica/<Model>.mo): it wasn't exported by Articula"));
  write_pst(dir / "two.pst", {{"PACKAGE.json", "{}"}, {"modelica/A.mo", ""}, {"modelica/B.mo", ""}});
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "two.pst"),
                    Catch::Matchers::ContainsSubstring("more than one Modelica source"));
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "none.pst"), Catch::Matchers::EndsWith("none.pst: no such file"));
  // another file at --out: said, nothing written, unless --replace
  std::ofstream(dir / "new.pst") << "mine";
  CHECK(mo::export_from_pst(omc, dir / "py.pst", dir / "new.pst").value("exists", "") == (dir / "new.pst").string());
  CHECK(read_text(dir / "new.pst") == "mine");
  // in place, an earlier migration's <name>.old.pst: said, kept, unless --replace
  std::ofstream(dir / "py.old.pst") << "the first";
  CHECK(mo::export_from_pst(omc, dir / "py.pst").value("exists", "") == (dir / "py.old.pst").string());
  CHECK(read_text(dir / "py.old.pst") == "the first");
  CHECK(fs::exists(dir / "py.pst"));
  fs::remove_all(dir);
}

// QA 0.4.0 B2: a second conversion in place kept its old package over the first's, the original FMU one: a backup is
// never written over; the first stays <name>.old.pst, the later ones are numbered
TEST_CASE("export --from-pst in place never writes over an old package it kept", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-keep-old-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "M.pst") << "the original";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old.pst");
  std::ofstream(dir / "M.pst") << "the first conversion";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old-2.pst");
  std::ofstream(dir / "M.pst") << "the second";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old-3.pst");
  CHECK(read_text(dir / "M.old.pst") == "the original");
  CHECK(read_text(dir / "M.old-2.pst") == "the first conversion");
  CHECK(read_text(dir / "M.old-3.pst") == "the second");
  CHECK_FALSE(fs::exists(dir / "M.pst"));
  fs::remove_all(dir);
}

TEST_CASE("there is no FMU path: --path fmu is refused before omc runs, saying what to do (#186)", "[modelica]") {
  mo::Omc omc;  // never started: the refusal comes first
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = "Nowhere.mo", .model = "Nowhere", .path = "fmu"}),
      "there is no FMU path any more: a station runs as WebAssembly, in Simplicial and in Julix, and an FMU is "
      "native code. Export on the equations path: --path auto or ode");
  CHECK_THROWS_WITH(mo::generate(omc, {.source = "Nowhere.mo", .model = "Nowhere", .path = "native"}),
                    "--path is auto or ode, not native");
}

TEST_CASE("generate picks the ODE path when it can and says why when it can't", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-modelica-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  {
    std::ofstream(dir / "Decay.mo") << R"(model Decay "First-order decay with a probe"
  parameter Real k(unit = "1/s") = 2 "Rate";
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y(unit = "m");
  Real x(start = 1, fixed = true, unit = "m");
  Real rate = k * x annotation(__paperboat(probe = true));
protected
  parameter Real g = 1 "a private variable: computed inside, not a prop";
equation
  der(x) = u - k * g * x;
  y = x;
end Decay;
)";
    std::ofstream(dir / "Bounce.mo") << R"(model Bounce
  Real h(start = 1, fixed = true); Real v(start = 0, fixed = true);
equation
  der(h) = v; der(v) = -9.81;
  when h < 0 then reinit(v, -0.8 * pre(v)); end when;
end Bounce;
)";
  }
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Decay.mo", .out = dir / "decay-cpp"});
  CHECK(r.path == "ode");
  CHECK(r.name == "decay");
  const std::string domain = [&] {
    std::ifstream in(dir / "decay-cpp" / "domain" / "decay.cpp");
    return std::string(std::istreambuf_iterator<char>(in), {});
  }();
  CHECK(domain.find("class Decay final : public paperboat::Model") != std::string::npos);
  CHECK(domain.find(R"({.id = "k", .default_value = 2.0, .unit = "1/s"})") != std::string::npos);
  CHECK(domain.find(R"({.id = "x_start", .default_value = 1.0, .unit = "m"})") != std::string::npos);
  CHECK(domain.find(R"({.id = "g")") == std::string::npos);
  CHECK(domain.find("p_.g = 1.0;") != std::string::npos);
  CHECK(domain.find(R"(.outputs = {{"y", "signal", "m"}, {"rate", "signal", ""}})") != std::string::npos);
  CHECK(domain.find(".view = {.icon = nlohmann::json::parse(") != std::string::npos);
  CHECK(domain.find("registry.add_connector(\"decay\", \"RealInput\"") != std::string::npos);
  CHECK(domain.find("registry.add_connector(\"decay\", \"RealOutput\"") != std::string::npos);
  CHECK(fs::is_regular_file(dir / "decay-cpp" / "descriptor.toml"));
  CHECK(fs::is_regular_file(dir / "decay-cpp" / "modelica" / "Decay.mo"));
  const auto desc = toml::parse_file((dir / "decay-cpp" / "descriptor.toml").string());
  const auto* conns = desc["connectors"].as_table();
  REQUIRE(conns != nullptr);
  CHECK(conns->contains("RealInput"));
  CHECK(conns->contains("RealOutput"));
  CHECK(desc["connectors"]["RealInput"]["handle"].value<std::string>() == "triangle");
  CHECK(desc["connectors"]["RealInput"]["kind"].value<std::string>() == "input");
  CHECK(desc["connectors"]["RealOutput"]["handle"].value<std::string>() == "circle");
  CHECK(desc["connectors"]["RealOutput"]["kind"].value<std::string>() == "output");
  // The engine the station announces is its station.toml name: Simplicial's page compares them when it opens a
  // saved flow, and a mismatch started copy after copy of the station (articula#180).
  const auto station = toml::parse_file((dir / "decay-cpp" / "station.toml").string());
  const auto name = station["station"]["name"].value<std::string>();
  REQUIRE(name == "decay");
  CHECK(read_text(dir / "decay-cpp" / "main.cpp").find("paperboat::main({.engine = \"" + *name + "\",") !=
        std::string::npos);

  // a when-clause takes the ODE path (F3b, #183): its reinit, among omc's simple equations, from the flat model
  const auto bounce =
      mo::generate(omc, {.source = dir / "Bounce.mo", .out = dir / "bounce-cpp", .path = "ode", .dry = true});
  CHECK(bounce.files.at("domain/bounce.cpp").find("xr[1] = ") != std::string::npos);
  CHECK(mo::check(omc, dir / "Bounce.mo", "Bounce").ok);
  fs::remove_all(dir);
}

// The LU a station solves its linear torn sets with (F1, #181), compiled here as the station compiles it, warning-free
// (-Wshadow: QA on 0.3.1 saw one on the Newton solve's `what`).
TEST_CASE("a station's torn-set LU pivots, solves and refuses a singular set", "[articula]") {
#ifdef _WIN32
  SKIP("compiles with the host's c++");
#endif
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-lu-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "lu.cpp") << "#include <cmath>\n#include <cstdio>\n#include <stdexcept>\n#include "
                                   "<string>\n#include <utility>\n#include <vector>\n"
                                << mo::torn_solver_cpp() << R"(
int main() {
  // a zero first pivot: the rows must swap; z = (1, 2, 3)
  double a[9] = {0, 2, 1, 1, 1, 1, 2, 1, 0}, b[3] = {7, 6, 4};
  solve_torn(a, b, 3, "the torn set of equations 1, 2, 3", 0.0);
  std::printf("%.17g %.17g %.17g\n", b[0], b[1], b[2]);
  for (int k = 0; k < 2; ++k) {
    double s[4] = {1, 2, 2, 4}, near[4] = {1, 1, 1, 1 + 1e-15}, c[2] = {1, 1};
    try {
      solve_torn(k ? near : s, c, 2, "the torn set of equations 15, 14", 0.5);
      std::printf("solved\n");
    } catch (const std::runtime_error& e) {
      std::printf("%s\n", e.what());
    }
  }
  // one equation in small units: well conditioned, though its second pivot is 1e-15 beside entries of 1e2; z = (1, 1)
  double small[4] = {1e-15, 2e-15, 1e2, 3e2}, c[2] = {3e-15, 4e2};
  solve_torn(small, c, 2, "the torn set of equations 3, 4", 0.0);
  std::printf("%.17g %.17g\n", c[0], c[1]);
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(("c++ -std=c++20 -O2 -Wall -Wextra -Wshadow -Werror -o " + q + "/lu " + q + "/lu.cpp > " + q +
                       "/cc.log 2>&1")
                          .c_str()) == 0);
  REQUIRE(std::system((q + "/lu > " + q + "/out.txt").c_str()) == 0);
  std::ifstream out(dir / "out.txt");
  double z0 = 0, z1 = 0, z2 = 0;
  out >> z0 >> z1 >> z2;
  CHECK(z0 == Catch::Approx(1.0).margin(1e-12));
  CHECK(z1 == Catch::Approx(2.0).margin(1e-12));
  CHECK(z2 == Catch::Approx(3.0).margin(1e-12));
  std::string line;
  std::getline(out, line);
  std::getline(out, line);
  CHECK(line == "the torn set of equations 15, 14 is singular at t = 0.5");
  std::getline(out, line);
  CHECK(line == "the torn set of equations 15, 14 is singular at t = 0.5");  // a pivot of 1e-15: singular too
  double s0 = 0, s1 = 0;
  out >> s0 >> s1;
  CHECK(s0 == Catch::Approx(1.0).epsilon(1e-9));  // its row's own scale, not the set's
  CHECK(s1 == Catch::Approx(1.0).epsilon(1e-9));
  fs::remove_all(dir);
}

// A dummy derivative (index reduction) the torn set solves for: omc names it $DER.y, and an equation may read it as
// der(y), as spell() does. Either way it is the set's unknown, not a value read before the solve (#201's review).
TEST_CASE("a torn set's dummy derivative is its unknown whether written $DER.y or der(y)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "dummy_der.xml");  // omc's dump of Dd
  REQUIRE(xml.find("<equation id=\"1\">o + $DER.y = $cse1") != std::string::npos);
  std::string as_der = xml;
  for (const std::string eq : {"<equation id=\"1\">o + $DER.y", "<equation id=\"2\">$DER.y"}) {
    const auto at = as_der.find(eq);
    REQUIRE(at != std::string::npos);
    as_der.replace(at + eq.size() - 6, 6, "der(y)");
  }
  const std::string code = mo::ode_from_dae(xml, "Dd");
  INFO(code);
  CHECK(code.find("v.der_y = torn_1_b[1];") != std::string::npos);
  CHECK(mo::ode_from_dae(as_der, "Dd") == code);
}

// The initial equations (F2, #182): omc's back end drops them, so the generator reads them from the flat model, and
// start() solves them for the states not fixed, by Newton from their start values. Init's flat model, as omc prints it,
// with a function before the class (its own algorithm section isn't the model's).
static std::string init_flat(const std::string& initial) {
  return "function Twice\n  input Real u;\n  output Real y;\nalgorithm\n  y := 2.0 * u;\nend Twice;\n\n"
         "class Init\n  parameter Real k = 2.0;\n  Real x(start = 0.5);\n  Real y(start = 1.0, fixed = true);\n"
         "  Real z(start = 1.0);\n  Real w(start = 0.3);\n  output Real o;\n" +
         initial +
         "equation\n  der(x) = 1.0 - k * x - z;\n  der(y) = z - y;\n  z + w ^ 3.0 = x;\n  w - z = sin(y);\n  o = "
         "z;\nend Init;\n";
}

TEST_CASE("start() solves the initial equations for the states not fixed, and refuses a count that doesn't match",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const std::string code = mo::ode_from_dae(xml, "Init", init_flat("initial equation\n  der(x) = 0.0 \"steady\";\n"));
  INFO(code);
  // x (state 1) from its start value; y is fixed, so it stays a prop
  CHECK(code.find("State x0 = {get_or(in, \"y_start\"), 0.5};") != std::string::npos);
  CHECK(code.find("x[1] = z[0];") != std::string::npos);
  CHECK(code.find("out[0] = (v.der_x) - (0.0);") != std::string::npos);
  CHECK(code.find("fd_jacobian(init_r, ") != std::string::npos);
  CHECK(code.find("\"the initial problem for x\", 0.0);") != std::string::npos);
  CHECK(code.find("x0[1] = init_z[0];") != std::string::npos);
  CHECK(code.find("Vars eval(") < code.find("State start("));  // start() evaluates the equations
  // none: x starts at its start value, as omc's own would (with a warning)
  const std::string none = mo::ode_from_dae(xml, "Init", init_flat(""));
  CHECK(none.find("init_r") == std::string::npos);
  CHECK(none.find("State start([[maybe_unused]] const Values& in, [[maybe_unused]] const Params& p_) { return "
                  "{get_or(in, \"y_start\"), 0.5}; }") != std::string::npos);
  // an assert() or terminate() in the section is a check, not an equation (#203's review): still one for x
  const std::string checked =
      mo::ode_from_dae(xml, "Init",
                       init_flat("initial equation\n  assert(k > 0.0, \"k; must be positive\");\n"
                                 "  der(x) = 0.0;\n  terminate(\"never\") \"a comment\";\n"));
  CHECK(checked.find("solve_newton(init_z, 1, init_r,") != std::string::npos);
  // more equations than states to solve for, or an initial algorithm: not on the ODE path
  CHECK_THROWS_WITH(mo::ode_from_dae(xml, "Init", init_flat("initial equation\n  der(x) = 0.0;\n  z = 0.0;\n")),
                    Catch::Matchers::ContainsSubstring("2 initial equations for 1 state not fixed (x)"));
  CHECK_THROWS_WITH(mo::ode_from_dae(xml, "Init", init_flat("initial algorithm\n  x := 1.0;\n")),
                    Catch::Matchers::ContainsSubstring("an initial algorithm"));
}

// F5 (#185): a MultiBody shape's values come from the ODE's own variables, spelled as the equations spell them: a state
// from x, an unknown from eval()'s v, an alias through its binding, a parameter from Params, a number as it is. A value
// the DAE doesn't have draws as 0; the World's own arrows and letters never draw.
TEST_CASE("an ODE station draws its MultiBody shapes from its own variables (#185)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const json shapes = json::array({{{"ident", "bar.vis"},
                                    {"type", "box"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {"x", "z", "k"}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", "o"},
                                    {"width", 0.125},
                                    {"height", "nowhere"},
                                    {"extra", 0},
                                    {"color", {255, 0, 16}}},
                                   {{"ident", "ball.vis"},
                                    {"type", "sphere"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 0.5},
                                    {"width", 0.5},
                                    {"height", 0.5},
                                    {"extra", 0},
                                    {"color", {0, 0, 255}}},
                                   {{"ident", "world.x_arrowLine"},
                                    {"type", "cylinder"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 1},
                                    {"width", 0.1},
                                    {"height", 0.1},
                                    {"extra", 0},
                                    {"color", {0, 0, 0}}}});
  const std::string code = mo::ode_from_dae_with_shapes(xml, "Init", shapes.dump());
  INFO(code);
  CHECK(code.find("const std::array<Look, 2> kShapes = {{") != std::string::npos);
  CHECK(code.find("Look{\"bar.vis\", 0, \"#ff0010\"}") != std::string::npos);
  CHECK(code.find("Look{\"ball.vis\", 1, \"#0000ff\"}") != std::string::npos);
  CHECK(code.find("world.") == std::string::npos);
  // r = {x, z, k}: the state x (x[1]), z an alias of o, the parameter k; length o; height not in the DAE: 0
  CHECK(code.find("x[1], (v.o), p_.k,") != std::string::npos);
  CHECK(code.find("v.o, 0.125, 0.0}") != std::string::npos);
  CHECK(code.find("  double k = 0.0;\n") != std::string::npos);
  CHECK(code.find("std::array<std::array<double, 24>, 2> shape_values(double t, const State& x, const Values& in, "
                  "const Params& p_)") != std::string::npos);
  CHECK(code.find("const auto values = shape_values(0.0, x(), {}, p_);") != std::string::npos);
  CHECK(code.find("paperboat::Entity shape_entity(") != std::string::npos);
  CHECK(code.find("entities(const std::string&, double) const override { return {}; }") == std::string::npos);
  // no shapes: no scene
  const std::string none = mo::ode_from_dae_with_shapes(xml, "Init", "[]");
  CHECK(none == mo::ode_from_dae(xml, "Init"));
  CHECK(none.find("entities(const std::string&, double) const override { return {}; }") != std::string::npos);
}

// The SDK's Model as simplicial#284 has it (W2's outputs, feedthrough, states and linear, then the discrete state:
// d(), set_d(), discrete_states(), the protected discrete()), member for member, so that a generated station that
// would clash with it fails here. Only its bodies are stubs: what a run needs to call it is all it does.
static const char* kDiscreteSdk = R"(#pragma once
#include <cstddef>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
namespace paperboat {
using Values = std::map<std::string, double, std::less<>>;
inline double get_or(const Values& v, std::string_view id, double fallback = 0.0) {
  const auto it = v.find(id);
  return it == v.end() ? fallback : it->second;
}
struct Context { double t = 0, dt = 0; };
struct Entity {};
namespace toolkit {
namespace solve {
using State = std::vector<double>;
struct Options { double rtol = 1e-6, atol = 1e-9, min_step = 0.0, max_step = 0.0; int max_steps = 100000, sub_steps = 1; };
}  // namespace solve
struct LinearModel {
  std::vector<std::string> inputs = {}, outputs = {};
  std::size_t states = 0;
  std::vector<double> A = {}, B = {}, C = {}, D = {};
  bool discrete = false;
  double sample_time = 0.0;
};
struct StateDef { std::string id = {}, unit = {}; };
class StationObject {
 public:
  virtual ~StationObject() = default;
  virtual Values read() const = 0;
  virtual void step(const Context& ctx, const Values& in) = 0;
  virtual std::vector<Entity> entities(const std::string& id, double z) const = 0;
  virtual void link(std::string_view, StationObject&) {}
};
class Model : public StationObject {
 public:
  explicit Model(solve::State initial, std::string_view = "auto") : x_(std::move(initial)) {}
  Model(solve::State initial, std::string_view, solve::Options) : x_(std::move(initial)) {}
  virtual solve::State derivatives(double t, const solve::State& x, const Values& in) const = 0;
  virtual Values outputs(double, const solve::State&, const Values&) const { return read(); }
  virtual bool feedthrough() const { return false; }
  virtual std::vector<StateDef> states() const { return named("x", x_.size()); }
  virtual std::optional<LinearModel> linear() const { return std::nullopt; }
  void step(const Context&, const Values&) override {}
  const solve::State& x() const { return x_; }
  bool follows_run() const { return true; }
  virtual solve::State events(double, const solve::State&, const Values&) const { return {}; }
  virtual void on_event(std::size_t, double, solve::State&, const Values&) {}
  void set_x(const solve::State& x) { x_.assign(x.begin(), x.end()); }
  const solve::State& d() const { return d_; }
  void set_d(const solve::State& d) {
    if (d.size() != d_.size()) throw std::invalid_argument("set_d: the wrong size");
    d_ = d;
  }
  virtual std::vector<StateDef> discrete_states() const { return named("d", d_.size()); }
  void set_solver(std::string_view) {}
  void set_solver(std::string_view, solve::Options) {}
  void restart() {}
  double next_step() const { return 0.0; }
 protected:
  solve::State& state() { return x_; }
  solve::State& discrete() { return d_; }
 private:
  static std::vector<StateDef> named(const char* prefix, std::size_t n) {
    std::vector<StateDef> out;
    for (std::size_t i = 0; i < n; ++i) out.push_back({prefix + std::to_string(i + 1), ""});
    return out;
  }
  solve::State x_, d_;
};
}  // namespace toolkit
namespace solve = toolkit::solve;
using toolkit::Model;
enum class Kind { Source };
struct Port { std::string id = {}, kind = {}, unit = {}; };
struct BlockDef { std::string type = {}, label = {}; Kind kind = Kind::Source; std::vector<Port> inputs = {}, outputs = {}; std::vector<int> params = {}; bool feedthrough = false; };
struct PropDef { std::string id = {}; double default_value = 0; std::string unit = {}; };
struct ObjectDef { std::string type = {}, label = {}, role = {}; std::vector<PropDef> props = {}; std::vector<int> links = {}; BlockDef block = {}; std::string description = {}; };
using Make = std::function<std::unique_ptr<Model>(const Values&)>;
template <class T>
Make define_object(std::string, ObjectDef) { return [](const Values& p) { return std::make_unique<T>(p); }; }
struct Registry {
  Make make;
  void add(Make m) { make = std::move(m); }
};
}  // namespace paperboat
)";

#ifndef _WIN32
// A station's domain `code` (namespace and register_<id>), compiled with the SDK's warnings against kDiscreteSdk and
// run as Simplicial runs events (Run::advance, simplicial#284): RK4 steps on a clock of `dt`; a function crosses when it
// goes from one side into or through 0 (`across`), never out of an exact 0, and one an event left at exactly 0 is on the
// side it came from (`rest_side`); a crossing is located by bisection on the step from its start, then on_event
// for each function that crossed. Its x and d at the start and at each target time, and its events. None without a
// c++ on PATH.
struct EventRun {
  std::string out;
  std::vector<std::pair<int, double>> events;  // (which, t)
  std::map<double, std::vector<double>> x, d;  // at each target, and at 0
  bool at(int which, double when, double margin = 1e-9) const {
    return std::any_of(events.begin(), events.end(),
                       [&](const auto& e) { return e.first == which && std::abs(e.second - when) < margin; });
  }
};
static std::optional<EventRun> run_events(const std::string& id, const std::string& code, const std::string& props,
                                          const std::vector<double>& targets, double dt = 1e-3) {
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) return std::nullopt;
  const fs::path dir = fs::temp_directory_path() / ("articula-events-" + id);
  fs::remove_all(dir);
  fs::create_directories(dir / "paperboat");
  std::ofstream(dir / "paperboat" / "sdk.hpp") << kDiscreteSdk;
  std::ofstream(dir / (id + ".hpp")) << "#pragma once\n#include <paperboat/sdk.hpp>\nnamespace " << id
                                     << " { void register_" << id << "(paperboat::Registry&); }\n";
  std::ofstream(dir / (id + ".cpp")) << code;
  std::string list;
  for (const double t : targets) list += (list.empty() ? "" : ", ") + std::to_string(t);
  std::ofstream(dir / "run.cpp")
      << "#include <algorithm>\n#include <cmath>\n#include <cstdio>\n#include \"" << id << ".hpp\"\n"
      << "using State = paperboat::solve::State;\nint main() {\n  paperboat::Registry registry;\n  " << id
      << "::register_" << id << "(registry);\n  auto m = registry.make({" << props << "});\n"
      << "  const double targets[] = {" << list << "};\n  const double dt = " << dt << ";\n"
      << R"(
  const auto rk4 = [&](double t, State x, double h) {
    const auto add = [](State a, const State& b, double k) { for (std::size_t i = 0; i < a.size(); ++i) a[i] += k * b[i]; return a; };
    const State k1 = m->derivatives(t, x, {}), k2 = m->derivatives(t + h / 2, add(x, k1, h / 2), {}),
                k3 = m->derivatives(t + h / 2, add(x, k2, h / 2), {}), k4 = m->derivatives(t + h, add(x, k3, h), {});
    for (std::size_t i = 0; i < x.size(); ++i) x[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    return x;
  };
  const auto show = [&](double t) {
    std::printf("x %.15g", t);
    for (const double v : m->x()) std::printf(" %.17g", v);
    std::printf("\nd %.15g", t);
    for (const double v : m->d()) std::printf(" %.17g", v);
    std::printf("\n");
  };
  const auto across = [](double a, double b) { return (a < 0 && b >= 0) || (a > 0 && b <= 0); };
  State rest_side;
  show(0.0);
  double t = 0;
  for (const double target : targets) {
    while (t < target - 1e-12) {
      // to the clock's next tick (an event's short step doesn't move the clock), or the target
      const double h = std::min((std::floor(t / dt + 1e-9) + 1) * dt, target) - t;
      const State x0 = m->x();
      State g0 = m->events(t, x0, {});
      if (rest_side.size() != g0.size()) rest_side.assign(g0.size(), 0.0);
      for (std::size_t i = 0; i < g0.size(); ++i)
        if (rest_side[i] != 0 && g0[i] == 0) g0[i] = rest_side[i] * 1e-300;
      const auto crossed = [&](const State& g) { for (std::size_t i = 0; i < g.size(); ++i) if (across(g0[i], g[i])) return true; return false; };
      State x1 = rk4(t, x0, h);
      double step = h;
      rest_side.assign(g0.size(), 0.0);
      if (crossed(m->events(t + h, x1, {}))) {
        double lo = 0, hi = h;
        for (int i = 0; i < 100 && hi - lo > 1e-12 * std::max(1.0, t + h); ++i) { const double mid = (lo + hi) / 2; (crossed(m->events(t + mid, rk4(t, x0, mid), {})) ? hi : lo) = mid; }
        step = hi;
        x1 = rk4(t, x0, hi);
        const State g = m->events(t + hi, x1, {});
        m->set_x(x1);
        for (std::size_t i = 0; i < g.size(); ++i)
          if (across(g0[i], g[i])) {
            rest_side[i] = g0[i] > 0 ? 1.0 : -1.0;
            State x = m->x();
            m->on_event(i, t + hi, x, {});
            m->set_x(x);
            std::printf("event %zu %.15g\n", i, t + hi);
          }
      } else {
        m->set_x(x1);
      }
      t += step;
    }
    show(target);
  }
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(("c++ -std=c++20 -O1 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror -I" + q + " -o " + q +
                       "/run " + q + "/run.cpp " + q + "/" + id + ".cpp > " + q + "/cc.log 2>&1")
                          .c_str()) == 0);
  REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
  EventRun r;
  r.out = read_text(dir / "out.txt");
  std::istringstream lines(r.out);
  for (std::string line; std::getline(lines, line);) {
    std::istringstream words(line);
    std::string kind;
    double a = 0;
    words >> kind >> a;
    if (kind == "event") {
      double when = 0;
      words >> when;
      r.events.emplace_back(static_cast<int>(a), when);
      continue;
    }
    std::vector<double> values;
    for (double v = 0; words >> v;) values.push_back(v);
    (kind == "x" ? r.x : r.d)[a] = values;
  }
  fs::remove_all(dir);
  return r;
}
#endif

// External "C" functions on the ODE path (F4, #184): each is called through a wrapper in C, which passes its Integer
// and Boolean inputs as int and an output by pointer as the external clause says; one the ODE path can't take is
// refused with its reason. `dae/externals.xml` is omc's dump of Ext.UsesC (scaled, cube, halve, twice, and total, whose
// input is an array).
TEST_CASE(
    "an external C function is called through its C wrapper; one the ODE path can't take is refused naming it (#184)",
    "[articula]") {
  using Catch::Matchers::ContainsSubstring;
  std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "externals.xml");
  const auto replace = [](std::string text, const std::string& from, const std::string& to) {
    text.replace(text.find(from), from.size(), to);
    return text;
  };
  const std::string all = xml;
  xml = replace(xml, "s = Ext.total({x, 2.0 * x})", "s = x");
  const std::string code = mo::ode_from_dae(xml, "Ext.UsesC");
  INFO(code);
  // wrappers in name order: cube 0, halve 1, scaled 2, total 3, twice 4
  CHECK(code.find("v.der_x = ((::uses_c_external_2(x[0], static_cast<int>(std::lround(2.0)), ((1.0) != 0.0 ? 1 : 0)) + "
                  "::uses_c_external_0(t)) + ::uses_c_external_1(x[0]));") != std::string::npos);
  CHECK(code.find("v.y = ::uses_c_external_4(x[0]);") != std::string::npos);
  CHECK(code.find("double uses_c_external_2(double, int, int);  // Ext.scaled\n") != std::string::npos);
  CHECK(code.find("uses_c_external_3") == std::string::npos);  // total isn't called
  CHECK(code.find("[[noreturn]] void ModelicaError(const char* string) { throw std::runtime_error(string); }") !=
        std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Ext.UsesC");
  REQUIRE(files.size() == 1);
  const std::string c = files.at("externals/uses_c_externals.c");
  INFO(c);
  CHECK(c.find("double cube(double);\n/* Ext.cube */\ndouble uses_c_external_0(double x) {\n  double y = 0;\n  y = "
               "cube(x);\n  return (double)y;\n}\n") != std::string::npos);
  CHECK(c.find("void ext_halve(double, double*);\n/* Ext.halve */\ndouble uses_c_external_1(double x) {\n  double y = "
               "0;\n  ext_halve(x, &y);\n") != std::string::npos);
  CHECK(c.find("double uses_c_external_2(double x, int n, int neg) {") != std::string::npos);
#ifndef _WIN32
  // the wrappers compile as C, warnings as errors, and pass what the clause says
  if (std::system("command -v cc >/dev/null 2>&1") == 0) {
    const fs::path dir = fs::temp_directory_path() / "articula-externals-c-test";
    fs::remove_all(dir);
    fs::create_directories(dir);
    std::ofstream(dir / "externals.c") << c;
    std::ofstream(dir / "main.c") << R"(#include <stdio.h>
double cube(double x) { return x * x * x; }
void ext_halve(double x, double* y) { *y = x / 2; }
double ext_scaled(double x, int n, int neg) { return neg ? -x * n : x * n; }
double ext_twice(double x) { return 2 * x; }
double uses_c_external_0(double);
double uses_c_external_1(double);
double uses_c_external_2(double, int, int);
double uses_c_external_4(double);
int main(void) {
  printf("%g %g %g %g %g\n", uses_c_external_0(3), uses_c_external_1(3), uses_c_external_2(3, 2, 1), uses_c_external_2(3, 2, 0), uses_c_external_4(3));
  return 0;
}
)";
    const std::string q = "'" + dir.string() + "'";
    REQUIRE(std::system(("cc -std=c11 -Wall -Wextra -Wpedantic -Werror -o " + q + "/run " + q + "/externals.c " + q +
                         "/main.c > " + q + "/cc.log 2>&1")
                            .c_str()) == 0);
    REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
    CHECK(read_text(dir / "out.txt") == "27 1.5 -6 6 6\n");
    fs::remove_all(dir);
  }
#endif
  // an array input (#231): its elements in a temporary array, with its size
  const std::string with_array = mo::ode_from_dae(all, "Ext.UsesC");
  CHECK(with_array.find("v.s = ::uses_c_external_3(std::vector<double>{x[0], (2.0 * x[0])}.data(), std::size_t{2});") !=
        std::string::npos);
  CHECK(mo::ode_externals_from_dae(all, "Ext.UsesC")
            .at("externals/uses_c_externals.c")
            .find("double ext_total(const double*, size_t);\n/* Ext.total */\ndouble uses_c_external_3(const double* "
                  "x, size_t x_size_1) {\n"
                  "  double y = 0;\n  y = ext_total(x, x_size_1);\n") != std::string::npos);
  // what the ODE path refuses, named: an array input given a scalar, another language; and a call it can't make an argument for
  CHECK_THROWS_WITH(
      mo::ode_from_dae(replace(all, "s = Ext.total({x, 2.0 * x})", "s = Ext.total(x)"), "Ext.UsesC"),
      ContainsSubstring(
          "it calls the external function Ext.total: its input x is `x`, which the ODE path can't find as an array"));
  CHECK_THROWS_WITH(mo::ode_from_dae(replace(xml, "external &quot;C&quot; y = cube(x)",
                                             "external &quot;FORTRAN 77&quot; y = cube(x)"),
                                     "Ext.UsesC"),
                    ContainsSubstring("it calls the external function Ext.cube: it is external \"FORTRAN 77\""));
}

// The MSL's tables on the ODE path (F4b, #231). `dae/combi_table_1d.xml` is omc's dump of a CombiTable1Ds given
// inline (table = [0, 0, 1; 1, 2, 3; 2, 3, 1], columns = {2, 3}), u the model's input, y and y2 its columns: its
// tableID, an external object, is made once in params_of() by its constructor (the matrix omc scalarised, its sizes,
// Strings, enumerations) and held by the Params; its destructor runs when the last of them goes. A CombiTable2Ds
// (`combi_table_2d.xml`) the same way.
TEST_CASE("an MSL table's external object is made from the props and passed to its functions (#231)", "[articula]") {
  using Catch::Matchers::ContainsSubstring;
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_1d.xml");
  const std::string code = mo::ode_from_dae(xml, "Tab.T1");
  INFO(code);
  // wrappers in name order: u_max 0, u_min 1 (not called), getTable1DValueNoDer2 2, constructor 3, destructor 4
  CHECK(code.find("  std::shared_ptr<void> tab_tableID;  // an external object\n") != std::string::npos);
  CHECK(
      code.find(
          "p_.tab_tableID = std::shared_ptr<void>(::t1_external_3(\"NoName\", \"NoName\", "
          "std::vector<double>{p_.tab_table_1_1, "
          "p_.tab_table_1_2, p_.tab_table_1_3, p_.tab_table_2_1, p_.tab_table_2_2, p_.tab_table_2_3, p_.tab_table_3_1, "
          "p_.tab_table_3_2, p_.tab_table_3_3}.data(), std::size_t{3}, std::size_t{3}, "
          "std::vector<int>{static_cast<int>(std::lround(p_.tab_columns_1)), "
          "static_cast<int>(std::lround(p_.tab_columns_2))}.data(), std::size_t{2}, "
          "static_cast<int>(std::lround(1.0)), "
          "static_cast<int>(std::lround(2.0)), ((0.0) != 0.0 ? 1 : 0), \",\", "
          "static_cast<int>(std::lround(p_.tab_nHeaderLines))), "
          "::t1_external_4);") != std::string::npos);
  CHECK(code.find("v.y = ::t1_external_2((p_.tab_tableID).get(), static_cast<int>(std::lround(1.0)), v.u);") !=
        std::string::npos);
  CHECK(code.find("void* t1_external_3(const char*, const char*, const double*, std::size_t, std::size_t, const int*, "
                  "std::size_t, int, int, int, "
                  "const char*, int);  // Modelica.Blocks.Types.ExternalCombiTable1D.constructor\n") !=
        std::string::npos);
  CHECK(code.find("void t1_external_4(void*);  // Modelica.Blocks.Types.ExternalCombiTable1D.destructor\n") !=
        std::string::npos);
  CHECK(code.find("#include <memory>\n") != std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Tab.T1");
  REQUIRE(files.size() == 1);
  const std::string c = files.at("externals/t1_externals.c");
  INFO(c);
  // no Include: each C function's prototype as Modelica's external interface gives it (MLS 12.9.1)
  CHECK(c.find("void* ModelicaStandardTables_CombiTable1D_init3(const char*, const char*, const double*, size_t, "
               "size_t, const int*, size_t, int, "
               "int, int, const char*, int);\n") != std::string::npos);
  CHECK(c.find("void* t1_external_3(const char* tableName, const char* fileName, const double* table, size_t "
               "table_size_1, size_t table_size_2, "
               "const int* columns, size_t columns_size_1, int smoothness, int extrapolation, int verboseRead, const "
               "char* delimiter, int "
               "nHeaderLines) {\n  return ModelicaStandardTables_CombiTable1D_init3(fileName, tableName, table, "
               "table_size_1, table_size_2, "
               "columns, columns_size_1, smoothness, extrapolation, verboseRead, delimiter, nHeaderLines);\n}\n") !=
        std::string::npos);
  CHECK(c.find("void t1_external_4(void* externalCombiTable1D) {\n  if (!externalCombiTable1D) return;\n  "
               "ModelicaStandardTables_CombiTable1D_close(externalCombiTable1D);\n}\n") != std::string::npos);
#ifndef _WIN32
  // the wrappers compile as C, warnings as errors, and pass the matrix row by row with its sizes, the Strings and
  // the enumerations as the clause says
  if (std::system("command -v cc >/dev/null 2>&1") == 0) {
    const fs::path dir = fs::temp_directory_path() / "articula-tables-c-test";
    fs::remove_all(dir);
    fs::create_directories(dir);
    std::ofstream(dir / "externals.c") << c;
    std::ofstream(dir / "main.c") << R"(#include <stdio.h>
#include <stdlib.h>
static double kept[9];
static int closed = 0;
void* ModelicaStandardTables_CombiTable1D_init3(const char* fileName, const char* tableName, const double* table, size_t nRow,
                                                size_t nColumn, const int* columns, size_t nCols, int smoothness, int extrapolation,
                                                int verbose, const char* delimiter, int nHeaderLines) {
  size_t i;
  printf("%s %s %zu %zu %d %d %zu %d %d %d %s %d\n", fileName, tableName, nRow, nColumn, columns[0], columns[1], nCols, smoothness,
         extrapolation, verbose, delimiter, nHeaderLines);
  for (i = 0; i < nRow * nColumn; ++i) kept[i] = table[i];
  return kept;
}
double ModelicaStandardTables_CombiTable1D_getValue(void* id, int icol, double u) { return ((double*)id)[3 * 1 + icol] + u; }
void ModelicaStandardTables_CombiTable1D_close(void* id) { closed += id == kept; }
void* t1_external_3(const char*, const char*, const double*, size_t, size_t, const int*, size_t, int, int, int, const char*, int);
double t1_external_2(void*, int, double);
void t1_external_4(void*);
int main(void) {
  const double table[] = {0, 0, 1, 1, 2, 3, 2, 3, 1};
  const int columns[] = {2, 3};
  void* id = t1_external_3("NoName", "NoName", table, 3, 3, columns, 2, 1, 2, 0, ",", 0);
  printf("%g %g\n", t1_external_2(id, 1, 0.5), t1_external_2(id, 2, 0.5));
  t1_external_4(id);
  t1_external_4(NULL);
  printf("%d\n", closed);
  return 0;
}
)";
    const std::string q = "'" + dir.string() + "'";
    REQUIRE(std::system(("cc -std=c11 -Wall -Wextra -Wpedantic -Werror -o " + q + "/run " + q + "/externals.c " + q +
                         "/main.c > " + q + "/cc.log 2>&1")
                            .c_str()) == 0);
    REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
    CHECK(read_text(dir / "out.txt") == "NoName NoName 3 3 2 3 2 1 2 0 , 0\n2.5 3.5\n1\n");
    fs::remove_all(dir);
  }
#endif
  // a CombiTable2Ds the same way (`dae/combi_table_2d.xml`, table = [0, 1, 2; 0, 0, 1; 1, 2, 4], u1 and u2 its inputs)
  const std::string two =
      mo::ode_from_dae(read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_2d.xml"), "Tab.T2");
  INFO(two);
  CHECK(two.find("std::vector<double>{p_.tab_table_1_1, p_.tab_table_1_2, p_.tab_table_1_3, p_.tab_table_2_1, "
                 "p_.tab_table_2_2, "
                 "p_.tab_table_2_3, p_.tab_table_3_1, p_.tab_table_3_2, p_.tab_table_3_3}.data(), std::size_t{3}, "
                 "std::size_t{3}") != std::string::npos);
  CHECK(two.find("v.y = ::t2_external_2((p_.tab_tableID).get(), v.u1, v.u2);") != std::string::npos);
  // a table read from a file: refused with its reason (`dae/combi_table_file.xml`, tableOnFile = true)
  CHECK_THROWS_WITH(
      mo::ode_from_dae(read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_file.xml"), "Tab.TF"),
      "can't be an ODE: the table tab is read from a file (tableOnFile = true), and a station's module has no file "
      "access: "
      "give the table in the model (table = [...], tableOnFile = false)");
}

// A CombiTimeTable's time events (F4b, #231): `when {time >= pre(nextTimeEvent), initial()}`, a vector of conditions,
// runs when either rises, at the start too; its equations in the order they read each other (nextTimeEvent from the
// nextTimeEventScaled just found). `dae/combi_time_table.xml` is omc's dump of TT (table = [0, 0; 1, 1; 1, 3; 2, 0],
// x' = y), its flat model `combi_time_table.flat.mo`.
TEST_CASE("a CombiTimeTable's next time event is a held relation, found again in the event iteration (#231)",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_time_table.xml");
  const std::string flat = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_time_table.flat.mo");
  const std::string code = mo::ode_from_dae(xml, "Tab.TT", flat);
  INFO(code);
  CHECK(code.find("if (rose(0) || rose(1)) {  // when {time >= pre(tab.nextTimeEvent), initial()}\n"
                  "      next[0] = static_cast<double>(::tt_external_0((p_.tab_tableID).get(), v.tab_timeScaled));\n"
                  "      next[1] = static_cast<double>(((next[0] < 1e60) ? next[0] : 1e60));\n    }") !=
        std::string::npos);
  CHECK(code.find("constexpr bool kAtStart[] = {false, true};") != std::string::npos);
  // the value between events: nextTimeEvent and its pre() both from d, as they are between events
  CHECK(code.find("v.cse1 = ::tt_external_3((p_.tab_tableID).get(), static_cast<int>(std::lround(1.0)), "
                  "v.tab_timeScaled, v.tab_nextTimeEventScaled, d[0]);") != std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Tab.TT", flat);
  INFO(files.at("externals/tt_externals.c"));
  CHECK(files.at("externals/tt_externals.c")
            .find("double ModelicaStandardTables_CombiTimeTable_nextTimeEvent(void*, double);\n") != std::string::npos);
}

// Relations, pre() and a discrete variable on the ODE path (F3, #183): a relay with hysteresis, its relations held
// in the discrete state and their crossings events; the rest of the hybrid part refused with its reason.
TEST_CASE("a station holds its relations and discrete variables between events, and refuses what it can't take",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "relay.xml");  // omc's dump of Relay
  const std::string code = mo::ode_from_dae(xml, "Relay");
  INFO(code);
  // on, then x < lo and x < hi, held; pre(on) is on's slot; noEvent(x > 0.6) as it is
  CHECK(code.find("v.on = (((!d[0]) && (d[1] != 0.0)) || (d[0] && (d[2] != 0.0)));") != std::string::npos);
  CHECK(code.find("(x[0] > 0.6)") != std::string::npos);
  std::string smooth = xml;  // omc makes no events inside smooth(), so neither does the station
  smooth.replace(smooth.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40,
                 "smooth(0, if x &gt; 0.6 then 1.0 else 0.0)");
  CHECK(mo::ode_from_dae(smooth, "Relay").find("((x[0] > 0.6) ? 1.0 : 0.0)") != std::string::npos);
  CHECK(code.find("return {{\"on\", \"\"}, {\"x < lo\", \"\"}, {\"x < hi\", \"\"}};") != std::string::npos);
#ifndef _WIN32
  const std::string props =
      R"({"lo", 0.2}, {"hi", 1.0}, {"x_start", 0.0})";  // its props' defaults, as Simplicial gives them
  if (const auto run = run_events("relay", code, props, {0.5, 2.0, 3.0, 3.5})) {
    INFO(run->out);
    // on from the start (x < lo, x < hi); x rises at 1/s to hi = 1 (t = 1), then falls at 0.5/s to lo = 0.2 (t = 2.6)
    // and rises again: x(0.5) = 0.5, x(2) = 0.5, x(3) = 0.6, x(3.5) = 0.95
    CHECK(run->d.at(0.0) == std::vector<double>{1, 1, 1});
    CHECK(run->at(0, 0.2));  // x < lo turns false: on stays on (pre(on) and x < hi)
    CHECK(run->at(1, 1.0));  // x < hi turns false: off
    CHECK(run->at(0, 2.6));  // x < lo: on again
    CHECK(run->at(1, 3.4));
    CHECK(run->x.at(0.5)[0] == Catch::Approx(0.5).margin(1e-9));
    CHECK(run->x.at(2.0)[0] == Catch::Approx(0.5).margin(1e-9));
    CHECK(run->x.at(3.0)[0] == Catch::Approx(0.6).margin(1e-9));
    CHECK(run->x.at(3.5)[0] == Catch::Approx(0.95).margin(1e-9));
  }
  // a relation that reaches 0 exactly at a step's end (time >= 1, steps of 0.25) turns true there and stays true;
  // one that starts at exactly 0 (x > 0, x(0) = 0) turns true as x leaves 0 (#207's review: a held relation flipped
  // on each event went back to false on the next step in the first, and never fired in the second). It is the first
  // relation in solving order, d[1].
  for (const auto& [relation, at_start] :
       {std::pair{std::string("time &gt;= 1.0"), false}, std::pair{std::string("x &gt; 0.0"), true}}) {
    std::string at_zero = xml;
    at_zero.replace(at_zero.find("noEvent(x &gt; 0.6)"), 19, relation);
    const std::string held = mo::ode_from_dae(at_zero, "Relay");
    INFO(held);
    if (const auto run = run_events("relay", held, props, {0.5, 2.0}, 0.25)) {
      INFO(run->out);
      const double when = at_start ? 0.0 : 1.0;
      CHECK(run->d.at(0.0)[1] == 0.0);  // false at the start: at 0 time >= 1 is false yet, x > 0 is false
      CHECK(run->at(0, when, 1e-6));    // its event, once
      CHECK(std::count_if(run->events.begin(), run->events.end(), [](const auto& e) { return e.first == 0; }) == 1);
      CHECK(run->d.at(0.5)[1] == (at_start ? 1.0 : 0.0));
      CHECK(run->d.at(2.0)[1] == 1.0);  // and true for good
    }
  }
#endif
  // the hybrid part the ODE path doesn't take: a when-clause (for now), sample(), an integer function's events
  std::string when = xml;
  when.replace(when.find("<equation id=\"3\">"), 0,
               "<whenEquation id=\"9\"><WhenOperator>on := true</WhenOperator></whenEquation>\n");
  CHECK_THROWS_WITH(mo::ode_from_dae(when, "Relay"), Catch::Matchers::ContainsSubstring("it has a when-clause"));
  std::string sampled = xml;
  sampled.replace(sampled.find("x &lt; lo or"), 9, "sample(0.0, 0.1)");
  CHECK_THROWS_WITH(mo::ode_from_dae(sampled, "Relay"),
                    Catch::Matchers::ContainsSubstring("it uses sample(), a sampled or clocked part"));
  std::string floored = xml;
  floored.replace(floored.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40, "floor(x)");
  CHECK_THROWS_WITH(mo::ode_from_dae(floored, "Relay"),
                    Catch::Matchers::ContainsSubstring("it calls floor() outside noEvent()"));
  std::string quiet = xml;
  quiet.replace(quiet.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40, "noEvent(floor(x))");
  CHECK_NOTHROW(mo::ode_from_dae(quiet, "Relay"));
}

// When-clauses on the ODE path (F3b, #183): a ball that bounces (reinit, pre), counts its bounces until an elsewhen
// resets the count at 2 s, and marks at the start (when initial()) whether it began low. omc's dump of Ball2 drops
// the elsewhen, so the clauses come from its flat model.
static const char* kBallFlat = R"(class Ball2 "A bouncing ball that counts its bounces"
  parameter Real e = 0.8;
  parameter Real g = 9.81;
  Real h(start = 1.0, fixed = true);
  Real v(start = 0.0, fixed = true);
  Integer n(start = 0, fixed = true);
  Boolean fell(start = false, fixed = true);
  discrete Real hit(start = 0.0, fixed = true);
  output Real y;
equation
  der(h) = v;
  der(v) = -g;
  when h < 0.0 then
    reinit(v, -e * pre(v));
    n = pre(n) + 1;
    hit = time;
  elsewhen time >= 2.0 then
    n = 0;
    hit = -1.0;
  end when;
  when initial() then
    fell = h < 1.5;
  end when;
  y = h + /*Real*/(n);
end Ball2;
)";

TEST_CASE("a station's when-clauses run at their events: reinit, elsewhen, pre and initial() (#183)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "ball.xml");  // omc's dump of Ball2
  REQUIRE(xml.find("elsewhen") == std::string::npos);
  CHECK_THROWS_WITH(mo::ode_from_dae(xml, "Ball2"),
                    Catch::Matchers::ContainsSubstring("whose branches need the flat model"));
  const std::string code = mo::ode_from_dae(xml, "Ball2", kBallFlat);
  INFO(code);
  CHECK(code.find("xr[1] = (-(p_.e * x[1]));") != std::string::npos);  // reinit(v, -e * pre(v)): v before the event
  CHECK(code.find("} else if (rose(1)) {  // elsewhen time >= 2.0") != std::string::npos);
  CHECK(code.find("v.n = d[0];") != std::string::npos);  // held between events
#ifndef _WIN32
  if (const auto run = run_events("ball2", code, R"({"e", 0.8}, {"g", 9.81}, {"h_start", 1.0}, {"v_start", 0.0})",
                                  {1.9, 2.1, 3.0})) {
    INFO(run->out);
    // impacts: t1 = sqrt(2h0/g), then every 2·e^k·v1/g
    const double g = 9.81, e = 0.8, v1 = std::sqrt(2 * g);
    std::vector<double> impact = {v1 / g};
    for (int k = 1; k < 6; ++k) impact.push_back(impact.back() + 2 * std::pow(e, k) * v1 / g);
    REQUIRE(impact[2] < 1.9);
    REQUIRE(impact[3] > 2.1);
    REQUIRE(impact[5] < 3.0);
    // d: n, fell, hit; then the relations h < 0, time >= 10 (omc's own), time >= 2; then the when-conditions
    CHECK(run->d.at(0.0)[0] == 0.0);
    CHECK(run->d.at(0.0)[1] == 1.0);  // when initial(): h < 1.5
    CHECK(run->d.at(1.9)[0] == 3.0);
    CHECK(run->d.at(1.9)[2] == Catch::Approx(impact[2]).margin(1e-9));
    CHECK(run->d.at(2.1)[0] == 0.0);  // the elsewhen at 2 s
    CHECK(run->d.at(2.1)[2] == -1.0);
    CHECK(run->d.at(3.0)[0] == 3.0);
    CHECK(run->d.at(3.0)[2] == Catch::Approx(impact[5]).margin(1e-9));
    CHECK(run->d.at(3.0)[1] == 1.0);  // initial() ran once
    const double up = std::pow(e, 6) * v1, after = 3.0 - impact[5];
    CHECK(run->x.at(3.0)[0] == Catch::Approx(up * after - g / 2 * after * after).margin(1e-9));
    CHECK(run->x.at(3.0)[1] == Catch::Approx(up - g * after).margin(1e-9));
  }
  // steps of 0.25 s, one ending exactly at t = 2 (#210's review): time >= 2 turns true there once and stays true, so
  // the elsewhen runs once. Flipped on each event, it went back to false and ran again a step later.
  if (const auto run = run_events("ball2", code, R"({"e", 0.8}, {"g", 9.81}, {"h_start", 1.0}, {"v_start", 0.0})",
                                  {2.5, 3.0}, 0.25)) {
    INFO(run->out);
    const double g = 9.81, e = 0.8, v1 = std::sqrt(2 * g);
    std::vector<double> impact = {v1 / g};
    for (int k = 1; k < 6; ++k) impact.push_back(impact.back() + 2 * std::pow(e, k) * v1 / g);
    REQUIRE(impact[3] > 2.0);
    REQUIRE(impact[4] > 2.5);
    CHECK(run->at(2, 2.0, 1e-6));  // the relation time >= 2, d[5]
    CHECK(std::count_if(run->events.begin(), run->events.end(), [](const auto& ev) { return ev.first == 2; }) == 1);
    CHECK(run->d.at(2.5)[5] == 1.0);
    CHECK(run->d.at(3.0)[5] == 1.0);
    CHECK(run->d.at(2.5)[0] == 1.0);  // reset to 0 at 2 s, one bounce since
    CHECK(run->d.at(2.5)[2] == Catch::Approx(impact[3]).margin(1e-9));
    CHECK(run->d.at(3.0)[0] == 3.0);
    const double up = std::pow(e, 6) * v1, after = 3.0 - impact[5];
    CHECK(run->x.at(3.0)[0] == Catch::Approx(up * after - g / 2 * after * after).margin(1e-9));
  }
#endif
  // an integer function in a body runs as it is (a body runs only at events); in a condition its jumps are events
  const auto changed = [&](const std::string& from, const std::string& to) {
    std::string f = kBallFlat;
    f.replace(f.find(from), from.size(), to);
    return f;
  };
  CHECK(
      mo::ode_from_dae(xml, "Ball2", changed("    hit = time;\n", "    hit = floor(time);\n")).find("std::floor(t)") !=
      std::string::npos);
  CHECK_THROWS_WITH(
      mo::ode_from_dae(xml, "Ball2", changed("elsewhen time >= 2.0 then", "elsewhen floor(time) >= 2.0 then")),
      Catch::Matchers::ContainsSubstring("it calls floor() outside noEvent()"));
  // what the ODE path doesn't take in a when-clause, with its reason
  const auto refused = [&](const std::string& from, const std::string& to) {
    std::string f = kBallFlat;
    f.replace(f.find(from), from.size(), to);
    return f;
  };
  CHECK_THROWS_WITH(mo::ode_from_dae(xml, "Ball2", refused("    hit = time;\n", "    terminate(\"done\");\n")),
                    Catch::Matchers::ContainsSubstring("terminate()"));
  // a vector of conditions runs when any of them rises (#231)
  CHECK(mo::ode_from_dae(xml, "Ball2", refused("when h < 0.0 then", "when {h < 0.0, time > 5.0} then"))
            .find("if (rose(0) || rose(1)) {") != std::string::npos);
  CHECK_THROWS_WITH(
      mo::ode_from_dae(xml, "Ball2",
                       refused("    hit = time;\n", "    if h < 0.0 then\n      hit = time;\n    end if;\n")),
      Catch::Matchers::ContainsSubstring("an if inside a when-clause"));
  CHECK_THROWS_WITH(mo::ode_from_dae(xml, "Ball2", refused("    hit = time;\n", "    y = time;\n")),
                    Catch::Matchers::ContainsSubstring("assigns no discrete variable"));
  CHECK_NOTHROW(mo::ode_from_dae(xml, "Ball2",
                                 refused("    hit = time;\n", "    hit = time;\n    assert(h > -1.0, \"below\");\n")));
}

// The damped Newton a station solves its nonlinear torn sets with (F2, #182), compiled as the station compiles it.
TEST_CASE("a station's torn-set Newton converges from the start values and says when it can't", "[articula]") {
#ifdef _WIN32
  SKIP("compiles with the host's c++");
#endif
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-newton-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "newton.cpp") << "#include <cmath>\n#include <cstdio>\n#include <stdexcept>\n#include "
                                       "<string>\n#include <utility>\n#include <vector>\n"
                                    << mo::torn_solver_cpp() << R"(
int main() {
  // z0 + z1^3 = 1, z0 = z1: z1^3 + z1 − 1 = 0
  const auto r = [](const double* z, double* out) { out[0] = z[0] + z[1] * z[1] * z[1] - 1.0; out[1] = z[0] - z[1]; };
  const auto j = [](const double* z, const double*, double* jac) { jac[0] = 1.0, jac[1] = 3.0 * z[1] * z[1], jac[2] = 1.0, jac[3] = -1.0; };
  double z[2] = {0.0, 0.0};
  solve_newton(z, 2, r, j, "the nonlinear torn set of equations 2, 1", 0.0);
  std::printf("%.17g %.17g\n", z[0], z[1]);
  // the same by forward differences
  double w[2] = {0.0, 0.0};
  solve_newton(w, 2, r, [&](const double* at, const double* ra, double* jac) { fd_jacobian(r, at, ra, jac, 2); }, "the nonlinear torn set of equations 2, 1", 0.0);
  std::printf("%.17g\n", w[1]);
  // a NaN residual before a finite one (#202's review): sqrt(z0) = 0.1 from z0 = 4, whose full step lands at −3.6
  const auto root = [](const double* z, double* out) { out[0] = std::sqrt(z[0]) - 0.1; out[1] = z[1] - 1.0; };
  const auto droot = [](const double* z, const double*, double* jac) { jac[0] = 0.5 / std::sqrt(z[0]), jac[1] = 0.0, jac[2] = 0.0, jac[3] = 1.0; };
  double q[2] = {4.0, 0.0};
  solve_newton(q, 2, root, droot, "the nonlinear torn set of equations 3, 4", 0.0);
  std::printf("%.17g %.17g\n", q[0], q[1]);
  // ill-conditioned (cond ≈ 4e6): the step's rounding stays above 1e-12 of z at the root, yet it has converged
  const auto ill = [](const double* z, double* out) { out[0] = 1e3 * z[0] + 1e3 * z[1] - 2e3; out[1] = z[0] + (1.0 + 1e-6) * z[1] - 2.0 - 1e-6; };
  double c[2] = {0.3, 0.1};
  solve_newton(c, 2, ill, [&](const double* at, const double* ra, double* jac) { fd_jacobian(ill, at, ra, jac, 2); }, "the nonlinear torn set of equations 5, 6", 0.0);
  std::printf("%.17g %.17g\n", c[0], c[1]);
  // z^2 + 1 = 0 has no real root
  const auto none = [](const double* z, double* out) { out[0] = z[0] * z[0] + 1.0; };
  const auto dnone = [](const double* z, const double*, double* jac) { jac[0] = 2.0 * z[0]; };
  double y[1] = {0.5};
  try {
    solve_newton(y, 1, none, dnone, "the nonlinear torn set of equations 7", 1.5);
    std::printf("solved\n");
  } catch (const std::runtime_error& e) {
    std::printf("%s\n", e.what());
  }
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(
              ("c++ -std=c++20 -O2 -o " + q + "/newton " + q + "/newton.cpp > " + q + "/cc.log 2>&1").c_str()) == 0);
  REQUIRE(std::system((q + "/newton > " + q + "/out.txt").c_str()) == 0);
  std::ifstream out(dir / "out.txt");
  double z0 = 0, z1 = 0, w1 = 0;
  out >> z0 >> z1 >> w1;
  CHECK(z1 == Catch::Approx(0.6823278038280193).margin(1e-14));
  CHECK(z0 == z1);
  CHECK(w1 == Catch::Approx(0.6823278038280193).margin(1e-12));
  double q0 = 0, q1 = 0, c0 = 0, c1 = 0;
  out >> q0 >> q1 >> c0 >> c1;
  CHECK(q0 == Catch::Approx(0.01).margin(1e-14));  // not −3.6, where sqrt is NaN
  CHECK(q1 == 1.0);
  CHECK(c0 == Catch::Approx(1.0).margin(1e-6));
  CHECK(c1 == Catch::Approx(1.0).margin(1e-6));
  std::string line;
  std::getline(out, line);
  std::getline(out, line);
  CHECK_THAT(line, Catch::Matchers::StartsWith(
                       "the nonlinear torn set of equations 7 did not converge at t = 1.5 in 50 iterations (|r| = "));
  fs::remove_all(dir);
}

// QA's MotorMSD (2026-12-05): the rotor's inertia geared rigidly to the mass makes a linear torn set of 4 (F1, #181).
static const char* kMotorMSD = R"(model MotorMSD "DC motor driving a mass-spring-damper through a rack and pinion"
  parameter Real R = 1, L = 0.01, kt = 0.05, J = 1e-4, r = 0.01, m = 1, ks = 100, b = 2;
  Modelica.Electrical.Analog.Sources.SignalVoltage V1;
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R);
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt);
  Modelica.Electrical.Analog.Basic.Ground G1;
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J);
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r);
  Modelica.Mechanics.Translational.Components.Mass mass(m = m, s(start = 0, fixed = true), v(start = 0, fixed = true));
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b);
  Modelica.Mechanics.Translational.Components.Fixed wall;
  Modelica.Mechanics.Translational.Sensors.PositionSensor xs;
  Modelica.Mechanics.Translational.Sensors.SpeedSensor vs;
  Modelica.Blocks.Interfaces.RealInput u(unit = "V");
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m");
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s");
equation
  connect(u, V1.v); connect(V1.p, R1.p); connect(R1.n, L1.p); connect(L1.n, emf.p); connect(emf.n, V1.n);
  connect(G1.p, V1.n); connect(emf.flange, rotor.flange_a); connect(rotor.flange_b, pinion.flangeR);
  connect(pinion.flangeT, mass.flange_a); connect(mass.flange_b, sd.flange_a); connect(sd.flange_b, wall.flange);
  connect(xs.flange, mass.flange_b); connect(vs.flange, mass.flange_b); connect(xs.s, x); connect(vs.v, v);
end MotorMSD;
)";

TEST_CASE("a torn set takes the ODE path: a linear one as A·z = b, a nonlinear one by Newton", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSD.mo") << kMotorMSD;
  std::ofstream(dir / "Knot.mo") << R"(model Knot
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 = x;
  z + 2 * y = sin(x);
  w = z;
end Knot;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "MotorMSD.mo", .model = "MotorMSD", .out = dir / "motor-cpp"});
  CHECK(r.path == "ode");  // auto: no FMU for a linear torn set
  const std::string motor = read_text(dir / "motor-cpp" / "domain" / "motor_msd.cpp");
  INFO(motor);
  CHECK(motor.find("void solve_torn(") != std::string::npos);
  CHECK(motor.find("_b, 4, \"") != std::string::npos);  // one set of four
  // F2 (#182): y + z^3 = x is nonlinear in z; Newton with the Jacobian the generator derives
  const auto knot = mo::generate(omc, {.source = dir / "Knot.mo", .model = "Knot", .out = dir / "knot-cpp"});
  CHECK(knot.path == "ode");
  const std::string k = read_text(dir / "knot-cpp" / "domain" / "knot.cpp");
  INFO(k);
  CHECK(k.find("solve_newton(") != std::string::npos);
  CHECK(k.find("nonlinear in") != std::string::npos);
  CHECK(k.find("jac[") != std::string::npos);             // analytic, not finite differences
  CHECK(k.find("3.0 * std::pow(") != std::string::npos);  // d(z^3)/dz
  // F3 (#183, #207's review): a relation inside the nonlinear set makes no event there, where omc makes one: auto takes
  // the equations path (there is no other, F6, #186) and says so; pre() there reads the discrete state, which holds
  // through the solve
  std::ofstream(dir / "KnotRelation.mo") << R"(model KnotRelation
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 + (if z > 0.5 then 0.0 else 0.1 * z) = x;
  z + 2 * y = sin(x);
  w = z;
end KnotRelation;
)";
  const auto relation = mo::generate(
      omc, {.source = dir / "KnotRelation.mo", .model = "KnotRelation", .out = dir / "rel-cpp", .dry = true});
  CHECK(relation.path == "ode");
  CHECK_THAT(Catch::Detail::stringify(relation.notices),
             Catch::Matchers::ContainsSubstring(
                 "inside a nonlinear torn set ((w) > (0.5)) makes no event here"));  // as omc writes it: z is w
  std::ofstream(dir / "KnotPre.mo") << R"(model KnotPre
  Real x(start = 1, fixed = true);
  Real y, z;
  Boolean low(start = false, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  low = pre(low) or x < 0.5;
  y + (if pre(low) then 2.0 else 1.0) * z^3 = x;
  z + 2 * y = sin(x);
  w = z;
end KnotPre;
)";
  const auto pre = mo::generate(
      omc, {.source = dir / "KnotPre.mo", .model = "KnotPre", .out = dir / "pre-cpp", .path = "ode", .dry = true});
  CHECK(pre.path == "ode");
  CHECK(pre.files.at("domain/knot_pre.cpp").find("solve_newton(") != std::string::npos);
  fs::remove_all(dir);
}

// A model with events takes the ODE path under Auto, on the Model's discrete state (F3, #183; Simplicial v0.2.0), and
// holds its relations (#238).
TEST_CASE("a model with events: Auto takes the ODE path, which holds its relations (#183, #238)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-relay-generate-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Relay.mo") << R"(model Relay
  parameter Real lo = 0.2, hi = 1;
  Real x(start = 0, fixed = true);
  Boolean on(start = false, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  on = (not pre(on) and x < lo) or (pre(on) and x < hi);
  der(x) = if on then 1 else -0.5;
  y = x;
end Relay;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Relay.mo", .model = "Relay", .out = dir / "auto", .dry = true});
  CHECK(r.path == "ode");
  CHECK(r.reason == "ODE: its events on the Model's discrete state");
  CHECK(r.files.at("domain/relay.cpp").find("void settle(") != std::string::npos);
  const auto ode =
      mo::generate(omc, {.source = dir / "Relay.mo", .model = "Relay", .out = dir / "ode", .path = "ode", .dry = true});
  CHECK(ode.path == "ode");
  CHECK(ode.files.at("domain/relay.cpp").find("void settle(") != std::string::npos);
  fs::remove_all(dir);
}

#ifndef _WIN32
// A station generated into `out`, built against Simplicial's SDK ($Paperboat_DIR, which CMake's find_package reads)
// and run headless on `flow`: each sample of `node`'s signal, by time.
static std::map<double, double> run_station(const fs::path& out, const std::string& name, const fs::path& flow,
                                            const std::string& node) {
  const std::string q = "'" + out.string() + "'";
  REQUIRE(std::system(
              ("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release >" + q + "/cmake.log 2>&1")
                  .c_str()) == 0);
  REQUIRE(std::system(("cmake --build " + q + "/build -j2 >>" + q + "/cmake.log 2>&1").c_str()) == 0);
  REQUIRE(std::system((q + "/build/paperboat-" + name + " --run --psf '" + flow.string() + "' >" + q + "/run.jsonl 2>" +
                       q + "/run.log")
                          .c_str()) == 0);
  std::map<double, double> out_v;
  std::ifstream in(out / "run.jsonl");
  for (std::string line; std::getline(in, line);) {
    const json m = json::parse(line, nullptr, false);  // a line that is no JSON (a library's print) is skipped
    if (m.is_object() && m.value("type", "") == "signal" && m.value("node", "") == node)
      out_v[m["t"].get<double>()] = m["v"].get<double>();
  }
  return out_v;
}

// MotorMSD built and run on the ODE path matches QA's hand-derived ODE (reference.py: the rotor lumped into the mass,
// m + J/r², the same model), RK4 at 0.1 ms; and a torn set that turns singular mid-run ends the run with its reason.
TEST_CASE("a linear torn set runs as the hand-derived ODE, and a singular one stops the run (#181)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSD.mo") << kMotorMSD;
  std::ofstream(dir / "open.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "motor-msd-1", "type": "motor-msd", "pos": [260, 0], "params": {}},
    {"id": "u", "type": "step", "pos": [0, 0], "params": {"at": 1.0, "value": 1.0}},
    {"id": "graph-x", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["u", "y"], "to": ["motor-msd-1", "u"]}, {"from": ["motor-msd-1", "x"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 5.0, "dt": 0.001, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(
      mo::generate(omc, {.source = dir / "MotorMSD.mo", .model = "MotorMSD", .out = dir / "ode", .path = "ode"}).path ==
      "ode");
  const auto x = run_station(dir / "ode", "motor-msd", dir / "open.psf", "graph-x");
  REQUIRE(x.size() > 4900);
  // reference.py: L di/dt = u − R i − kt v/r; (m + J/r²) dv/dt = kt i/r − ks x − b v
  const double R = 1, L = 0.01, kt = 0.05, J = 1e-4, r = 0.01, m = 1 + J / (r * r), ks = 100, b = 2, h = 1e-4;
  std::map<long, double> ref;
  double s[3] = {0, 0, 0};  // x, v, i
  const auto f = [&](const double* y, double u, double* d) {
    d[0] = y[1], d[1] = (kt * y[2] / r - ks * y[0] - b * y[1]) / m, d[2] = (u - R * y[2] - kt * y[1] / r) / L;
  };
  for (long k = 0; k <= 50000; ++k) {
    if (k % 10 == 0) ref[k / 10] = s[0];
    const double u = static_cast<double>(k) * h >= 1.0 ? 1.0 : 0.0;
    double k1[3], k2[3], k3[3], k4[3], y[3];
    f(s, u, k1);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h / 2 * k1[n];
    f(y, u, k2);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h / 2 * k2[n];
    f(y, u, k3);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h * k3[n];
    f(y, u, k4);
    for (int n = 0; n < 3; ++n) s[n] += h / 6 * (k1[n] + 2 * k2[n] + 2 * k3[n] + k4[n]);
  }
  double worst = 0, at = 0;
  for (const auto& [t, v] : x)
    if (const auto it = ref.find(std::lround(t * 1000));
        it != ref.end() && std::abs(t - 1.0) > 0.0015 && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << " m, is at t = " << at << " s");
  CHECK(x.rbegin()->second == Catch::Approx(0.05).margin(1e-5));  // kt·V/(R·r·ks)
  CHECK(worst < 1e-5);

  // omc keeps a set of two in y and c: [−x 1; 1 1], singular at x = −1, at t = 1 s (an RK4 stage lands on it)
  std::ofstream(dir / "Pinch.mo") << R"(model Pinch
  Real x(start = -2, fixed = true);
  Real a, c, e;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = 1;
  c - 2 * e = x * a;
  a + c = e;
  a + c + e = 1;
  y = a;
end Pinch;
)";
  std::ofstream(dir / "pinch.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "pinch-1", "type": "pinch", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["pinch-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 5.0, "dt": 0.25, "solver": "rk4"}})";
  REQUIRE(mo::generate(omc, {.source = dir / "Pinch.mo", .model = "Pinch", .out = dir / "pinch", .path = "ode"}).path ==
          "ode");
  const std::string q = "'" + (dir / "pinch").string() + "'";
  REQUIRE(std::system(
              ("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release >" + q + "/cmake.log 2>&1")
                  .c_str()) == 0);
  REQUIRE(std::system(("cmake --build " + q + "/build -j2 >>" + q + "/cmake.log 2>&1").c_str()) == 0);
  std::system(
      (q + "/build/paperboat-pinch --run --psf '" + (dir / "pinch.psf").string() + "' >" + q + "/run.jsonl 2>&1")
          .c_str());
  const std::string run = read_text(dir / "pinch" / "run.jsonl");
  INFO(run);
  CHECK(run.find("is singular at t = 1") != std::string::npos);
  fs::remove_all(dir);
}

// A nonlinear torn set run on the ODE path matches the same ODE integrated here, with its set solved by bisection
// (F2, #182): y + z^3 = x, z + 2y = sin(x), x' = −y, RK4 at 10 ms.
TEST_CASE("a nonlinear torn set runs as its ODE (#182)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-newton-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Knot.mo") << R"(model Knot
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput xo;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 = x;
  z + 2 * y = sin(x);
  w = z;
  xo = x;
end Knot;
)";
  std::ofstream(dir / "knot.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "knot-1", "type": "knot", "pos": [0, 0], "params": {}},
    {"id": "graph-x", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["knot-1", "xo"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 3.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "Knot.mo", .model = "Knot", .out = dir / "knot", .path = "ode"}).path ==
          "ode");
  const auto x = run_station(dir / "knot", "knot", dir / "knot.psf", "graph-x");
  REQUIRE(x.size() > 290);
  // y from x: z = sin(x) − 2y and y + z^3 = x, so g(y) = y + (sin(x) − 2y)^3 − x = 0
  const auto y_of = [](double xv) {
    const auto g = [&](double y) {
      const double z = std::sin(xv) - 2 * y;
      return y + z * z * z - xv;
    };
    double lo = -10, hi = 10;
    for (int i = 0; i < 200; ++i)
      (g(0.5 * (lo + hi)) > 0 ? lo : hi) = 0.5 * (lo + hi);  // g(−10) > 0 > g(10), one root for x ≥ 1
    return 0.5 * (lo + hi);
  };
  double s = 1, h = 0.01, worst = 0, at = 0;
  std::map<long, double> ref;
  for (long k = 0; k <= 300; ++k) {
    ref[k] = s;
    const double k1 = -y_of(s), k2 = -y_of(s + h / 2 * k1), k3 = -y_of(s + h / 2 * k2), k4 = -y_of(s + h * k3);
    s += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }
  for (const auto& [t, v] : x)
    if (const auto it = ref.find(std::lround(t * 100)); it != ref.end() && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at << " s");
  CHECK(worst < 1e-9);
  fs::remove_all(dir);
}

// A strictly proper linear station (D = 0) has no feedthrough: under a P controller the loop is no algebraic loop, so the
// run integrates it continuously and matches the closed loop's x' = −3x + 2r exactly (W2 review of #199). Claiming
// feedthrough, the loop would be solved at the hits only, with u held over each step.
TEST_CASE("a linear station without feedthrough closes a loop with a controller", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-linear-loop-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "PlantLinear.mo") << R"(model PlantLinear
  parameter Real A[1, 1] = [-1];
  parameter Real B[1, 1] = [1];
  parameter Real C[1, 1] = [1];
  parameter Real D[1, 1] = [0];
  Real x[1](each start = 0, each fixed = true);
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = A * x + B * {u};
  {y} = C * x + D * {u};
end PlantLinear;
)";
  std::ofstream(dir / "loop.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "r", "type": "step", "pos": [0, 0], "params": {"at": 0.0, "value": 1.0}},
    {"id": "e", "type": "sum", "pos": [130, 0], "params": {"signs": "+-"}},
    {"id": "c", "type": "pid", "pos": [260, 0], "params": {"kp": 2.0}},
    {"id": "plant-linear-1", "type": "plant-linear", "pos": [390, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["r", "y"], "to": ["e", "a"]}, {"from": ["plant-linear-1", "y"], "to": ["e", "b"]},
    {"from": ["e", "y"], "to": ["c", "e"]}, {"from": ["c", "u"], "to": ["plant-linear-1", "u"]},
    {"from": ["plant-linear-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "PlantLinear.mo",
                             .model = "PlantLinear",
                             .out = dir / "plant",
                             .path = "ode",
                             .linear = mo::LinearSpec{.states = {"plant.x"},
                                                      .inputs = {"u"},
                                                      .outputs = {"y"},
                                                      .A = {{-1}},
                                                      .B = {{1}},
                                                      .C = {{1}},
                                                      .D = {{0}}}})
              .path == "ode");
  const auto y = run_station(dir / "plant", "plant-linear", dir / "loop.psf", "graph-y");
  REQUIRE(y.size() > 150);
  double worst = 0, at = 0;
  for (const auto& [t, v] : y)
    if (const double exact = 2.0 / 3.0 * (1 - std::exp(-3 * t)); std::abs(v - exact) > worst)
      worst = std::abs(v - exact), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at
                                  << " s; log: " << read_text(dir / "plant" / "run.log"));
  CHECK(worst < 1e-6);
  fs::remove_all(dir);
}

// A station's scene through a run of `flow` (built as run_station() builds it): its first `scene` message, and each
// entity as the frames have left it at each patch's time (a patch carries only what changed).
struct Scene {
  json first;
  std::map<double, std::map<std::string, json>> frames;
};
static Scene run_scene(const fs::path& out, const std::string& name, const fs::path& flow) {
  run_station(out, name, flow, "");
  Scene s;
  std::map<std::string, json> now;
  std::ifstream in(out / "run.jsonl");
  for (std::string line; std::getline(in, line);) {
    const json m = json::parse(line, nullptr, false);
    if (!m.is_object() || (m.value("type", "") != "scene" && m.value("type", "") != "scene.patch")) continue;
    if (m["type"] == "scene") s.first = m, now.clear();
    for (const auto& e : m.value("entities", json::array()))
      for (const auto& [k, v] : e.items()) now[e["id"]][k] = v;
    s.frames[m.value("t", 0.0)] = now;
  }
  return s;
}

// QA's MultiBody variant (2026-12-05): the motor turns a Revolute carrying an arm, the rack slides a Prismatic carrying
// a block, a spring shape's length is 0.15 − pri.s, and a wall stands at 0.27 m. A torn system of 5 (F1, F2).
static const char* kMotorMSDViz =
    R"(model MotorMSDViz "DC motor driving a mass-spring-damper, with MultiBody shapes for the Station's 3D view"
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  parameter Modelica.Units.SI.Inductance L = 0.01 "Armature inductance";
  parameter Real kt(unit = "N.m/A") = 0.05 "Motor constant";
  parameter Modelica.Units.SI.Inertia J = 1e-4 "Rotor inertia";
  parameter Modelica.Units.SI.Length r = 0.01 "Pinion radius";
  parameter Modelica.Units.SI.Mass m = 1 "Mass";
  parameter Modelica.Units.SI.TranslationalSpringConstant ks = 100 "Spring stiffness";
  parameter Modelica.Units.SI.TranslationalDampingConstant b = 2 "Damping";
  inner Modelica.Mechanics.MultiBody.World world(enableAnimation = true, animateWorld = false, animateGravity = false);
  Modelica.Electrical.Analog.Sources.SignalVoltage V1;
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R);
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt);
  Modelica.Electrical.Analog.Basic.Ground G1;
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J);
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r);
  Modelica.Mechanics.Translational.Components.Mass mass(m = m);
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b);
  Modelica.Mechanics.MultiBody.Joints.Revolute rev(useAxisFlange = true, n = {0, 0, 1}, animation = false);
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation rail(r = {0.1, 0, 0}, animation = false);
  Modelica.Mechanics.MultiBody.Joints.Prismatic pri(useAxisFlange = true, n = {1, 0, 0}, s(start = 0, fixed = true), v(start = 0, fixed = true), animation = false);
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape housing(shapeType = "cylinder", r_shape = {0, 0, -0.03}, lengthDirection = {0, 0, 1}, length = 0.025, width = 0.05, height = 0.05, color = {90, 90, 90});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape arm(shapeType = "box", lengthDirection = {1, 0, 0}, length = 0.035, width = 0.008, height = 0.008, color = {220, 60, 40});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape slider(shapeType = "box", r_shape = {-0.02, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.04, width = 0.04, height = 0.04, color = {40, 120, 220});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape spring(shapeType = "spring", r_shape = {0.02, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.15 - pri.s, width = 0.02, height = 0.02, extra = 8, color = {40, 160, 60});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation wallAt(r = {0.27, 0, 0}, animation = false);
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape wall(shapeType = "box", r_shape = {0, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.01, width = 0.08, height = 0.08, color = {120, 120, 120});
  Modelica.Blocks.Interfaces.RealInput u(unit = "V") "Motor voltage";
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m") "Mass position";
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s") "Mass speed";
  Modelica.Blocks.Interfaces.RealOutput phi(unit = "rad") "Rotor angle";
equation
  connect(u, V1.v); connect(V1.p, R1.p); connect(R1.n, L1.p); connect(L1.n, emf.p); connect(emf.n, V1.n); connect(G1.p, V1.n);
  connect(emf.flange, rotor.flange_a); connect(rotor.flange_b, rev.axis); connect(rev.axis, pinion.flangeR);
  connect(pinion.flangeT, pri.axis); connect(pri.axis, mass.flange_a); connect(sd.flange_a, pri.axis); connect(sd.flange_b, pri.support);
  connect(world.frame_b, rev.frame_a); connect(world.frame_b, housing.frame_a); connect(rev.frame_b, arm.frame_a);
  connect(world.frame_b, rail.frame_a); connect(rail.frame_b, pri.frame_a); connect(pri.frame_b, slider.frame_a);
  connect(pri.frame_b, spring.frame_a); connect(world.frame_b, wallAt.frame_a); connect(wallAt.frame_b, wall.frame_a);
  x = pri.s;
  v = pri.v;
  phi = rev.phi;
end MotorMSDViz;
)";

// F5 (#185): QA's MultiBody variant exports on the ODE path under Auto and draws its scene: its five shapes, frame by
// frame. (Until F6, #186, the FMU path drew the same scene within 3.0e-7 m, 1.8e-5 rad and 1.8e-7 m over 352 frames.)
TEST_CASE("QA's MultiBody variant draws its scene on the ODE path (#185)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-multibody-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSDViz.mo") << kMotorMSDViz;
  // 1 V from 0.1 s: the arm turns 5 rad and the block slides 5 cm toward the wall, the spring shortening
  std::ofstream(dir / "viz.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "motor-msd-viz-1", "type": "motor-msd-viz", "pos": [260, 0], "params": {}},
    {"id": "volts", "type": "step", "pos": [0, 0], "params": {"at": 0.1, "value": 1.0}},
    {"id": "graph-x", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["volts", "y"], "to": ["motor-msd-viz-1", "u"]}, {"from": ["motor-msd-viz-1", "x"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 1.5, "dt": 0.001, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto ode = mo::generate(omc, {.source = dir / "MotorMSDViz.mo", .model = "MotorMSDViz", .out = dir / "ode"});
  CHECK(ode.path == "ode");  // Auto: a torn system of 5, and shapes, on the ODE path
  INFO(ode.reason);
  CHECK(read_text(dir / "ode" / "descriptor.toml").find("view = \"scene\"") != std::string::npos);
  const Scene a = run_scene(dir / "ode", "motor-msd-viz", dir / "viz.psf");
  REQUIRE(a.frames.size() > 40);
  const auto ids = [](const std::map<std::string, json>& f) {
    std::vector<std::string> out;
    for (const auto& [id, e] : f) out.push_back(id);
    return out;
  };
  CHECK(ids(a.frames.begin()->second) ==
        std::vector<std::string>{"motor-msd-viz-1/arm.vis", "motor-msd-viz-1/housing.vis", "motor-msd-viz-1/slider.vis",
                                 "motor-msd-viz-1/spring.vis", "motor-msd-viz-1/wall.vis"});
  // and the run moved them: the block slid toward the wall
  const json& last = a.frames.rbegin()->second.at("motor-msd-viz-1/slider.vis");
  CHECK(last["pos"][0].get<double>() == Catch::Approx(0.15).margin(5e-3));
  fs::remove_all(dir);
}
#endif

// A package whose functions are external "C" (F4, #184): their C from an Include and the files it includes
// (IncludeDirectory's default, Resources/Include, one in a subfolder, ModelicaUtilities.h given by Articula), inline in an
// Include (a static function, an Integer and a Boolean input, an output passed by pointer), and from a Library's source
// (Resources/Source/cubelib.c); the C is C, not C++ (a variable named `new`, malloc's void* unconverted). `closed`'s
// library has no source: a binary only.
static void write_ext_package(const fs::path& dir) {
  fs::create_directories(dir / "Ext" / "Resources" / "Include" / "sub");
  fs::create_directories(dir / "Ext" / "Resources" / "Source");
  std::ofstream(dir / "Ext" / "package.mo") << R"(package Ext
  function twice
    input Real x;
    output Real y;
  external "C" y = ext_twice(x) annotation(Include = "#include \"twice.c\"");
  end twice;
  function cube
    input Real x;
    output Real y;
  external "C" annotation(Library = {"cubelib", "m"});
  end cube;
  function scaled
    input Real x;
    input Integer n;
    input Boolean neg;
    output Real y;
  external "C" y = ext_scaled(x, n, neg) annotation(Include = "static double ext_scaled(double x, int n, int neg) { return neg ? -x * n : x * n; }");
  end scaled;
  function halve
    input Real x;
    output Real y;
  external "C" ext_halve(x, y) annotation(Include = "static void ext_halve(double x, double* y) { *y = x / 2; }");
  end halve;
  function closed
    input Real x;
    output Real y;
  external "C" y = closed_f(x) annotation(Library = "closedlib");
  end closed;
  function stray
    input Real x;
    output Real y;
  external "C" y = ext_stray(x) annotation(Include = "#include \"stray.h\"");
  end stray;
  model UsesC
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = scaled(x, 2, true) + cube(time) + halve(x);
    y = twice(x);
  end UsesC;
  model UsesClosed
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = -closed(x);
    y = x;
  end UsesClosed;
  model UsesStray
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = -stray(x);
    y = x;
  end UsesStray;
end Ext;
)";
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "twice.c") << R"(#include "ModelicaUtilities.h"
#include "sub/factor.h"

double ext_twice(double x) {
  double new = FACTOR * x;
  if (new != new) ModelicaError("twice: x is not a number");
  return new;
}
)";
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "sub" / "factor.h") << "#define FACTOR 2.0\n";
  // a header that includes a file beside the package, outside its Resources: never left for the build to find
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "stray.h") << "#include \"../../../outside.h\"\n";
  std::ofstream(dir / "outside.h") << "static double ext_stray(double x) { return x; }\n";
  std::ofstream(dir / "Ext" / "Resources" / "Source" / "cubelib.h") << "double cube(double x);\n";
  std::ofstream(dir / "Ext" / "Resources" / "Source" / "cubelib.c") << R"(#include <stdlib.h>
#include "cubelib.h"

double cube(double x) {
  double* p = malloc(sizeof *p);
  double r;
  *p = x * x * x;
  r = *p;
  free(p);
  return r;
}
)";
}

#ifndef _WIN32
// The model with C externals exports on the ODE path, its C copied in and compiled as C, and runs as its ODE:
// x' = −2x + t³ + x/2, y = 2x, the same RK4 at 10 ms here.
TEST_CASE("a model's external C functions are compiled into the station, which runs as its ODE (#184)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-externals-run-test";
  fs::remove_all(dir);
  write_ext_package(dir);
  std::ofstream(dir / "uses.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "uses-c-1", "type": "uses-c", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["uses-c-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const fs::path source = dir / "Ext" / "package.mo";
  const auto dry = mo::generate(omc, {.source = source, .model = "Ext.UsesC", .out = dir / "auto", .dry = true});
  CHECK(dry.path == "ode");  // Auto takes it on the ODE path
  CHECK(dry.reason == "ODE: no events; its external functions compiled from their C sources");
  const auto r = mo::generate(omc, {.source = source, .model = "Ext.UsesC", .out = dir / "ode", .path = "ode"});
  REQUIRE(r.path == "ode");
  const fs::path ext = dir / "ode" / "domain" / "externals";
  CHECK(fs::is_regular_file(ext / "uses_c_externals.c"));
  CHECK(fs::is_regular_file(ext / "Ext" / "include" / "twice.c.inc"));  // included, not compiled on its own
  CHECK(fs::is_regular_file(ext / "Ext" / "include" / "sub" / "factor.h"));
  CHECK(fs::is_regular_file(ext / "Ext" / "lib" / "cubelib.c"));
  CHECK(fs::is_regular_file(ext / "Ext" / "lib" / "cubelib.h"));
  CHECK(fs::is_regular_file(ext / "ModelicaUtilities.h"));
  CHECK(read_text(ext / "uses_c_externals.c").find("#include \"Ext/include/twice.c.inc\"") != std::string::npos);
  CHECK(read_text(ext / "Ext" / "include" / "twice.c.inc").find("#include \"../../ModelicaUtilities.h\"") !=
        std::string::npos);
  CHECK(read_text(dir / "ode" / "CMakeLists.txt").find("LANGUAGES C CXX") != std::string::npos);
  CHECK(std::any_of(r.notices.begin(), r.notices.end(), [](const std::string& n) {
    return n.find("Ext.cube, Ext.halve, Ext.scaled, Ext.twice") != std::string::npos;
  }));
  const auto y = run_station(dir / "ode", "uses-c", dir / "uses.psf", "graph-y");
  REQUIRE(y.size() > 190);
  const double h = 0.01;
  const auto f = [](double t, double x) { return -1.5 * x + t * t * t; };
  std::map<long, double> ref;
  double x = 1;
  for (long k = 0; k <= 200; ++k) {
    ref[k] = 2 * x;
    const double t = static_cast<double>(k) * h;
    const double k1 = f(t, x), k2 = f(t + h / 2, x + h / 2 * k1), k3 = f(t + h / 2, x + h / 2 * k2),
                 k4 = f(t + h, x + h * k3);
    x += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }
  double worst = 0, at = 0;
  for (const auto& [t, v] : y)
    if (const auto it = ref.find(std::lround(t * 100)); it != ref.end() && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at << " s");
  CHECK(worst < 1e-9);
  // exported again without the externals, nothing of them stays to be compiled into the module
  std::ofstream(dir / "Plain.mo")
      << "model Plain\n  Real x(start = 1, fixed = true);\n  Modelica.Blocks.Interfaces.RealOutput y;\nequation\n  "
         "der(x) = -x;\n  y = x;\nend Plain;\n";
  mo::generate(omc, {.source = dir / "Plain.mo", .model = "Plain", .out = dir / "ode", .path = "ode"});
  CHECK(!fs::exists(ext));
  fs::remove_all(dir);
}
#endif

// A function whose library comes as a binary only can't be compiled into a station: --path ode refuses it, naming the
// function and the library; so does Auto, the same path (F4, #184; F6, #186).
TEST_CASE("a binary-only external function is refused on the ODE path, naming it (#184)", "[modelica][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-externals-binary-test";
  fs::remove_all(dir);
  write_ext_package(dir);
  mo::Omc omc(in_tmp());
  const fs::path source = dir / "Ext" / "package.mo";
  const std::string why =
      "it calls the external function Ext.closed: its library closedlib comes as a binary only (no closedlib.c in "
      "modelica://Ext/Resources/Source, modelica://Ext/Resources/C-Sources), and the ODE path compiles an external "
      "function from its C sources";
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = source, .model = "Ext.UsesClosed", .out = dir / "ode", .path = "ode", .dry = true}),
      ContainsSubstring("can't be a station yet: " + why));
  CHECK_THROWS_WITH(mo::generate(omc, {.source = source, .model = "Ext.UsesClosed", .out = dir / "auto", .dry = true}),
                    ContainsSubstring("can't be a station yet: " + why));
  // C that includes a file outside the library's include and source folders: refused, naming the function and the file
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = source, .model = "Ext.UsesStray", .out = dir / "ode", .path = "ode", .dry = true}),
      ContainsSubstring("can't be a station yet: it calls the external function Ext.stray: its C includes "
                        "\"../../../outside.h\" (") &&
          ContainsSubstring("outside.h), outside Ext's include and source folders"));
  fs::remove_all(dir);
}

#ifndef _WIN32
// Each sample of `node`'s signal in a run run_station() made in `out`, by time.
static std::map<double, double> signal_of(const fs::path& out, const std::string& node) {
  std::map<double, double> v;
  std::ifstream in(out / "run.jsonl");
  for (std::string line; std::getline(in, line);) {
    const json m = json::parse(line, nullptr, false);
    if (m.is_object() && m.value("type", "") == "signal" && m.value("node", "") == node)
      v[m["t"].get<double>()] = m["v"].get<double>();
  }
  return v;
}

// The largest difference of `run` from `ref` at the run's samples, and where.
static std::pair<double, double> worst_of(const std::map<double, double>& run,
                                          const std::function<double(double)>& ref) {
  std::pair<double, double> w{0.0, 0.0};
  for (const auto& [t, v] : run)
    if (std::abs(v - ref(t)) > w.first) w = {std::abs(v - ref(t)), t};
  return w;
}

// The MSL's CombiTable1Ds given inline exports on the ODE path under Auto (F4b, #231): its tableID made by the MSL's
// own C (ModelicaStandardTables, its file reading compiled out), and the run reads the table's linear interpolation,
// its two columns, and the extrapolation through the last two points on either side.
TEST_CASE("an MSL CombiTable1Ds given inline runs on the ODE path, matching its interpolation (#231)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-table1d-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Lookup.mo") << R"(model Lookup "A table read along a ramp"
  Modelica.Blocks.Tables.CombiTable1Ds lin(table = [0, 0, 1; 1, 2, 3; 2, 3, 1], columns = {2, 3});
  Real u(start = -0.5, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y1;
  Modelica.Blocks.Interfaces.RealOutput y2;
equation
  der(u) = 1;
  lin.u = u;
  y1 = lin.y[1];
  y2 = lin.y[2];
end Lookup;
)";
  std::ofstream(dir / "lookup.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "lookup-1", "type": "lookup", "pos": [0, 0], "params": {}},
    {"id": "graph-y1", "type": "graph", "pos": [260, 0], "params": {}},
    {"id": "graph-y2", "type": "graph", "pos": [260, 120], "params": {}}],
  "edges": [{"from": ["lookup-1", "y1"], "to": ["graph-y1", "in"]}, {"from": ["lookup-1", "y2"], "to": ["graph-y2", "in"]}]},
  "run": {"duration": 3.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Lookup.mo", .model = "Lookup", .out = dir / "ode"});
  INFO(r.reason);
  REQUIRE(r.path == "ode");  // Auto takes it on the ODE path
  CHECK(r.reason == "ODE: no events; its external functions compiled from their C sources");
  // the tables' C, whole, built without a file system; nothing of the file libraries
  const fs::path lib = dir / "ode" / "domain" / "externals" / "Modelica" / "lib";
  CHECK(read_text(lib / "ModelicaStandardTables.c").starts_with("/* Articula (articula#231)"));
  CHECK(read_text(lib / "ModelicaStandardTables.c").find("#define NO_FILE_SYSTEM\n") != std::string::npos);
  CHECK(read_text(lib / "ModelicaStandardTablesUsertab.c").find("#define DUMMY_FUNCTION_USERTAB\n") !=
        std::string::npos);
  CHECK(fs::is_regular_file(lib / "ModelicaStandardTables.h"));
  CHECK(!fs::exists(lib / "ModelicaIO.c"));
  CHECK(!fs::exists(lib / "ModelicaMatIO.c"));
  CHECK(!fs::exists(lib / "zlib"));
  CHECK(std::any_of(r.notices.begin(), r.notices.end(), [](const std::string& n) {
    return n.find("Modelica.Blocks.Tables.Internal.getTable1DValueNoDer2") != std::string::npos;
  }));
  run_station(dir / "ode", "lookup", dir / "lookup.psf", "graph-y1");
  const auto y1 = signal_of(dir / "ode", "graph-y1"), y2 = signal_of(dir / "ode", "graph-y2");
  REQUIRE(y1.size() > 290);
  REQUIRE(y2.size() > 290);
  // u = t − 0.5; the table's points (0, 0, 1), (1, 2, 3), (2, 3, 1), and past them the line through the last two
  const auto lin = [](double u, double a0, double a1, double a2) {
    return u < 1 ? a0 + (a1 - a0) * u : a1 + (a2 - a1) * (u - 1);
  };
  const auto [w1, at1] = worst_of(y1, [&](double t) { return lin(t - 0.5, 0, 2, 3); });
  const auto [w2, at2] = worst_of(y2, [&](double t) { return lin(t - 0.5, 1, 3, 1); });
  INFO("the largest differences: " << w1 << " at t = " << at1 << ", " << w2 << " at t = " << at2);
  CHECK(w1 < 1e-9);
  CHECK(w2 < 1e-9);
  CHECK(y1.at(2.5) == Catch::Approx(3.0).margin(1e-9));  // u = 2, the last point
  fs::remove_all(dir);
}

// A CombiTimeTable given inline (F4b, #231): a ramp to 1 at 0.505 s, a jump to 3 there, a ramp down to 0 at 1.255 s,
// then held. Its time events (when {time >= pre(nextTimeEvent), initial()}) end the run's steps at 0.505 and 1.255 s,
// off its 10 ms clock, so x' = y integrates each piece exactly; without them RK4 would step over the jump.
TEST_CASE("an MSL CombiTimeTable runs on the ODE path with its time events (#231)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-timetable-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Profile.mo") << R"(model Profile "A time table, integrated"
  Modelica.Blocks.Sources.CombiTimeTable tab(table = [0, 0; 0.505, 1; 0.505, 3; 1.255, 0],
    extrapolation = Modelica.Blocks.Types.Extrapolation.HoldLastPoint);
  Real x(start = 0, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
  Modelica.Blocks.Interfaces.RealOutput area;
equation
  der(x) = tab.y[1];
  y = tab.y[1];
  area = x;
end Profile;
)";
  std::ofstream(dir / "profile.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "profile-1", "type": "profile", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}},
    {"id": "graph-area", "type": "graph", "pos": [260, 120], "params": {}}],
  "edges": [{"from": ["profile-1", "y"], "to": ["graph-y", "in"]}, {"from": ["profile-1", "area"], "to": ["graph-area", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Profile.mo", .model = "Profile", .out = dir / "ode"});
  INFO(r.reason);
  REQUIRE(r.path == "ode");
  CHECK(r.reason ==
        "ODE: its events on the Model's discrete state; its external functions compiled from their C sources");
  run_station(dir / "ode", "profile", dir / "profile.psf", "graph-y");
  const auto y = signal_of(dir / "ode", "graph-y"), area = signal_of(dir / "ode", "graph-area");
  REQUIRE(y.size() > 190);
  REQUIRE(area.size() > 190);
  const auto table = [](double t) { return t < 0.505 ? t / 0.505 : t < 1.255 ? 3 - 3 * (t - 0.505) / 0.75 : 0.0; };
  const auto integral = [](double t) {
    if (t < 0.505) return t * t / (2 * 0.505);
    const double s = std::min(t, 1.255) - 0.505;
    return 0.2525 + 3 * s - 1.5 * s * s / 0.75;
  };
  const auto [wy, aty] = worst_of(y, table);
  const auto [wx, atx] = worst_of(area, integral);
  INFO("the largest differences: y " << wy << " at t = " << aty << ", its integral " << wx << " at t = " << atx);
  CHECK(wy < 1e-9);
  CHECK(wx < 1e-9);
  CHECK(area.rbegin()->second == Catch::Approx(1.3775).margin(1e-9));
  fs::remove_all(dir);
}
#endif

// A table read from a file can't be in a station: its module has no file access. --path ode refuses it with the
// reason; so does Auto, the same path (F4b, #231; F6, #186).
TEST_CASE("an MSL table read from a file is refused on the ODE path, with its reason (#231)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-table-file-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "OnFile.mo") << R"(model OnFile
  Modelica.Blocks.Tables.CombiTable1Ds tab(tableOnFile = true, tableName = "tab1", fileName = "tab.txt");
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  tab.u = u;
  y = tab.y[1];
end OnFile;
)";
  mo::Omc omc(in_tmp());
  const std::string why =
      "the table tab is read from a file (tableOnFile = true), and a station's module has no file access: give the "
      "table in the model (table = [...], tableOnFile = false)";
  CHECK_THROWS_WITH(
      mo::generate(omc,
                   {.source = dir / "OnFile.mo", .model = "OnFile", .out = dir / "ode", .path = "ode", .dry = true}),
      Catch::Matchers::ContainsSubstring("can't be a station yet: " + why));
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = dir / "OnFile.mo", .model = "OnFile", .out = dir / "auto", .dry = true}),
      Catch::Matchers::ContainsSubstring("can't be a station yet: " + why));
  fs::remove_all(dir);
}

TEST_CASE("check finds a class inside a package and loads no MSL it doesn't use (#47)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-package-check-test";
  fs::remove_all(dir);
  fs::create_directories(dir / "Basics" / "Interfaces");
  std::ofstream(dir / "Basics" / "package.mo") << "package Basics\nend Basics;\n";
  std::ofstream(dir / "Basics" / "package.order") << "Interfaces\nTank\nLoop\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "package.mo")
      << "within Basics;\npackage Interfaces\nend Interfaces;\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "package.order") << "Port\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "Port.mo")
      << "within Basics.Interfaces;\nconnector Port\n  Real p;\n  flow Real q;\nend Port;\n";
  std::ofstream(dir / "Basics" / "Tank.mo") << R"(within Basics;
model Tank
  parameter Real area = 2;
  Real h(start = 1, fixed = true);
  Interfaces.Port port;
equation
  area * der(h) = port.q;
  port.p = h;
end Tank;
)";
  std::ofstream(dir / "Basics" / "Loop.mo") << R"(within Basics;
model Loop
  Tank tank;
equation
  tank.port.q = -0.5 * tank.port.p;
end Loop;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::check(omc, dir / "Basics" / "Loop.mo", "");
  INFO(r.message);
  CHECK(r.ok);
  CHECK(r.model == "Basics.Loop");
  CHECK(r.message.find("Modelica") == std::string::npos);
  CHECK(r.message.find("Curl") == std::string::npos);
  const auto names = mo::parse_value(omc.call("getClassNames()"));
  CHECK(
      std::none_of(names.items.begin(), names.items.end(), [](const mo::OmValue& v) { return v.atom == "Modelica"; }));
  CHECK(mo::check(omc, dir / "Basics" / "Tank.mo", "Basics.Tank").ok);
  CHECK(mo::import_model(omc, dir / "Basics" / "Tank.mo", "").to_json().is_object());  // `articula icon` too
  fs::remove_all(dir);
}

TEST_CASE("a parameter bound to a prop follows it, though omc folds the prop as structural (#179)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-bound-param-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  // As MSL's LimPID: limiter.uMax = yMax = umax, and an if-equation checks a start value against yMax, so omc's
  // front end evaluates yMax as structural and folds umax with it. r decides a conditional component: it must
  // be evaluated, so it can't be a prop.
  const std::string source = R"(model Clamp
  parameter Real umax(unit = "V", min = 0) = 24 "Limit";
  parameter Real lim = umax "Bound to umax";
  parameter Real r = 2 "Decides the structure";
  input Real u;
  output Real y;
  Real x(start = 0, fixed = true);
  Real w = 1 if r > 1;
equation
  if lim < 0 then
    assert(false, "the limit is negative");
  end if;
  der(x) = u - x;
  y = lim * x;
end Clamp;
)";
  std::ofstream(dir / "Clamp.mo") << source;
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Clamp.mo", .out = dir / "clamp-cpp", .path = "ode"});
  CHECK(r.path == "ode");
  const std::string domain = read_text(dir / "clamp-cpp" / "domain" / "clamp.cpp");
  INFO(domain);
  CHECK(domain.find(R"({.id = "umax", .default_value = 24.0, .unit = "V"})") != std::string::npos);  // modifiers kept
  CHECK(domain.find("p_.umax = get_or(in, \"umax\");") != std::string::npos);
  CHECK(domain.find("p_.lim = p_.umax;") != std::string::npos);  // not the folded 24.0
  CHECK(domain.find(R"({.id = "r")") == std::string::npos);
  const auto named = [&](std::string_view what) {
    return std::any_of(r.notices.begin(), r.notices.end(),
                       [&](const std::string& n) { return n.find(what) != std::string::npos; });
  };
  CHECK(named("parameter r = 2"));
  CHECK_FALSE(named("parameter umax"));
  // The model itself is as it was: in omc and on disk.
  CHECK(read_text(dir / "Clamp.mo") == source);
  CHECK(mo::parse_value(omc.call("list(Clamp)")).atom.find("Evaluate") == std::string::npos);
  const auto names = mo::parse_value(omc.call("getClassNames()"));
  CHECK(std::none_of(names.items.begin(), names.items.end(), [](const mo::OmValue& v) {
    return v.atom.find("Clamp") != std::string::npos && v.atom != "Clamp";
  }));
  fs::remove_all(dir);
}

// An export omc stops in the middle (cancelled, timed out, shut down) once the copy exists: the copy's cleanup
// can't reach omc either, and must not end the server; the export fails with omc's reason (#179's review).
TEST_CASE("an export stopped after its unfolded copy exists fails cleanly", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-stopped-export-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Held.mo") << R"(model Held
  parameter Real umax = 24;
  parameter Real lim = umax;
  Real x(start = 0, fixed = true);
equation
  if lim < 0 then
    assert(false, "the limit is negative");
  end if;
  der(x) = lim - x;
end Held;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote(fs::absolute(dir / "Held.mo").generic_string()) + ")") == "true");
  bool stopped = false;
  // Live: the export lists the class after "generate", so omc's next call is the one that fails.
  const auto stop = [&](std::string_view stage, double) {
    if (stage == "generate" && !stopped) stopped = true, omc.shutdown();
  };
  CHECK_THROWS_WITH(
      mo::generate(
          omc, {.source = dir / "Held.mo", .model = "Held", .out = dir / "held-cpp", .live = true, .progress = stop}),
      Catch::Matchers::ContainsSubstring("shutting down"));
  CHECK(stopped);
  fs::remove_all(dir);
}

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
// QA 0.4.0 B1: `export --from-pst A --out B` read B as the package to convert (C++17 evaluates `++i` on the right of `=`
// first), so --out never worked and could convert another file in place. What it refuses comes before omc starts.
TEST_CASE("export --from-pst reads --from-pst and --out as named, in either order", "[cli]") {
  const auto run = [](const std::string& args) {
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    return std::pair{WIFEXITED(status) ? WEXITSTATUS(status) : -1, out};
  };
  const fs::path dir = fs::temp_directory_path() / "articula-from-pst-cli-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  write_pst(dir / "A.pst", {{"PACKAGE.json", "{}"}, {"station.toml", "[station]\n"}, {"domain/x.py", ""}});
  std::ofstream(dir / "B.pst") << "mine";
  const std::string a = "'" + (dir / "A.pst").string() + "'", b = "'" + (dir / "B.pst").string() + "'";
  for (const std::string& args : {"export --from-pst " + a + " --out " + b, "export --out " + b + " --from-pst " + a}) {
    INFO(args);
    const auto [code, out] = run(args);
    CHECK(code == 1);
    CHECK_THAT(out, Catch::Matchers::ContainsSubstring((dir / "B.pst").string() + " is there already"));
    CHECK(read_text(dir / "B.pst") == "mine");
    CHECK_FALSE(fs::exists(dir / "B.old.pst"));
  }
  // A is the one read: its own refusal, and nothing written at --out
  const auto [code, out] = run("export --from-pst " + a + " --out '" + (dir / "New.pst").string() + "'");
  CHECK(code == 1);
  CHECK_THAT(out, Catch::Matchers::ContainsSubstring("A.pst carries no Modelica source"));
  CHECK_FALSE(fs::exists(dir / "New.pst"));
  // no file named (QA N4): said so
  const auto [none_code, none_out] = run("export --from-pst");
  CHECK(none_code == 2);
  CHECK_THAT(none_out, Catch::Matchers::ContainsSubstring("--from-pst needs the .pst to convert"));
  fs::remove_all(dir);
}

// bin/articula runs `articula-server --app <dist> "$@"`: a command after --app is still the command.
TEST_CASE("a command after a leading --app runs the command, not the server (#46)", "[cli]") {
  const auto run = [](const std::string& args) {
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    return std::pair{WIFEXITED(status) ? WEXITSTATUS(status) : -1, out};
  };
  const auto [v_code, v_out] = run("--app /nonexistent/dist --version");
  CHECK(v_code == 0);
  CHECK(v_out.starts_with("articula "));
  for (const char* command : {"check", "generate", "icon"}) {
    const auto [code, out] = run(std::string("--app /nonexistent/dist ") + command);
    INFO(command << ": " << out);
    CHECK(code == 2);
    CHECK(out.find("requires") != std::string::npos);
    CHECK(out.find("ws://") == std::string::npos);
  }
}

// Only this computer (as Julix, Malachite and Simplicial): the server answers a Host of its own name at its port,
// and a page of its own (Origin), never another site's page nor a site whose DNS rebinds its name to 127.0.0.1.
namespace {

// The status line the server answers `method path` with, asked as `host` (and from `origin`, when given).
std::string status_of(int port, const std::string& method, const std::string& path, const std::string& host,
                      const std::string& origin = "", const std::string& body = "") {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  std::string out;
  if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
    const std::string req = method + " " + path + " HTTP/1.1\r\nHost: " + host + "\r\n" +
                            (origin.empty() ? "" : "Origin: " + origin + "\r\n") +
                            "Content-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
    (void)::send(fd, req.data(), req.size(), 0);
    char buf[512];
    for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
  }
  ::close(fd);
  return out.substr(0, out.find("\r\n"));
}

// The write the sockets below send: what a refused one sends must never run (the fake CLI records any settings set).
const std::string kWrite = R"({"id": 7, "op": "settings_write", "patch": {"theme": "dark"}})";

// The handshake and a write in one TCP send, from `origin` asking by `host`, as a page would pipeline them; then
// whatever the server says until it closes.
void pipelined(int port, const std::string& origin, const std::string& host) {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  REQUIRE(::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  std::string req = "GET / HTTP/1.1\r\nHost: " + host +
                    "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: " +
                    origin + "\r\n\r\n";
  // a text frame, masked as a client's must be (with a zero key: the payload as it is)
  req += static_cast<char>(0x81);
  req += static_cast<char>(0x80 | 126);
  req += static_cast<char>(kWrite.size() >> 8);
  req += static_cast<char>(kWrite.size() & 0xff);
  req += std::string(4, '\0') + kWrite;
  (void)::send(fd, req.data(), req.size(), 0);
  timeval two{2, 0};
  ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &two, sizeof two);
  char buf[512];
  while (::recv(fd, buf, sizeof buf, 0) > 0) {}
  ::close(fd);
}

// A WebSocket to the server from `origin` ("": a program, IXWebSocket's own ws://127.0.0.1:<port>), asking by `host` ("": the url's), that sends a write:
// whether the server answered it (who it is first, its status on open, the op's reply) and the code it closed with (0: still open).
struct Opened {
  bool hello = false, status = false, replied = false;
  int closed = 0;
};
Opened open_from(int port, const std::string& origin, const std::string& host = "") {
  ix::WebSocket ws;
  ws.setUrl("ws://127.0.0.1:" + std::to_string(port));
  ws.disableAutomaticReconnection();
  ix::WebSocketHttpHeaders headers;
  if (!origin.empty()) headers["Origin"] = origin;
  if (!host.empty()) headers["Host"] = host;
  ws.setExtraHeaders(headers);
  std::mutex mutex;
  Opened got;
  ws.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    std::lock_guard lock(mutex);
    if (m->type == ix::WebSocketMessageType::Open) ws.sendText(kWrite);
    if (m->type == ix::WebSocketMessageType::Message) {
      const json j = json::parse(m->str, nullptr, false);
      // who the server is, first (the kit's ServerHello): an id of text, not an op's reply
      if (j.is_object() && j.value("type", "") == "server") return void(got.hello = !got.status && j["id"].is_string());
      if (j.value("op", "") == "status") got.status = true;
      if (j.value("id", 0) == 7) got.replied = true;
    }
    if (m->type == ix::WebSocketMessageType::Close) got.closed = m->closeInfo.code;
  });
  ws.start();
  for (int i = 0; i < 1000; ++i) {
    {
      std::lock_guard lock(mutex);
      if (got.replied || got.closed) break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  std::this_thread::sleep_for(std::chrono::milliseconds(200));
  Opened seen;
  {
    std::lock_guard lock(mutex);
    seen = got;
  }
  ws.stop();  // its own close comes in too: not the server's
  return seen;
}

}  // namespace

TEST_CASE("the server answers only this computer: its own name and its own page", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_local_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  // paperboat's CLI: settings set records that it ran
  const fs::path written = tmp / "settings-set", cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\n[ \"$1 $2\" = \"settings set\" ] && cat > '" << written.string()
                     << "'\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = 31000 + static_cast<int>(std::chrono::steady_clock::now().time_since_epoch().count() % 900);
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    // no paperboatd to reach: this test is the server's door, not omc
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    std::freopen("/dev/null", "w", stdout);
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string p = std::to_string(port), here = "127.0.0.1:" + p;
  for (int i = 0; i < 100 && status_of(port, "GET", "/", here).empty(); ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));

  // its own page loads, by any of this computer's names, and its socket works from it
  for (const std::string& name : {here, "localhost:" + p, "[::1]:" + p}) {
    INFO(name);
    CHECK(status_of(port, "GET", "/", name) == "HTTP/1.1 200 OK");
    CHECK(status_of(port, "GET", "/index.html", name, "http://" + name) == "HTTP/1.1 200 OK");
  }
  for (const std::string& ok : {std::string(), "http://127.0.0.1:" + p, "http://localhost:" + p, "http://[::1]:" + p}) {
    INFO("origin " << ok);
    fs::remove(written);
    const auto got = open_from(port, ok);
    CHECK(got.hello);
    CHECK(got.status);
    CHECK(got.replied);
    CHECK(got.closed == 0);
    CHECK(fs::exists(written));  // its write ran
  }
  // what a refused socket sends never runs: sent as it opens, or in the same packet as its handshake
  const auto refused_write = [&](const auto& send) {
    fs::remove(written);
    send();
    std::this_thread::sleep_for(std::chrono::milliseconds(300));
    return fs::exists(written);
  };
  // another site's page: its socket closes before it says or does anything
  for (const std::string& refused :
       {std::string("http://evil.example"), std::string("https://evil.example"), "http://localhost.evil.example:" + p,
        "http://localhost:" + std::to_string(port + 1), "ws://evil.example:" + p, std::string("null")}) {
    INFO("origin " << refused);
    fs::remove(written);
    const auto got = open_from(port, refused);
    CHECK_FALSE(fs::exists(written));
    CHECK_FALSE(got.hello);
    CHECK_FALSE(got.status);
    CHECK_FALSE(got.replied);
    CHECK(got.closed == 4403);
  }
  // a site whose DNS rebinds its name to 127.0.0.1: the browser sends its name as the Host, its page as the Origin
  const std::string evil = "evil.example:" + p;
  const auto rebound = open_from(port, "http://" + evil, evil);
  CHECK_FALSE(rebound.replied);
  CHECK(rebound.closed == 4403);
  CHECK(open_from(port, "", evil).closed == 4403);
  CHECK_FALSE(refused_write([&] { open_from(port, "http://" + evil, evil); }));
  CHECK_FALSE(refused_write([&] { pipelined(port, "http://evil.example", here); }));
  CHECK_FALSE(refused_write([&] { pipelined(port, "http://" + evil, evil); }));
  for (const std::string method : {"GET", "POST"})
    for (const std::string path : {"/", "/index.html", "/api/settings", "/api/screenshot?name=a.png"}) {
      INFO(method << " " << path);
      CHECK(status_of(port, method, path, evil, "http://" + evil).starts_with("HTTP/1.1 403"));
      CHECK(status_of(port, method, path, evil).starts_with("HTTP/1.1 403"));
      CHECK(status_of(port, method, path, "").starts_with("HTTP/1.1 403"));
      CHECK(status_of(port, method, path, here, "http://evil.example").starts_with("HTTP/1.1 403"));
    }
  // a page's flush (POST /api/settings, a patch) is written from this server's own page, and from a rebound name
  // never: settings.json is written only by the CLI's settings set, which never runs
  const std::string patch = R"({"theme": "dark"})";
  CHECK(refused_write(
      [&] { CHECK(status_of(port, "POST", "/api/settings", here, "http://" + here, patch) == "HTTP/1.1 200 OK"); }));
  for (const auto& [host, origin] : std::vector<std::pair<std::string, std::string>>{
           {evil, "http://" + evil}, {evil, ""}, {here, "http://" + evil}, {here, "http://evil.example"}}) {
    INFO("POST /api/settings, Host " << host << ", Origin " << origin);
    CHECK_FALSE(refused_write(
        [&] { CHECK(status_of(port, "POST", "/api/settings", host, origin, patch).starts_with("HTTP/1.1 403")); }));
  }

  // Screenshot and annotate's Save (POST /api/screenshot): from this server's own page, refused with no folder open,
  // and nothing written anywhere
  const std::string png("\x89PNG\r\n\x1a\n\0\0\0\x0d", 12);
  CHECK(status_of(port, "POST", "/api/screenshot?name=a.png", here, "http://" + here, png).starts_with("HTTP/1.1 403"));
  CHECK(
      status_of(port, "POST", "/api/screenshot?name=../a.png", here, "http://" + here, png).starts_with("HTTP/1.1 4"));
  CHECK_FALSE(fs::exists(tmp / "screenshots"));
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  fs::remove_all(tmp);
}

TEST_CASE("Screenshot and annotate's Save writes into the open folder's screenshots/, and only there", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_shot_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  const fs::path work = tmp / "work", outside = tmp / "outside", shots = work / "screenshots";
  for (const fs::path& d : {tmp / "dist", tmp / "run", work, outside}) fs::create_directories(d);
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  std::ofstream(work / "Tank.mo") << "model Tank end Tank;\n";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = 32000 + static_cast<int>(std::chrono::steady_clock::now().time_since_epoch().count() % 900);
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    std::freopen("/dev/null", "w", stdout);
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), work.c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port), origin = "http://" + here;
  for (int i = 0; i < 100 && status_of(port, "GET", "/", here).empty(); ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  const auto save = [&](const std::string& name, const std::string& body) {
    return status_of(port, "POST", "/api/screenshot?name=" + name, here, origin, body);
  };
  const auto read = [](const fs::path& f) {
    std::ifstream in(f, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  const std::string png("\x89PNG\r\n\x1a\n\0\0\0\x0d", 12), webp("RIFF\x04\0\0\0WEBPVP8 ", 16);

  // screenshots/ a link out of the folder: refused, nothing written there
  fs::create_directory_symlink(outside, shots);
  CHECK(save("a-light.png", png).starts_with("HTTP/1.1 400"));
  CHECK(fs::is_empty(outside));
  fs::remove(shots);

  // the images and the scene file, into the folder's screenshots/; a second Save of a name replaces it
  CHECK(save("a-light.png", png) == "HTTP/1.1 200 OK");
  CHECK(save("a-dark.webp", webp) == "HTTP/1.1 200 OK");
  CHECK(save("a.scene.toml", "version = 1\n") == "HTTP/1.1 200 OK");
  CHECK(read(shots / "a-light.png") == png);
  CHECK(read(shots / "a-dark.webp") == webp);
  CHECK(read(shots / "a.scene.toml") == "version = 1\n");
  CHECK(save("a.scene.toml", "version = 1\napp = \"articula\"\n") == "HTTP/1.1 200 OK");
  CHECK(read(shots / "a.scene.toml") == "version = 1\napp = \"articula\"\n");

  // not a screenshot, a name out of screenshots/, a link in a file's place, too big: refused, nothing changed
  for (const auto& [name, body] :
       std::vector<std::pair<std::string, std::string>>{{"b.png", "<svg/>"},
                                                        {"b.webp", png},
                                                        {"b.svg", "<svg/>"},
                                                        {"b.scene.toml", std::string("a\0b", 3)},
                                                        {"../b.png", png},
                                                        {"..%2Fb.png", png},
                                                        {"%2Ftmp%2Fb.png", png},
                                                        {".b.png", png},
                                                        {"sub/b.png", png}}) {
    INFO(name);
    CHECK(save(name, body).starts_with("HTTP/1.1 400"));
  }
  fs::create_symlink(work / "Tank.mo", shots / "link.png");
  CHECK(save("link.png", png).starts_with("HTTP/1.1 400"));
  CHECK(read(work / "Tank.mo") == "model Tank end Tank;\n");
  std::string big((std::size_t{32} << 20) + 1, '\0');
  big.replace(0, png.size(), png);
  CHECK(save("big.png", big).starts_with("HTTP/1.1 400"));
  CHECK_FALSE(fs::exists(shots / "big.png"));
  std::vector<std::string> names;
  for (const auto& e : fs::directory_iterator(shots)) names.push_back(e.path().filename().string());
  std::sort(names.begin(), names.end());
  CHECK(names == std::vector<std::string>{"a-dark.webp", "a-light.png", "a.scene.toml", "link.png"});
  CHECK_FALSE(fs::exists(work / "b.png"));
  CHECK_FALSE(fs::exists(tmp / "b.png"));
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  fs::remove_all(tmp);
}
#endif

namespace {

bool on_grid(const json& v) {
  return v.is_number_integer() && v.get<int>() >= 0 && v.get<int>() <= 100 && (v.get<int>() % 5) == 0;
}

void check_contract_tokens(const json& doc) {
  const std::string raw = doc.dump();
  CHECK(raw.find('#') == std::string::npos);
  CHECK(raw.find("rgb(") == std::string::npos);
  CHECK(raw.find("\"d\":") == std::string::npos);

  REQUIRE(doc.contains("icon"));
  REQUIRE(doc.contains("connectors"));
  REQUIRE(doc.contains("notice"));

  const json& icon = doc.at("icon");
  const int w = icon.value("w", 1);
  const int h = icon.value("h", 1);
  CHECK((w == 1 || w == 2));
  CHECK((h == 1 || h == 2));
  CHECK_FALSE((w == 2 && h == 2));

  static const std::set<std::string> kStrokes = {"ink",     "muted", "electrical", "translational",
                                                 "thermal", "fluid", "magnetic",   "rotational"};  // never "signal"
  static const std::set<std::string> kWeights = {"thin", "normal", "wire"};
  static const std::set<std::string> kDashes = {"solid", "axis", "dash", "dot", "dashdot"};
  static const std::set<std::string> kFills = {"none",          "ink",     "raised", "sunken",   "electrical",
                                               "translational", "thermal", "fluid",  "magnetic", "rotational"};
  static const std::set<std::string> kCorners = {"0", "sm", "md"};
  static const std::set<std::string> kFonts = {"sans", "mono"};
  static const std::set<double> kSizes = {12.0, 12.5, 13.0, 15.0, 30.0};
  static const std::set<std::string> kSides = {"left", "right", "top", "bottom"};
  static const std::set<std::string> kVariants = {"hollow", "filled"};
  static const std::set<std::string> kKinds = {"acausal", "input", "output", "expandable"};
  static const std::set<std::string> kHandles = {"square", "diamond", "ring2", "triangle", "circle"};
  static const std::set<int> kConnSizes = {8, 10, 12};

  REQUIRE(icon.at("g").is_array());
  for (const auto& p : icon.at("g")) {
    if (p.contains("stroke")) CHECK(kStrokes.contains(p.at("stroke").get<std::string>()));
    if (p.contains("weight")) CHECK(kWeights.contains(p.at("weight").get<std::string>()));
    if (p.contains("dash")) CHECK(kDashes.contains(p.at("dash").get<std::string>()));
    if (p.contains("fill")) CHECK(kFills.contains(p.at("fill").get<std::string>()));
    const std::string t = p.at("t").get<std::string>();
    if (t == "line" || t == "poly") {
      REQUIRE(p.at("p").is_array());
      CHECK(p.at("p").size() >= 2);
      for (const auto& pt : p.at("p")) {
        REQUIRE(pt.size() == 2);
        CHECK(on_grid(pt[0]));
        CHECK(on_grid(pt[1]));
      }
    } else if (t == "rect") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(on_grid(p.at("w")));
      CHECK(on_grid(p.at("h")));
      if (p.contains("corner")) CHECK(kCorners.contains(p.at("corner").get<std::string>()));
    } else if (t == "ellipse" || t == "arc") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(on_grid(p.at("w")));
      CHECK(on_grid(p.at("h")));
      if (t == "arc") {
        CHECK(p.at("a0").is_number());
        CHECK(p.at("a1").is_number());
      }
    } else if (t == "text") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(p.at("s").is_string());
      if (p.contains("font")) CHECK(kFonts.contains(p.at("font").get<std::string>()));
      if (p.contains("size")) CHECK(kSizes.contains(p.at("size").get<double>()));
    } else {
      FAIL("unexpected primitive type: " + t);
    }
  }

  if (icon.contains("ports")) {
    for (const auto& port : icon.at("ports")) {
      CHECK_FALSE(port.at("id").get<std::string>().empty());
      CHECK(doc.at("connectors").contains(port.at("class").get<std::string>()));
      CHECK(kSides.contains(port.at("side").get<std::string>()));
      CHECK(on_grid(port.at("at")));
      if (port.contains("variant")) CHECK(kVariants.contains(port.at("variant").get<std::string>()));
    }
  }

  for (const auto& [name, c] : doc.at("connectors").items()) {
    CHECK_FALSE(name.empty());
    CHECK(kKinds.contains(c.at("kind").get<std::string>()));
    CHECK(kHandles.contains(c.at("handle").get<std::string>()));
    CHECK(kConnSizes.contains(c.at("size").get<int>()));
    const double wt = c.at("weight").get<double>();
    CHECK((std::abs(wt - 1.2) < 1e-9 || std::abs(wt - 1.8) < 1e-9 || std::abs(wt - 2.0) < 1e-9));
    if (c.contains("alt")) CHECK(kVariants.contains(c.at("alt").get<std::string>()));
    if (c.contains("dash")) CHECK((c.at("dash") == "solid" || c.at("dash") == "dashed"));
  }
}

json read_golden(const std::string& stem) {
  const fs::path p = fs::path(PAPERBOAT_TEST_DATA) / "modelica" / (stem + ".icon.json");
  std::ifstream in(p);
  REQUIRE(in.good());
  json doc;
  in >> doc;
  return doc;
}

}  // namespace

TEST_CASE("checked-in MSL icon goldens obey contract §3 and §4 token tables", "[modelica]") {
  for (const std::string stem : {"Resistor", "Inductor", "Capacitor", "Ground", "Inertia"}) {
    INFO(stem);
    check_contract_tokens(read_golden(stem));
  }

  const json resistor = read_golden("Resistor");
  const auto& rports = resistor["icon"]["ports"];
  REQUIRE(rports.size() == 3);
  CHECK(rports[0] == json{{"id", "p"}, {"class", "PositivePin"}, {"side", "left"}, {"at", 50}, {"variant", "filled"}});
  CHECK(rports[1] == json{{"id", "n"}, {"class", "NegativePin"}, {"side", "right"}, {"at", 50}, {"variant", "hollow"}});
  CHECK(rports[2] == json{{"id", "heatPort"},
                          {"class", "HeatPort_a"},
                          {"side", "bottom"},
                          {"at", 50},
                          {"variant", "filled"},
                          {"if", "useHeatPort"}});
  CHECK(resistor["connectors"]["PositivePin"]["potential"][0] == json{{"id", "v"}, {"unit", "V"}});
  CHECK(resistor["connectors"]["PositivePin"]["flow"][0] == json{{"id", "i"}, {"unit", "A"}});
  CHECK(resistor["connectors"]["HeatPort_a"]["dash"] == "dashed");

  const json ground = read_golden("Ground");
  REQUIRE(ground["icon"]["ports"].size() == 1);
  CHECK(ground["icon"]["ports"][0] == json{{"id", "p"}, {"class", "Pin"}, {"side", "top"}, {"at", 50}});

  const json inertia = read_golden("Inertia");
  const auto& iports = inertia["icon"]["ports"];
  REQUIRE(iports.size() == 2);
  CHECK(iports[0] ==
        json{{"id", "flange_a"}, {"class", "Flange_a"}, {"side", "left"}, {"at", 50}, {"variant", "filled"}});
  CHECK(iports[1] ==
        json{{"id", "flange_b"}, {"class", "Flange_b"}, {"side", "right"}, {"at", 50}, {"variant", "hollow"}});
  CHECK(inertia["connectors"]["Flange_a"]["size"] == 10);
  CHECK(inertia["connectors"]["Flange_a"]["weight"] == 1.8);
  CHECK(inertia["notice"]["simplified"] == 3);

  const json inductor = read_golden("Inductor");
  CHECK(inductor["notice"]["simplified"] == 4);
}

TEST_CASE("iconTransformation quantises edge slots, snaps rotation, and spreads collisions", "[modelica]") {
  // Prefer iconTransformation over diagram transformation.
  mo::RawPort placed{.id = "p", .class_name = "Pin"};
  const auto annos = mo::parse_value(
      "{Placement(transformation(extent={{90,-10},{110,10}}), "
      "iconTransformation(origin={0,20}, extent={{-110,-10},{-90,10}}, rotation=12))}");
  REQUIRE(mo::parse_placement(annos, placed));
  CHECK(placed.has_placement);
  CHECK(placed.origin_y == 20.0);
  CHECK(placed.x1 == -110.0);

  // Rotation snaps to 90° (85° -> 90° anticlockwise turns (-100, 0) into (0, -100) -> bottom 50);
  // mirrored extent (x1 > x2) keeps its centre.
  mo::RawPort rot_port{.id = "q",
                       .class_name = "Pin",
                       .has_placement = true,
                       .x1 = -110,
                       .y1 = -10,
                       .x2 = -90,
                       .y2 = 10,
                       .rotation = 85.0};
  mo::RawPort mir_port{
      .id = "m", .class_name = "Pin", .has_placement = true, .x1 = 110, .y1 = -10, .x2 = 90, .y2 = 10, .rotation = 0.0};

  // Three ports colliding on left @ 50 spread across free 5-unit slots and record moved distances.
  mo::RawPort c1{.id = "a", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = -2, .x2 = -90, .y2 = 2};
  mo::RawPort c2{.id = "b", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = -1, .x2 = -90, .y2 = 1};
  mo::RawPort c3{.id = "c", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = 0, .x2 = -90, .y2 = 2};

  mo::ImportNotice notice;
  const auto ports = mo::quantise_ports({rot_port, mir_port, c1, c2, c3}, notice);
  REQUIRE(ports.size() == 5);
  CHECK(ports[0].side == "bottom");
  CHECK(ports[0].at == 50);
  CHECK(ports[1].side == "right");
  CHECK(ports[1].at == 50);

  std::set<int> left_slots;
  for (std::size_t i = 2; i < 5; ++i) {
    CHECK(ports[i].side == "left");
    CHECK(ports[i].at % 5 == 0);
    CHECK(ports[i].at >= 0);
    CHECK(ports[i].at <= 100);
    CHECK(left_slots.insert(ports[i].at).second);
  }
  CHECK(ports[2].at < ports[3].at);
  CHECK(ports[3].at < ports[4].at);
  CHECK(notice.moved.size() >= 2);
  for (const auto& m : notice.moved) {
    CHECK(m.distance > 0);
    CHECK(m.distance % 5 == 0);
  }
}

TEST_CASE("Icon(graphics) quantiser maps primitives, drops Bitmap/DynamicSelect, and bounds plates", "[modelica]") {
  // Wide aspect (>= 1.75:1) -> 2x1; 2x2 is never emitted even for large square extents.
  const auto wide = mo::parse_value(
      "{-175.0,-100.0,175.0,100.0,true,-,-,,{"
      "DynamicSelect(Rectangle(true,{0,0},0,{0,0,0},{255,255,255},LinePattern.Dash,FillPattern.HorizontalCylinder,0.5,"
      "BorderPattern.None,{{-100,50},{100,-50}},18.0), Rectangle(extent={{0,0},{10,10}})),"
      "Ellipse(true,{0,0},0,{160,160,160},{0,0,0},LinePattern.Solid,FillPattern.None,0.1,{{-40,40},{40,-40}},30.0,210."
      "0),"
      "Polygon(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.Solid,0.25,{{-20,10},{20,0},{-20,-10}},"
      "Smooth.None),"
      "Bitmap(extent={{-10,-10},{10,10}}, fileName=\"modelica://Pkg/img.png\"),"
      "Text(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.None,0.25,{{-100,-60},{100,-90}},\"k=%k\",0.0,{-"
      "1,-1,-1},\"\",{},TextAlignment.Center)"
      "}}");
  mo::ImportNotice notice;
  const json icon = mo::quantise_icon({wide}, {}, notice);
  CHECK(icon.value("w", 1) == 2);
  CHECK(icon.value("h", 1) == 1);
  REQUIRE(icon["g"].size() == 4);
  CHECK(icon["g"][0]["t"] == "rect");
  CHECK(icon["g"][0]["dash"] == "dash");
  CHECK(icon["g"][0]["weight"] == "wire");
  CHECK(icon["g"][0]["fill"] == "raised");
  CHECK(icon["g"][0]["corner"] == "md");
  CHECK(icon["g"][1]["t"] == "arc");
  CHECK(icon["g"][1]["stroke"] == "muted");
  CHECK(icon["g"][1]["weight"] == "thin");
  CHECK(icon["g"][2]["t"] == "poly");
  CHECK(icon["g"][2]["fill"] == "ink");
  CHECK(icon["g"][3]["t"] == "text");
  CHECK(icon["g"][3]["s"] == "k={k}");
  CHECK(icon["g"][3]["font"] == "mono");

  CHECK(std::ranges::find(notice.dropped, "DynamicSelect") != notice.dropped.end());
  CHECK(std::ranges::find(notice.dropped, "Bitmap") != notice.dropped.end());
  CHECK(notice.simplified >= 3);

  // Large square box stays 1x1, never 2x2.
  mo::ImportNotice sq_notice;
  const json sq = mo::quantise_icon({mo::parse_value("{-400.0,-400.0,400.0,400.0,true,-,-,,{}}")}, {}, sq_notice);
  CHECK_FALSE(sq.contains("w"));
  CHECK_FALSE(sq.contains("h"));
}

TEST_CASE("icon_art keeps the graphics whole: gradients, angles, text, a visible expression", "[modelica]") {
  const auto anno = mo::parse_value(
      "{-100.0,-100.0,100.0,100.0,true,-,-,,{"
      "Rectangle(true,{0,0},0,{64,64,64},{192,192,192},LinePattern.Solid,FillPattern.HorizontalCylinder,0.25,"
      "BorderPattern.None,{{-100,-10},{-50,10}},0),"
      "Line(useHeatPort,{0,0},0,{{0,-100},{0,-30}},{127,0,0},LinePattern.Dot,0.25,{Arrow.None,Arrow.Filled},3,Smooth."
      "Bezier),"
      "Ellipse(true,{0,0},0,{160,160,160},{0,0,0},LinePattern.Solid,FillPattern.None,0.1,{{-40,40},{40,-40}},30.0,210."
      "0,EllipseClosure.None),"
      "Bitmap(extent={{-10,-10},{10,10}}, fileName=\"modelica://Pkg/img.png\"),"
      "Text(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.None,0.25,{{-150,-40},{150,-80}},\"R=%R\",0.0,{-"
      "1,-1,-1},\"\",{},TextAlignment.Left)"
      "}}");
  const json art = mo::icon_art({anno});
  REQUIRE(art.size() == 1);
  CHECK(art[0]["extent"] == json({-100.0, -100.0, 100.0, 100.0}));
  const json& g = art[0]["g"];
  REQUIRE(g.size() == 4);  // the Bitmap is left out
  CHECK(g[0]["t"] == "Rectangle");
  CHECK(g[0]["fillPattern"] == "HorizontalCylinder");
  CHECK(g[0]["fillColor"] == json({192, 192, 192}));
  CHECK(g[0]["extent"] == json({-100.0, -10.0, -50.0, 10.0}));
  CHECK(g[1]["visible"] == "useHeatPort");
  CHECK(g[1]["smooth"] == "Bezier");
  CHECK(g[1]["pattern"] == "Dot");
  CHECK(g[1]["arrow"] == json({"None", "Filled"}));
  CHECK(g[2]["startAngle"] == 30.0);
  CHECK(g[2]["closure"] == "None");
  CHECK(g[3]["text"] == "R=%R");
  CHECK(g[3]["textColor"].is_null());
  CHECK(g[3]["align"] == "Left");
}

TEST_CASE("live omc importer matches MSL goldens and resolves array, if, and fallback connectors", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());

  const std::pair<const char*, const char*> msl_cases[] = {
      {"Resistor", "Modelica.Electrical.Analog.Basic.Resistor"},
      {"Inductor", "Modelica.Electrical.Analog.Basic.Inductor"},
      {"Capacitor", "Modelica.Electrical.Analog.Basic.Capacitor"},
      {"Ground", "Modelica.Electrical.Analog.Basic.Ground"},
      {"Inertia", "Modelica.Mechanics.Rotational.Components.Inertia"},
  };
  for (const auto& [stem, cls] : msl_cases) {
    INFO(cls);
    const json live = mo::import_class(omc, cls).to_json();
    CHECK(live == read_golden(stem));
  }

  // Local fixture with Pin p[n] and `if useHeatPort`, copied where omc sees files (the project).
  const fs::path bus_mo = fs::temp_directory_path() / "articula-BusNode.mo";
  fs::copy_file(fs::path(PAPERBOAT_TEST_DATA) / "modelica" / "BusNode.mo", bus_mo,
                fs::copy_options::overwrite_existing);
  const auto bus = mo::import_model(omc, bus_mo);
  check_contract_tokens(bus.to_json());
  REQUIRE(bus.icon["ports"].size() == 3);
  CHECK(bus.icon["ports"][0]["id"] == "p");
  CHECK(bus.icon["ports"][0]["array"] == "n");
  CHECK(bus.icon["ports"][2]["id"] == "heatPort");
  CHECK(bus.icon["ports"][2]["if"] == "useHeatPort");

  // Unknown user-defined connector falls back to nearest domain handle and increments simplified.
  const fs::path tmp = fs::temp_directory_path() / "paperboat-modelica-custom-conn";
  fs::remove_all(tmp);
  fs::create_directories(tmp);
  std::ofstream(tmp / "CustomThermal.mo") << R"(package CustomThermal
  connector MyHeatNode
    Real T(unit = "K");
    flow Real Q_flow(unit = "W");
  end MyHeatNode;

  partial model BaseShell
    MyHeatNode port_a annotation(Placement(iconTransformation(extent = {{-110, -10}, {-90, 10}})));
  end BaseShell;

  model Wall
    extends BaseShell;
    MyHeatNode port_b annotation(Placement(iconTransformation(extent = {{90, -10}, {110, 10}})));
  end Wall;
end CustomThermal;
)";
  const auto wall = mo::import_model(omc, tmp / "CustomThermal.mo", "CustomThermal.Wall");
  check_contract_tokens(wall.to_json());
  REQUIRE(wall.connectors.contains("MyHeatNode"));
  CHECK(wall.connectors.at("MyHeatNode").handle == "diamond");
  CHECK(wall.connectors.at("MyHeatNode").dash == "dashed");
  CHECK(wall.notice.simplified >= 1);
  REQUIRE(wall.icon["ports"].size() == 2);
  CHECK(wall.icon["ports"][0]["id"] == "port_a");
  CHECK(wall.icon["ports"][1]["id"] == "port_b");
  fs::remove_all(tmp);
}

// --- articula/0 ops (#160 Wave 3) ---

namespace {

json op(mo::Omc& omc, json request, const mo::Session& session = {}) {
  return json::parse(mo::handle(omc, request.dump(), session));
}

#ifndef _WIN32
// One control request to the paperboatd on `sock` (control.md), its answer; null when nobody answers.
static json control(const fs::path& sock, const std::string& op) {
  const int s = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un a{};
  a.sun_family = AF_UNIX;
  std::snprintf(a.sun_path, sizeof a.sun_path, "%s", sock.c_str());
  std::string line;
  const std::string m = "{\"id\": 1, \"op\": \"" + op + "\"}\n";
  if (::connect(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0 &&
      ::write(s, m.data(), m.size()) == static_cast<ssize_t>(m.size())) {
    char c;
    pollfd p{s, POLLIN, 0};
    while (::poll(&p, 1, 10000) > 0 && ::read(s, &c, 1) == 1 && c != '\n') line += c;
  }
  ::close(s);
  return json::parse(line, nullptr, false);
}

// The pid of the paperboatd on `sock`, or 0.
static pid_t daemon_pid(const fs::path& sock) {
  const json hello = control(sock, "hello");
  return hello.is_object() && hello.contains("result") ? hello["result"].value("pid", 0) : 0;
}

// Stops the paperboatd on `sock`, if one answers, and waits until it has exited (its runtimes stopped first).
static void stop_daemon(const fs::path& sock) {
  const pid_t pid = daemon_pid(sock);
  if (pid <= 0) return;
  control(sock, "shutdown");
  // started by this process (omc.cpp forks it), it stays a zombie until reaped: waitpid, harmless on another's
  for (int i = 0; i < 600 && (::waitpid(pid, nullptr, WNOHANG), ::kill(pid, 0) == 0); ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
}

// The paperboat on PATH (the sandbox's), for what a Store's fake doesn't answer itself; "" without one.
static std::string real_paperboat() {
  static const std::string bin = [] {
    std::string out;
    if (FILE* p = popen("command -v paperboat 2>/dev/null", "r")) {
      char line[1024];
      while (std::fgets(line, sizeof line, p)) out += line;
      pclose(p);
    }
    while (!out.empty() && (out.back() == '\n' || out.back() == '\r')) out.pop_back();
    return out;
  }();
  return bin;
}

// Paperboat's QA of P8 (B4): a first model with no Modelica Standard Library made Articula 0.3.0 add Modelica 4.1.0 as a
// loose add-on, and the index's modelica-standard-library (4.0.0) was then refused. It installs the index's package
// now, so it is the one the index pins; a Paperboat whose indexes have none adds the library itself, as before.
TEST_CASE("a first model with no MSL installs the index's modelica-standard-library, not a loose Modelica (QA P8 B4)") {
  const fs::path dir = fs::temp_directory_path() / ("articula-msl-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path bin = dir / "paperboat", calls = dir / "calls", mode = dir / "mode";
  std::ofstream(bin) << "#!/bin/sh\necho \"$*\" >> '" << calls.string() << "'\n"
                     << "m=$(cat '" << mode.string() << "')\n"
                     << "if [ \"$1 $2 $3\" = \"package install modelica-standard-library\" ]; then\n"
                     << "  [ \"$m\" = ok ] && echo 'installed modelica-standard-library 4.0.0' && exit 0\n"
                     << "  [ \"$m\" = none ] && echo 'paperboat: no package modelica-standard-library in the indexes · "
                        "paperboat package search, paperboat index list' >&2 && exit 2\n"
                     << "  echo 'paperboat: could not fetch: Could not resolve host: github.com' >&2; exit 1\n"
                     << "fi\nexit 0\n";
  fs::permissions(bin, fs::perms::owner_all);
  const SetEnv paperboat("PAPERBOAT_BIN", bin.string());
  const auto run = [&](const std::string& m) {
    std::ofstream(mode) << m;
    fs::remove(calls);
    const auto r = mo::install_msl();
    std::vector<std::string> said;
    std::ifstream in(calls);
    for (std::string l; std::getline(in, l);) said.push_back(l);
    return std::pair{r.first, said};
  };

  // the index's package: one install, nothing loose
  auto [code, said] = run("ok");
  CHECK(code == 0);
  CHECK(said == std::vector<std::string>{"package install modelica-standard-library"});

  // indexes that don't have it (a Paperboat before 0.5.0's index): the library itself, as before
  std::tie(code, said) = run("none");
  CHECK(code == 0);
  CHECK(said == std::vector<std::string>{"package install modelica-standard-library",
                                         "package add omc Modelica@4.1.0+maint.om"});

  // any other failure (offline) is said, and nothing loose goes in to be in the package's way later
  std::tie(code, said) = run("offline");
  CHECK(code == 1);
  CHECK(said == std::vector<std::string>{"package install modelica-standard-library"});
  fs::remove_all(dir);
}

// Paperboat's QA of P8 (B4), the owner's mockup (articula-msl-offer-p8-b4e1): Articula's first run offers the index's
// Modelica Standard Library. With none: Install (paperboat package install modelica-standard-library). With a Modelica of
// yours in its way (Articula 0.3.0 added 4.1.0 loose): Replace (… --replace, paperboat#453). What it adds is the install's
// dry run. Not now and Keep mine are kept and never asked again; with the package installed, nothing is asked.
TEST_CASE("the first run offers the index's Modelica Standard Library: install, or replace yours (QA P8 B4)",
          "[articula]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-msl-offer-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir / "home");
  const fs::path bin = dir / "paperboat", calls = dir / "calls", mode = dir / "mode";
  const auto plan = [](const std::string& state) {
    return nlohmann::json{{"dry_run", true},
                          {"ok", true},
                          {"package",
                           {{"name", "modelica-standard-library"},
                            {"version", "4.0.0"},
                            {"addons",
                             {{{"kind", "modelica-library"},
                               {"name", "Modelica"},
                               {"source", {{"type", "registry"}, {"version", "4.0.0+maint.om"}}}},
                              {{"kind", "example"}, {"name", "msl/01"}, {"source", {{"type", "path"}}}}}}}},
                          {"addons",
                           {{{"kind", "modelica-library"},
                             {"name", "Modelica"},
                             {"state", state},
                             {"handler", {{"by", "runtime omc"}, {"label", "Modelica library"}}}},
                            {{"kind", "example"}, {"name", "msl/01"}, {"state", "install"}, {"handler", nullptr}}}},
                          {"dependencies", nlohmann::json::array()},
                          {"problems", nlohmann::json::array()}}
        .dump(2);
  };
  std::ofstream(dir / "install.json") << plan("install");
  std::ofstream(dir / "replace.json") << plan("replace");
  std::ofstream(bin) << "#!/bin/sh\necho \"$*\" >> '" << calls.string() << "'\n"
                     << "m=$(cat '" << mode.string() << "')\n"
                     << "case \"$*\" in\n"
                     << "  'package list --json') [ \"$m\" = installed ] && echo '[{\"name\": "
                        "\"modelica-standard-library\", \"version\": \"4.0.0\"}]' || echo '[]';;\n"
                     << "  'package list omc --json') [ \"$m\" = replace ] && echo '{\"packages\": [{\"name\": "
                        "\"Modelica\", \"version\": \"4.1.0+maint.om\"}]}' || echo '{\"packages\": []}';;\n"
                     << "  'package install modelica-standard-library --replace --dry-run --json')\n"
                     << "    [ \"$m\" = none ] && echo 'paperboat: no package modelica-standard-library in the "
                        "indexes' >&2 && exit 2\n"
                     << "    echo 'paperboat: fetching the index' >&2; cat '" << dir.string() << "/'\"$m\".json;;\n"
                     << "esac\nexit 0\n";
  fs::permissions(bin, fs::perms::owner_all);
  const SetEnv paperboat("PAPERBOAT_BIN", bin.string());
  const SetEnv home("PAPERBOAT_HOME", (dir / "home").string());
  const auto said = [&] {
    std::vector<std::string> out;
    std::ifstream in(calls);
    for (std::string l; std::getline(in, l);) out.push_back(l);
    fs::remove(calls);
    return out;
  };
  mo::Omc omc;  // never started: none of these asks omc
  const auto offer = [&](const std::string& m) {
    std::ofstream(mode) << m;
    const json r = op(omc, {{"op", "packages"}, {"action", "msl-offer"}});
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const json adds = json::parse(R"([{"what": "Modelica library", "name": "Modelica 4.0.0+maint.om"}])");

  // none: Install, with what the package adds (its examples not listed)
  json o = offer("install");
  CHECK(o["offer"] == "install");
  CHECK(o["package"] == "modelica-standard-library");
  CHECK(o["version"] == "4.0.0");
  CHECK(o["adds"] == adds);
  CHECK(o["yours"] == "");
  CHECK(said() == std::vector<std::string>{"package list --json",
                                           "package install modelica-standard-library --replace --dry-run --json"});

  // a Modelica of yours in its way: Replace, naming yours
  o = offer("replace");
  CHECK(o["offer"] == "replace");
  CHECK(o["yours"] == "4.1.0+maint.om");
  CHECK(o["adds"] == adds);
  said();

  // the package installed, or indexes without it (an older paperboat): nothing to offer
  CHECK(offer("installed")["offer"] == "");
  CHECK(said() == std::vector<std::string>{"package list --json"});
  CHECK(offer("none")["offer"] == "");
  said();

  // Replace is the install every install is (package_install, in the background), with --replace
  const json started = op(
      omc,
      {{"op", "package_install"}, {"package", "modelica-standard-library"}, {"version", "4.0.0"}, {"replace", true}});
  REQUIRE(started["ok"] == true);
  for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
    if (op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"].value("state", "") !=
        "working")
      break;
  CHECK(said() == std::vector<std::string>{"package install modelica-standard-library@4.0.0 --replace"});

  // Not now and Keep mine are kept in Paperboat's home: never asked again, paperboat not even run; and a first model
  // doesn't install the library behind your back
  CHECK_FALSE(mo::msl_declined());
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "not-now"}})["ok"] == true);
  CHECK(mo::msl_declined());
  CHECK(fs::exists(dir / "home" / "articula" / "msl-offer.txt"));
  CHECK(offer("install")["offer"] == "");
  CHECK(said().empty());
  fs::remove(dir / "home" / "articula" / "msl-offer.txt");
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "keep-mine"}})["ok"] == true);
  CHECK(offer("replace")["offer"] == "");
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "install"}})["ok"] ==
        false);  // only a no is an answer
  fs::remove_all(dir);
}

// A Paperboat home of the test's own ($PAPERBOAT_HOME), and a paperboat ($PAPERBOAT_BIN) that knows one
// hub, tank-lab, as `paperboat hub list --json` lists it. The workspace starts empty again. Its own paperboatd socket
// ($PAPERBOAT_RUNTIME_DIR) too, its daemon stopped after: one a Store test starts (omc) has this home in its environment,
// so on the shared socket it would serve every later test, and the next run, from a deleted folder.
struct Store {
  // its own folder per test process: ctest -j runs the cases that use one side by side
  fs::path base = fs::temp_directory_path() / ("articula-store-test-" + std::to_string(getpid()));
  fs::path home = base / "home";
  fs::path socket = home.parent_path() / "run" / "control.sock";
  fs::path hub = base / "hubs" / "tank-lab";
  // a paperboat-examples checkout: an Articula example, and a Malachite one that is a hub
  fs::path example = base / "paperboat-examples" / "modelica" / "01-decay";
  fs::path example_hub = base / "paperboat-examples" / "hubs" / "lab";
  std::optional<SetEnv> runtime_dir, paperboat_home;
  Store() {
    fs::remove_all(home.parent_path());
    fs::create_directories(hub);
    const fs::path bin = home.parent_path() / "paperboat";
    fs::create_directories(example);
    fs::create_directories(example_hub);
    std::ofstream(bin)
        << "#!/bin/sh\n[ \"$*\" != \"example list --json\" ] && [ \"$1\" = example ] && printf '%s\\n' \"$@\" > "
        << (home.parent_path() / "example-args").string() << "\n"
        << "[ \"$1 $2\" = \"hub list\" ] && echo '[{\"id\": \"h1\", \"name\": \"tank-lab\", \"path\": \""
        << hub.string()
        << "\", \"place\": \"local\", \"shown\": \"~/hubs/tank-lab\"}, {\"id\": \"hx\", \"name\": \"lab\", \"path\": \""
        << example_hub.string()
        << "\", \"place\": \"local\", \"shown\": \"lab\"}]'\n"
        // every app's examples, where they are: the read-only folders (paperboat#75)
        << "[ \"$*\" = \"example list --json\" ] && echo '[{\"id\": \"modelica/01-decay\", \"app\": \"articula\", "
           "\"name\": \"01 Decay\", \"path\": \""
        << example.string() << "\"}, {\"id\": \"hubs/lab\", \"app\": \"malachite\", \"name\": \"Lab\", \"path\": \""
        << example_hub.string() << "\"}]'\n"
        << "[ \"$1 $2 $3\" = \"app open simplicial\" ] && echo '{\"app\": \"simplicial\", \"url\": "
           "\"http://127.0.0.1:30471/\"}'\n"
        // the hub's other apps (paperboat-ui#129): the apps, what runs, and Malachite's page on a workspace
        << "[ \"$*\" = \"app list --json\" ] && echo '[{\"name\": \"malachite\", \"label\": \"Malachite\", \"opens\": "
           "[\"md\"], \"installed\": {}}]'\n"
        << "[ \"$*\" = \"session list --json\" ] && echo '[{\"id\": \"malachite-1\", \"app\": \"malachite\", \"url\": "
           "\"http://127.0.0.1:30474/\", \"project\": \"/w\"}]'\n"
        << "[ \"$1 $2 $3 $5 $6\" = \"app open malachite --no-open --json\" ] && echo \"$4\" > "
        << (home.parent_path() / "app-open-root").string() << " && echo '{\"url\": \"http://127.0.0.1:30474\"}'\n"
        << "[ \"$*\" = \"example list --app articula --json\" ] && echo '[{\"id\": \"modelica/01-decay\", \"app\": "
           "\"articula\", "
        << "\"kind\": \"modelica\", \"name\": \"01 Decay\", \"description\": \"exponential decay\", \"path\": "
           "\"/ex/modelica/01-decay\"}]'\n"
        << "[ \"$*\" = \"example open modelica/01-decay --json\" ] && echo '{\"id\": \"modelica/01-decay\", \"path\": "
           "\"/home/modelica/01-decay\", \"session\": \"s1\"}'\n"
        << "[ \"$*\" = \"example open modelica/99-none --json\" ] && echo '{\"error\": \"no example "
           "modelica/99-none\"}' && exit 2\n"
        // paperboat#296, once index-on is there: a paperboat with --index, and a package you don't have
        << "[ -e \"$(dirname \"$0\")/index-on\" ] && [ \"$*\" = \"example list --app articula --index --json\" ] && "
           "echo '[{\"id\": \"msl/lotka\", \"app\": \"articula\", "
        << "\"name\": \"Lotka\", \"source\": \"index\", \"package\": \"msl\", \"version\": \"4.0.0\", \"index\": "
           "\"paperboatlab\", \"path\": null}]' && exit 0\n"
        << "[ \"$*\" = \"example open msl/lotka --json\" ] && echo '{\"error\": \"msl/lotka is in msl, which you do "
           "not have\", \"install\": "
        << "{\"package\": \"msl\", \"version\": \"4.0.0\", \"command\": \"paperboat package install msl\"}}' && exit "
           "2\n"
        << "[ \"$*\" = \"package install msl --dry-run --json\" ] && echo '{\"dry_run\": true, \"ok\": true, "
           "\"package\": \"msl\", \"addons\": [{\"kind\": \"modelica-library\", \"name\": \"Modelica\", \"state\": "
           "\"install\"}]}' && exit 0\n"
        << "[ \"$1 $2 $4 $6\" = \"example open --to --json\" ] && printf '{\"id\": \"%s\", \"path\": "
           "\"/ex/modelica/01-decay\"}\\n' \"$3\"\n"
        << "[ \"$1 $2 $4 $6 $7\" = \"example copy --to --open --json\" ] && { [ -e \"$5/01-decay\" ] && echo "
           "\"{\\\"error\\\": \\\"$5/01-decay is there already; copy it to another folder\\\"}\" && exit 2; "
        << "mkdir \"$5/01-decay\" && printf '{\"id\": \"%s\", \"path\": \"%s/01-decay\", \"cache\": false}\\n' \"$3\" "
           "\"$5\"; }\n"
        // settings: the file as it is (the real one reads it with its checks)
        << "[ \"$*\" = \"settings --json\" ] && { cat \"$PAPERBOAT_HOME/settings.json\" 2>/dev/null || echo '{}'; exit "
           "0; }\n"
        // settings set: the patch from stdin written down, the next file put in place (the real one merges it under a lock)
        << "[ \"$1 $2\" = \"settings set\" ] && { stat -L -c %a /proc/self/fd/0 > "
        << (home.parent_path() / "settings-mode").string() << "; cat > "
        << (home.parent_path() / "settings-patch").string() << "; echo \"$*\" > "
        << (home.parent_path() / "settings-args").string() << "; grep -q refuse "
        << (home.parent_path() / "settings-patch").string()
        << " && echo '{\"error\": \"refused\"}' && exit 2; grep -q hang "
        << (home.parent_path() / "settings-patch").string() << " && exec sleep 60; cp "
        << (home.parent_path() / "settings-next").string()
        << " \"$PAPERBOAT_HOME/settings.json\"; echo '{}'; exit 0; }\n"
        // the add-ons, with their owners (articula#239): $FAKE_ADDONS is `addon list modelica-library --json`
        << "[ -n \"$FAKE_ADDONS\" ] && [ \"$*\" = \"addon list modelica-library --json\" ] && { cat \"$FAKE_ADDONS\"; "
           "exit 0; }\n"
        // the libraries (the owner, 2026-12-06: the user's, in every workspace): with $FAKE_PACKAGES, `package list omc`
        // is that file and a `package add` is written down (a name starting Bad can't go in); else the real paperboat's
        << "if [ -n \"$FAKE_PACKAGES\" ] && [ \"$1\" = package ]; then echo \"$*\" >> "
        << (home.parent_path() / "package-args").string() << "; "
        << "[ \"$2 $3\" = \"list omc\" ] && { cat \"$FAKE_PACKAGES\"; exit 0; }; "
        << "case $4 in Bad*) echo \"$4 can't go in: Unsatisfiable\" >&2; exit 1;; esac; exit 0; fi\n"
        << (real_paperboat().empty() ? "" : "[ \"$1\" = package ] && exec '" + real_paperboat() + "' \"$@\"\n")
        << "[ \"$1\" = launcher ] && echo \"$*\" > " << (home.parent_path() / "launcher-args").string() << "\n";
    fs::permissions(bin, fs::perms::owner_all);
    fs::create_directories(socket.parent_path());
    runtime_dir.emplace("PAPERBOAT_RUNTIME_DIR", socket.parent_path().string());
    paperboat_home.emplace("PAPERBOAT_HOME", home.string());
    setenv("PAPERBOAT_BIN", bin.c_str(), 1);
    mo::Omc omc;
    mo::handle(omc, R"({"op": "close_workspace"})");
  }
  ~Store() {
    stop_daemon(socket);  // its runtimes end with it
    unsetenv("PAPERBOAT_BIN");
    fs::remove_all(home.parent_path());
  }
};
#endif

#ifndef _WIN32
// A paperboatd started in a Store test is the Store's: on its own socket, with its home, and gone after it; the
// sandbox's socket and environment are as they were (a daemon left on them failed later tests and the next run).
TEST_CASE("a Store's paperboatd is its own and stops with it", "[omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const std::string outer_dir = std::getenv("PAPERBOAT_RUNTIME_DIR") ? std::getenv("PAPERBOAT_RUNTIME_DIR") : "";
  const std::string outer_home = std::getenv("PAPERBOAT_HOME") ? std::getenv("PAPERBOAT_HOME") : "";
  pid_t daemon = 0;
  {
    const Store store;
    CHECK(fs::path(std::getenv("PAPERBOAT_RUNTIME_DIR")) == store.socket.parent_path());
    mo::Omc omc(in_tmp());
    CHECK(!omc.call("getVersion()").empty());  // starts paperboatd, here on the Store's socket
    daemon = daemon_pid(store.socket);         // from its hello (control.md)
    REQUIRE(daemon > 0);
  }
  CHECK(::kill(daemon, 0) != 0);  // gone with the Store, not serving the next test from its deleted home
  CHECK((std::getenv("PAPERBOAT_RUNTIME_DIR") ? std::getenv("PAPERBOAT_RUNTIME_DIR") : "") == outer_dir);
  CHECK((std::getenv("PAPERBOAT_HOME") ? std::getenv("PAPERBOAT_HOME") : "") == outer_home);
}
#endif

}  // namespace

TEST_CASE("set_icon writes tokens as fixed Modelica values and refuses what it can't", "[articula]") {
  const json icon = {
      {"w", 2},
      {"g",
       {{{"t", "rect"}, {"x", 15}, {"y", 35}, {"w", 70}, {"h", 30}, {"fill", "raised"}, {"corner", "md"}},
        {{"t", "line"}, {"p", {{5, 50}, {15, 50}}}, {"weight", "wire"}, {"dash", "axis"}},
        {{"t", "text"}, {"x", 50}, {"y", 50}, {"s", "R={R}"}, {"font", "mono"}, {"stroke", "muted"}}}}};
  const std::string text = mo::icon_annotation(icon);
  CHECK_THAT(text, Catch::Matchers::StartsWith("Icon(coordinateSystem(extent={{-200, -100}, {200, 100}})"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("fillPattern=FillPattern.Solid"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("pattern=LinePattern.Dash"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("textString=\"R=%R\""));
  // y runs down in an icon and up in Modelica: y=50 is the middle, y=0 the top.
  CHECK_THAT(mo::icon_annotation({{"g", {{{"t", "line"}, {"p", {{0, 0}, {100, 100}}}}}}}),
             Catch::Matchers::ContainsSubstring("points={{-100, 100}, {100, -100}}"));

  CHECK_THROWS_AS(mo::icon_annotation({{"g", {{{"t", "bezier"}}}}}), mo::OmcError);
  CHECK_THROWS_AS(mo::icon_annotation({{"g", {{{"t", "line"}, {"p", {{0, 0}, {5, 5}}}, {"stroke", "pink"}}}}}),
                  mo::OmcError);
  CHECK_THROWS_AS(mo::icon_annotation({{"w", 2}, {"h", 2}, {"g", json::array()}}), mo::OmcError);

  mo::Omc omc;  // never started: both refuse before calling it
  CHECK(op(omc, {{"id", 1},
                 {"op", "set_icon"},
                 {"model", "Modelica.Electrical.Analog.Basic.Resistor"},
                 {"icon", icon}})["ok"] == false);
  CHECK(op(omc, {{"id", 2}, {"op", "save"}, {"model", "Modelica"}})["error"].get<std::string>().find("may edit") !=
        std::string::npos);
  CHECK(op(omc, {{"id", 3}, {"op", "simulate"}, {"model", "M"}, {"stop", -1}})["ok"] == false);
}

// A model's uses() (paperboat#259, articula#204): each library with the version it asks for, and the version loaded
// when this session has it (omc's own Modelica); one it hasn't has no `have`, and the model opens either way.
TEST_CASE("uses: a model's libraries, each with its version and what is loaded", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const fs::path file = fs::temp_directory_path() / "articula-uses" / "UsesTwo.mo";
  fs::create_directories(file.parent_path());
  std::ofstream(file)
      << "model UsesTwo\n  Real x(start = 1);\nequation\n  der(x) = -x;\n"
      << "  annotation(uses(Modelica(version=\"4.0.0\"), NoSuchLibraryP7(version=\"10.0.0\")));\nend UsesTwo;\n";
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json uses = op(omc, {{"id", 2}, {"op", "uses"}, {"model", "UsesTwo"}});
  INFO(uses.dump());
  REQUIRE(uses["ok"] == true);
  const json r = uses["result"];
  REQUIRE(r.size() == 2);
  CHECK(r[0]["name"] == "Modelica");
  CHECK(r[0]["version"] == "4.0.0");
  // the MSL, when this session has it (an open loads it when there is one): the version loaded
  if (const std::string msl = mo::parse_value(omc.call("getVersion(Modelica)")).atom; !msl.empty())
    CHECK(r[0]["have"] == msl);
  else CHECK_FALSE(r[0].contains("have"));
  CHECK(r[1] == json{{"name", "NoSuchLibraryP7"}, {"version", "10.0.0"}});
  CHECK(op(omc, {{"id", 3}, {"op", "uses"}, {"model", "UsesTwo); system(\"x\""}})["ok"] == false);  // a name only
  fs::remove_all(file.parent_path());
}

TEST_CASE("set_icon round-trips the Wave 2 icon goldens through omc", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  for (const char* stem : {"Resistor", "Inductor", "Capacitor", "Ground", "Inertia"}) {
    INFO(stem);
    const json golden = read_golden(stem)["icon"];
    const std::string model = std::string("RT") + stem;
    const fs::path file = fs::temp_directory_path() / (model + ".mo");
    std::ofstream(file) << "model " << model << "\nend " << model << ";\n";
    CHECK(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
    const json reply = op(omc, {{"id", 2}, {"op", "set_icon"}, {"model", model}, {"icon", golden}});
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    const json back = mo::import_class(omc, model).icon;
    CHECK(back["g"] == golden["g"]);
    CHECK(back.value("w", 1) == golden.value("w", 1));
    CHECK(back.value("h", 1) == golden.value("h", 1));
    CHECK(op(omc, {{"id", 3}, {"op", "save"}, {"model", model}})["ok"] == true);
    CHECK_THAT(read_text(file), Catch::Matchers::ContainsSubstring("Icon("));
    // Save as writes the new file (omc's save() only writes the class's own)
    const fs::path copy = file.parent_path() / "articula-save-as" / (model + ".mo");
    CHECK(op(omc, {{"id", 4}, {"op", "save"}, {"model", model}, {"file", copy.string()}})["ok"] == true);
    CHECK_THAT(read_text(copy), Catch::Matchers::ContainsSubstring("Icon("));
    fs::remove_all(copy.parent_path());
    fs::remove(file);
  }
}

#ifndef _WIN32
// The initial problem solved in start() (F2, #182) gives the state omc's own initialisation does: der(x) = 0 with
// y fixed, through a nonlinear torn set (z + w^3 = x, w − z = sin(y)). x is the one root of 1 − 2x − z(x) = 0 (z
// increases with x); the station's output o = z at t = 0 matches it and omc's simulate.
TEST_CASE("a station starts where its initial equations put it (#182)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-init-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Init.mo";
  std::ofstream(file) << R"(model Init
  parameter Real k = 2;
  Real x(start = 0.5);
  Real y(start = 1, fixed = true);
  Real z(start = 1);
  Real w(start = 0.3);
  Modelica.Blocks.Interfaces.RealOutput o;
initial equation
  der(x) = 0;
equation
  der(x) = 1 - k * x - z;
  der(y) = -y + z;
  z + w ^ 3 = x;
  w - z = sin(y);
  o = z;
end Init;
)";
  std::ofstream(dir / "init.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "init-1", "type": "init", "pos": [0, 0], "params": {}},
    {"id": "graph-o", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["init-1", "o"], "to": ["graph-o", "in"]}]},
  "run": {"duration": 0.1, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = file, .model = "Init", .out = dir / "init", .path = "ode"});
  REQUIRE(r.path == "ode");
  const auto o = run_station(dir / "init", "init", dir / "init.psf", "graph-o");
  REQUIRE(o.contains(0.0));
  const auto bisect = [](const auto& f, double lo, double hi) {  // f(lo) > 0 > f(hi)
    for (int i = 0; i < 200; ++i) (f(0.5 * (lo + hi)) > 0 ? lo : hi) = 0.5 * (lo + hi);
    return 0.5 * (lo + hi);
  };
  const auto z_of = [&](double x) {
    return bisect(
        [&](double z) {
          const double w = z + std::sin(1.0);
          return x - z - w * w * w;
        },
        -20, 20);
  };
  const double x0 = bisect([&](double x) { return 1 - 2 * x - z_of(x); }, -20, 20);
  INFO("x(0) = " << x0 << ", z(0) = " << z_of(x0) << ", the station's o(0) = " << o.at(0.0));
  CHECK(std::abs(o.at(0.0) - z_of(x0)) < 1e-9);
  // omc's own initialisation
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const json sim = op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Init"}, {"stop", 0.1}, {"vars", {"o"}}}, session);
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  CHECK(std::abs(sim["result"]["series"]["o"].front().get<double>() - o.at(0.0)) < 1e-6);
  fs::remove_all(dir);
}
#endif

// The station ABI (simplicial#256, W2) reads a Model's g, feedthrough, states and a linear one's matrices from
// the SDK's overrides: the generated class gives them, and never packs a module built from older sources.
TEST_CASE("the generated Model gives g, its feedthrough, its states and a linear station's matrices",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-model-overrides-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Leak.mo") << R"(model Leak
  parameter Real k = 2;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y(unit = "m");
  Modelica.Blocks.Interfaces.RealOutput z;
  Real h(start = 1, fixed = true, unit = "m");
  Real q(start = 0, fixed = true, unit = "m3");
equation
  der(h) = u - k * h;
  der(q) = k * h;
  y = h;
  z = 3 * u + h;
end Leak;
)";
  std::ofstream(dir / "Still.mo") << R"(model Still
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real h(start = 1, fixed = true);
equation
  der(h) = u - h;
  y = 2 * h;
end Still;
)";
  // A linear station's class, as transfer_export writes it: x the states, its matrices given beside it.
  std::ofstream(dir / "TwoLinear.mo") << R"(model TwoLinear
  parameter Real A[2, 2] = [-1, 2; 0, -3];
  parameter Real B[2, 1] = [0; 4];
  parameter Real C[1, 2] = [5, 0];
  parameter Real D[1, 1] = [6];
  Real x[2](each start = 0, each fixed = true);
  Modelica.Blocks.Interfaces.RealInput f;
  Modelica.Blocks.Interfaces.RealOutput s;
equation
  der(x) = A * x + B * {f};
  {s} = C * x + D * {f};
end TwoLinear;
)";
  fs::create_directories(dir / "leak-cpp" / "build-wasm");
  std::ofstream(dir / "leak-cpp" / "build-wasm" / "station.wasm") << "a module built from older sources";
  mo::Omc omc(in_tmp());
  const auto r =
      mo::generate(omc, {.source = dir / "Leak.mo", .model = "Leak", .out = dir / "leak-cpp", .path = "ode"});
  REQUIRE(r.path == "ode");
  CHECK_FALSE(fs::exists(dir / "leak-cpp" / "build-wasm"));  // pack would take it as this station's module
  const std::string leak = read_text(dir / "leak-cpp" / "domain" / "leak.cpp");
  INFO(leak);
  CHECK(leak.find("Values outputs(double t, const State& x, const Values& in) const override") != std::string::npos);
  CHECK(leak.find("bool feedthrough() const override { return true; }") != std::string::npos);  // z reads u
  // the states in x()'s order (omc's), each with its name and unit
  CHECK(leak.find(R"({.id = "h", .unit = "m"})") != std::string::npos);
  CHECK(leak.find(R"({.id = "q", .unit = "m3"})") != std::string::npos);
  CHECK(leak.find("linear()") == std::string::npos);
  CHECK(leak.find("mutable") == std::string::npos);  // no time or inputs cached for read()

  mo::generate(omc, {.source = dir / "Still.mo", .model = "Still", .out = dir / "still-cpp", .path = "ode"});
  CHECK(read_text(dir / "still-cpp" / "domain" / "still.cpp")
            .find("bool feedthrough() const override { return false; }") != std::string::npos);

  const auto lin = mo::generate(omc, {.source = dir / "TwoLinear.mo",
                                      .model = "TwoLinear",
                                      .out = dir / "two-cpp",
                                      .path = "ode",
                                      .linear = mo::LinearSpec{.states = {"tank.h", "tank.q"},
                                                               .inputs = {"f"},
                                                               .outputs = {"s"},
                                                               .A = {{-1, 2}, {0, -3}},
                                                               .B = {{0}, {4}},
                                                               .C = {{5, 0}},
                                                               .D = {{6}}}});
  REQUIRE(lin.path == "ode");
  const std::string two = read_text(dir / "two-cpp" / "domain" / "two_linear.cpp");
  INFO(two);
  CHECK(two.find("std::optional<paperboat::toolkit::LinearModel> linear() const override") != std::string::npos);
  CHECK(two.find(R"(.inputs = {"f"}, .outputs = {"s"}, .states = 2)") != std::string::npos);
  // the matrices over the states in x()'s order: as given, or swapped when omc orders x[2] first
  // from the props, so a changed A[1,1] changes linear() as it changes f and g
  if (two.find(R"({.id = "tank.h", .unit = ""}, {.id = "tank.q", .unit = ""})") != std::string::npos)
    CHECK(two.find(".A = {p_.A_1_1, p_.A_1_2, p_.A_2_1, p_.A_2_2}, .B = {p_.B_1_1, p_.B_2_1}, .C = {p_.C_1_1, "
                   "p_.C_1_2}, .D = {p_.D_1_1}") != std::string::npos);
  else {
    CHECK(two.find(R"({.id = "tank.q", .unit = ""}, {.id = "tank.h", .unit = ""})") != std::string::npos);
    CHECK(two.find(".A = {p_.A_2_2, p_.A_2_1, p_.A_1_2, p_.A_1_1}, .B = {p_.B_2_1, p_.B_1_1}, .C = {p_.C_1_2, "
                   "p_.C_1_1}, .D = {p_.D_1_1}") != std::string::npos);
  }
  CHECK(two.find("bool feedthrough() const override { return p_.D_1_1 != 0.0; }") !=
        std::string::npos);  // from D, not g's text

  // an input named after a C++ keyword: its field is switch_, and g still reads it
  std::ofstream(dir / "Kw.mo") << R"(model Kw
  Modelica.Blocks.Interfaces.RealInput switch;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real h(start = 1, fixed = true);
equation
  der(h) = -h;
  y = h + 2 * switch;
end Kw;
)";
  mo::generate(omc, {.source = dir / "Kw.mo", .model = "Kw", .out = dir / "kw-cpp", .path = "ode"});
  const std::string kw = read_text(dir / "kw-cpp" / "domain" / "kw.cpp");
  INFO(kw);
  CHECK(kw.find("v.switch_") != std::string::npos);
  CHECK(kw.find("bool feedthrough() const override { return true; }") != std::string::npos);

  // a torn set whose b reads the input, and an output that reads one of its unknowns: feedthrough (#201's review)
  std::ofstream(dir / "TornIn.mo") << R"(model TornIn
  Real x(start = -2, fixed = true);
  Real a, c, e;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = 1;
  c - 2 * e = x * a;
  a + c = e;
  a + c + e = u;
  y = a;
end TornIn;
)";
  mo::generate(omc, {.source = dir / "TornIn.mo", .model = "TornIn", .out = dir / "tornin-cpp", .path = "ode"});
  const std::string tin = read_text(dir / "tornin-cpp" / "domain" / "torn_in.cpp");
  INFO(tin);
  CHECK(tin.find("solve_torn(") != std::string::npos);
  CHECK(tin.find("bool feedthrough() const override { return true; }") != std::string::npos);
  fs::remove_all(dir);
}

// The station module through `paperboat module build` (paperboat#300): a stand-in paperboat (PAPERBOAT_BIN), as the
// real one needs podman and the build image.
TEST_CASE("an export builds the station module with paperboat module build, else says why", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-module-test";
  fs::remove_all(dir);
  const fs::path bin = dir / "paperboat", station = dir / "station", log = dir / "module.log",
                 calls = dir / "calls.txt";
  fs::create_directories(station);
  // PAPERBOAT_BIN as it was, back whatever happens (a failed REQUIRE included), so later tests don't see ours
  struct Env {
    std::optional<std::string> was =
        std::getenv("PAPERBOAT_BIN") ? std::optional<std::string>(std::getenv("PAPERBOAT_BIN")) : std::nullopt;
    ~Env() { was ? setenv("PAPERBOAT_BIN", was->c_str(), 1) : unsetenv("PAPERBOAT_BIN"); }
  } const env;
  const auto paperboat = [&](const std::string& body) {
    std::ofstream(bin) << "#!/usr/bin/env bash\necho \"$*\" >> " << calls.string() << "\n" << body;
    fs::permissions(bin, fs::perms::owner_all);
  };
  setenv("PAPERBOAT_BIN", bin.c_str(), 1);

  // built: in the image, by paperboat, where pack takes it; its output streamed
  paperboat(
      "mkdir -p \"$3/build-wasm\"\necho \"building $3's module in the build image…\" >&2\nprintf wasm > "
      "\"$3/build-wasm/station.wasm\"\n"
      "echo '{\"abi\": 1}' > \"$3/build-wasm/station.wasm.json\"\necho \"$3/build-wasm/station.wasm\"\n");
  std::vector<std::string> lines;
  mo::ModuleBuild b = mo::build_station_module(station, log, [&](const std::string& l) { lines.push_back(l); });
  CHECK(b.built);
  CHECK(b.note.empty());
  CHECK(read_text(calls) == "module build " + station.string() + "\n");  // no compiler, CMake or engine sources here
  CHECK(fs::exists(station / "build-wasm" / "station.wasm"));
  CHECK(std::find(lines.begin(), lines.end(), "building " + station.string() + "'s module in the build image…") !=
        lines.end());

  // no podman or docker: the note says what paperboat said, the cause and the fix
  paperboat(
      "echo \"paperboat: a station's module is built in Paperboat's build image, which needs podman or docker, and "
      "neither is "
      "here: install podman (podman.io), then try again\" >&2\nexit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note,
             Catch::Matchers::StartsWith("no station module: a station's module is built in Paperboat's build image"));
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("install podman"));
  CHECK_FALSE(fs::exists(station / "build-wasm"));  // the earlier module isn't packed as this export's

  // PAPERBOAT_BACKENDS leaves no backend it can use: paperboat's message is followed by the daemon's own line, and
  // the note is still paperboat's, not that last line
  paperboat(
      "printf '%s\\n%s\\n' \"paperboat: a station's module is built in Paperboat's build image, which needs podman or "
      "docker, and "
      "neither is here: install podman (podman.io), then try again\" '(runtime paperboat-runtime-wasm-build: no "
      "backend can run it)' >&2\n"
      "exit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note,
             Catch::Matchers::StartsWith("no station module: a station's module is built in Paperboat's build image"));
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("install podman"));

  // a failed build leaves nothing half-built
  paperboat(
      "mkdir -p \"$3/build-wasm\"\necho half > \"$3/build-wasm/station.wasm\"\necho 'paperboat: the module "
      "didn'\"'\"'t build (exit 1)' >&2\nexit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("didn't build"));
  CHECK_FALSE(fs::exists(station / "build-wasm"));

  // no paperboat at all
  setenv("PAPERBOAT_BIN", (dir / "none").c_str(), 1);
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("paperboat can't be run"));
  fs::remove_all(dir);
}

// There is no FMU path (F6, #186): a model the equations path can't take yet can't be a station yet, on Auto as on
// Equations, and nothing is written; a folder an FMU-path export wrote (Articula 0.2, 0.3: a `native` line in its
// station.toml, its FMU under fmu/) exported again on the equations path loses both, the user's own lines kept.
TEST_CASE("a model the equations path can't take isn't a station; an old FMU-path folder exported again (#186)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-no-fmu-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Ends.mo") << R"(model Ends
  Real x(start = 1, fixed = true);
equation
  der(x) = -x;
  when x < 0.5 then
    terminate("half way");
  end when;
end Ends;
)";
  std::ofstream(dir / "Decay.mo")
      << "model Decay\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend Decay;\n";
  mo::Omc omc(in_tmp());
  for (const char* path : {"auto", "ode"})
    CHECK_THROWS_WITH(
        mo::generate(omc, {.source = dir / "Ends.mo", .model = "Ends", .out = dir / "ends", .path = path}),
        Catch::Matchers::StartsWith("can't be a station yet: it calls terminate()"));
  CHECK_FALSE(fs::exists(dir / "ends"));
  // an FMU-path export's folder, from Articula 0.3
  fs::create_directories(dir / "decay" / "fmu");
  std::ofstream(dir / "decay" / "fmu" / "Decay.fmu") << "an FMU";
  std::ofstream(dir / "decay" / "station.toml")
      << "# mine\n[station]\nnative = \"Decay takes the FMU path, which can't be packed into a .pst\"\n"
         "format = 0\nname = \"decay\"\nversion = \"0.1.0\"\nengine = \">=0.1\"\nlanguage = \"cpp\"\n"
         "run = \"build/paperboat-decay\"\nport = 51399 # my port\ndescriptor = \"descriptor.toml\"\n";
  const auto r = mo::generate(omc, {.source = dir / "Decay.mo", .model = "Decay", .out = dir / "decay"});
  CHECK(r.path == "ode");
  const std::string toml = read_text(dir / "decay" / "station.toml");
  CHECK_THAT(toml, !Catch::Matchers::ContainsSubstring("native ="));
  CHECK_THAT(toml, Catch::Matchers::ContainsSubstring("port = 51399 # my port"));
  CHECK_FALSE(fs::exists(dir / "decay" / "fmu"));
  fs::remove_all(dir);
}

TEST_CASE("icon, generate (dry, with progress) and simulate answer over handle", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Decay.mo";
  std::ofstream(file) << R"(model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
)";
  mo::Omc omc(in_tmp());
  std::vector<json> pushed;
  const mo::Session session{[&](const std::string& text) { pushed.push_back(json::parse(text)); }, file};

  const json opened = op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session);
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["model"] == "Decay");
  // the open says its steps for the splash: omc's session, (the MSL when not loaded yet,) the file
  REQUIRE(pushed.size() >= 2);
  CHECK(pushed.front()["id"] == 1);
  CHECK(pushed.front()["stage"] == "omc");
  CHECK(pushed.back()["stage"] == "file");
  pushed.clear();

  const json icon =
      op(omc, {{"id", 2}, {"op", "icon"}, {"class", "Modelica.Electrical.Analog.Basic.Resistor"}}, session);
  REQUIRE(icon["ok"] == true);
  CHECK(icon["result"]["icon"]["ports"].size() == 3);  // p, n and the conditional heatPort
  CHECK(icon["result"]["connectors"].contains("PositivePin"));
  CHECK(op(omc, {{"id", 3}, {"op", "icon"}, {"class", "Modelica.Electrical.Analog.Basic.Resistor"}}, session) ==
        json{{"id", 3}, {"ok", true}, {"result", icon["result"]}});  // the cached answer is the same
  // and kept on disk for the next launch (#97)
  if (const char* home = std::getenv("PAPERBOAT_HOME")) {
    bool kept = false;  // in its MSL's and build's file
    for (const auto& e : fs::directory_iterator(fs::path(home) / "cache" / "articula"))
      kept = kept ||
             (e.path().filename().string().starts_with("icons-4.") &&
              read_text(e.path()).find(R"("class":"Modelica.Electrical.Analog.Basic.Resistor")") != std::string::npos);
    CHECK(kept);
  }

  const json dry =
      op(omc, {{"id", 4}, {"op", "generate"}, {"source", file.string()}, {"model", "Decay"}, {"dry", true}}, session);
  INFO(dry.dump());
  REQUIRE(dry["ok"] == true);
  CHECK(dry["result"]["path"] == "ode");
  CHECK(dry["result"]["files"].contains("domain/decay.cpp"));
  CHECK_FALSE(fs::exists("decay-cpp"));
  CHECK_FALSE(fs::exists(dir / "decay-cpp"));
  REQUIRE_FALSE(pushed.empty());
  CHECK(pushed.front()["op"] == "progress");
  CHECK(pushed.front()["id"] == 4);
  CHECK(pushed.back()["stage"] == "generate");
  CHECK(pushed.back()["fraction"] == 1);

  const json sim =
      op(omc, {{"id", 5}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}}, session);
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  const auto& t = sim["result"]["t"];
  const auto& x = sim["result"]["series"]["x"];
  REQUIRE(t.size() == x.size());
  CHECK(t.size() > 100);
  CHECK(x.front().get<double>() == Catch::Approx(1.0));
  CHECK(x.back().get<double>() == Catch::Approx(std::exp(-2.0)).epsilon(0.01));  // x' = -2x
  CHECK(sim["result"]["series"].size() == 1);
  CHECK(sim["result"]["rebuilt"] == true);

  // Re-simulate (#109): the built executable again with -override, no compile; the model's k stays 2
  const json again = op(omc,
                        {{"id", 51},
                         {"op", "simulate"},
                         {"model", "Decay"},
                         {"stop", 1.0},
                         {"vars", {"x"}},
                         {"rerun", true},
                         {"overrides", {{"k", 1.0}}}},
                        session);
  INFO(again.dump());
  REQUIRE(again["ok"] == true);
  CHECK(again["result"]["rebuilt"] == false);
  CHECK(again["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-1.0)).epsilon(0.01));
  CHECK(mo::parse_value(
            op(omc, {{"id", 52}, {"op", "omc"}, {"expr", "getParameterValue(Decay, \"k\")"}}, session)["result"]
                .get<std::string>())
            .atom == "2");
  // the stop time (start, intervals, tolerance) can't be overridden at run time (#130): a rerun with another one builds again
  const json longer =
      op(omc, {{"id", 58}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 2.0}, {"vars", {"x"}}, {"rerun", true}},
         session);
  INFO(longer.dump());
  REQUIRE(longer["ok"] == true);
  CHECK(longer["result"]["rebuilt"] == true);
  CHECK(longer["result"]["t"].back().get<double>() == Catch::Approx(2.0));
  CHECK(longer["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-4.0)).epsilon(0.02));
  const json again2 =
      op(omc, {{"id", 59}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 2.0}, {"vars", {"x"}}, {"rerun", true}},
         session);
  CHECK(again2["result"]["rebuilt"] == false);  // the same setup: the build again
  CHECK(again2["result"]["t"].back().get<double>() == Catch::Approx(2.0));
  // an equation edited since the build (#109's review): not fresh, and a rerun builds again, never the old executable
  CHECK(op(omc, {{"id", 60}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == true);
  REQUIRE(omc.call(R"(loadString("model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x / 10;
end Decay;"))") == "true");
  CHECK(op(omc, {{"id", 61}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == false);
  const json edited = op(omc,
                         {{"id", 62},
                          {"op", "simulate"},
                          {"model", "Decay"},
                          {"stop", 1.0},
                          {"vars", {"x"}},
                          {"rerun", true},
                          {"overrides", {{"k", 1.0}}}},
                         session);
  INFO(edited.dump());
  REQUIRE(edited["ok"] == true);
  CHECK(edited["result"]["rebuilt"] == true);
  CHECK(edited["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-0.1)).epsilon(0.01));
  CHECK(op(omc, {{"id", 63}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == true);
  REQUIRE(omc.call(R"(loadString("model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;"))") == "true");
  CHECK(op(omc, {{"id", 64}, {"op", "build_fresh"}, {"model", "Nope"}}, session)["result"]["fresh"] == false);
  // a rebuild takes the overrides too; a bad name or value is refused before omc
  const json built = op(
      omc,
      {{"id", 53}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}, {"overrides", {{"k", 3.0}}}},
      session);
  REQUIRE(built["ok"] == true);
  CHECK(built["result"]["rebuilt"] == true);
  CHECK(built["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-3.0)).epsilon(0.02));
  CHECK(op(omc, {{"id", 54}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"overrides", {{"k;rm", 1.0}}}},
           session)["error"]
            .get<std::string>()
            .find("not a parameter name") != std::string::npos);
  CHECK(op(omc, {{"id", 55}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"overrides", {{"k", "x"}}}},
           session)["error"]
            .get<std::string>()
            .find("needs a number") != std::string::npos);

  // A run that builds but stops (#124): no raw log thrown, a failure that says when, why and where, and what it wrote
  std::ofstream(dir / "Tank.mo") << R"(model Tank
  parameter Real q = 1;
  parameter Real hmax = 0.6 "The rim";
  Real h(start = 0, fixed = true);
equation
  der(h) = q;
  assert(h < hmax, "the tank overflowed: h went past hmax");
end Tank;
)";
  REQUIRE(op(omc, {{"id", 70}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Tank.mo").string()) + ")"}},
             session)["ok"] == true);
  const json tank = op(omc, {{"id", 71}, {"op", "simulate"}, {"model", "Tank"}, {"stop", 1.0}}, session);
  INFO(tank.dump());
  REQUIRE(tank["ok"] == true);
  const json& stop = tank["result"]["failure"];
  CHECK(stop["kind"] == "assert");
  CHECK(stop["time"].get<double>() == Catch::Approx(0.6));
  CHECK(stop["text"] == "the tank overflowed: h went past hmax");
  CHECK(stop["condition"] == "h < hmax");
  CHECK(stop["line"] == 7);
  CHECK(stop["column"] == 3);
  CHECK(stop["file"].get<std::string>().ends_with("Tank.mo"));
  CHECK(stop["log"].get<std::string>().find("LOG_ASSERT") != std::string::npos);
  REQUIRE_FALSE(tank["result"]["series"]["h"].empty());  // the partial result, up to the stop
  CHECK(tank["result"]["t"].back().get<double>() == Catch::Approx(0.6).margin(0.01));
  // the same through Re-simulate: a lower rim stops it sooner; a higher one runs to the end
  const json lower = op(omc,
                        {{"id", 72},
                         {"op", "simulate"},
                         {"model", "Tank"},
                         {"stop", 1.0},
                         {"rerun", true},
                         {"overrides", {{"hmax", 0.3}}}},
                        session);
  INFO(lower.dump());
  REQUIRE(lower["ok"] == true);
  CHECK(lower["result"]["rebuilt"] == false);
  CHECK(lower["result"]["failure"]["time"].get<double>() == Catch::Approx(0.3));
  CHECK(lower["result"]["failure"]["file"] ==
        (dir / "Tank.mo").string());  // the host's path, not the container's (#126 review)
  const json higher = op(omc,
                         {{"id", 73},
                          {"op", "simulate"},
                          {"model", "Tank"},
                          {"stop", 1.0},
                          {"rerun", true},
                          {"overrides", {{"hmax", 2.0}}}},
                         session);
  REQUIRE(higher["ok"] == true);
  CHECK_FALSE(higher["result"].contains("failure"));
  CHECK(higher["result"]["t"].back().get<double>() == Catch::Approx(1.0));

  // an assert at initialization (#126 review): a parameter's check in the user's model, and one in the MSL (a Limiter's); loaded after the reruns above, as a new class makes their build stale
  std::ofstream(dir / "Checks.mo") << R"(model InitAssert
  parameter Real hmax = -1;
  Real h(start = 0, fixed = true);
equation
  der(h) = 1;
  assert(hmax > 0, "the rim must be above 0");
end InitAssert;
model Lim
  Modelica.Blocks.Nonlinear.Limiter limiter(uMax = 1, uMin = 2);
  Modelica.Blocks.Sources.Sine sine;
equation
  connect(sine.y, limiter.u);
end Lim;
)";
  REQUIRE(op(omc, {{"id", 74}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Checks.mo").string()) + ")"}},
             session)["ok"] == true);
  const json init = op(omc, {{"id", 75}, {"op", "simulate"}, {"model", "InitAssert"}, {"stop", 1.0}}, session);
  INFO(init.dump());
  REQUIRE(init["ok"] == true);
  CHECK(init["result"]["failure"]["kind"] == "init");
  CHECK(init["result"]["failure"]["text"] == "the rim must be above 0");
  CHECK(init["result"]["failure"]["condition"] == "hmax > 0.0");
  CHECK(init["result"]["failure"]["line"] == 6);
  CHECK(init["result"]["failure"]["file"].get<std::string>().ends_with("Checks.mo"));
  const json lim = op(omc, {{"id", 76}, {"op", "simulate"}, {"model", "Lim"}, {"stop", 1.0}}, session);
  INFO(lim.dump());
  REQUIRE(lim["ok"] == true);
  CHECK(lim["result"]["failure"]["kind"] == "init");
  CHECK(lim["result"]["failure"]["text"].get<std::string>().starts_with("Limiter: Limits must be consistent"));
  CHECK(lim["result"]["failure"]["file"].get<std::string>().ends_with("Blocks/Nonlinear.mo"));
  CHECK(lim["result"]["failure"]["readonly"] == true);

  // Simulation setup (#111): a csv result with the user's filter, the run's flags; a word that isn't a flag is refused
  const json setup = op(omc,
                        {{"id", 56},
                         {"op", "simulate"},
                         {"model", "Decay"},
                         {"stop", 1.0},
                         {"format", "csv"},
                         {"filter", "x"},
                         {"protected", true},
                         {"equidistant", false},
                         {"iim", "symbolic"},
                         {"lv", {"LOG_STATS"}},
                         {"flags", "-noEventEmit"}},
                        session);
  INFO(setup.dump());
  REQUIRE(setup["ok"] == true);
  CHECK(setup["result"]["names"] == json::array({"x"}));
  CHECK(setup["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-2.0)).epsilon(0.01));
  for (const auto& [bad, why] :
       std::vector<std::pair<json, std::string>>{{{{"flags", "-lv=LOG_STATS;rm"}}, "not a simulation flag"},
                                                 {{{"flags", "-r=/etc/x"}}, "the setup's own"},
                                                 {{{"lv", {"LOG_STATS,rm"}}}, "not a log stream"},
                                                 {{{"iim", "x"}}, "symbolic or none"},
                                                 {{{"format", "plt"}}, "mat or csv"}}) {
    json in = {{"id", 57}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}};
    in.update(bad);
    CHECK(op(omc, in, session)["error"].get<std::string>().find(why) != std::string::npos);
  }

  // A top-level input is driven by its stimulus (0 unless given); names stay the model's own.
  std::ofstream(dir / "Lag.mo") << R"(model Lag
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real x(start = 0, fixed = true);
equation
  der(x) = u - x;
  y = x;
end Lag;
)";
  REQUIRE(op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Lag.mo").string()) + ")"}},
             session)["ok"] == true);
  const json lag = op(omc,
                      {{"id", 7},
                       {"op", "simulate"},
                       {"model", "Lag"},
                       {"stop", 2.0},
                       {"vars", {"u", "y"}},
                       {"inputs", {{"u", {{"kind", "step"}, {"k", 3.0}, {"t0", 1.0}}}}}},
                      session);
  INFO(lag.dump());
  REQUIRE(lag["ok"] == true);
  const auto& u = lag["result"]["series"]["u"];
  REQUIRE_FALSE(u.empty());
  CHECK(u.front().get<double>() == 0.0);
  CHECK(u.back().get<double>() == Catch::Approx(3.0));
  CHECK(lag["result"]["series"]["y"].back().get<double>() == Catch::Approx(3.0 * (1 - std::exp(-1.0))).epsilon(0.01));
  CHECK(op(omc, {{"id", 8}, {"op", "omc"}, {"expr", "getClassNames()"}}, session)["result"].get<std::string>().find(
            "ArticulaSimHarness") == std::string::npos);  // the harness is gone
  CHECK(op(omc,
           {{"id", 9}, {"op", "simulate"}, {"model", "Lag"}, {"stop", 1.0}, {"inputs", {{"u", {{"kind", "noise"}}}}}},
           session)["error"]
            .get<std::string>()
            .find("constant, step, ramp or sine") != std::string::npos);

  // Generate builds what is on screen: an unsaved edit is exported and survives, the file is not reloaded.
  REQUIRE(op(omc, {{"id", 10}, {"op", "omc"}, {"expr", "setParameterValue(Decay, k, 5)"}}, session)["ok"] == true);
  const json live =
      op(omc, {{"id", 11}, {"op", "generate"}, {"source", file.string()}, {"model", "Decay"}, {"dry", true}}, session);
  INFO(live.dump());
  REQUIRE(live["ok"] == true);
  CHECK(live["result"]["files"]["modelica/Decay.mo"].get<std::string>().find("k = 5") != std::string::npos);
  CHECK(op(omc, {{"id", 12}, {"op", "omc"}, {"expr", "list(Decay)"}}, session)["result"].get<std::string>().find(
            "k = 5") != std::string::npos);

  fs::remove_all(dir);
}

TEST_CASE("the MSL icon cache keeps its classes under its key, and starts afresh under another (#97)", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-icon-cache-test";
  fs::remove_all(dir);
  const fs::path file = dir / "cache" / "icons.jsonl";
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());  // none yet: made, with its key
  mo::add_icon_cache(file, "Modelica.A", json{{"icon", {{"g", json::array()}}}});
  mo::add_icon_cache(file, "Modelica.B", json{{"icon", 2}});
  std::ofstream(file, std::ios::app) << R"({"class":"Modelica.C","ic)";  // a write cut short
  const auto kept = mo::read_icon_cache(file, "4.0.0 · a");
  CHECK(kept.size() == 2);
  CHECK(kept.at("Modelica.A") == json{{"icon", {{"g", json::array()}}}});
  const auto long_ago = fs::file_time_type::clock::now() - std::chrono::hours(24 * 40);
  fs::last_write_time(file, long_ago);
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").size() == 2);
  CHECK(fs::last_write_time(file) >
        long_ago + std::chrono::hours(24));               // read is used: pruning goes by that, not the last write
  CHECK(mo::read_icon_cache(file, "4.1.0 · a").empty());  // another MSL (or another build): afresh
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());
  std::ofstream(file, std::ios::trunc) << R"({"key":5})" << '\n'
                                       << R"({"class":"Modelica.A","icon":1})" << '\n';  // a header gone wrong
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());                                 // no cache, not a failure
  CHECK(read_text(file) == "{\"key\":\"4.0.0 · a\"}\n");                                 // and made afresh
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
  std::ofstream(dir / "Quick.mo") << "model Quick\nend Quick;\n";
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
  for (const auto& entry : nested["result"]["entries"]) {
    if (entry["name"] == "A") CHECK(entry["classKind"] == "model");
    if (entry["name"] == "Port") CHECK(entry["classKind"] == "connector");
    if (entry["name"] == "F") CHECK(entry["classKind"] == "function");
  }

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

TEST_CASE("opening a class inside a package loads the package chain", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-package-open";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg" / "Sub");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "Sub\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.mo") << "within Pkg;\npackage Sub\nend Sub;\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.order") << "B\n";
  std::ofstream(dir / "Pkg" / "Sub" / "B.mo")
      << "within Pkg.Sub;\nmodel B\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend B;\n";

  mo::Omc omc(in_tmp());
  const json opened = op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Pkg" / "Sub" / "B.mo").string()}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["model"] == "Pkg.Sub.B");

  fs::remove_all(dir);
}

TEST_CASE("check_model, messages and the flat model answer over handle", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-messages";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path good = dir / "Good.mo";
  std::ofstream(good) << R"(model Good
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Good;
)";
  const fs::path bad = dir / "Bad.mo";
  std::ofstream(bad) << R"(model Bad
  Real x;
equation
  x = "not a Real";
end Bad;
)";

  mo::Omc omc(in_tmp());
  std::vector<mo::OmcMessage> logged;
  omc.on_log([&](const mo::OmcMessage& message) { logged.push_back(message); });
  const mo::Session session{nullptr, good};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", good.string()}}, session)["ok"] == true);

  logged.clear();
  const json checked = op(omc, {{"id", 2}, {"op", "check_model"}, {"model", "Good"}});
  INFO(checked.dump());
  REQUIRE(checked["ok"] == true);
  CHECK(checked["result"]["equations"] == 1);
  CHECK(checked["result"]["unknowns"] == 1);
  CHECK(checked["result"]["messages"].empty());

  const json flat = op(omc, {{"id", 3}, {"op", "instantiate_model"}, {"model", "Good"}});
  INFO(flat.dump());
  REQUIRE(flat["ok"] == true);
  CHECK(flat["result"]["text"].get<std::string>().find("class Good") != std::string::npos);
  CHECK(flat["result"]["text"].get<std::string>().find("der(x)") != std::string::npos);

  // A model omc rejects still answers, with its message in the result and on the log.
  REQUIRE(op(omc, {{"id", 4}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote(bad.string()) + ")"}})["ok"] == true);
  logged.clear();
  const json broken = op(omc, {{"id", 5}, {"op", "check_model"}, {"model", "Bad"}});
  INFO(broken.dump());
  REQUIRE(broken["ok"] == true);
  CHECK(broken["result"]["equations"] == 0);
  REQUIRE_FALSE(broken["result"]["messages"].empty());
  CHECK(broken["result"]["messages"][0]["level"] == "error");
  CHECK(broken["result"]["messages"][0]["file"].get<std::string>().find("Bad.mo") != std::string::npos);
  CHECK(broken["result"]["messages"][0]["line"] == 4);
  REQUIRE_FALSE(logged.empty());
  CHECK(logged.front().level == "error");
  CHECK(logged.front().file.find("Bad.mo") != std::string::npos);

  // The client's read is the messages the last operation left, and it clears them.
  const json again = op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "getErrorString()"}});
  CHECK(again["result"].get<std::string>().find("Bad.mo") != std::string::npos);
  CHECK(op(omc, {{"id", 7}, {"op", "omc"}, {"expr", "getErrorString()"}})["result"] == "");

  fs::remove_all(dir);
}

TEST_CASE("the allow-list has what the canvas reads and edits, and nothing that writes elsewhere", "[articula]") {
  CHECK(mo::allowed(R"(getComponentModifierNames(M, "R1"))"));
  CHECK(mo::allowed("getNthConnectionAnnotation(M, 1)"));
  CHECK(mo::allowed("getClassRestriction(Modelica.Electrical.Analog.Basic.Resistor)"));
  CHECK(mo::allowed("getModelInstance(M)"));  // an open reads the model whole in one call (#97)
  CHECK(mo::allowed("setComponentModifierValue(M, R1.R, $Code(=10))"));
  CHECK(mo::allowed(
      "updateComponent(R1, A.B, M, annotate=Placement(visible=true, transformation=transformation(origin={1, 2}, "
      "extent={{-10, -10}, {10, 10}}, rotation=90)))"));
  CHECK(mo::allowed("setParameterValue(M, k, 3)"));
  // saving, simulating and the icon annotation are articula/0 ops of their own, confined to the user's model
  CHECK_FALSE(mo::allowed("save(M)"));
  CHECK_FALSE(mo::allowed("simulate(M, stopTime=1)"));
  CHECK_FALSE(mo::allowed("addClassAnnotation(M, annotate=Icon())"));
}

TEST_CASE("visual_shapes reads omc's _visual.xml", "[articula]") {
  const std::string xml = R"(<visualization>
  <shape>
      <ident>body.shape</ident>
      <type>box</type>
      <T><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp><cref>body.R.T[3,3]</cref></T>
      <r><cref>body.r[1]</cref><exp>0.0</exp><exp>-1.5</exp></r>
      <r_shape><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp></r_shape>
      <lengthDir><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp></lengthDir>
      <widthDir><exp>0.0</exp><exp>1.0</exp><exp>0.0</exp></widthDir>
      <length><cref>body.length</cref></length>
      <width><exp>0.1</exp></width>
      <height><exp>0.1</exp></height>
      <extra><exp>0.0</exp></extra>
      <color><exp>255.0</exp><exp>0.0</exp><exp>0.0</exp></color>
  </shape>
</visualization>)";
  // a variable resolves to its series name, a parameter to its value
  const json shapes =
      articula::visual_shapes(xml, [](const std::string& c) { return c == "body.length" ? json(0.5) : json(c); });
  REQUIRE(shapes.size() == 1);
  CHECK(shapes[0]["ident"] == "body.shape");
  CHECK(shapes[0]["type"] == "box");
  CHECK(shapes[0]["T"].size() == 9);
  CHECK(shapes[0]["T"][8] == "body.R.T[3,3]");
  CHECK(shapes[0]["r"] == json({"body.r[1]", 0.0, -1.5}));
  CHECK(shapes[0]["length"] == 0.5);
  CHECK(shapes[0]["color"][0] == 255.0);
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
  // Open in Malachite: its page on the workspace, for the page to go to; never a window the CLI opens (articula#175)
  fs::remove(store.home.parent_path() / "app-open-root");
  CHECK(op(omc, {{"op", "hub_open_malachite"}, {"root", root}})["result"]["url"] == "http://127.0.0.1:30474/");
  std::getline(std::ifstream(store.home.parent_path() / "app-open-root"), asked);
  CHECK(asked == root);
  // a name that isn't an app's, a file outside the workspace or not there: refused
  CHECK(op(omc, {{"op", "app_open"}, {"app", "x; rm"}, {"root", root}, {"path", "notes/step 1.md"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"root", root}, {"path", "../x.md"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_open"}, {"app", "malachite"}, {"root", root}, {"path", "gone.md"}})["ok"] == false);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "apps"}})["result"] == json::array());
  CHECK(op(omc, {{"op", "sessions"}})["result"] == json::array());
}

TEST_CASE("manage_runtimes: the Launcher on Runtimes › omc, or why not", "[articula]") {
  const Store store;
  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "manage_runtimes"}})["ok"] == true);
  std::string args;
  std::getline(std::ifstream(store.home.parent_path() / "launcher-args"), args);
  CHECK(args == "launcher --page runtimes --runtime omc");
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "manage_runtimes"}})["ok"] == false);
}

// What a model needs (paperboat#259, P7, articula#204): the page asks the CLI (`package check --needs`, the one version
// rule) and installs what it offers (`package install <package>@<version>`, in the background: a connection answers
// one op at a time); a refusal is the CLI's words; Find in Packages… is the Launcher on its Packages page.
TEST_CASE("package_check, package_install and open_packages: the CLI asked, its words when it refuses", "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: none of these asks omc
  const fs::path dir = store.home.parent_path(), cli = dir / "needs-paperboat", said = dir / "needs-said";
  std::ofstream(cli)
      << "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " << said.string() << "\ncase \"$1 $2 $3\" in\n"
      << "  \"package check --needs\") echo 'reading the indexes' >&2; echo '['; echo '  "
         "{\"kind\":\"modelica-library\",\"name\":\"Buildings\",\"range\":\"10.0.0\","
      << "\"state\":\"missing\",\"have\":null,\"from\":null,\"install\":{\"package\":\"buildings\",\"version\":\"10.0."
         "0\",\"update\":false}}'; echo ']' ;;\n"
      << "  \"package install buildings@10.0.0\") echo 'installing buildings 10.0.0'; exit 0 ;;\n"
      << "  \"package install ibpsa@3.0.1\") echo 'resolving'; echo \"paperboat: ibpsa can't be installed: IBPSA 3.0.1 "
         "needs Modelica 4.1\" >&2; echo 'you have 4.0.0 (loose)' >&2; exit 1 ;;\n"
      << "  \"launcher --page packages\") exit 0 ;;\n"
      << "  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);

  const json needs = json::array({{{"kind", "modelica-library"}, {"name", "Buildings"}, {"range", "10.0.0"}}});
  const json checked = op(omc, {{"op", "package_check"}, {"needs", needs}});
  INFO(checked.dump());
  REQUIRE(checked["ok"] == true);
  CHECK(checked["result"][0]["install"]["package"] == "buildings");
  CHECK(op(omc, {{"op", "package_check"}, {"needs", "Buildings"}})["ok"] == false);  // not a list: the CLI never asked

  const auto wait = [&](const json& started) {
    REQUIRE(started["ok"] == true);
    json state;
    for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
      if (state = op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"];
          state.value("state", "") != "working")
        break;
    return state;
  };
  const json done = wait(op(omc, {{"op", "package_install"}, {"package", "buildings"}, {"version", "10.0.0"}}));
  CHECK(done["state"] == "done");
  CHECK(done["line"] == "installing buildings 10.0.0");
  const json refused = wait(op(omc, {{"op", "package_install"}, {"package", "ibpsa"}, {"version", "3.0.1"}}));
  CHECK(refused["state"] == "failed");
  CHECK(
      refused["error"] ==
      "paperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1\nyou have 4.0.0 (loose)\n");  // its words, not its progress
  // words that would be an option or a path: refused, and the CLI never asked
  CHECK(op(omc, {{"op", "package_install"}, {"package", "--from"}, {"version", "1.0.0"}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_install"}, {"package", "ibpsa"}, {"version", "../x"}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_install_state"}, {"job", 9999}})["ok"] == false);

  CHECK(op(omc, {{"op", "open_packages"}})["ok"] == true);
  std::ifstream in(said);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);) lines.push_back(line);
  CHECK(lines == std::vector<std::string>{"package check --needs " + needs.dump() + " --json",
                                          "package install buildings@10.0.0", "package install ibpsa@3.0.1",
                                          "launcher --page packages"});

  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "package_check"}, {"needs", needs}})["ok"] == false);
  CHECK(op(omc, {{"op", "open_packages"}})["ok"] == false);
}

// Make a package from these… (paperboat#259, P7, articula#204): the page names files of its folder or hub and the server
// runs `paperboat package make` on them, a dry run for what the dialog shows, then the make itself (into the hub's
// packages/ when it works in a hub, else a folder the user gave). Install it for me now is `package install --from` the
// made folder, in the background as any install; Save as .pbpkg… is `package pack`. A refusal is the CLI's words; only
// the workspace's own files.
TEST_CASE("package_make, package_install_made and package_pack: the CLI asked, the folder's own files only",
          "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: none of these asks omc
  const fs::path dir = store.base / "make", lab = dir / "lab", out = dir / "out", made = out / "mytools";
  fs::remove_all(dir);
  fs::create_directories(lab / "P");
  fs::create_directories(made);
  std::ofstream(lab / "Valve.mo") << "model Valve\nend Valve;\n";
  std::ofstream(lab / "P" / "Tank Two.mo") << "within P;\nmodel TankTwo\nend TankTwo;\n";
  std::ofstream(dir / "Outside.mo") << "model Outside\nend Outside;\n";
  std::ofstream(made / "paperboat-package.toml") << "paperboat-package = 1\n";
  fs::create_directories(store.hub / "packages" / "hubtools");
  std::ofstream(store.hub / "packages" / "hubtools" / "paperboat-package.toml") << "paperboat-package = 1\n";
  std::ofstream(store.hub / "Pump.mo") << "model Pump\nend Pump;\n";
  const fs::path cli = store.home.parent_path() / "make-paperboat", said = store.home.parent_path() / "make-said";
  std::ofstream(cli)
      << "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " << said.string() << "\ncase \"$1 $2 $3\" in\n"
      << "  \"package make mytools\"|\"package make hubtools\") case \"$*\" in *--dry-run*) echo 'reading the kinds' "
         ">&2; "
      << "echo '{\"name\":\"mytools\",\"folder\":\"/x/mytools\",\"files\":[],\"addons\":[]}' ;;\n"
      << "    *--hub*) echo '{\"name\":\"hubtools\",\"folder\":\"" << (store.hub / "packages" / "hubtools").string()
      << "\",\"files\":1,\"hub\":\"h\"}' ;;\n"
      << "    *) echo '{\"name\":\"mytools\",\"folder\":\"" << made.string()
      << "\",\"files\":1,\"hub\":null}' ;; esac ;;\n"
      << "  \"package make taken\") echo 'checking'; echo 'paperboat: a package folder taken is already there' >&2; "
         "exit 2 ;;\n"
      << "  \"package make given\") echo 'reading the kinds' >&2; echo '{'; echo '  \"name\": \"given\",'; echo '  "
         "\"folder\": \"/x/given\",'; echo '  \"files\": [],'; echo '  \"addons\": [],'; echo '  \"installed\": "
         "{\"name\":\"given\",\"version\":\"2.0.0\",\"source\":\"index:paperboat-index\",\"hub\":null}'; echo '}' ;;\n"
      << "  \"package make control\") echo "
         "'{\"name\":\"control\",\"folder\":\"/x/control\",\"files\":[],\"addons\":[]}' ;;\n"
      << "  \"package list --json\") echo '['; echo '  {'; echo '    \"name\": \"control\",'; echo '    \"version\": "
         "\"1.2.0\",'; echo '    \"source\": \"index:paperboat-index\",'; echo '    \"hub\": null'; echo '  }'; echo "
         "']' ;;\n"
      << "  \"package install --from\") echo 'installing mytools 0.1.0' >&2; echo '{'; echo '  \"installed\": "
         "[{\"kind\":\"modelica-library\",\"name\":\"Mytools\"}],'; echo '  \"pending\": [],'; echo '  \"skipped\": "
         "[]'; echo '}' ;;\n"
      << "  \"package pack " << made.string() << "\") echo 'packed " << (dir / "mytools-0.1.0.pbpkg").string()
      << "' ;;\n"
      << "  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", lab.string()}})["ok"] == true);
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);  // after the folder opens: it asks the Store's for the hubs
  const std::string valve = (lab / "Valve.mo").string(), tank = (lab / "P" / "Tank Two.mo").string();

  // the dry run: what the dialog shows, the CLI's JSON as it is; a path in the folder or a full one
  const json dry =
      op(omc, {{"op", "package_make"}, {"name", "mytools"}, {"files", {valve, "P/Tank Two.mo"}}, {"dry", true}});
  INFO(dry.dump());
  REQUIRE(dry["ok"] == true);
  CHECK(dry["result"]["folder"] == "/x/mytools");
  // the name taken (articula#225): the dry run says the package of that name you have, `package list`'s row; none, null
  CHECK(dry["result"].contains("installed"));
  CHECK(dry["result"].value("installed", json(0)).is_null());
  const json control = op(omc, {{"op", "package_make"}, {"name", "control"}, {"files", {valve}}, {"dry", true}});
  REQUIRE(control["ok"] == true);
  CHECK(control["result"].value("installed", json()).is_object());
  CHECK((control["result"]["installed"].is_object() &&
         control["result"]["installed"].value("source", "") == "index:paperboat-index"));
  // a CLI whose dry run says it itself (paperboat#375): as it is, package list never asked. Its answer and the list's
  // come pretty-printed over many lines, as paperboat 0.3.1's --json does (QA A): the whole of it is read
  const json given = op(omc, {{"op", "package_make"}, {"name", "given"}, {"files", {valve}}, {"dry", true}});
  REQUIRE(given["ok"] == true);
  CHECK(given["result"].value("installed", json()) ==
        json{{"name", "given"}, {"version", "2.0.0"}, {"source", "index:paperboat-index"}, {"hub", nullptr}});
  // the make: into the folder given, with the licence
  const json make = op(omc, {{"op", "package_make"},
                             {"name", "mytools"},
                             {"files", {valve}},
                             {"to", out.string()},
                             {"license", "CC-BY-4.0"}});
  REQUIRE(make["ok"] == true);
  CHECK(make["result"]["folder"] == made.string());
  // refused by the CLI: its words, from its own line
  const json taken = op(omc, {{"op", "package_make"}, {"name", "taken"}, {"files", {valve}}, {"to", out.string()}});
  CHECK(taken["ok"] == false);
  CHECK(taken["error"] == "paperboat: a package folder taken is already there\n");
  // refused here, the CLI never asked: a file outside the folder or not there, a name that isn't a package's (or would be
  // an option), no files, no folder to make it in (not a hub), a licence or a folder that would be an option
  for (const json& bad : {json{{"name", "mytools"}, {"files", {(dir / "Outside.mo").string()}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {"../Outside.mo"}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {"Gone.mo"}}, {"dry", true}},
                          json{{"name", "--hub"}, {"files", {valve}}, {"dry", true}},
                          json{{"name", "My Tools"}, {"files", {valve}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", json::array()}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {valve}}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", out.string()}, {"license", "--hub"}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", "--hub"}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", "relative"}}}) {
    json ask = bad;
    ask["op"] = "package_make";
    INFO(bad.dump());
    CHECK(op(omc, ask)["ok"] == false);
  }

  // a package folder this server didn't make (another package of yours, say): never installed or packed from here
  const fs::path other = dir / "other";
  fs::create_directories(other);
  std::ofstream(other / "paperboat-package.toml") << "paperboat-package = 1\n";
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", other.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", other.string()}, {"to", dir.string()}})["error"] ==
        "not a package made here");  // as install says

  // Install it for me now: from the made folder, in the background as any install
  const json started = op(omc, {{"op", "package_install_made"}, {"folder", made.string()}});
  REQUIRE(started["ok"] == true);
  json state;
  for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
    if (state = op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"];
        state.value("state", "") != "working")
      break;
  CHECK(state["state"] == "done");
  // what it put in, from its --json answer (pretty-printed, read whole), for the toast (QA E); its line is what it said
  CHECK(state.value("installed", -1) == 1);
  CHECK(state["line"] == "installing mytools 0.1.0");
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", out.string()}})["ok"] == false);  // not a package's folder
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", "--from"}})["ok"] == false);

  // Save as .pbpkg…
  const json packed = op(omc, {{"op", "package_pack"}, {"folder", made.string()}, {"to", dir.string()}});
  REQUIRE(packed["ok"] == true);
  CHECK(packed["result"]["line"] == "packed " + (dir / "mytools-0.1.0.pbpkg").string());
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", out.string()}, {"to", dir.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", made.string()}, {"to", "relative"}})["error"] ==
        "relative isn't a folder to save it in");

  // in a hub: made into its packages/ (--hub), and installed from there recorded as the hub's
  setenv("PAPERBOAT_BIN", (store.home.parent_path() / "paperboat").c_str(), 1);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", store.hub.string()}})["result"]["kind"] == "hub");
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);
  const std::string pump = (store.hub / "Pump.mo").string(), hubtools = (store.hub / "packages" / "hubtools").string();
  CHECK(op(omc, {{"op", "package_make"}, {"name", "hubtools"}, {"files", {pump}}, {"license", "CC-BY-4.0"}})["ok"] ==
        true);
  const json hub_install = op(omc, {{"op", "package_install_made"}, {"folder", hubtools}});
  REQUIRE(hub_install["ok"] == true);
  for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
    if (op(omc, {{"op", "package_install_state"}, {"job", hub_install["result"]["job"]}})["result"].value(
            "state", "") != "working")
      break;

  std::ifstream in(said);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);)
    if (line.starts_with("package ")) lines.push_back(line);
  CHECK(lines == std::vector<std::string>{
                     "package make mytools " + valve + " " + tank + " --dry-run --json",
                     "package list --json",
                     "package make control " + valve + " --dry-run --json",
                     "package list --json",
                     "package make given " + valve + " --dry-run --json",
                     "package make mytools " + valve + " --to " + out.string() + " --license CC-BY-4.0 --json",
                     "package make taken " + valve + " --to " + out.string() + " --json",
                     "package install --from " + made.string() + " --json",
                     "package pack " + made.string() + " --to " + dir.string(),
                     "package make hubtools " + pump + " --hub " + store.hub.string() + " --license CC-BY-4.0 --json",
                     "package install --from " + hubtools + " --hub " + store.hub.string() + " --json",
                 });
  fs::remove_all(dir);
}

TEST_CASE("examples: paperboat example list and open, [] without paperboat", "[articula]") {
  const Store store;
  mo::Omc omc;
  const json list = op(omc, {{"op", "examples"}})["result"];
  REQUIRE(list.size() == 1);
  CHECK(list[0]["name"] == "01 Decay");
  const json opened = op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}});
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["path"] == "/home/modelica/01-decay");
  const json missing = op(omc, {{"op", "example_open"}, {"example", "modelica/99-none"}});
  CHECK(missing["ok"] == false);
  CHECK(missing["error"] == "no example modelica/99-none");
  CHECK(op(omc, {{"op", "example_open"}, {"example", "x; rm -rf /"}})["ok"] == false);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "examples"}})["result"] == json::array());
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", "/work"}})["ok"] == false);
}

TEST_CASE("examples of packages you don't have: listed with --index, open says the install, the plan (paperboat#296)",
          "[articula]") {
  const Store store;
  mo::Omc omc;
  // a paperboat without --index: its list as before
  CHECK(op(omc, {{"op", "examples"}})["result"][0]["id"] == "modelica/01-decay");
  std::ofstream(store.home.parent_path() / "index-on") << "";
  const json list = op(omc, {{"op", "examples"}})["result"];
  REQUIRE(list.size() == 1);
  CHECK(list[0]["source"] == "index");
  CHECK(list[0]["package"] == "msl");
  const json opened = op(omc, {{"op", "example_open"}, {"example", "msl/lotka"}});
  REQUIRE(opened["ok"] == true);  // not a failure: the page offers the install
  CHECK(opened["result"]["install"]["package"] == "msl");
  CHECK(opened["result"]["install"]["version"] == "4.0.0");
  const json plan = op(omc, {{"op", "package_plan"}, {"package", "msl"}});
  REQUIRE(plan["ok"] == true);
  CHECK(plan["result"]["addons"][0]["kind"] == "modelica-library");
  for (const std::string bad : {"", "-x", "msl; id", "MSL", "a b"})  // through a shell: a package's name only
    CHECK(op(omc, {{"op", "package_plan"}, {"package", bad}})["ok"] == false);
  // the others still fail as they did
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/99-none"}})["error"] == "no example modelica/99-none");
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}})["result"]["session"] == "s1");
}

TEST_CASE("examples: open --to the current folder and the banner's copy, the folder one quoted argument (paperboat#75)",
          "[articula]") {
  const Store store;
  mo::Omc omc;
  const fs::path args_file = store.home.parent_path() / "example-args";
  const auto args = [&] {
    std::vector<std::string> out;
    std::ifstream in(args_file);
    for (std::string line; std::getline(in, line);) out.push_back(line);
    fs::remove(args_file);
    return out;
  };
  // a folder the shell would split, unquote or expand: a space, a ', $HOME, a backtick and $(…)
  const fs::path to = store.home.parent_path() / "it's my $HOME `id` $(echo x) work";
  fs::create_directories(to);
  const json opened = op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  REQUIRE(opened["ok"] == true);
  CHECK(args() == std::vector<std::string>{"example", "open", "modelica/01-decay", "--to", to.string(), "--json"});

  const json copied = op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  REQUIRE(copied["ok"] == true);
  CHECK(copied["result"]["path"] == (to / "01-decay").string());
  CHECK(args() ==
        std::vector<std::string>{"example", "copy", "modelica/01-decay", "--to", to.string(), "--open", "--json"});
  CHECK(fs::is_directory(to / "01-decay"));
  // copied once: the CLI refuses the second, and its words reach the page
  const json again = op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  CHECK(again["ok"] == false);
  CHECK(again["error"] == (to / "01-decay").string() + " is there already; copy it to another folder");

  // never an option, never relative, never empty, and the id stays plain words: the CLI isn't run
  args();
  for (const std::string bad : {"", "work", "-rf", "--open", "./x"})
    CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", bad}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "--to"}, {"to", to.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "x;id"}, {"to", to.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}, {"to", "-rf"}})["ok"] == false);
  CHECK_FALSE(fs::exists(args_file));
}

// Every file under `root` and its bytes: the same before and after means nothing was written, made or removed.
static std::map<std::string, std::string> snapshot(const fs::path& root) {
  std::map<std::string, std::string> out;
  for (const auto& e : fs::recursive_directory_iterator(root))
    out[fs::relative(e.path(), root).generic_string()] =
        e.is_regular_file() ? read_text(e.path()) : std::string("<dir>");
  return out;
}

TEST_CASE(
    "an example opened in place is read-only: every write is refused, a run leaves it byte for byte (paperboat#75)",
    "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: each refusal comes before omc
  const fs::path ex = store.example, checkout = ex.parent_path().parent_path();
  // as paperboat-examples' modelica/ ones are: a model at the top, a package beside it (03-tank-loop's Basics)
  std::ofstream(ex / "Plant.mo") << "model Plant\n  Real x(start = 1);\nequation\n  der(x) = -x;\nend Plant;\n";
  fs::create_directories(ex / "Sub");
  std::ofstream(ex / "Sub" / "package.mo") << "package Sub\nend Sub;\n";
  std::ofstream(ex / "Sub" / "package.order") << "Tank\n";
  std::ofstream(ex / "Sub" / "Tank.mo") << "within Sub;\nmodel Tank\nend Tank;\n";
  std::ofstream(ex / "data.csv") << "time,u\n0,1\n";
  // a checkout as paperboat-examples is: committed, so `git status` says whether anything changed
  const std::string git = "git -C '" + checkout.string() + "' ";
  const bool have_git =
      std::system((git + "init -q && " + git + "add -A && " + git + "-c user.name=t -c user.email=t@t commit -qm ex")
                      .c_str()) == 0;
  const auto before = snapshot(ex);
  const fs::path exports = store.home.parent_path() / "articula-home";
  setenv("ARTICULA_WORKSPACE", exports.c_str(), 1);

  // opened in place (`paperboat example open` starts the server on its folder): the server knows it is one
  const json opened = op(omc, {{"op", "open_folder"}, {"path", ex.string()}});
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["root"] == ex.string());
  CHECK(opened["result"]["example"]["id"] == "modelica/01-decay");
  CHECK(opened["result"]["example"]["name"] == "01 Decay");
  CHECK(op(omc, {{"op", "workspace"}})["result"]["example"]["id"] == "modelica/01-decay");
  // …and it stays out of the recent list (its Copy is the user's)
  CHECK_FALSE(fs::exists(store.home / "recent.json"));

  const std::string plant = (ex / "Plant.mo").string();
  const auto refused = [&](const json& request) {
    const json r = op(omc, request);
    CHECK(r["ok"] == false);
    CHECK_THAT(r.value("error", ""), Catch::Matchers::ContainsSubstring("01 Decay is an example"));
  };
  refused({{"op", "create_class"}, {"file", (ex / "New.mo").string()}, {"name", "New"}, {"within", ""}});
  refused({{"op", "new_package"}, {"parent", ex.string()}, {"name", "More"}, {"within", ""}});
  refused({{"op", "create_class"}, {"file", (ex / "Sub" / "Pipe.mo").string()}, {"name", "Pipe"}, {"within", "Sub"}});
  refused({{"op", "duplicate_class"}, {"file", plant}, {"name", "Plant"}, {"newName", "Plant2"}, {"within", ""}});
  refused({{"op", "rename_class"}, {"file", plant}, {"name", "Plant"}, {"newName", "Tank"}, {"within", ""}});
  refused({{"op", "delete_class"}, {"file", plant}, {"name", "Plant"}});
  refused({{"op", "delete_package"}, {"dir", (ex / "Sub").string()}, {"root", ex.string()}});
  refused({{"op", "move_class"}, {"file", plant}, {"targetDir", (ex / "Sub").string()}, {"within", "Sub"}});
  refused({{"op", "save"}, {"model", "Plant"}, {"file", plant}, {"content", "model Plant end Plant;"}});
  refused({{"op", "save"}, {"model", "Plant"}, {"file", (ex / "Saved.mo").string()}});  // Save as into it
  refused(
      {{"op", "open"}, {"file", (ex / "Dropped.mo").string()}, {"content", "model Dropped end Dropped;"}});  // a drop
  refused({{"op", "open"}, {"file", "Fresh.mo"}});  // New model: a bare name lands in the workspace
  refused({{"op", "generate"}, {"source", plant}, {"model", "Plant"}, {"out", (ex / "build").string()}});
  refused({{"op", "transfer"},
           {"mode", "export"},
           {"kind", "results"},
           {"model", "Plant"},
           {"out", plant},
           {"text", "t\n0\n"},
           {"replace", true}});
  refused({{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", ex.string()}});
  // the canvas's edits, through the allow-list: none on an example's model
  refused({{"op", "omc"}, {"expr", "addComponent(r1, Modelica.Electrical.Analog.Basic.Resistor, Plant)"}});
  refused({{"op", "omc"}, {"expr", "setComponentModifierValue(Plant, x.start, $Code(=2))"}});
  refused({{"op", "omc"},
           {"expr", "updateComponent(r1, Modelica.Electrical.Analog.Basic.Resistor, Plant, annotate=Placement())"}});

  // an export from an example goes to Articula's own folder, exports/<its folder>: a relative path too
  const json exported = op(omc, {{"op", "transfer"},
                                 {"mode", "export"},
                                 {"kind", "results"},
                                 {"model", "Plant"},
                                 {"out", "runs/plant.csv"},
                                 {"text", "time,x\n0,1\n"}});
  REQUIRE(exported["ok"] == true);
  CHECK(read_text(exports / "exports" / "01-decay" / "runs" / "plant.csv") == "time,x\n0,1\n");
  CHECK(op(omc, {{"op", "workspace"}})["result"]["example"]["exports"] == (exports / "exports" / "01-decay").string());
  // reading it is fine
  CHECK(op(omc, {{"op", "read_file"}, {"file", plant}})["ok"] == true);
  CHECK(op(omc, {{"op", "read_data"}, {"file", "data.csv"}})["ok"] == true);
  CHECK(op(omc, {{"op", "tree"}})["ok"] == true);
  CHECK(op(omc, {{"op", "git"}, {"root", ex.string()}})["ok"] == true);

  // an example's hub (Malachite's) is no hub of the user's: not listed, not a hub to open
  const json hubs = op(omc, {{"op", "hubs"}})["result"];
  REQUIRE(hubs.size() == 1);
  CHECK(hubs[0]["id"] == "h1");
  CHECK(op(omc, {{"op", "connect"}, {"hub", "hx"}})["ok"] == false);
  const json lab = op(omc, {{"op", "open_folder"}, {"path", store.example_hub.string()}})["result"];
  CHECK(lab["kind"] == "folder");
  CHECK(lab["example"]["id"] == "hubs/lab");

  // the example is as it was, byte for byte, and git sees nothing
  CHECK(snapshot(ex) == before);
  if (have_git) {
    const fs::path status = store.home.parent_path() / "git-status";
    REQUIRE(std::system((git + "status --porcelain --untracked-files=all > '" + status.string() + "'").c_str()) == 0);
    CHECK(read_text(status).empty());
  }

  // its copy is the user's: a normal folder, written as any other, and recorded
  const fs::path mine = store.home.parent_path() / "mine";
  fs::create_directories(mine);
  REQUIRE(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", mine.string()}})["ok"] == true);
  fs::copy(ex, mine / "01-decay",
           fs::copy_options::recursive | fs::copy_options::overwrite_existing);  // what the CLI copies
  const json copy = op(omc, {{"op", "open_folder"}, {"path", (mine / "01-decay").string()}})["result"];
  CHECK_FALSE(copy.contains("example"));
  CHECK(op(omc, {{"op", "create_class"},
                 {"file", (mine / "01-decay" / "New.mo").string()},
                 {"name", "New"},
                 {"within", ""}})["ok"] == true);
  CHECK(op(omc, {{"op", "rename_class"},
                 {"file", (mine / "01-decay" / "Plant.mo").string()},
                 {"name", "Plant"},
                 {"newName", "Tank"},
                 {"within", ""}})["ok"] == true);
  CHECK(json::parse(read_text(store.home / "recent.json"))["recent"][0]["path"] == (mine / "01-decay").string());
  unsetenv("ARTICULA_WORKSPACE");
}

TEST_CASE("PAPERBOAT_EXAMPLE: the folder the server was started on is that example, listed or not (paperboat#91)",
          "[articula]") {
  const Store store;
  mo::Omc omc;  // never started
  // a folder no list names: `example open` told the server it is modelica/01-decay
  const fs::path folder = store.home.parent_path() / "opened-here";
  fs::create_directories(folder);
  setenv("PAPERBOAT_EXAMPLE", "modelica/01-decay", 1);
  mo::note_launched_example(folder);
  const json opened = op(omc, {{"op", "open_folder"}, {"path", folder.string()}})["result"];
  CHECK(opened["example"]["id"] == "modelica/01-decay");
  CHECK(opened["example"]["name"] == "01 Decay");  // the list's name for that id
  const json r =
      op(omc, {{"op", "create_class"}, {"file", (folder / "New.mo").string()}, {"name", "New"}, {"within", ""}});
  CHECK(r["ok"] == false);
  CHECK_THAT(r.value("error", ""), Catch::Matchers::ContainsSubstring("01 Decay is an example"));
  CHECK_FALSE(fs::exists(folder / "New.mo"));
  CHECK_FALSE(fs::exists(store.home / "recent.json"));
  // without it (a plain folder, or a copy `example copy --open` started): no example
  unsetenv("PAPERBOAT_EXAMPLE");
  mo::note_launched_example(folder);
  CHECK_FALSE(op(omc, {{"op", "open_folder"}, {"path", folder.string()}})["result"].contains("example"));
  CHECK(op(omc,
           {{"op", "create_class"}, {"file", (folder / "New.mo").string()}, {"name", "New"}, {"within", ""}})["ok"] ==
        true);
}

TEST_CASE(
    "example list's root: every folder in one is an example; the old markers only for a paperboat without it "
    "(paperboat#91)",
    "[articula]") {
  const Store store;
  mo::Omc omc;
  const fs::path base = store.home.parent_path(), root = base / "checkout", listed = root / "modelica" / "01-decay";
  const fs::path unlisted = root / "modelica" / "02-new",
                 cached = store.home / "cache" / "examples" / "modelica" / "01-decay";
  const fs::path dir = base / "examples-dir" / "modelica" / "01-decay";
  for (const auto& d : {listed, unlisted, cached, dir}) fs::create_directories(d);
  const fs::path bin = base / "paperboat-rooted";
  std::ofstream(bin) << "#!/bin/sh\n[ \"$*\" = \"example list --json\" ] && echo '[{\"id\": \"modelica/01-decay\", "
                        "\"app\": \"articula\", \"name\": \"01 Decay\", \"path\": \""
                     << listed.string() << "\", \"root\": \"" << root.string() << "\"}]'\n";
  fs::permissions(bin, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", bin.c_str(), 1);
  setenv("PAPERBOAT_EXAMPLES_DIR", (base / "examples-dir").c_str(), 1);
  const auto example_of = [&](const fs::path& p) {
    return op(omc, {{"op", "open_folder"}, {"path", p.string()}})["result"].value("example", json());
  };
  CHECK(example_of(listed)["id"] == "modelica/01-decay");
  CHECK(example_of(unlisted)["id"] == "");  // in the root, though no list names it: read-only, without a Copy
  CHECK(op(omc,
           {{"op", "create_class"}, {"file", (unlisted / "New.mo").string()}, {"name", "New"}, {"within", ""}})["ok"] ==
        false);
  CHECK(example_of(cached)
            .is_null());  // paperboat named the roots: its cache and $PAPERBOAT_EXAMPLES_DIR are no guess of Articula's
  CHECK(example_of(dir).is_null());
  // an older paperboat (no root): where it keeps them, as before
  setenv("PAPERBOAT_BIN", (base / "paperboat").c_str(), 1);
  CHECK(example_of(cached)["cache"] == true);
  CHECK(!example_of(dir).is_null());
  CHECK(example_of(unlisted).is_null());
  unsetenv("PAPERBOAT_EXAMPLES_DIR");
}

TEST_CASE("a run says what omc said as it translated: a start value it assumed (articula#153)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-run-said-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Free.mo";
  std::ofstream(file) << "model Free\n  Real x;\nequation\n  der(x) = -x;\nend Free;\n";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Free"}, {"stop", 1.0}});
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  bool warned = false;
  for (const auto& m : sim["result"].value("messages", json::array()))
    warned = warned ||
             (m["level"] == "warning" && m["text"].get<std::string>().find("initial conditions") != std::string::npos);
  CHECK(warned);
  // the same build again (Re-simulate) translates nothing: it says nothing
  CHECK_FALSE(
      op(omc, {{"op", "simulate"}, {"model", "Free"}, {"stop", 1.0}, {"rerun", true}})["result"].contains("messages"));
  fs::remove_all(dir);
}

TEST_CASE(
    "running an example in place (check, flatten, generate, simulate, export) writes nothing into it (paperboat#75)",
    "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ex = store.example, checkout = ex.parent_path().parent_path();
  // paperboat-examples' modelica/01-decay, as it is
  std::ofstream(ex / "Decay.mo")
      << "model Decay \"Exponential decay\"\n  parameter Real k = 2;\n  Real x(start = 1, fixed = true);\n"
      << "equation\n  der(x) = -k * x;\n  annotation(experiment(StopTime = 1));\nend Decay;\n";
  std::ofstream(ex / "README.md") << "# 01 Decay\n";
  const std::string git = "git -C '" + checkout.string() + "' ";
  const bool have_git =
      std::system((git + "init -q && " + git + "add -A && " + git + "-c user.name=t -c user.email=t@t commit -qm ex")
                      .c_str()) == 0;
  const auto before = snapshot(ex);
  const fs::path exports = store.home.parent_path() / "articula-home";
  setenv("ARTICULA_WORKSPACE", exports.c_str(), 1);

  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ex.string()}})["result"]["example"]["id"] == "modelica/01-decay");
  const std::string file = (ex / "Decay.mo").string();
  const json opened = op(omc, {{"op", "open"}, {"file", file}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(op(omc, {{"op", "check_model"}, {"model", "Decay"}})["ok"] == true);
  CHECK(op(omc, {{"op", "instantiate_model"}, {"model", "Decay"}})["ok"] == true);
  CHECK(op(omc, {{"op", "generate"}, {"source", file}, {"model", "Decay"}, {"dry", true}})["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}});
  INFO(sim.dump());
  CHECK(sim["ok"] == true);
  const json flat =
      op(omc,
         {{"op", "transfer"}, {"mode", "export"}, {"kind", "flat"}, {"model", "Decay"}, {"out", "out/Decay-flat.mo"}});
  INFO(flat.dump());
  CHECK(flat["ok"] == true);
  CHECK(fs::is_regular_file(exports / "exports" / "01-decay" / "out" / "Decay-flat.mo"));
  // the edits a page could send, and a save: refused
  CHECK(op(omc, {{"op", "omc"}, {"expr", "setParameterValue(Decay, k, 5)"}})["ok"] == false);
  CHECK(op(omc, {{"op", "save"}, {"model", "Decay"}})["ok"] == false);

  CHECK(snapshot(ex) == before);
  if (have_git) {
    const fs::path status = store.home.parent_path() / "git-status";
    REQUIRE(std::system(
                (git + "status --porcelain --untracked-files=all --ignored > '" + status.string() + "'").c_str()) == 0);
    CHECK(read_text(status).empty());
  }
  unsetenv("ARTICULA_WORKSPACE");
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

TEST_CASE(
    "read_file reads the workspace and the libraries; save writes the workspace, Save as a user's .mo (articula#141)",
    "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;  // PAPERBOAT_HOME: Paperboat's own folder, never written by a save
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
  CHECK_THAT(msl, Catch::Matchers::ContainsSubstring("/user/.openmodelica/libraries/Modelica 4.1.0"));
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

TEST_CASE("T, ▭, ╱ add a graphic to the Diagram as its source has it: the others keep their words (gap 05)",
          "[articula]") {
  const std::string text = R"mo(model Mixer "a \"note\" annotation(Diagram(graphics = {}))"
  // annotation(Diagram(graphics = {Line()}))
  parameter Real R0 = 10;
  Modelica.Blocks.Math.Gain k annotation(Placement(transformation(origin = {0, 0}, extent = {{-10, -10}, {10, 10}})));
  annotation(
    experiment(StopTime = 2),
    Diagram(coordinateSystem(extent = {{-120, -100}, {120, 100}}), graphics = {Text(extent = {{-100, 60}, {100, 40}}, textString = "R0 = " + String(R0)), Rectangle(extent = {{-96, 34}, {-56, -34}}, pattern = LinePattern.Dash)}));
end Mixer;)mo";
  const std::string line = mo::new_graphic("line", 0.4, -0.2);
  CHECK(line == "Line(points = {{0, 0}, {70, 0}})");
  CHECK(
      mo::diagram_with(text, line) ==
      R"(Diagram(coordinateSystem(extent = {{-120, -100}, {120, 100}}), graphics = {Text(extent = {{-100, 60}, {100, 40}}, textString = "R0 = " + String(R0)), Rectangle(extent = {{-96, 34}, {-56, -34}}, pattern = LinePattern.Dash), Line(points = {{0, 0}, {70, 0}})}))");
  // a Diagram without graphics, none, no annotation at all
  CHECK(mo::diagram_with("model M\n  annotation(Diagram(coordinateSystem(extent = {{-1, -1}, {1, 1}})));\nend M;",
                         line) ==
        "Diagram(coordinateSystem(extent = {{-1, -1}, {1, 1}}), graphics = {Line(points = {{0, 0}, {70, 0}})})");
  CHECK(mo::diagram_with("model M\n  annotation(experiment(StopTime = 1));\nend M;", line) ==
        "Diagram(graphics = {Line(points = {{0, 0}, {70, 0}})})");
  CHECK(mo::diagram_with("model M\n  Real x annotation(Dialog(group = \"g\"));\nend M;", line) ==
        "Diagram(graphics = {Line(points = {{0, 0}, {70, 0}})})");
  CHECK(mo::diagram_with("model M\n  annotation(Diagram(graphics = {}));\nend M;", line) ==
        "Diagram(graphics = {Line(points = {{0, 0}, {70, 0}})})");
  CHECK(mo::new_graphic("text", 1, 2) == R"(Text(extent = {{1, 2}, {61, -8}}, textString = "A note"))");
  CHECK(mo::new_graphic("rect", 10.4, -20) == "Rectangle(extent = {{10, -20}, {70, -55}})");
  CHECK_THROWS(mo::new_graphic("system", 0, 0));
  CHECK(mo::new_graphic("line", 1e300, -1e300) ==
        "Line(points = {{10000, -10000}, {10070, -10000}})");  // held, not LONG_MIN
  // the page names a tool and a place, never Modelica: anything else is refused before omc
  mo::Omc never;
  CHECK(mo::handle(never, R"({"id": 1, "op": "add_graphic", "model": "M", "tool": "system", "x": 0, "y": 0})")
            .find("a text, a rect or a line") != std::string::npos);
  CHECK(mo::handle(never, R"j({"id": 1, "op": "add_graphic", "model": "M", "tool": "text", "x": "1)"})j")
            .find("needs x and y") != std::string::npos);
}

TEST_CASE("an unterminated string is one message: the lexer's quote of what follows stays on it", "[modelica]") {
  // omc 1.27.1's getErrorString for `Real h "oops;` and the lines after it
  const auto messages = mo::parse_messages(
      "[/w/Tank.mo:6:1-6:1:writable] Error: Lexer got '\"oops;\nequation\nde' but failed to recognize the rest: "
      "'<EOF>'\n"
      "Warning: another\n");
  REQUIRE(messages.size() == 2);
  CHECK(messages[0].level == "error");
  CHECK(messages[0].line == 6);
  CHECK(messages[0].text == "Lexer got '\"oops;\nequation\nde' but failed to recognize the rest: '<EOF>'");
  CHECK(messages[1].level == "warning");
  // a line on its own after a whole message is a message of its own
  const auto plain = mo::parse_messages("Error: one 'quoted' thing\nsomething else\n");
  REQUIRE(plain.size() == 2);
  CHECK(plain[1].text == "something else");
}

TEST_CASE(
    "a lookup probe's 'not found in scope <TOP>' is no message: the Console and a check's messages leave it out (#152)",
    "[modelica]") {
  // omc 1.27.1's getErrorString after getClassRestriction on a package it hasn't loaded, then a real error
  const auto messages = mo::parse_messages(
      "Error: Class Basics not found in scope <TOP>.\n[/w/M.mo:3:3-3:9:writable] Error: Class Foo not found in scope "
      "M.\n");
  REQUIRE(messages.size() == 2);
  CHECK(mo::lookup_noise(messages[0]));
  CHECK_FALSE(mo::lookup_noise(messages[1]));
}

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

// paperboat#258: a Modelica library installed, updated or removed anywhere reaches every page.
TEST_CASE("a package change: the libraries it changed, by whom; any other change is none of Articula's", "[packages]") {
  using nlohmann::json;
  const json changed = {
      {"event", "packages.changed"},
      {"kinds", {"julia-package", "modelica-library"}},
      {"from", "launcher"},
      {"added",
       {{{"kind", "julia-package"}, {"name", "ControlSystems"}, {"version", "1.10.2"}, {"owners", {"control"}}},
        {{"kind", "modelica-library"}, {"name", "Buildings"}, {"version", "10.0.0"}, {"owners", {"control"}}}}},
      {"removed", json::array()},
      {"packages", {{{"name", "control"}, {"version", "0.3.1"}, {"was", "0.3.0"}}}}};
  const auto c = articula::package_change(changed, {"modelica-library"});
  REQUIRE(c);
  CHECK(*c == json{{"added", {{{"name", "Buildings"}, {"version", "10.0.0"}}}},
                   {"removed", json::array()},
                   {"package", {{"name", "control"}, {"version", "0.3.1"}, {"was", "0.3.0"}}},
                   {"from", "launcher"}});
  CHECK_FALSE(articula::package_change(changed, {"toolkit"}));  // no kind of ours
  json julia_only = changed;
  julia_only["added"].erase(1);
  CHECK_FALSE(
      articula::package_change(julia_only, {"modelica-library"}));  // its kinds name ours, but none came or went
  CHECK_FALSE(articula::package_change({{"event", "packages.failed"}, {"package", "control"}, {"why", "x"}},
                                       {"modelica-library"}));
  CHECK_FALSE(articula::package_change({{"event", "runtime.exited"}}, {"modelica-library"}));
  ::setenv("PAPERBOAT_USES", "modelica-library,example", 1);
  CHECK(articula::used_kinds() == std::vector<std::string>{"modelica-library", "example"});
  ::unsetenv("PAPERBOAT_USES");
  CHECK(articula::used_kinds() == std::vector<std::string>{"modelica-library"});
}

TEST_CASE("the server follows a running paperboatd: subscribes, and passes each library change on", "[packages]") {
  using nlohmann::json;
  namespace fs = std::filesystem;
  const char* was = std::getenv("PAPERBOAT_RUNTIME_DIR");
  const std::string before = was ? was : "";
  const fs::path dir = fs::temp_directory_path() / ("articula-watch-" + std::to_string(::getpid()));
  fs::create_directories(dir);
  ::setenv("PAPERBOAT_RUNTIME_DIR", dir.c_str(), 1);
  // a paperboatd of the test's own: the socket, one subscriber, one event
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  const std::string sock = (dir / "control.sock").string();
  std::memcpy(addr.sun_path, sock.c_str(), sock.size() + 1);
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(listener, 1) == 0);
  std::mutex m;
  std::vector<json> got;
  {
    articula::PackageWatch watch([&](const json& c) {
      std::lock_guard l(m);
      got.push_back(c);
    });
    const int fd = ::accept(listener, nullptr, nullptr);
    REQUIRE(fd >= 0);
    char buf[256] = {};
    const ssize_t n = ::recv(fd, buf, sizeof buf - 1, 0);
    CHECK(json::parse(std::string(buf, n > 0 ? static_cast<std::size_t>(n) : 0))["op"] == "subscribe");
    const std::string ok = "{\"id\":1,\"ok\":true,\"result\":{}}\n";
    const std::string event =
        json{{"event", "packages.changed"},
             {"kinds", {"modelica-library"}},
             {"from", "terminal"},
             {"added", {{{"kind", "modelica-library"}, {"name", "Buildings"}, {"version", "10.0.0"}}}},
             {"removed", json::array()},
             {"packages", {{{"name", "buildings"}, {"version", "10.0.0"}, {"was", ""}}}}}
            .dump() +
        "\n";
    ::send(fd, ok.data(), ok.size(), 0);
    ::send(fd, event.data(), event.size(), 0);
    for (int i = 0; i < 50; ++i) {
      {
        std::lock_guard l(m);
        if (!got.empty()) break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    ::close(fd);
  }  // the watch stops with its owner
  ::close(listener);
  if (before.empty()) ::unsetenv("PAPERBOAT_RUNTIME_DIR");
  else ::setenv("PAPERBOAT_RUNTIME_DIR", before.c_str(), 1);
  std::lock_guard l(m);
  REQUIRE(got.size() == 1);
  CHECK(got[0]["added"] == json{{{"name", "Buildings"}, {"version", "10.0.0"}}});
  CHECK(got[0]["from"] == "terminal");
  fs::remove_all(dir);
}

#ifndef _WIN32
// Libraries are yours, in every workspace (the owner, 2026-12-06): the panel lists and installs them through paperboat's
// packages (`paperboat package list|add omc`), the user scope that `paperboat package` and `addon` use.
TEST_CASE("the Libraries panel lists and installs the user's libraries through paperboat package (user scope)",
          "[articula]") {
  const Store store;
  const fs::path listed = store.home.parent_path() / "listed.json", args = store.home.parent_path() / "package-args";
  std::ofstream(listed) << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "Modelica", "version": "3.2.3"},
    {"name": "Buildings", "version": "10.0.0"}, {"name": "Modelica", "version": "4.1.0+maint.om"}], "note": ""})";
  const SetEnv fake("FAKE_PACKAGES", listed.string());
  mo::Omc omc;
  const json status = op(omc, {{"op", "packages"}, {"action", "status"}});
  INFO(status.dump());
  REQUIRE(status["ok"] == true);
  CHECK(status["result"]["libraries"] == json::parse(R"([{"name": "Buildings", "versions": ["10.0.0"]},
    {"name": "Modelica", "versions": ["3.2.3", "4.1.0+maint.om"]}])"));
  CHECK(status["result"]["path"] == "yours, in every workspace");
  CHECK_THAT(read_text(args), Catch::Matchers::ContainsSubstring("package list omc --json"));

  fs::remove(args);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "11.0.0"}})["ok"] ==
        true);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "ModelicaTest"}})["ok"] == true);
  const std::string added = read_text(args);
  CHECK_THAT(added, Catch::Matchers::ContainsSubstring("package add omc Buildings@11.0.0\n"));
  CHECK_THAT(added, Catch::Matchers::ContainsSubstring("package add omc ModelicaTest\n"));
  const json bad = op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "BadLib"}});
  CHECK(bad["ok"] == false);
  CHECK_THAT(bad["error"].get<std::string>(), Catch::Matchers::ContainsSubstring("BadLib can't go in"));
  // only a library's name and version reach the command line
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "x; rm"}})["ok"] == false);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "1 $(x)"}})["ok"] ==
        false);
}

// #239: a library a package owns changes with that package. Switch to refuses it, naming the package, and adds nothing;
// a library added by hand (loose) still switches.
TEST_CASE("Switch to refuses a library a package owns, naming the package (#239)", "[articula]") {
  const Store store;
  const fs::path listed = store.home.parent_path() / "listed.json", addons = store.home.parent_path() / "addons.json";
  const fs::path args = store.home.parent_path() / "package-args";
  std::ofstream(listed)
      << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "SystemDynamics", "version": "2.1.2"},
    {"name": "Buildings", "version": "10.0.0"}], "note": ""})";
  // pretty-printed, as paperboat 0.3.1 writes it
  std::ofstream(addons)
      << json::parse(
             R"([{"kind": "modelica-library", "name": "SystemDynamics", "owner": "qa-sysdyn", "owners": ["qa-sysdyn"]},
    {"kind": "modelica-library", "name": "Buildings", "owner": "loose", "owners": []}])")
             .dump(2);
  const SetEnv fake("FAKE_PACKAGES", listed.string()), fake_addons("FAKE_ADDONS", addons.string());
  mo::Omc omc;
  const json refused =
      op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "SystemDynamics"}, {"version", "2.1.1"}});
  CHECK(refused["ok"] == false);
  CHECK(refused["error"] ==
        "SystemDynamics came with the package qa-sysdyn: it changes with that package "
        "(paperboat package update qa-sysdyn, or Packages in the Launcher)");
  const bool added = fs::exists(args) && read_text(args).find("package add") != std::string::npos;
  CHECK_FALSE(added);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "11.0.0"}})["ok"] ==
        true);
  CHECK_THAT(read_text(args), Catch::Matchers::ContainsSubstring("package add omc Buildings@11.0.0\n"));
}

// QA on 0.3.1: the picker preselected Modelica 4.2.0-dev and SystemDynamics 2.1.2-master, the first of each.
TEST_CASE("an index library's versions: releases newest first, then builds of ones to come, then branches",
          "[articula]") {
  CHECK(mo::newest_first({"master", "4.2.0-dev", "3.2.3", "4.1.0+maint.om", "4.1.0", "12.0.0", "2.1.2-master",
                          "maint/4.1.x"}) == std::vector<std::string>{"12.0.0", "4.1.0+maint.om", "4.1.0", "3.2.3",
                                                                      "4.2.0-dev", "2.1.2-master", "master",
                                                                      "maint/4.1.x"});
}

TEST_CASE("Upgrade all installs each of your libraries' newest version in the index, if it isn't there", "[articula]") {
  const json installed =
      json::parse(R"([{"name": "Buildings", "versions": ["10.0.0"]}, {"name": "Gone", "versions": ["1.0"]},
    {"name": "Modelica", "versions": ["4.0.0", "4.1.0+maint.om"]}])");
  const json index = json::parse(R"([{"name": "Buildings", "repo": "", "versions": ["11.0.0", "10.0.0", "master"]},
    {"name": "Modelica", "repo": "", "versions": ["4.1.0+maint.om", "4.0.0"]}, {"name": "Other", "repo": "", "versions": ["2.0"]}])");
  CHECK(mo::library_upgrades(installed, index) == std::vector<std::string>{"Buildings@11.0.0"});
}

// A workspace's package volume from before kept its libraries (Articula installed them there, the MSL for a first
// model): each version your libraries don't have is installed for you, and nothing in the folder is removed.
TEST_CASE("a workspace's libraries from before are installed for you; the folder keeps its copy", "[articula]") {
  const Store store;
  const fs::path listed = store.home.parent_path() / "listed.json", args = store.home.parent_path() / "package-args";
  std::ofstream(listed)
      << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "Buildings", "version": "10.0.0"}], "note": ""})";
  const SetEnv fake("FAKE_PACKAGES", listed.string());
  const fs::path libs = store.home.parent_path() / "deps" / ".openmodelica" / "libraries";
  // two versions of one library: only the newest moves (by version: 10.0.0 after 9.1.0, never as text), the newest
  // you have already (Buildings 10.0.0) none of it
  for (const char* d : {"Modelica 4.1.0+maint.om", "Modelica 3.2.3", "Buildings 10.0.0", "Buildings 9.1.0",
                        "BadLib 1.0", "Complex 4.1.0+maint.om", "Twice 9.1.0", "Twice 10.0.0"})
    fs::create_directories(libs / d / "x");
  std::ofstream(libs / "index.json") << "{}";
  fs::create_directories(libs / ".cache");
  const fs::path tried = store.home.parent_path() / "tried.txt";
  const auto [moved, failed] = mo::move_libraries(libs, tried);
  CHECK(moved == std::vector<std::string>{"Complex@4.1.0+maint.om", "Modelica@4.1.0+maint.om", "Twice@10.0.0"});
  CHECK(failed == std::vector<std::string>{"BadLib@1.0"});
  const std::string added = read_text(args);
  CHECK_THAT(added, Catch::Matchers::ContainsSubstring("package add omc Modelica@4.1.0+maint.om\n"));
  CHECK_THAT(added, !Catch::Matchers::ContainsSubstring("Buildings"));
  CHECK_THAT(added, !Catch::Matchers::ContainsSubstring("3.2.3"));
  CHECK_THAT(added, !Catch::Matchers::ContainsSubstring("Twice@9.1.0"));
  for (const char* d : {"Modelica 4.1.0+maint.om", "Modelica 3.2.3", "Buildings 9.1.0", "BadLib 1.0"})
    CHECK(fs::is_directory(libs / d / "x"));

  // the next start of the server: what moved is yours now, and what couldn't move is not tried again (no bell each time)
  std::ofstream(listed)
      << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "Buildings", "version": "10.0.0"},
    {"name": "Complex", "version": "4.1.0+maint.om"}, {"name": "Modelica", "version": "4.1.0+maint.om"}, {"name": "Twice", "version": "10.0.0"}], "note": ""})";
  fs::remove(args);
  const auto [again, failed_again] = mo::move_libraries(libs, tried);
  CHECK(again.empty());
  CHECK(failed_again.empty());
  CHECK_THAT(read_text(args), !Catch::Matchers::ContainsSubstring("package add"));
  // another workspace's BadLib is its own: tried there
  const fs::path other = store.home.parent_path() / "deps2" / ".openmodelica" / "libraries";
  fs::create_directories(other / "BadLib 1.0");
  CHECK(mo::move_libraries(other, tried).second == std::vector<std::string>{"BadLib@1.0"});

  // none there, or no folder: nothing to do, and paperboat isn't asked
  fs::remove(args);
  CHECK(mo::move_libraries(store.home.parent_path() / "none", tried).first.empty());
  CHECK_FALSE(fs::exists(args));
}
#endif
