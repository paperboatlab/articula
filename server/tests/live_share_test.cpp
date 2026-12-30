// The host's window while a `paperboat share` of its hub runs: the server finds the share, tells the page, passes its live
// requests on and joins its live sockets to the share's. The share here is a stand-in on a socket where one would be.
#include "support.hpp"

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
#include <ixwebsocket/IXHttpClient.h>
#include <ixwebsocket/IXWebSocket.h>
#include <sys/stat.h>
#include <sys/wait.h>

#include <httplib.h>

#include <paperboat/pbr/results.hpp>

#include "../src/ops.hpp"
#include "articula/allow.hpp"

namespace {

constexpr const char* kWindow = "01234567-89ab-cdef-0123-456789abcdef";

// A page's socket at `path` of the server, with what it heard and how it was closed.
struct Client {
  std::mutex mutex;
  std::condition_variable changed;
  std::vector<std::string> said;
  bool open = false;
  int closed = 0;  // its close code
  ix::WebSocket ws;

  Client(int port, const std::string& path) {
    ws.setUrl("ws://127.0.0.1:" + std::to_string(port) + path);
    ws.disableAutomaticReconnection();
    ws.setOnMessageCallback([this](const ix::WebSocketMessagePtr& m) {
      std::lock_guard lock(mutex);
      if (m->type == ix::WebSocketMessageType::Open) open = true;
      if (m->type == ix::WebSocketMessageType::Close) closed = m->closeInfo.code;
      if (m->type == ix::WebSocketMessageType::Error) closed = -1;
      if (m->type == ix::WebSocketMessageType::Message) said.push_back(m->str);
      changed.notify_all();
    });
    ws.start();
    wait([this] { return open || closed; });
  }
  ~Client() { ws.stop(); }
  bool wait(const std::function<bool()>& done) {
    std::unique_lock lock(mutex);
    return changed.wait_for(lock, std::chrono::seconds(10), done);
  }
  int close_code() {
    wait([this] { return closed != 0; });
    std::lock_guard lock(mutex);
    return closed;
  }
  // Whether it has heard `text`, as soon as it has.
  bool hears(const std::string& text) {
    return wait([&] { return std::ranges::find(said, text) != said.end(); });
  }
};

// What `paperboat share` answers on its socket, as far as the server asks it.
struct StandIn {
  httplib::Server server;
  std::thread serving;
  std::mutex mutex;
  std::condition_variable changed;
  std::vector<std::string> asked;   // "<method> <target> <body>"
  std::vector<std::string> events;  // to be sent on the stream
  bool ended = false;               // the stream is
  int refuse = 0;                   // what the stream is refused with
  bool old = false;                 // a Paperboat 0.17's: no route that says who the host is

  StandIn(const fs::path& socket, const std::string& root) {
    server.set_address_family(AF_UNIX);
    const auto heard = [this](const httplib::Request& req) {
      std::lock_guard lock(mutex);
      asked.push_back(req.method + " " + req.target + (req.body.empty() ? "" : " " + req.body));
    };
    server.Get("/", [root](const httplib::Request&, httplib::Response& res) {
      res.set_content(json{{"version", 1}, {"hub", "furuta"}, {"root", root}, {"live", {{"articula", {"mo"}}}}}.dump(),
                      "application/json");
    });
    server.Get("/auth/people", [this](const httplib::Request&, httplib::Response& res) {
      if (old) res.status = 404;
      else res.set_content(R"({"me": "ada"})", "application/json");
    });
    server.Post("/articula/live/.*", [heard](const httplib::Request& req, httplib::Response& res) {
      heard(req);
      res.status = req.target.ends_with("steps") ? 409 : 200;
      res.set_content(res.status == 409 ? R"({"busy": true})" : R"({"version": 3})", "application/json");
    });
    // a page's event stream is read over a socket, here as anywhere: the stream's text, a message for each write
    server.WebSocket("/articula/live/events", [this, heard](const httplib::Request& req, httplib::ws::WebSocket& ws) {
      heard(req);
      if (refuse) return ws.close(static_cast<httplib::ws::CloseStatus>(4000 + refuse));
      ws.send(":\n\n");
      for (bool over = false; !over && ws.is_open();) {
        std::vector<std::string> now;
        {
          std::unique_lock lock(mutex);
          changed.wait_for(lock, std::chrono::milliseconds(100), [this] { return ended || !events.empty(); });
          now.swap(events);
          over = ended;
        }
        for (const std::string& event : now) ws.send("data: " + event + "\n\n");
      }
    });
    server.WebSocket("/articula/live/socket", [heard](const httplib::Request& req, httplib::ws::WebSocket& ws) {
      heard(req);
      std::string said;
      while (ws.read(said)) {
        if (said == "end") break;
        // quiet for longer than one read of the server's waits (a second)
        if (said == "later") std::this_thread::sleep_for(std::chrono::milliseconds(2500));
        ws.send("echo " + said);
      }
    });
    REQUIRE(server.bind_to_port(socket.string(), 80));
    REQUIRE(::chmod(socket.c_str(), 0600) == 0);
    serving = std::thread([this] { server.listen_after_bind(); });
    server.wait_until_ready();
  }
  ~StandIn() {
    end();
    server.stop();
    serving.join();
  }
  void send(const std::string& event) {
    std::lock_guard lock(mutex);
    events.push_back(event);
    changed.notify_all();
  }
  void end() {
    std::lock_guard lock(mutex);
    ended = true;
    changed.notify_all();
  }
  bool was_asked(const std::string& what) {
    std::lock_guard lock(mutex);
    return std::ranges::find(asked, what) != asked.end();
  }
};

// A hub, a `paperboat` that knows it, and the server on it. In /tmp: a socket's path holds 103 bytes on a Mac.
struct Setup {
  int port = mo::free_port();
  fs::path base = fs::path("/tmp") / ("articula-live-" + std::to_string(port)), root, socket;
  pid_t pid = -1;
  Setup() {
    fs::remove_all(base);
    fs::create_directories(base / "hub" / ".paperboat");
    fs::create_directories(base / "dist");
    fs::create_directories(base / "run" / "shares");
    fs::permissions(base / "run" / "shares", fs::perms::owner_all);
    root = fs::canonical(base / "hub");
    std::ofstream(root / "Tank.mo") << "model Tank end Tank;\n";
    std::ofstream(root / ".paperboat" / "hub.toml") << "id = \"furuta\"\n";
    std::ofstream(base / "dist" / "index.html") << "<!doctype html><html></html>";
    std::ofstream(base / "paperboat") << "#!/bin/sh\ncase \"$1 $2\" in\n\"hub list\") echo '"
                                      << json{{{"id", "furuta"}, {"name", "Furuta"}, {"path", root.string()}}}.dump()
                                      << "' ;;\n*) echo '{}' ;;\nesac\n";
    fs::permissions(base / "paperboat", fs::perms::owner_all);
    socket = base / "run" / "shares" / (mo::allow::sha256(root.string()).substr(0, 16) + "-1.sock");
    pid = ::fork();
    REQUIRE(pid >= 0);
    if (pid == 0) {
      unsetenv("PAPERBOATD");  // no omc, and none waited for
      setenv("PATH", "/nonexistent", 1);
      setenv("PAPERBOAT_RUNTIME_DIR", (base / "run").c_str(), 1);
      setenv("PAPERBOAT_HOME", (base / "home").c_str(), 1);
      setenv("PAPERBOAT_BIN", (base / "paperboat").c_str(), 1);
      std::freopen("/dev/null", "w", stdout);
      execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, root.c_str(), "--port", std::to_string(port).c_str(), "--app",
            (base / "dist").c_str(), static_cast<char*>(nullptr));
      _exit(127);
    }
    for (int i = 0; i < 100; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(100)))
      if (mo::listening(port)) break;
  }
  ~Setup() {
    if (pid > 0) ::kill(pid, SIGTERM), ::waitpid(pid, nullptr, 0);
    fs::remove_all(base);
  }
  // The status and body of `POST /live/…`.
  std::pair<int, std::string> post(const std::string& path, const std::string& body,
                                   const std::string& type = "application/json") const {
    ix::HttpClient http;
    auto args = http.createRequest();
    args->extraHeaders["Content-Type"] = type;
    const auto res = http.post("http://127.0.0.1:" + std::to_string(port) + path, body, args);
    return {res->statusCode, res->body};
  }
};

const std::string kShared = R"({"hub":"furuta","op":"share"})", kGone = R"({"hub":null,"op":"share"})";

}  // namespace

TEST_CASE("the host's page is told of a share of the open hub, and its live routes are passed on to it") {
  const Setup setup;
  auto share = std::make_unique<StandIn>(setup.socket, setup.root.string());
  Client page(setup.port, "/");
  REQUIRE(page.hears(kShared));
  Client late(setup.port, "/");  // one that comes later hears it too
  CHECK(late.hears(kShared));

  const std::string body = R"({"window":"w","path":"Tank.mo"})";
  CHECK(setup.post("/live/furuta/join", body) == std::pair<int, std::string>{200, R"({"version": 3})"});
  CHECK(share->was_asked("POST /articula/live/join " + body));
  CHECK(setup.post("/live/furuta/steps", body) == std::pair<int, std::string>{409, R"({"busy": true})"});
  for (const char* route : {"save", "keep", "here", "leave"})
    CHECK(setup.post(std::string("/live/furuta/") + route, body).first == 200);
  CHECK(setup.post("/live/furuta/access", body).first == 404);
  CHECK(setup.post("/live/furuta/moved", body).first == 404);
  CHECK(setup.post("/live/other/join", body).first == 503);
  CHECK(setup.post("/live/furuta/join", body, "text/plain").first == 415);

  share.reset();
  CHECK(page.hears(kGone));
  CHECK(setup.post("/live/furuta/join", body).first == 503);
  // an event stream is tried again, as for any that isn't there, and a plain request for one says it takes a socket
  CHECK(Client(setup.port, std::string("/live/furuta/events?window=") + kWindow).close_code() == 1013);
  CHECK(ix::HttpClient()
            .get("http://127.0.0.1:" + std::to_string(setup.port) + "/live/furuta/events?window=" + kWindow,
                 std::make_shared<ix::HttpRequestArgs>())
            ->statusCode == 426);
  CHECK(Client(setup.port, std::string("/live/furuta/socket?window=") + kWindow).close_code() == 4503);
}

TEST_CASE("what this window puts in the trash, restores and deletes is said to the share, by its path in the hub") {
  const Setup setup;
  StandIn share(setup.socket, setup.root.string());
  Client page(setup.port, "/");
  REQUIRE(page.hears(kShared));
  page.ws.sendText(
      json{{"id", 1}, {"op", "delete_class"}, {"file", (setup.root / "Tank.mo").string()}, {"name", "Tank"}}.dump());
  const auto heard = [&](const std::string& said) {
    for (int i = 0; i < 100 && !share.was_asked(said); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
    return share.was_asked(said);
  };
  const auto moved = [](const std::string& item) { return "POST /articula/live/moved {\"moved\":[" + item + "]}"; };
  const articula::trash::Folder bin(setup.root, setup.root / ".paperboat" / "trash", "Articula");
  const auto entry = [&] {
    for (int i = 0; i < 100 && bin.list().empty(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
    return bin.list().at(0).at("id").get<std::string>();
  };
  const std::string first = entry();
  CHECK(heard(moved("[\"Tank.mo\",null,\"" + first + "\"]")));
  CHECK_FALSE(fs::exists(setup.root / "Tank.mo"));
  page.ws.sendText(json{{"id", 2}, {"op", "trash_restore"}, {"entry", first}}.dump());
  CHECK(heard(moved("[\"Tank.mo\",\"Tank.mo\",\"" + first + "\"]")));
  CHECK(fs::exists(setup.root / "Tank.mo"));
  page.ws.sendText(
      json{{"id", 3}, {"op", "delete_class"}, {"file", (setup.root / "Tank.mo").string()}, {"name", "Tank"}}.dump());
  for (int i = 0; i < 100 && fs::exists(setup.root / "Tank.mo"); ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  const std::string second = entry();
  page.ws.sendText(json{{"id", 4}, {"op", "trash_empty"}}.dump());
  CHECK(heard(moved("[null,null,\"" + second + "\"]")));
}

TEST_CASE("the page's live sockets are joined to the share's, until either ends") {
  const Setup setup;
  StandIn share(setup.socket, setup.root.string());
  const std::string query = std::string("?window=") + kWindow;
  {
    Client socket(setup.port, "/live/furuta/socket" + query);
    socket.ws.sendText(R"({"id":1})");
    CHECK(socket.hears(R"(echo {"id":1})"));
    CHECK(share.was_asked("GET /articula/live/socket" + query));
    socket.ws.sendText("later");
    CHECK(socket.hears("echo later"));
    socket.ws.sendText("end");
    CHECK(socket.close_code() == 1000);
  }
  {
    Client events(setup.port, "/live/furuta/events" + query);
    REQUIRE(events.hears(":\n\n"));  // the share has the stream
    CHECK(share.was_asked("GET /articula/live/events" + query + "&actor=ada"));
    share.send(R"({"type":"saved"})");
    CHECK(events.hears("data: {\"type\":\"saved\"}\n\n"));
    CHECK(events.said.front() == ":\n\n");
    share.end();
    CHECK(events.close_code() == 1000);
  }
  share.old = true;
  {
    Client events(setup.port, "/live/furuta/events" + query);
    REQUIRE(events.hears(":\n\n"));
    CHECK(share.was_asked("GET /articula/live/events" + query + "&actor=host"));
  }
  // a share that refuses the stream ends it, and the page tries again: who the host is in it is asked anew each time
  share.refuse = 403;
  CHECK(Client(setup.port, "/live/furuta/events" + query).close_code() == 1000);
  CHECK(Client(setup.port, "/live/furuta/socket?window=short").close_code() == 4503);
}

TEST_CASE("the results service's events come to the page over a socket, never a request that is held") {
  const Setup setup;
  const Service service(setup.base / "run");
  const auto write = [&](const char* name) {
    paperboat::pbr::ResultsWriter w(setup.root / name);
    w.open_table("main", {"t", "x"}).append({0.0, 1.0});
    w.close();
  };
  write("a.pbr");
  const std::string events = "/__paperboat/pbr/events?dir=";
  CHECK(ix::HttpClient()
            .get("http://127.0.0.1:" + std::to_string(setup.port) + events, std::make_shared<ix::HttpRequestArgs>())
            ->statusCode == 426);
  Client page(setup.port, events);
  REQUIRE(page.hears(":\n\n"));
  write("b.pbr");
  CHECK(page.wait([&] {
    return std::ranges::any_of(page.said,
                               [](const std::string& said) { return said.find("b.pbr") != std::string::npos; });
  }));
}
#endif
