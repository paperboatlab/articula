// What paperboatd says of the engine reaches a page that connects later (julix#308's fault, here): the server starts omc
// as it starts, before any page is there, so a Mac's "Starting Podman" was said to nobody. The server keeps what holds
// now and says it to each socket as it connects. A stand-in for paperboatd, which like paperboatd sends an event only to
// who has subscribed and replays none; no Podman, no omc.
#include "support.hpp"

#ifndef _WIN32
#include <fcntl.h>
#endif

#ifndef _WIN32
namespace {

using namespace std::chrono_literals;

/** Waits up to 10 s for `done`; whether it came. */
template <class Done>
bool until(Done done) {
  for (int i = 0; i < 1000; ++i, std::this_thread::sleep_for(10ms))
    if (done()) return true;
  return false;
}

/** A paperboatd on `sock`: answers `subscribe`, leaves `acquire` waiting (a start in progress) after saying `starts`,
 *  and says what `say` is given. With `lease`, `acquire` answers it instead. `released`: the connection that asked for a
 *  lease closed. */
struct Daemon {
  int listener = -1;
  std::atomic<bool> done{false}, acquiring{false}, released{false};
  json lease;
  std::mutex mutex;
  std::vector<int> open, subscribed;
  std::vector<std::thread> threads;
  std::string starts;
  bool refuses = false;  // `acquire` is refused: omc's start fails, and no call waits for it

  Daemon(const fs::path& sock, std::string at_acquire = {}) : starts(std::move(at_acquire)) {
    listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", sock.c_str());
    REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
    REQUIRE(::listen(listener, 8) == 0);
    threads.emplace_back([this] {
      for (pollfd p{listener, POLLIN, 0}; !done.load(); p.revents = 0) {
        if (::poll(&p, 1, 50) != 1) continue;
        const int c = ::accept(listener, nullptr, nullptr);
        if (c < 0) continue;
        std::lock_guard lock(mutex);
        open.push_back(c);
        threads.emplace_back([this, c] { serve(c); });
      }
    });
  }
  void serve(int c) {
    bool leases = false;
    std::string line;
    for (char ch; !done.load();) {
      pollfd p{c, POLLIN, 0};
      if (::poll(&p, 1, 50) != 1) continue;
      if (::read(c, &ch, 1) != 1) break;
      if (ch != '\n') {
        line += ch;
        continue;
      }
      const json m = json::parse(line, nullptr, false);
      line.clear();
      const std::string op = m.value("op", "");
      if (op == "acquire") {
        if (!starts.empty()) say(starts);
        leases = acquiring = true;
        if (refuses) write(c, {{"id", m.value("id", 0)}, {"ok", false}, {"error", "no"}});
        if (!lease.is_null()) write(c, {{"id", m.value("id", 0)}, {"ok", true}, {"result", lease}});
        continue;  // no lease: no answer, the runtime is still starting
      }
      std::lock_guard lock(mutex);
      if (op == "subscribe") subscribed.push_back(c);
      write(c, {{"id", m.value("id", 0)}, {"ok", true}, {"result", json::object()}});
    }
    if (leases && !done.load()) released = true;
  }
  static void write(int c, const json& m) {
    const std::string line = m.dump() + "\n";
    if (::write(c, line.data(), line.size()) < 0) std::perror("stand-in paperboatd");
  }
  void say(const std::string& event, json more = json::object()) {
    more["event"] = event;
    more["engine"] = "podman";
    std::lock_guard lock(mutex);
    for (const int c : subscribed) write(c, more);
  }
  /** paperboatd goes: every connection closed, none taken again. */
  void stop() {
    if (done.exchange(true)) return;
    for (std::size_t i = 0; i < threads.size(); ++i) threads[i].join();
    for (const int c : open) ::close(c);
    ::close(listener);
  }
  ~Daemon() { stop(); }
};

/** A page's socket, from the moment it connects: every message it was sent. */
struct Page {
  ix::WebSocket ws;
  std::mutex mutex;
  std::vector<json> got;

  explicit Page(int port) {
    ws.setUrl("ws://127.0.0.1:" + std::to_string(port));
    ws.disableAutomaticReconnection();
    ws.setOnMessageCallback([this](const ix::WebSocketMessagePtr& m) {
      if (m->type != ix::WebSocketMessageType::Message) return;
      std::lock_guard lock(mutex);
      got.push_back(json::parse(m->str, nullptr, false));
    });
    ws.start();
    REQUIRE(until([this] {
      std::lock_guard lock(mutex);
      return got.size() >= 2;  // who the server is, then omc's status
    }));
  }
  ~Page() { ws.stop(); }
  std::vector<std::string> engine() {
    std::lock_guard lock(mutex);
    std::vector<std::string> out;
    for (const json& m : got)
      if (m.value("op", "") == "runtime") out.push_back(m["event"].value("event", ""));
    return out;
  }
  /** The engine's events heard: waits for as many as `want`, then a moment more for one too many. */
  std::vector<std::string> hears(const std::vector<std::string>& want) {
    until([&] { return engine().size() >= want.size(); });
    std::this_thread::sleep_for(200ms);
    return engine();
  }
};

/** articula-server on the Start page, its paperboatd the stand-in's socket (`daemon_later`: not there yet, and
 *  $PAPERBOATD starts nothing), its `paperboat` one whose `runtime machine init` runs until a file says how it ends. */
struct Server {
  fs::path tmp;
  int port = 0;
  pid_t pid = -1;

  explicit Server(const std::string& name) {
    ix::initNetSystem();
    tmp = fs::temp_directory_path() / ("articula_" + name + "_" + std::to_string(::getpid()));
    fs::remove_all(tmp);
    fs::create_directories(tmp / "run");
    std::ofstream(tmp / "paperboat") << "#!/bin/sh\nif [ \"$1 $2 $3\" = \"runtime machine init\" ]; then\n"
                                     << "  echo Downloading\n  while [ ! -e '" << (tmp / "machine-end").string()
                                     << "' ]; do sleep 0.05; done\n  exit \"$(cat '" << (tmp / "machine-end").string()
                                     << "')\"\nfi\necho '{}'\n";
    fs::permissions(tmp / "paperboat", fs::perms::owner_all);
    const int s = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t len = sizeof a;
    REQUIRE(::bind(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0);
    REQUIRE(::getsockname(s, reinterpret_cast<sockaddr*>(&a), &len) == 0);
    port = ntohs(a.sin_port);
    ::close(s);
  }
  fs::path sock() const { return tmp / "run" / "control.sock"; }
  void start() {
    // set here, not in the child: the stand-in's threads run, so a fork may only exec
    const SetEnv runtime("PAPERBOAT_RUNTIME_DIR", (tmp / "run").string()),
        home("PAPERBOAT_HOME", (tmp / "home").string()), cli("PAPERBOAT_BIN", (tmp / "paperboat").string()),
        daemon("PAPERBOATD", "/usr/bin/true"), workspace("ARTICULA_WORKSPACE", (tmp / "articula").string());
    const std::string at = std::to_string(port);
    const int null = ::open("/dev/null", O_WRONLY);
    pid = fork();
    if (pid == 0) {
      ::dup2(null, 1);
      ::dup2(null, 2);
      execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", at.c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    ::close(null);
    REQUIRE(pid > 0);
    REQUIRE(until([this] {
      const int s = ::socket(AF_INET, SOCK_STREAM, 0);
      sockaddr_in a{};
      a.sin_family = AF_INET;
      a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
      a.sin_port = htons(static_cast<std::uint16_t>(port));
      const bool up = ::connect(s, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0;
      ::close(s);
      return up;
    }));
  }
  /** SIGTERM: whether the server ended within a few seconds, of its own. */
  bool ends() {
    ::kill(pid, SIGTERM);
    int status = 0;
    for (int i = 0; i < 300; ++i, std::this_thread::sleep_for(10ms))
      if (::waitpid(pid, &status, WNOHANG) == pid) {
        pid = -1;
        return WIFEXITED(status) && WEXITSTATUS(status) == 0;
      }
    return false;
  }
  ~Server() {
    if (pid > 0) {
      ::kill(pid, SIGTERM);
      int status = 0;
      if (!until([&] { return ::waitpid(pid, &status, WNOHANG) == pid; })) {
        ::kill(pid, SIGKILL);
        ::waitpid(pid, &status, 0);
      }
    }
    std::error_code ec;
    fs::remove_all(tmp, ec);
  }
};

using Heard = std::vector<std::string>;

}  // namespace

TEST_CASE("a toolkit with boards installed while a page is there: the page is told the parts are other ones",
          "[engine][rig]") {
  Server server("engine_parts");
  Daemon daemon(server.sock());
  daemon.refuses = true;
  server.start();
  REQUIRE(until([&] { return daemon.acquiring.load(); }));
  REQUIRE(until([&] {
    std::lock_guard lock(daemon.mutex);
    return !daemon.subscribed.empty();
  }));
  Page page(server.port);
  const auto told = [&] {
    std::lock_guard lock(page.mutex);
    return std::ranges::count_if(page.got, [](const json& m) { return m.value("op", "") == "parts"; });
  };
  daemon.say("packages.changed", {{"kinds", {"julia-package"}}});  // nothing of boards: nothing to say
  std::this_thread::sleep_for(600ms);
  CHECK(told() == 0);
  const fs::path rover = server.tmp / "home" / "toolkits" / "rover";
  fs::create_directories(rover / "targets");
  std::ofstream(rover / "toolkit.toml") << "name = \"rover\"\n";
  std::ofstream(rover / "targets" / "mk2.toml")
      << "name = \"Rover\"\nvolts = 5\nbits = 10\namps = 0.02\n[pins]\ndigital = [\"D1\"]\n";
  daemon.say("packages.changed", {{"kinds", {"toolkit"}}});
  CHECK(until([&] { return told() > 0; }));
  daemon.stop();
}

TEST_CASE("a page that connects while the machine starts hears it, one that connects after hears nothing", "[engine]") {
  Server server("engine_late");
  Daemon daemon(server.sock());
  server.start();
  REQUIRE(until([&] { return daemon.acquiring.load(); }));
  std::this_thread::sleep_for(200ms);  // the server's watch has subscribed: it connects as the server starts
  daemon.say("engine.starting");
  std::this_thread::sleep_for(200ms);
  Page late(server.port);
  CHECK(late.hears({"engine.starting"}) == Heard{"engine.starting"});
  daemon.say("engine.started");
  CHECK(late.hears({"engine.starting", "engine.started"}) == Heard{"engine.starting", "engine.started"});
  // a page that comes (or comes back) after the start: nothing, so no "Starting Podman" to leave on screen
  Page after(server.port);
  CHECK(after.hears({}) == Heard{});
  daemon.stop();
}

TEST_CASE("the server hears the start its own first omc call causes, paperboatd not running yet", "[engine]") {
  Server server("engine_own");
  server.start();
  std::this_thread::sleep_for(500ms);  // the server has looked for paperboatd and found none
  Daemon daemon(server.sock(), "engine.starting");
  REQUIRE(until([&] { return daemon.acquiring.load(); }));
  std::this_thread::sleep_for(200ms);
  Page page(server.port);
  CHECK(page.hears({"engine.starting"}) == Heard{"engine.starting"});
  daemon.stop();
}

TEST_CASE("SIGTERM ends the server at any point of omc's start, and lets its lease go (#411)", "[engine]") {
  Server server("engine_stop");
  SECTION("paperboatd not up yet") {
    server.start();
    std::this_thread::sleep_for(500ms);
    CHECK(server.ends());
  }
  SECTION("the lease not given yet: a machine starting, an image pulled") {
    Daemon daemon(server.sock());
    server.start();
    REQUIRE(until([&] { return daemon.acquiring.load(); }));
    CHECK(server.ends());
    CHECK(until([&] { return daemon.released.load(); }));
  }
  SECTION("the lease given, its runtime not up yet") {
    Daemon daemon(server.sock());
    daemon.lease = {{"id", "l1"},
                    {"backend", "podman"},
                    {"work", (server.tmp / "work").string()},
                    {"deps", (server.tmp / "deps").string()},
                    {"ipc", (server.tmp / "ipc").string()}};
    server.start();
    REQUIRE(until([&] { return daemon.acquiring.load(); }));
    std::this_thread::sleep_for(300ms);  // it looks for the runtime's socket
    CHECK(server.ends());
    CHECK(until([&] { return daemon.released.load(); }));
  }
}

TEST_CASE("a failed start, and a missing machine until it is being made, are told to a page that connects later",
          "[engine]") {
  Server server("engine_machine");
  Daemon daemon(server.sock());
  server.start();
  REQUIRE(until([&] { return daemon.acquiring.load(); }));
  std::this_thread::sleep_for(200ms);
  daemon.say("engine.starting");
  daemon.say("engine.start_failed", {{"error", "no"}});
  std::this_thread::sleep_for(200ms);
  {
    Page failed(server.port);
    CHECK(failed.hears({"engine.start_failed"}) == Heard{"engine.start_failed"});
  }
  daemon.say("engine.machine_missing");
  std::this_thread::sleep_for(200ms);
  Page asking(server.port);
  CHECK(asking.hears({"engine.machine_missing"}) == Heard{"engine.machine_missing"});
  const auto make = [&] {
    fs::remove(server.tmp / "machine-end");
    asking.ws.sendText(R"({"id": 1, "op": "make_machine"})");
    REQUIRE(until([&] {
      const Heard h = asking.engine();
      return !h.empty() && h.back() == "machine.progress";
    }));
  };
  const auto ends = [&](int code) {
    std::ofstream(server.tmp / "machine-end") << code;
    REQUIRE(until([&] {
      std::lock_guard lock(asking.mutex);
      return !asking.got.empty() && asking.got.back().value("id", 0) == 1;
    }));
    std::lock_guard lock(asking.mutex);
    asking.got.pop_back();  // the next ask is answered under the same id
  };
  make();
  {
    Page during(server.port);
    CHECK(during.hears({}) == Heard{});  // being made: no key to make it a second time
  }
  ends(1);
  {
    Page again(server.port);
    CHECK(again.hears({"engine.machine_missing"}) == Heard{"engine.machine_missing"});  // not made: offered again
  }
  make();
  ends(0);
  {
    Page made(server.port);
    CHECK(made.hears({}) == Heard{});
  }
  // made elsewhere (the Launcher, a terminal): paperboatd says so
  daemon.say("engine.machine_missing");
  daemon.say("engine.machine_made");
  std::this_thread::sleep_for(200ms);
  Page elsewhere(server.port);
  CHECK(elsewhere.hears({}) == Heard{});
  daemon.stop();
}

TEST_CASE("what paperboatd said of the engine is dropped when its connection closes", "[engine]") {
  Server server("engine_gone");
  Daemon daemon(server.sock());
  server.start();
  REQUIRE(until([&] { return daemon.acquiring.load(); }));
  std::this_thread::sleep_for(200ms);
  daemon.say("engine.starting");
  std::this_thread::sleep_for(200ms);
  {
    Page before(server.port);
    CHECK(before.hears({"engine.starting"}) == Heard{"engine.starting"});
  }
  daemon.stop();
  std::this_thread::sleep_for(500ms);
  Page after(server.port);
  CHECK(after.hears({}) == Heard{});
}
#endif
