// omc itself: its answers parsed, a session that ends or can't be read, the allow-list, its messages.
#include "support.hpp"
#include <catch2/reporters/catch_reporter_event_listener.hpp>
#include <catch2/reporters/catch_reporter_registrars.hpp>

#ifdef __linux__
#include <sched.h>
#include <sys/mount.h>
#endif

namespace {
// The tests that load the Modelica Standard Library find it in the sandbox's user scope: added before they start. Not
// in a test's isolated re-run, which has the sandbox of its parent.
struct WithMsl : Catch::EventListenerBase {
  using EventListenerBase::EventListenerBase;
  void testRunStarting(const Catch::TestRunInfo&) override {
    if (!isolated() && have_omc()) add_msl();
  }
};
CATCH_REGISTER_LISTENER(WithMsl)
}  // namespace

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

// A simulation that took longer than five minutes was started again, up to three times, and none of it said so. A stand-in
// paperboatd leases a stand-in omc that is slow, or goes away over a question, and the time of a call is made short.
TEST_CASE("a run takes as long as it takes and is never started again by itself", "[omc-start]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-long-" + std::to_string(getpid()));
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
  const auto send = [](int c, const std::string& b) {
    return ::send(c, b.data(), b.size(), MSG_NOSIGNAL) == static_cast<ssize_t>(b.size());
  };
  std::mutex seen_mutex;
  std::vector<std::string> seen;
  const auto times = [&](const std::string& start) {
    std::lock_guard lock(seen_mutex);
    return std::ranges::count_if(seen, [&](const std::string& code) { return code.starts_with(start); });
  };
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
          result = {{"id", "x-1"}, {"backend", "native"}, {"work", dir.string()}, {"ipc", (dir / "ipc").string()}};
        if (m["op"] == "ps") result = json::array();
        if (!send(c, json{{"id", m["id"]}, {"ok", true}, {"result", result}}.dump() + "\n")) break;
      }
      ::close(c);
    }
  });
  std::thread omc_runtime([&] {
    const auto frame = [&](int c, const json& m) {
      const std::string b = m.dump();
      const std::uint32_t n = static_cast<std::uint32_t>(b.size());
      const std::string len = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                               static_cast<char>(n >> 24)};
      return send(c, len + b);
    };
    for (int c; (c = ::accept(runtime, nullptr, nullptr)) >= 0;) {
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", "OpenModelica 1.27.1"}}}});
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        const json m = json::parse(body);
        const std::string code = m["args"].value("code", "");
        {
          std::lock_guard lock(seen_mutex);
          seen.push_back(code);
        }
        if (code.starts_with("simulate(Dies") || code.starts_with("linearize(Dies")) break;  // omc crashes over it
        if (code.starts_with("simulate(Slow") || (code == "list(Late)" && times(code) == 1))
          std::this_thread::sleep_for(std::chrono::milliseconds(900));
        const std::string text = code.starts_with("simulate(")
                                     ? "messages = \"Simulation execution failed for model: Slow\",\n"
                                 : code.starts_with("get") ? "\"\""
                                                           : "true";
        if (!frame(c, {{"id", m["id"]}, {"ok", true}, {"result", {{"data", {{"text/plain", text}}}}}})) break;
      }
      ::close(c);
    }
  });
  std::optional<SetEnv> runtime_dir(std::in_place, "PAPERBOAT_RUNTIME_DIR", dir.string());
  {
    mo::Omc omc(mo::Omc::Options{.project = dir, .timeout = std::chrono::milliseconds(300)});
    std::vector<std::string> log;
    omc.on_log([&](const mo::OmcMessage& message) { log.push_back(message.text); });
    const auto op = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };

    // three times the limit of other calls: waited for, and asked once
    const json slow = op({{"id", 1}, {"op", "simulate"}, {"model", "Slow"}});
    INFO(slow.dump());
    CHECK(slow["ok"] == true);
    CHECK(slow["result"].contains("failure"));  // the stand-in's answer came through
    CHECK(times("simulate(Slow") == 1);

    // omc goes away over it: the answer says so, and nothing runs again, nor does an export
    const json died = op({{"id", 2}, {"op", "simulate"}, {"model", "Dies"}});
    INFO(died.dump());
    CHECK(died["ok"] == false);
    CHECK(died["msg"] == "articula.msg.omc-gone");
    const json linear = {{"kind", "linear"}, {"model", "Dies"}, {"lang", "julia"}, {"out", "Dies.jl"}};
    CHECK_THROWS_WITH(mo::transfer_export(omc, linear, dir, false, {}),
                      Catch::Matchers::ContainsSubstring("OpenModelica stopped before it was done"));
    CHECK(times("simulate(Dies") == 1);
    CHECK(times("linearize(Dies") == 1);
    CHECK(log.empty());

    // another call is asked again after its limit, and the log says it
    CHECK(omc.call("list(Late)") == "true");
    CHECK(times("list(Late)") == 2);
    REQUIRE(log.size() == 1);
    CHECK_THAT(log[0], Catch::Matchers::ContainsSubstring(
                           "omc did not answer `list(Late)` within 0 s: it is started and asked again"));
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
}

// #585: a window that opens asks for omc's version, where it runs and its folder on its own thread, and an export or a
// library's install for a path as omc sees it, while a session may start and write them. A fake paperboatd leases a fake
// runtime again and again, and each session's texts are one letter over and over: a reader gets one session's, whole.
TEST_CASE("omc's version, backend, folder and paths are read whole while a session starts (#585)", "[omc-start]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-version-" + std::to_string(getpid()));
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
  constexpr int kSessions = 400;
  const auto text_of = [](int session) { return std::string(40, static_cast<char>('a' + session % 26)); };
  const auto send = [](int c, const std::string& b) {
    return ::write(c, b.data(), b.size()) == static_cast<ssize_t>(b.size());
  };
  std::thread daemon([&] {
    for (int c, session = 0; (c = ::accept(control, nullptr, nullptr)) >= 0;) {
      std::string line;
      for (char ch; ::read(c, &ch, 1) == 1;) {
        if (ch != '\n') {
          line += ch;
          continue;
        }
        const json m = json::parse(line);
        line.clear();
        json result = json::object();
        if (m["op"] == "acquire") {
          const std::string text = text_of(session++);
          result = {{"id", "x-1"}, {"backend", text}, {"work", text}, {"ipc", (dir / "ipc").string()}};
        }
        if (!send(c, json{{"id", m["id"]}, {"ok", true}, {"result", result}}.dump() + "\n")) break;
      }
      ::close(c);
    }
  });
  std::thread omc_runtime([&] {
    const auto frame = [&](int c, const json& m) {
      const std::string b = m.dump();
      const std::uint32_t n = static_cast<std::uint32_t>(b.size());
      const std::string len = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                               static_cast<char>(n >> 24)};
      return send(c, len + b);
    };
    for (int c, session = 0; (c = ::accept(runtime, nullptr, nullptr)) >= 0;) {
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", text_of(session++)}}}});
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        if (!frame(c,
                   {{"id", json::parse(body)["id"]}, {"ok", true}, {"result", {{"data", {{"text/plain", "true"}}}}}}))
          break;
      }
      ::close(c);
    }
  });
  std::optional<SetEnv> runtime_dir(std::in_place, "PAPERBOAT_RUNTIME_DIR", dir.string());
  std::atomic<int> read{0}, torn{0};
  {
    mo::Omc::Options options;
    options.project = dir / "project";
    const std::string model = (options.project / "M.mo").string();
    mo::Omc omc(options);
    omc.call("getVersion()");  // from here on there is a session's text to read, always
    std::vector<std::jthread> windows;
    for (int i = 0; i < 3; ++i)
      windows.emplace_back([&](const std::stop_token& stop) {
        while (!stop.stop_requested()) {
          for (const std::string& t : {omc.version(), omc.mode(), omc.workdir()}) {
            ++read;
            if (t != std::string(40, t[0])) ++torn;
          }
          const std::string result = omc.host_path("/work/out/r");  // in the session's work folder, on this computer
          if (result != std::string(40, result[0]) + "/r") ++torn;
          if (omc.omc_path(model) != "/work/project/M.mo") ++torn;
        }
      });
    for (int i = 1; i < kSessions; ++i) {
      omc.restart();
      omc.call("getVersion()");
    }
    windows.clear();
    CHECK(omc.version() == text_of(kSessions - 1));
    CHECK(omc.mode() == text_of(kSessions - 1));
    CHECK(omc.workdir() == text_of(kSessions - 1));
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
  CHECK(read > 0);
  CHECK(torn == 0);
}

// Cancel in a container (a Mac's podman machine: the run's processes are in its VM, never in this Mac's list): paperboatd's
// runtime.cancel, on the lease's own connection, stops them, and the session stays with what it loaded. A stand-in
// paperboatd leases omc "in podman" and answers runtime.cancel.
TEST_CASE("Cancel asks paperboatd's runtime.cancel for omc in a container, and keeps the session",
          "[omc-start][cancel-asks]") {
  if (ran_isolated("[cancel-asks]")) return;
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-cancel-" + std::to_string(getpid()));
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
  std::atomic<int> acquires{0}, cancels{0}, sessions{0};
  std::string cancelled_lease;
  std::mutex seen_mutex;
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
                    {"backend", "podman"},
                    {"work", dir.string()},
                    {"deps", (dir / "deps").string()},
                    {"ipc", (dir / "ipc").string()}};
        if (m["op"] == "ps") result = json::array();
        if (m["op"] == "runtime.cancel") {
          std::lock_guard lock(seen_mutex);
          cancelled_lease = m["args"].value("lease", "");
          result = {{"lease", cancelled_lease}, {"stopped", ++cancels == 1 ? 1 : 0}};
        }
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
    for (int c; (c = ::accept(runtime, nullptr, nullptr)) >= 0;) {
      ++sessions;
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", "OpenModelica 1.27.1"}}}});
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        const json m = json::parse(body);
        const std::string text = m["args"].value("code", "") == "getErrorString()" ? "\"\"" : "true";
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
    const json cancelled = op({{"id", 2}, {"op", "cancel"}});
    CHECK(cancelled["ok"] == true);
    CHECK(cancelled["result"]["stopped"] == 1);
    CHECK(cancels >= 1);
    {
      std::lock_guard lock(seen_mutex);
      CHECK(cancelled_lease == "x-1");
    }
    // the session stays: the next op runs on it, nothing leased or started again
    CHECK(op({{"id", 3}, {"op", "omc"}, {"expr", "getClassNames()"}})["ok"] == true);
    CHECK(acquires == 1);
    CHECK(sessions == 1);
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
}

#ifdef __linux__
// #425: every container calls its work folder the same. Cancel ends its own run's processes, and no other container's
// (here: a folder of its own mounted at that path), nor what else works in this one's; and nothing while paperboatd
// can do it itself. A stand-in paperboatd leases omc "in podman", with and without runtime.cancel. Only the processes
// made here are there to be signalled.
TEST_CASE("Cancel ends its own run's processes and no other container's (#425)", "[omc-start][cancel-own]") {
  if (ran_isolated("[cancel-own]")) return;
  if (!isolated()) SKIP("needs user, PID and mount namespaces (unshare)");
  std::string made = (fs::temp_directory_path() / "articula-own-XXXXXX").string();
  REQUIRE(::mkdtemp(made.data()) != nullptr);
  const fs::path dir = made, view = dir / "view";  // the path both containers call their work folder
  for (const auto& d : {dir / "ipc", dir / "project", dir / "mine", dir / "other", view}) fs::create_directories(d);
  REQUIRE(::mount((dir / "mine").c_str(), view.c_str(), nullptr, MS_BIND, nullptr) == 0);
  const fs::path omc_bin = dir / "omc";  // a process named omc; its child stands for a run's compiler
  fs::copy_file("/bin/sh", omc_bin);
  const auto start = [&](const char* mounted, const fs::path& program, std::vector<const char*> args) {
    args.push_back(nullptr);
    const pid_t pid = ::fork();
    if (pid == 0) {
      if (mounted && (::unshare(CLONE_NEWNS) != 0 || ::mount(mounted, view.c_str(), nullptr, MS_BIND, nullptr) != 0))
        ::_exit(126);
      if (::chdir(view.c_str()) != 0) ::_exit(126);
      ::execv(program.c_str(), const_cast<char* const*>(args.data()));
      ::_exit(127);
    }
    REQUIRE(pid > 0);
    return pid;
  };
  // each omc ends when its child does
  const std::string elsewhere = (dir / "other").string();
  const pid_t ours = start(nullptr, omc_bin, {"omc", "-c", "sleep 30 & wait"});
  const pid_t theirs = start(elsewhere.c_str(), omc_bin, {"omc", "-c", "sleep 30 & wait"});
  const pid_t beside = start(nullptr, "/bin/sleep", {"sleep", "30"});  // not omc's: the user's, in the work folder
  const auto ended = [](pid_t pid, int ms) {
    for (; ms > 0; ms -= 20) {
      if (::waitpid(pid, nullptr, WNOHANG) == pid) return true;
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    return false;
  };
  REQUIRE_FALSE(ended(ours, 500));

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
  std::atomic<bool> can_cancel{true};
  std::vector<std::thread> conns;
  std::thread daemon([&] {
    for (int c; (c = ::accept(control, nullptr, nullptr)) >= 0;)
      conns.emplace_back([&, c] {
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
            result = {{"id", "x-1"},
                      {"backend", "podman"},
                      {"work", view.string()},
                      {"deps", (dir / "deps").string()},
                      {"ipc", (dir / "ipc").string()}};
          if (m["op"] == "ps") result = json::array();
          if (m["op"] == "runtime.cancel") result = {{"stopped", 1}};
          json reply{{"id", m["id"]}, {"ok", true}, {"result", result}};
          if (m["op"] == "runtime.cancel" && !can_cancel)
            reply = {{"id", m["id"]}, {"ok", false}, {"error", "unknown op"}};
          const std::string said = reply.dump() + "\n";
          if (::write(c, said.data(), said.size()) < 0) break;
        }
      });
  });
  std::thread omc_runtime([&] {
    const auto frame = [](int c, const json& m) {
      const std::string b = m.dump();
      const std::uint32_t n = static_cast<std::uint32_t>(b.size());
      const char len[4] = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                           static_cast<char>(n >> 24)};
      return ::write(c, len, 4) == 4 && ::write(c, b.data(), b.size()) == static_cast<ssize_t>(b.size());
    };
    for (int c; (c = ::accept(runtime, nullptr, nullptr)) >= 0;) {
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", "OpenModelica 1.27.1"}}}});
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        const json m = json::parse(body);
        const std::string text = m["args"].value("code", "") == "getErrorString()" ? "\"\"" : "true";
        if (!frame(c, {{"id", m["id"]}, {"ok", true}, {"result", {{"data", {{"text/plain", text}}}}}})) break;
      }
      ::close(c);
    }
  });
  std::optional<SetEnv> runtime_dir(std::in_place, "PAPERBOAT_RUNTIME_DIR", dir.string());
  {
    mo::Omc omc(mo::Omc::Options{.project = dir / "project"});
    const auto op = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
    REQUIRE(op({{"id", 1}, {"op", "omc"}, {"expr", "loadModel(Modelica)"}})["ok"] == true);

    // paperboatd can: it is asked, and nothing is signalled from here
    REQUIRE(op({{"id", 2}, {"op", "cancel"}})["ok"] == true);
    CHECK_FALSE(ended(ours, 300));
    CHECK_FALSE(ended(theirs, 0));
    CHECK_FALSE(ended(beside, 0));

    // a paperboatd without runtime.cancel: this run's own end here, the rest goes on
    can_cancel = false;
    const json cancelled = op({{"id", 3}, {"op", "cancel"}});
    REQUIRE(cancelled["ok"] == true);
    CHECK(cancelled["result"]["stopped"].get<int>() >= 1);
    CHECK(ended(ours, 5000));
    CHECK_FALSE(ended(theirs, 300));
    CHECK_FALSE(ended(beside, 0));
    omc.shutdown();
  }
  for (const pid_t pid : {theirs, beside}) ::kill(pid, SIGKILL);  // their children go with these namespaces
  runtime_dir.reset();
  ::shutdown(control, SHUT_RDWR);
  ::shutdown(runtime, SHUT_RDWR);
  ::close(control);
  ::close(runtime);
  daemon.join();
  for (auto& t : conns) t.join();
  omc_runtime.join();
  ::umount2(view.c_str(), MNT_DETACH);
  fs::remove_all(dir);
}
#endif

// A paperboatd that doesn't answer runtime.cancel holds Cancel 5 s at most (not control_call's 30 min, and not the
// session's stop behind cancel_mutex): asked once, it counts as "can't", and Cancel ends the session instead. Its late
// answer is never read as another's: the next Cancel, on the new session's connection, gets its own.
TEST_CASE("Cancel gives up on a paperboatd that doesn't answer runtime.cancel, and never reads its late answer",
          "[omc-start][cancel-hung]") {
  if (ran_isolated("[cancel-hung]")) return;
  const fs::path dir = fs::temp_directory_path() / ("articula-pbd-hung-" + std::to_string(getpid()));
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
  std::atomic<int> acquires{0}, asks{0};
  std::vector<std::thread> late;  // the first runtime.cancel's answer, 7 s on
  std::mutex late_mutex;
  std::vector<std::thread> conns;
  std::thread daemon([&] {
    for (int c; (c = ::accept(control, nullptr, nullptr)) >= 0;)
      conns.emplace_back([&, c] {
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
                      {"backend", "podman"},
                      {"work", dir.string()},
                      {"deps", (dir / "deps").string()},
                      {"ipc", (dir / "ipc").string()}};
          if (m["op"] == "ps") result = json::array();
          if (m["op"] == "runtime.cancel" && ++asks == 1) {  // hung: answered only after the call gave up
            const std::string reply = json{{"id", m["id"]}, {"ok", true}, {"result", {{"stopped", 99}}}}.dump() + "\n";
            std::lock_guard lock(late_mutex);
            late.emplace_back([c, reply] {
              std::this_thread::sleep_for(std::chrono::seconds(7));
            // the connection may be closed by now (the session made again): never a SIGPIPE for the test
#ifdef SO_NOSIGPIPE
              const int one = 1;
              ::setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
#ifdef MSG_NOSIGNAL
              (void)!::send(c, reply.data(), reply.size(), MSG_NOSIGNAL);
#else
              (void)!::send(c, reply.data(), reply.size(), 0);
#endif
            });
            continue;
          }
          if (m["op"] == "runtime.cancel") result = {{"stopped", 1}};
          const std::string reply = json{{"id", m["id"]}, {"ok", true}, {"result", result}}.dump() + "\n";
          if (::write(c, reply.data(), reply.size()) < 0) break;
        }
      });
  });
  std::thread omc_runtime([&] {
    const auto frame = [](int c, const json& m) {
      const std::string b = m.dump();
      const std::uint32_t n = static_cast<std::uint32_t>(b.size());
      const char len[4] = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                           static_cast<char>(n >> 24)};
      return ::write(c, len, 4) == 4 && ::write(c, b.data(), b.size()) == static_cast<ssize_t>(b.size());
    };
    for (int c; (c = ::accept(runtime, nullptr, nullptr)) >= 0;) {
      frame(c, {{"type", "hello"}, {"runtime", {{"name", "omc"}, {"version", "OpenModelica 1.27.1"}}}});
      for (unsigned char len[4]; ::read(c, len, 4) == 4;) {
        std::string body(len[0] | len[1] << 8 | len[2] << 16 | static_cast<std::uint32_t>(len[3]) << 24, '\0');
        if (::read(c, body.data(), body.size()) != static_cast<ssize_t>(body.size())) break;
        const json m = json::parse(body);
        const std::string text = m["args"].value("code", "") == "getErrorString()" ? "\"\"" : "true";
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
    const auto t0 = std::chrono::steady_clock::now();
    const json first = op({{"id", 2}, {"op", "cancel"}});
    const auto took = std::chrono::steady_clock::now() - t0;
    CHECK(first["ok"] == true);
    CHECK(first["result"]["stopped"] == 0);  // nothing it could stop: the session ends, as before runtime.cancel
    CHECK(took < std::chrono::seconds(8));   // 5 s for paperboatd, once, and the rest of Cancel's second
    CHECK(asks == 1);                        // not asked again in that Cancel
    // the next op starts a new session (a new lease, a new connection), and its Cancel gets its own answer
    REQUIRE(op({{"id", 3}, {"op", "omc"}, {"expr", "getClassNames()"}})["ok"] == true);
    CHECK(acquires == 2);
    std::this_thread::sleep_for(std::chrono::seconds(3));  // the late answer (99) is out by now
    const json second = op({{"id", 4}, {"op", "cancel"}});
    CHECK(second["result"]["stopped"].get<int>() >= 1);
    CHECK(second["result"]["stopped"].get<int>() < 99);
    omc.shutdown();
  }
  runtime_dir.reset();
  ::shutdown(control, SHUT_RDWR);
  ::shutdown(runtime, SHUT_RDWR);
  ::close(control);
  ::close(runtime);
  daemon.join();
  for (auto& t : conns) t.join();
  for (auto& t : late) t.join();
  omc_runtime.join();
  fs::remove_all(dir);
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

TEST_CASE("omc's look for its package index, as it loads a library, is no error", "[omc]") {
  // omc 1.27.1's words, in its container; another address that can't be reached is an error still
  const auto said = mo::parse_messages(
      "Error: Curl error for URL https://libraries.openmodelica.org/index/v1/index.json: Couldn't resolve host name\n"
      "Error: Failed to download package index https://libraries.openmodelica.org/index/v1/index.json to file "
      "/w/index.json.\n"
      "Error: Curl error for URL https://example.org/data.csv: Couldn't resolve host name\n");
  REQUIRE(said.size() == 3);
  CHECK(mo::index_lookup(said[0]));
  CHECK(mo::index_lookup(said[1]));
  CHECK_FALSE(mo::index_lookup(said[2]));

  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  for (const auto& message : omc.messages()) {
    INFO(message.text);
    CHECK(message.level != "error");
  }
}
