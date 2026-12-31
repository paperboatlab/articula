// What the server's tests share: the includes, omc and paperboatd when the sandbox has them, a variable set for a
// scope, one articula/0 request over handle (`op`), and a paperboatd of a test's own (`Store`).
#pragma once
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>
#include <catch2/catch_approx.hpp>
#include <nlohmann/json.hpp>
#include "articula/said.hpp"
#include <paperboat/trash/trash.hpp>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <future>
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
#include <fcntl.h>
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
#include <ixwebsocket/IXSocket.h>
#include <ixwebsocket/IXWebSocket.h>
#include <ixwebsocket/IXWebSocketTransport.h>

namespace mo = articula;
namespace trash = paperboat::trash;
namespace fs = std::filesystem;
using nlohmann::json;

#ifndef _WIN32
// A stand-in may answer a peer that has just closed: its write fails then, and the test program goes on (SIGPIPE ended
// it, by chance). A handler and not SIG_IGN, so that a program the tests start has the default again.
inline void (*const on_broken_pipe)(int) = std::signal(SIGPIPE, [](int) {});
#endif

// For a test whose Cancel signals processes: this test case again in user, PID and mount namespaces of its own, where
// /proc shows, and kill reaches, only what it started. `tag` names the case alone. True: it ran there and its result is
// checked here, so return. False: this is that run (`isolated()`), or the system makes no such namespaces.
inline bool isolated() { return std::getenv("ARTICULA_ISOLATED") != nullptr; }
inline bool ran_isolated(const std::string& tag) {
#ifdef __linux__
  static const bool can = std::system("unshare -rpf --mount-proc true >/dev/null 2>&1") == 0;
  if (isolated() || !can) return false;
  const std::string self = fs::read_symlink("/proc/self/exe").string();
  CHECK(std::system(
            ("ARTICULA_ISOLATED=1 unshare -rpf --mount-proc --kill-child '" + self + "' '" + tag + "'").c_str()) == 0);
  return true;
#else
  (void)tag;
  return false;
#endif
}

// A file's text, with the file closed again: Windows will not remove or replace a file a test
// still holds open, which an ifstream left in scope does.
inline std::string read_text(const fs::path& file) {
  std::ifstream in(file);
  return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

// omc comes from paperboatd (the omc runtime): $PAPERBOATD, or paperboatd on PATH. A sandbox's own only, never the
// user's daemon, home or podman: with one there, the tests refuse to run outside scripts/sandbox.sh (npm run test:server).
inline bool have_omc() {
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

// The Modelica Standard Library in the user scope the tests read now, added as a user's yes would: Articula installs
// nothing unasked. A scope that has it fetches nothing.
inline void add_msl() {
  for (const auto& [name, version] : mo::user_libraries())
    if (name == "Modelica") return;
  if (std::system("paperboat package install modelica-standard-library") != 0)
    std::fputs("articula_tests: the Modelica Standard Library could not be added to the sandbox\n", stderr);
}

// The tests write their models under the temp folder: that is the project omc sees.
inline mo::Omc::Options in_tmp() { return {.project = fs::temp_directory_path()}; }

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

// A .pst as Simplicial packs one (a zip, PACKAGE.json in it), its members as given.
inline void write_pst(const fs::path& file, const std::vector<std::pair<std::string, std::string>>& members) {
  mz_zip_archive zip{};
  REQUIRE(mz_zip_writer_init_file(&zip, file.string().c_str(), 0));
  for (const auto& [name, bytes] : members)
    REQUIRE(mz_zip_writer_add_mem(&zip, name.c_str(), bytes.data(), bytes.size(), MZ_DEFAULT_LEVEL));
  REQUIRE(mz_zip_writer_finalize_archive(&zip));
  mz_zip_writer_end(&zip);
}

// A Paperboat folder of a test's own with one installed toolkit, "rover", of these boards (name, the file's text).
// omc reads their parts when it starts with PAPERBOAT_HOME at `home`, and paperboatd runs already.
struct Toolkit {
  fs::path home;
  Toolkit(const std::string& tag, const std::vector<std::pair<std::string, std::string>>& boards)
      : home(fs::temp_directory_path() / ("articula-toolkit-" + tag)) {
    fs::remove_all(home);
    const fs::path rover = home / "toolkits" / "rover";
    fs::create_directories(rover / "targets");
    std::ofstream(rover / "toolkit.toml") << "name = \"rover\"\n";
    for (const auto& [name, text] : boards) std::ofstream(rover / "targets" / (name + ".toml")) << text;
  }
  Toolkit(const Toolkit&) = delete;
  Toolkit& operator=(const Toolkit&) = delete;
  ~Toolkit() { fs::remove_all(home); }
};

inline json op(mo::Omc& omc, json request, const mo::Session& session = {}) {
  return json::parse(mo::handle(omc, request.dump(), session));
}
#ifndef _WIN32
// One control request to the paperboatd on `sock` (control.md), its answer; null when nobody answers.
inline json control(const fs::path& sock, const std::string& op) {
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

// Paperboat's results service of a test's own, where a server looks for it: $PBR_SERVICE (scripts/build-pbr-service.sh).
struct Service {
  pid_t pid = -1;
  explicit Service(const fs::path& runtime_dir) {
    const char* bin = std::getenv("PBR_SERVICE");
    if (!bin || !*bin) SKIP("no results service: set PBR_SERVICE (scripts/build-pbr-service.sh)");
    fs::create_directories(runtime_dir);
    const fs::path socket = runtime_dir / "pbr.sock";
    pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
      std::freopen((runtime_dir / "pbr.log").c_str(), "w", stderr);
      execl(bin, bin, "--socket", socket.c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    for (int i = 0; i < 200 && !fs::exists(socket); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(50));
    REQUIRE(fs::exists(socket));
  }
  ~Service() {
    if (pid > 0) ::kill(pid, SIGTERM), ::waitpid(pid, nullptr, 0);
  }
};

// The pid of the paperboatd on `sock`, or 0.
inline pid_t daemon_pid(const fs::path& sock) {
  const json hello = control(sock, "hello");
  return hello.is_object() && hello.contains("result") ? hello["result"].value("pid", 0) : 0;
}

// Stops the paperboatd on `sock`, if one answers, and waits until it has exited (its runtimes stopped first).
inline void stop_daemon(const fs::path& sock) {
  const pid_t pid = daemon_pid(sock);
  if (pid <= 0) return;
  control(sock, "shutdown");
  // started by this process (omc.cpp forks it), it stays a zombie until reaped: waitpid, harmless on another's
  for (int i = 0; i < 600 && (::waitpid(pid, nullptr, WNOHANG), ::kill(pid, 0) == 0); ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
}

// The paperboat on PATH (the sandbox's), for what a Store's fake doesn't answer itself; "" without one.
inline std::string real_paperboat() {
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
        << "[ \"$1 $2 $3 $5 $6\" = \"app open malachite --no-open --json\" ] && [ \"$4\" != --start ] && echo \"$4\" > "
        << (home.parent_path() / "app-open-root").string() << " && echo '{\"url\": \"http://127.0.0.1:30474\"}'\n"
        << "[ \"$*\" = \"app open malachite --start --no-open --json\" ] && echo '{\"url\": "
           "\"http://127.0.0.1:30475\"}'\n"
        << "[ \"$*\" = \"list --json\" ] && echo '[{\"id\": \"app:malachite\", \"kind\": \"app\", \"label\": "
           "\"Malachite\", \"installed\": true}]'\n"
        // a results file: who wrote it, or that it is none
        << "[ \"$1 $2 $4\" = \"pbr inspect --json\" ] && case \"$3\" in\n"
           "*/swing\\ 1.pbr) echo '{\"head\": {\"kind\": \"results\", \"origin\": {\"app\": \"simplicial\"}}}' ;;\n"
           "*/script.pbr) echo '{\"head\": {\"kind\": \"results\", \"origin\": {}}}' ;;\n"
           "*) echo '{\"error\": \"not-container: not a zip\"}' ;; esac\n"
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
        // an example that needs a newer Articula, and the dry run of a named version (paperboat#1254)
        << "[ -e \"$(dirname \"$0\")/index-on\" ] && [ \"$*\" = \"example open msl/newer --json\" ] && echo "
           "'{\"error\": "
           "\"needs a newer Articula\", \"needs_app\": {\"app\": \"articula\", \"action\": \"update\"}}' && exit 2\n"
        << "[ \"$*\" = \"package install msl@4.0.0 --dry-run --json\" ] && echo '{\"dry_run\": true, \"ok\": true, "
           "\"app_updates\": [{\"app\": \"articula\"}]}' && exit 0\n"
        << "[ \"$*\" = \"package install msl@4.0.0 --reopen --dry-run --json\" ] && { [ -e "
           "\"$(dirname \"$0\")/old-reopen\" ] && { echo '{\"msg\":\"paperboat.msg.unknown-flag\",\"error\":\"unknown "
           "flag --reopen\"}'; exit 2; }; echo '{\"dry_run\": true, \"ok\": true, \"app_updates\": "
           "[{\"app\": \"articula\"}], \"ends\": [{\"kind\": \"people\", \"words\": \"2 people are in Lab\"}]}'; exit "
           "0; }\n"
        << "[ \"$*\" = \"package install msl@4.0.0 --reopen --json\" ] && echo '{\"handed\": true}' && exit 0\n"
        << "[ \"$*\" = \"app update articula --reopen --dry-run --json\" ] && { [ -e "
           "\"$(dirname \"$0\")/old-reopen\" ] && { echo '{\"msg\":\"paperboat.msg.unknown-flag\",\"error\":\"unknown "
           "flag --reopen\"}'; exit 2; }; echo '{\"app\": \"articula\", \"ends\": [{\"kind\": \"people\", "
           "\"words\": \"2 people are in Lab\"}]}'; exit 0; }\n"
        << "[ \"$*\" = \"app update articula --reopen --example modelica/01-decay --json\" ] && echo "
           "'{\"handed\": true}' && exit 0\n"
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
        // (its mode: GNU stat through /proc, else BSD stat, which with no file reads stdin)
        << "[ \"$1 $2\" = \"settings set\" ] && { { stat -L -c %a /proc/self/fd/0 2>/dev/null || stat -f %Lp; } > "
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
    // The open folder is one for the whole test program (articula#869): an example left open here would make a later
    // case's edits read-only.
    mo::Omc omc;
    mo::handle(omc, R"({"op": "close_workspace"})");
    stop_daemon(socket);  // its runtimes end with it
    unsetenv("PAPERBOAT_BIN");
    fs::remove_all(home.parent_path());
  }
};
#endif
