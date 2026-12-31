// The server over HTTP: who it answers, and Screenshot's Save.
#include "support.hpp"

#include "../src/ops.hpp"

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
// Only this computer (as Julix, Malachite and Simplicial): the server answers a Host of its own name at its port,
// and a page of its own (Origin), never another site's page nor a site whose DNS rebinds its name to 127.0.0.1.
namespace {

// The status line the server answers `method path` with, asked as `host` (and from `origin`, when given), the body
// said to be of `type` (when given).
std::string answer_of(int port, const std::string& method, const std::string& path, const std::string& host,
                      const std::string& origin = "", const std::string& body = "", const std::string& type = "") {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  std::string out;
  if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
    const std::string req = method + " " + path + " HTTP/1.1\r\nHost: " + host + "\r\n" +
                            (origin.empty() ? "" : "Origin: " + origin + "\r\n") +
                            (type.empty() ? "" : "Content-Type: " + type + "\r\n") +
                            "Content-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
    (void)::send(fd, req.data(), req.size(), 0);
    char buf[512];
    for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
  }
  ::close(fd);
  return out;
}

std::string status_of(int port, const std::string& method, const std::string& path, const std::string& host,
                      const std::string& origin = "", const std::string& body = "", const std::string& type = "") {
  const std::string out = answer_of(port, method, path, host, origin, body, type);
  return out.substr(0, out.find("\r\n"));
}

// The write the sockets below send: what a refused one sends must never run (the fake CLI records any settings set).
const std::string kWrite = R"({"id": 7, "op": "settings_write", "patch": {"theme": "dark"}})";

// What a page sends to open its socket, from `origin` asking by `host`.
std::string upgrade(const std::string& origin, const std::string& host) {
  return "GET / HTTP/1.1\r\nHost: " + host +
         "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
         "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: " +
         origin + "\r\n\r\n";
}

// A paperboatd with no backend, on `dir`/control.sock: it refuses every request in the words `why`. So every omc call of
// a server there fails, its status going to checking and to failed, each pushed to every page. Declare it before the
// server is stopped: each of its connections ends as the server does.
struct NoBackend {
  const std::string why;
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  std::atomic<bool> done{false};
  std::atomic<int> subscribed{-1};  // the connection of the server's package watch, for tell()
  // each connection on its own thread: the server's package watch keeps one open while omc asks on another
  std::vector<std::thread> connections;
  std::thread daemon;
  NoBackend(const fs::path& dir, std::string words) : why(std::move(words)) {
    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", (dir / "control.sock").c_str());
    REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
    REQUIRE(::listen(listener, 4) == 0);
    daemon = std::thread([this] {
      for (pollfd p{listener, POLLIN, 0}; !done.load(); p.revents = 0) {
        if (::poll(&p, 1, 100) != 1) continue;
        const int c = ::accept(listener, nullptr, nullptr);
        if (c < 0) continue;
        connections.emplace_back([this, c] {
          std::string line;
          for (char ch; ::read(c, &ch, 1) == 1;) {
            if (ch != '\n') {
              line += ch;
              continue;
            }
            const json m = json::parse(line, nullptr, false);
            line.clear();
            if (m.value("op", "") == "subscribe") {
              const timeval five{5, 0};
              ::setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, &five, sizeof five);
              subscribed = c;
            }
            const std::string reply = json{{"id", m.value("id", 0)}, {"ok", false}, {"error", why}}.dump() + "\n";
            if (::send(c, reply.data(), reply.size(), MSG_NOSIGNAL) < 0) break;  // the server may be gone by now
          }
          ::close(c);
        });
      }
    });
  }
  // An event to the server; false when it takes no more of them for five seconds.
  bool tell(const json& event) const {
    const std::string line = event.dump() + "\n";
    for (std::size_t at = 0; at < line.size();) {
      const auto n = ::send(subscribed, line.data() + at, line.size() - at, MSG_NOSIGNAL);
      if (n <= 0) return false;
      at += static_cast<std::size_t>(n);
    }
    return true;
  }
  ~NoBackend() {
    done = true;
    daemon.join();
    for (auto& t : connections) t.join();
    ::close(listener);
  }
};

// A page's socket, opened by hand so that it can be dropped as a killed window drops it: `fd` once the server has said
// who it is, -1 when it says nothing for ten seconds or closes the connection. `went`: what each call answered, and how
// long the page waited.
struct RawPage {
  int fd = -1;
  std::string went;
};
RawPage open_page(int port, int receive_buffer = 0) {
  const auto began = std::chrono::steady_clock::now();
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  timeval ten{10, 0};
  ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &ten, sizeof ten);
  if (receive_buffer) ::setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &receive_buffer, sizeof receive_buffer);
  std::ostringstream went;
  const auto say = [&](const char* call, auto answer) {
    went << call << ' ' << answer;
    if (answer < 0) went << " (" << std::strerror(errno) << ')';
    went << ", ";
    return answer;
  };
  const std::string here = "127.0.0.1:" + std::to_string(port), req = upgrade("http://" + here, here);
  std::string heard;
  const auto greeted = [&] { return heard.find(R"("type":"server")") != std::string::npos; };
  if (say("connect", ::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr)) == 0) {
    say("send", ::send(fd, req.data(), req.size(), 0));
    char buf[512];
    ssize_t n = 1;
    while (!greeted() && (n = ::recv(fd, buf, sizeof buf, 0)) > 0) heard.append(buf, static_cast<std::size_t>(n));
    say("recv", n);
  }
  went << heard.size() << " bytes heard in "
       << std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - began).count()
       << " ms";
  if (greeted()) return {fd, went.str()};
  ::close(fd);
  return {-1, went.str()};
}

// The write as a text frame, masked as a client's must be (with a zero key: the payload as it is).
std::string write_frame() {
  std::string frame;
  frame += static_cast<char>(0x81);
  frame += static_cast<char>(0x80 | 126);
  frame += static_cast<char>(kWrite.size() >> 8);
  frame += static_cast<char>(kWrite.size() & 0xff);
  return frame + std::string(4, '\0') + kWrite;
}

// The handshake and a write in one TCP send, from `origin` asking by `host`, as a page would pipeline them; then
// whatever the server says until it closes.
void pipelined(int port, const std::string& origin, const std::string& host) {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  REQUIRE(::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  const std::string req = upgrade(origin, host) + write_frame();
  (void)::send(fd, req.data(), req.size(), 0);
  timeval two{2, 0};
  ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &two, sizeof two);
  char buf[512];
  while (::recv(fd, buf, sizeof buf, 0) > 0) {}
  ::close(fd);
}

// Runs a command as a second user of this computer; empty when neither sudo nor podman makes one here.
std::string another_user() {
  for (const std::string as : {"sudo -n -u nobody ", "podman unshare setpriv --reuid=33 --clear-groups "})
    if (std::system((as + "true >/dev/null 2>&1").c_str()) == 0) return as;
  return "";
}

// What the server answers `bytes` until it closes, sent by the user that `as` makes ("": this one).
std::string answer_to(const std::string& as, int port, const std::string& bytes, const fs::path& tmp) {
  std::ofstream(tmp / "bytes", std::ios::binary) << bytes;
  const std::string talk = as + "bash -c 'exec 3<>/dev/tcp/127.0.0.1/" + std::to_string(port) +
                           " && cat >&3 && cat <&3' < '" + (tmp / "bytes").string() + "' > '" +
                           (tmp / "answer").string() + "'";
  CHECK(std::system(talk.c_str()) == 0);
  std::ifstream answer(tmp / "answer", std::ios::binary);
  return {std::istreambuf_iterator<char>(answer), {}};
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

/** A test's folder. Made before the server that writes in it, it is deleted after that has ended (Killed). */
struct Folder {
  fs::path path;
  explicit Folder(const std::string& name)
      : path(fs::temp_directory_path() / ("articula_" + name + "_" + std::to_string(::getpid()))) {
    fs::remove_all(path);
  }
  Folder(const Folder&) = delete;
  Folder& operator=(const Folder&) = delete;
  ~Folder() {
    std::error_code ec;
    fs::remove_all(path, ec);
  }
};

/** A server, killed and waited for however its test ends: one that is stuck does not stop when asked. */
struct Killed {
  pid_t pid;
  ~Killed() { ::kill(pid, SIGKILL), ::waitpid(pid, nullptr, 0); }
};

/** In the server's process, before it is one: what it says goes into a file of its test's. */
void say_into(const fs::path& said) {
  if (std::freopen(said.c_str(), "w", stdout)) ::dup2(STDOUT_FILENO, STDERR_FILENO);
}

/** Waits for the server to answer. One that doesn't within 10 s fails its test here, with what it said. */
void await_server(pid_t pid, int port, const fs::path& said) {
  const std::string here = "127.0.0.1:" + std::to_string(port);
  for (int i = 0; i < 100; ++i) {
    if (!status_of(port, "GET", "/", here).empty()) return;
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }
  ::kill(pid, SIGKILL);
  std::ifstream in(said);
  const std::string words{std::istreambuf_iterator<char>(in), {}};
  FAIL("no server on port " << port << " after 10 s; it said:\n" << words);
}

}  // namespace

TEST_CASE("the server answers only this computer: its own name and its own page", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_local_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  std::ofstream(tmp / "dist" / "main.js") << "export {};\n";
  fs::create_directories(tmp / "dist" / "docs");
  // paperboat's CLI: settings set records that it ran
  const fs::path written = tmp / "settings-set", cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\n[ \"$1 $2\" = \"settings set\" ] && cat > '" << written.string()
                     << "'\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    // no paperboatd to reach: this test is the server's door, not omc
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string p = std::to_string(port), here = "127.0.0.1:" + p;
  await_server(pid, port, tmp / "server.log");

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
  const std::string patch = R"({"theme": "dark"})", json_type = "application/json";
  CHECK(refused_write([&] {
    CHECK(status_of(port, "POST", "/api/settings", here, "http://" + here, patch, json_type) == "HTTP/1.1 200 OK");
  }));
  CHECK(refused_write([&] {
    CHECK(status_of(port, "POST", "/api/settings", here, "http://" + here, patch, "Application/JSON; charset=utf-8") ==
          "HTTP/1.1 200 OK");
  }));
  // and only as JSON: any other type, or none, is answered 415 and nothing is written
  for (const std::string& type : {std::string(), std::string("text/plain"), std::string("application/jsonp"),
                                  std::string("application/x-www-form-urlencoded")}) {
    INFO("POST /api/settings as " << type);
    CHECK_FALSE(refused_write([&] {
      CHECK(status_of(port, "POST", "/api/settings", here, "http://" + here, patch, type) ==
            "HTTP/1.1 415 Unsupported Media Type");
    }));
  }
  // the page says which scripts may run: its own files, and no other; a file beside it says nothing of its own
  for (const std::string path : {"/", "/index.html", "/docs/../index.html"}) {
    INFO(path);
    CHECK(answer_of(port, "GET", path, here)
              .find("\r\nContent-Security-Policy: script-src 'self'; object-src 'none'; base-uri 'none'\r\n") !=
          std::string::npos);
  }
  CHECK(answer_of(port, "GET", "/main.js", here).find("Content-Security-Policy") == std::string::npos);
  for (const auto& [host, origin] : std::vector<std::pair<std::string, std::string>>{
           {evil, "http://" + evil}, {evil, ""}, {here, "http://" + evil}, {here, "http://evil.example"}}) {
    INFO("POST /api/settings, Host " << host << ", Origin " << origin);
    CHECK_FALSE(refused_write([&] {
      CHECK(status_of(port, "POST", "/api/settings", host, origin, patch, json_type).starts_with("HTTP/1.1 403"));
    }));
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

TEST_CASE("the server answers the user it runs as, and a second user of the computer with one sentence", "[server]") {
  const std::string as = another_user();
  if (as.empty()) SKIP("neither sudo nor podman lets this be another user");
  const Folder tmp("whose");
  fs::create_directories(tmp.path / "dist");
  fs::create_directories(tmp.path / "run");
  std::ofstream(tmp.path / "dist" / "index.html") << "<!doctype html><title>Articula</title>";
  const fs::path written = tmp.path / "settings-set", cli = tmp.path / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\n[ \"$1 $2\" = \"settings set\" ] && cat > '" << written.string()
                     << "'\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp.path / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp.path / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp.path / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp.path / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const Killed server{pid};
  const std::string here = "127.0.0.1:" + std::to_string(port),
                    sentence = "This Articula belongs to another user of this computer.\n";
  await_server(pid, port, tmp.path / "server.log");

  const std::string page = "GET / HTTP/1.1\r\nHost: " + here + "\r\nConnection: close\r\n\r\n";
  CHECK(answer_to("", port, page, tmp.path).ends_with("<title>Articula</title>"));
  const std::string refused = answer_to(as, port, page, tmp.path);
  CHECK(refused.starts_with("HTTP/1.1 403"));
  CHECK(refused.ends_with("\r\n\r\n" + sentence));

  // its socket, with a write behind the handshake and then a close: the write runs for this user alone
  const std::string socket = upgrade("http://" + here, here) + write_frame() + std::string("\x88\x80\0\0\0\0", 6);
  CHECK(answer_to(as, port, socket, tmp.path).find(sentence) != std::string::npos);
  std::this_thread::sleep_for(std::chrono::milliseconds(300));
  CHECK_FALSE(fs::exists(written));
  CHECK(answer_to("", port, socket, tmp.path).find(R"("type":"server")") != std::string::npos);
  CHECK(fs::exists(written));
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
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), work.c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port), origin = "http://" + here;
  await_server(pid, port, tmp / "server.log");
  const auto save = [&](const std::string& name, const std::string& body) {
    return status_of(port, "POST", "/api/screenshot?name=" + name, here, origin, body);
  };
  const auto read = [](const fs::path& f) {
    std::ifstream in(f, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  const std::string png("\x89PNG\r\n\x1a\n\0\0\0\x0d", 12), webp("RIFF\x04\0\0\0WEBPVP8 ", 16);

  const auto listed = [&] {
    const std::string answer = answer_of(port, "GET", "/api/screenshot", here);
    auto files = json::parse(answer.substr(answer.find("\r\n\r\n") + 4))["files"].get<std::vector<std::string>>();
    std::sort(files.begin(), files.end());
    return files;
  };
  CHECK(listed().empty());  // no screenshots/ yet

  // screenshots/ a link out of the folder: refused, nothing written there, nothing outside listed
  fs::create_directory_symlink(outside, shots);
  std::ofstream(outside / "secret.png") << "x";
  CHECK(listed().empty());
  fs::remove(outside / "secret.png");
  CHECK(save("a-light.png", png).starts_with("HTTP/1.1 400"));
  CHECK(fs::is_empty(outside));
  fs::remove(shots);

  // the images and the scene file, into the folder's screenshots/; a second Save of a name replaces it
  CHECK(save("a-light.png", png) == "HTTP/1.1 200 OK");
  CHECK(save("a-dark.webp", webp) == "HTTP/1.1 200 OK");
  CHECK(save("a.scene.toml", "version = 1\n") == "HTTP/1.1 200 OK");
  CHECK(read(shots / "a-light.png") == png);
  std::ofstream(shots / ".a-dark.webp.writing") << "123-4";  // somebody saves it now
  CHECK(listed() ==
        std::vector<std::string>{"screenshots/a-dark.webp", "screenshots/a-light.png", "screenshots/a.scene.toml"});
  CHECK(read(shots / "a-dark.webp") == webp);
  CHECK(read(shots / "a.scene.toml") == "version = 1\n");
  fs::remove(shots / ".a-dark.webp.writing");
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
TEST_CASE("GET /api/file reads a file of the workspace for the preview, and nothing outside it", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_file_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  const fs::path work = tmp / "work", outside = tmp / "outside";
  for (const fs::path& d : {tmp / "dist", tmp / "run", work / "design", work / "my notes", outside})
    fs::create_directories(d);
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  std::ofstream(work / "Tank.mo") << "model Tank end Tank;\n";
  std::ofstream(work / "design" / "lqr.jl") << "K = lqr(A, B)\n";
  std::ofstream(work / "my notes" / "été.md") << "# Été\n";
  std::ofstream(work / "design" / "step.png", std::ios::binary) << std::string("\x89PNG\r\n\x1a\n", 8);
  std::ofstream(outside / "secret.txt") << "secret\n";
  fs::create_symlink(outside / "secret.txt", work / "link.txt");
  {
    std::ofstream big(work / "big.png", std::ios::binary);
    big << std::string((std::size_t{21} << 20), 'x');
  }
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), work.c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  const auto get = [&](const std::string& path) { return answer_of(port, "GET", "/api/file?path=" + path, here); };
  const auto body = [](const std::string& answer) { return answer.substr(answer.find("\r\n\r\n") + 4); };

  // a file by its path in the workspace, escaped as the page sends it; pictures are returned as bytes
  CHECK(get("design%2Flqr.jl").starts_with("HTTP/1.1 200"));
  CHECK(body(get("design%2Flqr.jl")) == "K = lqr(A, B)\n");
  CHECK(body(get("my%20notes%2F%C3%A9t%C3%A9.md")) == "# Été\n");
  CHECK(body(get((work / "design" / "lqr.jl").string())) == "K = lqr(A, B)\n");  // or whole, inside it
  const auto picture = get("design%2Fstep.png");
  CHECK(picture.find("Content-Type: application/octet-stream") != std::string::npos);
  CHECK(body(picture) == std::string("\x89PNG\r\n\x1a\n", 8));
  // a big one: the kit's most and one more byte, so the preview says it is too big
  CHECK(body(get("big.png")).size() == (std::size_t{20} << 20) + 1);
  // none there, out of the workspace, through a link, the workspace itself: refused, nothing of outside read
  CHECK(get("design%2Fnone.jl").starts_with("HTTP/1.1 404"));
  CHECK(get("..%2Foutside%2Fsecret.txt").starts_with("HTTP/1.1 403"));
  CHECK(get((outside / "secret.txt").string()).starts_with("HTTP/1.1 403"));
  CHECK(get("link.txt").starts_with("HTTP/1.1 403"));
  CHECK(get("design").starts_with("HTTP/1.1 404"));
  CHECK(answer_of(port, "GET", "/api/file", here).starts_with("HTTP/1.1 400"));
  CHECK(status_of(port, "GET", "/api/file?path=Tank.mo", "evil.example:" + std::to_string(port)).find("200") ==
        std::string::npos);
  for (const auto& path : {"..%2Foutside%2Fsecret.txt", "link.txt"})
    CHECK(body(get(path)).find("secret\n") == std::string::npos);
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  fs::remove_all(tmp);
}

// Another window switches the server's folder: every other page hears it, and what a page of the folder before asks
// over HTTP (a screenshot, another app's file for the preview) is refused.
TEST_CASE("a switch is heard by the other pages, and the folder before reads and writes nothing over HTTP",
          "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_switch_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  const fs::path alpha = tmp / "alpha", beta = tmp / "beta";
  for (const fs::path& d : {tmp / "dist", tmp / "run", alpha, beta}) fs::create_directories(d);
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  std::ofstream(alpha / "notes.md") << "alpha\n";
  std::ofstream(beta / "notes.md") << "beta\n";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  // a paperboatd that hangs up on everyone: omc fails at once, rather than hold a switch while it waits for one to start
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un daemon_at{};
  daemon_at.sun_family = AF_UNIX;
  std::snprintf(daemon_at.sun_path, sizeof daemon_at.sun_path, "%s", (tmp / "run" / "control.sock").c_str());
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&daemon_at), sizeof daemon_at) == 0);
  REQUIRE(::listen(listener, 4) == 0);
  std::atomic<bool> hung_up{false};
  std::thread daemon([&] {
    for (pollfd p{listener, POLLIN, 0}; !hung_up.load(); p.revents = 0) {
      if (::poll(&p, 1, 100) != 1) continue;
      if (const int c = ::accept(listener, nullptr, nullptr); c >= 0) ::close(c);
    }
  });
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), alpha.c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  struct Page {
    ix::WebSocket ws;
    std::mutex mutex;
    std::vector<json> heard;
    explicit Page(const std::string& url) {
      ws.setUrl(url);
      ws.disableAutomaticReconnection();
      ws.setOnMessageCallback([this](const ix::WebSocketMessagePtr& m) {
        if (m->type != ix::WebSocketMessageType::Message) return;
        const json j = json::parse(m->str, nullptr, false);
        std::lock_guard lock(mutex);
        if (j.is_object()) heard.push_back(j);
      });
      ws.start();
      wait_for([](const json&) { return true; });  // open: the server speaks first, and what is sent before is lost
    }
    json wait_for(const std::function<bool(const json&)>& found) {
      for (int i = 0; i < 300; ++i) {
        {
          std::lock_guard lock(mutex);
          for (const json& j : heard)
            if (found(j)) return j;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
      }
      return json();
    }
    json ask(json request) {
      const int id = request["id"];
      ws.sendText(request.dump());
      return wait_for([&](const json& j) { return j.contains("ok") && j.contains("id") && j["id"] == id; });
    }
  };
  const auto switched = [](const json& j) { return j.value("op", "") == "workspace" && !j.contains("ok"); };
  {
    Page one("ws://" + here), two("ws://" + here);
    REQUIRE(one.ask({{"id", 1}, {"op", "workspace"}})["ok"] == true);
    REQUIRE(two.ask({{"id", 1}, {"op", "open_folder"}, {"path", beta.string()}})["ok"] == true);
    const json heard = one.wait_for(switched);
    INFO(heard.dump());
    REQUIRE_FALSE(heard.is_null());
    CHECK(heard["workspace"]["root"] == beta.string());
    // the one that switched has its reply, and hears nothing more
    CHECK(two.ask({{"id", 2}, {"op", "workspace"}})["ok"] == true);
    {
      std::lock_guard lock(two.mutex);
      CHECK(std::none_of(two.heard.begin(), two.heard.end(), switched));
    }
  }
  // over HTTP, a page of alpha: refused; of beta, or naming none: served
  const auto asked = [&](const std::string& method, const std::string& path, const fs::path& on,
                         const std::string& body = "") {
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<uint16_t>(port));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    std::string out;
    if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
      std::string named;
      for (const char c : on.string()) named += c == '/' ? std::string("%2F") : std::string(1, c);
      const std::string req = method + " " + path + " HTTP/1.1\r\nHost: " + here + "\r\n" +
                              (on.empty() ? "" : "x-articula-workspace: " + named + "\r\n") +
                              "Content-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
      (void)::send(fd, req.data(), req.size(), 0);
      char buf[512];
      for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
    }
    ::close(fd);
    return out;
  };
  const std::string png("\x89PNG\r\n\x1a\n", 8);
  CHECK(asked("GET", "/api/file?path=notes.md", alpha).starts_with("HTTP/1.1 409"));
  CHECK(asked("GET", "/api/screenshot", alpha).starts_with("HTTP/1.1 409"));
  CHECK(asked("POST", "/api/screenshot?name=a.png", alpha, png).starts_with("HTTP/1.1 409"));
  CHECK_FALSE(fs::exists(beta / "screenshots"));
  CHECK_FALSE(fs::exists(alpha / "screenshots"));
  CHECK(asked("GET", "/api/file?path=notes.md", beta).ends_with("beta\n"));
  CHECK(asked("GET", "/api/file?path=notes.md", {}).ends_with("beta\n"));
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  hung_up = true;
  daemon.join();
  ::close(listener);
  fs::remove_all(tmp);
}

// paperboat#663: Podman's machine is made on the user's key, on a thread of its own: its 936 MB download doesn't hold the
// page's other calls on the same socket, each line comes as a machine.progress, the end is the reply, and the server
// ends while it is making it.
TEST_CASE("make_machine runs beside the connection's other calls, says each line, ends with its reply", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_machine_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  // the temp folder is everybody's: what another user of the computer has there is not in the way
  fs::create_directories(tmp / "temp" / "articula-machine.log");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  const fs::path cli = tmp / "paperboat", go = tmp / "go", fail = tmp / "fail", started = tmp / "started";
  std::ofstream(cli)
      << "#!/bin/sh\nif [ \"$*\" = \"runtime machine init\" ]; then\n  echo started >> " << started.string()
      << "\n  echo \"Downloading the machine image (936 MB)\"\n  while [ ! -e " << go.string()
      << " ]; do sleep 0.1; done\n  [ -e " << fail.string()
      << " ] && { echo \"paperboat: no network\" >&2; exit 1; }\n  echo \"The machine is ready\"\n  exit 0\nfi\n"
         "echo '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  // a paperboatd that hangs up on everyone: omc fails at once, and the server is in its loop (not waiting for a daemon to start)
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  std::snprintf(addr.sun_path, sizeof addr.sun_path, "%s", (tmp / "run" / "control.sock").c_str());
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(listener, 4) == 0);
  std::atomic<bool> hung_up{false};
  std::thread daemon([&] {
    for (pollfd p{listener, POLLIN, 0}; !hung_up.load(); p.revents = 0) {
      if (::poll(&p, 1, 100) != 1) continue;
      if (const int c = ::accept(listener, nullptr, nullptr); c >= 0) ::close(c);
    }
  });
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("TMPDIR", (tmp / "temp").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  ix::WebSocket ws;
  ws.setUrl("ws://" + here);
  ws.disableAutomaticReconnection();
  std::mutex mutex;
  std::vector<json> heard;
  ws.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    if (m->type != ix::WebSocketMessageType::Message) return;
    const json j = json::parse(m->str, nullptr, false);
    std::lock_guard lock(mutex);
    if (j.is_object()) heard.push_back(j);
  });
  ws.start();
  const auto wait_for = [&](const auto& found) {
    for (int i = 0; i < 300; ++i) {
      {
        std::lock_guard lock(mutex);
        for (const json& j : heard)
          if (found(j)) return j;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    return json();
  };
  const auto reply_to = [&](int id) {
    return wait_for([&](const json& j) { return j.contains("ok") && j.contains("id") && j["id"] == id; });
  };
  const auto line = [&](const std::string& text) {
    return wait_for([&](const json& j) {
      return j.value("op", "") == "runtime" && j["event"].value("event", "") == "machine.progress" &&
             j["event"].value("line", "") == text;
    });
  };
  wait_for([](const json& j) { return j.value("op", "") == "status" && j.value("state", "") == "failed"; });  // started

  // asked: its first line comes, and while it downloads another call on the same socket is answered
  ws.sendText(R"({"id": 1, "op": "make_machine"})");
  CHECK_FALSE(line("Downloading the machine image (936 MB)").is_null());
  ws.sendText(R"({"id": 2, "op": "settings"})");
  CHECK(reply_to(2).value("ok", false));  // not held behind the download
  CHECK(reply_to(1).is_null());           // it is not over
  std::ofstream(go) << "go\n";
  CHECK_FALSE(line("The machine is ready").is_null());
  const json made = reply_to(1);
  CHECK(made.value("ok", false));
  const auto logs = [&] {
    std::vector<fs::path> all;
    for (const auto& e : fs::directory_iterator(tmp / "run"))
      if (e.path().filename().string().starts_with("articula-machine-")) all.push_back(e.path());
    return all;
  };
  CHECK(logs().empty());

  // not made: the CLI's words are the reply
  {
    std::lock_guard lock(mutex);
    heard.clear();
  }
  std::ofstream(fail) << "x\n";
  ws.sendText(R"({"id": 3, "op": "make_machine"})");
  const json refused = reply_to(3);
  CHECK_FALSE(refused.value("ok", true));
  CHECK_THAT(refused.value("error", ""), Catch::Matchers::ContainsSubstring("no network"));
  // and all it said is in the file that they name, the user's alone to read
  CHECK(logs().size() == 1);
  const fs::path log = logs().empty() ? fs::path() : logs().front();
  CHECK_THAT(refused.value("error", ""), Catch::Matchers::ContainsSubstring("full log: " + log.string()));
  CHECK((fs::status(log).permissions() & fs::perms::all) == (fs::perms::owner_read | fs::perms::owner_write));

  // the server ends while it is making it: the program is told to stop, nothing waits out the download
  fs::remove(go);
  fs::remove(fail);
  ws.sendText(R"({"id": 4, "op": "make_machine"})");
  for (int i = 0; i < 100; ++i) {
    std::ifstream in(started);
    std::string all((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    if (std::count(all.begin(), all.end(), '\n') >= 3) break;  // the third making has begun
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  ::kill(pid, SIGTERM);
  int status = 0;
  bool ended = false;
  for (int i = 0; i < 100 && !ended; ++i) {
    ended = ::waitpid(pid, &status, WNOHANG) == pid;
    if (!ended) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }
  if (!ended) {
    ::kill(pid, SIGKILL);
    ::waitpid(pid, &status, 0);
  }
  CHECK(ended);
  ws.stop();
  hung_up = true;
  daemon.join();
  ::close(listener);
  fs::remove_all(tmp);
}
// #268: omc that can't start (macOS QA: no podman, docker's daemon stopped, no omc) fails with paperboatd's words, and
// the status a page hears says them: its Opening shows why, not "the Articula server went away". A fake paperboatd
// refuses every request, as one with no backend does.
TEST_CASE("a failed omc's status says why in paperboatd's words (#268)", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_why_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const std::string why = "no backend can run omc@1.27.1: podman: podman is not installed; native: omc is not on PATH";
  const NoBackend paperboatd(tmp / "run", why);
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  // a page's socket: the failed status, pushed as omc fails or sent as it opens, carries paperboatd's words
  const auto failed_status = [&] {
    ix::WebSocket ws;
    ws.setUrl("ws://" + here);
    ws.disableAutomaticReconnection();
    std::mutex mutex;
    json failed;
    ws.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
      if (m->type != ix::WebSocketMessageType::Message) return;
      const json j = json::parse(m->str, nullptr, false);
      std::lock_guard lock(mutex);
      if (j.is_object() && j.value("op", "") == "status" && j.value("state", "") == "failed") failed = j;
    });
    ws.start();
    for (int i = 0; i < 1000; ++i) {
      {
        std::lock_guard lock(mutex);
        if (!failed.is_null()) break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    ws.stop();
    std::lock_guard lock(mutex);
    return failed;
  };
  const json first = failed_status();
  INFO(first.dump());
  CHECK(first.value("error", "") == "paperboatd: " + why);
  const json later = failed_status();  // a page opened after: told at once
  INFO(later.dump());
  CHECK(later.value("error", "") == "paperboatd: " + why);
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  fs::remove_all(tmp);
}
// A message that is JSON but no request (a number, a list, an op that is not a word) is answered an error: it used to
// throw on the connection's thread, outside any try, and end the server.
TEST_CASE("a message whose op is not a word is answered an error, and the server goes on", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_badop_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  ix::WebSocket ws;
  ws.setUrl("ws://" + here);
  ws.disableAutomaticReconnection();
  std::mutex mutex;
  std::vector<json> heard;
  ws.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    if (m->type != ix::WebSocketMessageType::Message) return;
    const json j = json::parse(m->str, nullptr, false);
    std::lock_guard lock(mutex);
    if (j.is_object()) heard.push_back(j);
  });
  ws.start();
  const auto reply_to = [&](int id) {
    for (int i = 0; i < 300; ++i) {
      {
        std::lock_guard lock(mutex);
        for (const json& j : heard)
          if (j.contains("ok") && j.contains("id") && j["id"] == id) return j;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    return json();
  };
  const auto alive = [&] { return ::waitpid(pid, nullptr, WNOHANG) == 0; };
  for (int i = 0; i < 300; ++i) {  // connected: the server has said who it is
    {
      std::lock_guard lock(mutex);
      if (!heard.empty()) break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
  }
  for (const char* bad : {R"({"id": 1, "op": 5})", R"({"id": 2, "op": ["settings"]})", R"({"id": 3, "op": null})",
                          R"({"id": 4, "op": {"op": "make_machine"}})"}) {
    INFO(bad);
    ws.sendText(bad);
    const int id = json::parse(bad)["id"];
    const json said = reply_to(id);
    CHECK(said.value("ok", true) == false);
    CHECK(said.value("msg", "") == "articula.msg.bad-request");
    CHECK(alive());
  }
  // JSON that is no object has no id to answer; it is not the end of the server either
  for (const char* odd : {"5", "[1, 2]", "null", "\"settings\""}) {
    ws.sendText(odd);
    CHECK(alive());
  }
  ws.sendText(R"({"id": 9, "op": "settings"})");
  CHECK(reply_to(9).value("ok", false));  // the same connection still works
  CHECK(alive());
  ws.stop();
  ::kill(pid, SIGTERM);
  int status = 0;
  ::waitpid(pid, &status, 0);
  fs::remove_all(tmp);
}

// A push to every page held the lock of the pages' list as it sent. A send that finds its page gone runs that page's
// Close handler, which takes the same lock, with the socket's state locked; the page's own thread, closing it, held the
// state and waited for the list. The two waited for each other, and no page was answered again.
TEST_CASE("pages that go away as a status is pushed to them leave the server answering", "[server]") {
  ix::initNetSystem();
  const Folder folder("gone");
  const fs::path& tmp = folder.path;
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const NoBackend paperboatd(tmp / "run", "no backend can run omc");
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const Killed server{pid};
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  // one page that stays and asks omc for something over and over: two pushes to every page each time
  ix::WebSocket asking;
  asking.setUrl("ws://" + here);
  asking.disableAutomaticReconnection();
  const std::string ask = R"x({"id": 1, "op": "omc", "expr": "getVersion()"})x";
  std::atomic<long> answered{0};
  asking.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    if (m->type == ix::WebSocketMessageType::Open)
      for (int i = 0; i < 4; ++i) asking.sendText(ask);
    if (m->type == ix::WebSocketMessageType::Message && m->str.find(R"("id":1,)") != std::string::npos)
      ++answered, asking.sendText(ask);
  });
  asking.start();
  // some hundred times: a few pages open, then all are reset while pushes go to them
  for (int round = 0; round < 400; ++round) {
    std::vector<int> pages;
    for (int i = 1; i <= 8; ++i) {
      const long asks = answered;
      const RawPage page = open_page(port);
      if (page.fd < 0) {  // this page alone, or does the server stand still?
        const long meanwhile = answered - asks;
        FAIL("round " << round << ", page " << i << " of 8: " << page.went << "\nasks answered as it waited: "
                      << meanwhile << " (" << asks << " before)\nthe next page: " << open_page(port).went);
      }
      pages.push_back(page.fd);
    }
    for (const int fd : pages) {
      const linger reset{1, 0};
      ::setsockopt(fd, SOL_SOCKET, SO_LINGER, &reset, sizeof reset);
      ::close(fd);
      std::this_thread::sleep_for(std::chrono::microseconds(50 * (round % 7)));
    }
  }
  CHECK(answered > 100);       // pushes did go out meanwhile
  const long asks = answered;  // and still do: an ask whose answer from paperboatd went astray stops all after it
  for (int i = 0; i < 1000 && answered == asks; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(10));
  CHECK(answered > asks);
  asking.stop();
}

// A page whose window is frozen, or whose computer sleeps, takes nothing more, and a send to it waits for as long as
// that lasts. Said by the thread that sent it, with a lock held that each push and each new page needs, that one page
// kept all others from hearing anything and a new one from its greeting.
TEST_CASE("a page that reads nothing keeps no other page waiting, and is let go when far behind", "[server]") {
  ix::initNetSystem();
  const Folder folder("frozen");
  const fs::path& tmp = folder.path;
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>";
  const fs::path cli = tmp / "paperboat";
  std::ofstream(cli) << "#!/bin/sh\necho '{}'\n";
  fs::permissions(cli, fs::perms::owner_all);
  const NoBackend paperboatd(tmp / "run", "no backend can run omc");
  const int port = mo::free_port();
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", cli.c_str(), 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", std::to_string(port).c_str(), "--app",
          (tmp / "dist").c_str(), static_cast<char*>(nullptr));
    _exit(127);
  }
  const Killed server{pid};
  const std::string here = "127.0.0.1:" + std::to_string(port);
  await_server(pid, port, tmp / "server.log");
  for (int i = 0; i < 100 && paperboatd.subscribed < 0; ++i)
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(paperboatd.subscribed >= 0);
  const RawPage frozen = open_page(port, 4096);
  INFO("the frozen page: " << frozen.went);
  REQUIRE(frozen.fd >= 0);
  const timeval ten{10, 0};
  ix::WebSocket other;  // a page that reads
  other.setUrl("ws://" + here);
  other.disableAutomaticReconnection();
  std::atomic<int> heard{0};
  std::atomic<bool> open{false};
  other.setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
    if (m->type != ix::WebSocketMessageType::Message) return;
    if (m->str.find(R"("type":"server")") != std::string::npos) open = true;
    if (m->str.find("runtime.pulling") != std::string::npos) ++heard;
  });
  other.start();
  const auto within = [](std::chrono::seconds most, const auto& is) {
    for (const auto until = std::chrono::steady_clock::now() + most; std::chrono::steady_clock::now() < until;) {
      if (is()) return true;
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    return is();
  };
  REQUIRE(within(std::chrono::seconds(10), [&] { return open.load(); }));
  // 40 MB said to every page: more than the frozen page's connection and what may wait for it hold together
  const json event{{"event", "runtime.pulling"}, {"line", std::string(100'000, '.')}};
  constexpr int kEvents = 400;
  int told = 0;
  while (told < kEvents && paperboatd.tell(event)) ++told;
  CHECK(told == kEvents);
  CHECK(within(std::chrono::seconds(20), [&] { return heard == kEvents; }));
  const RawPage later = open_page(port);
  INFO("a page opened after: " << later.went);
  CHECK(later.fd >= 0);
  // it reads again: what was on its way, then its connection closes, as it has missed the rest
  ::setsockopt(frozen.fd, SOL_SOCKET, SO_RCVTIMEO, &ten, sizeof ten);
  std::vector<char> buf(1 << 16);
  std::size_t read = 0;
  ssize_t n = 0;
  while ((n = ::recv(frozen.fd, buf.data(), buf.size(), 0)) > 0) read += static_cast<std::size_t>(n);
  CHECK(n == 0);
  CHECK(read < kEvents * event.dump().size());
  ::close(frozen.fd);
  ::close(later.fd);
  other.stop();
}

// A send that finds its page gone closes the page's connection, on its own thread, while the page's thread may be about
// to read it by its number. Let go then, the number was the next connection's, and that thread read a new page's request
// or an answer of paperboatd's, which never arrived (server/cmake/patch-ixwebsocket.cmake).
TEST_CASE("a closed connection's number is no other's while its thread may still use it", "[server]") {
  int ends[2];
  REQUIRE(::socketpair(AF_UNIX, SOCK_STREAM, 0, ends) == 0);
  const timeval ten{10, 0};
  ::setsockopt(ends[1], SOL_SOCKET, SO_RCVTIMEO, &ten, sizeof ten);
  auto page = std::make_unique<ix::Socket>(ends[0]);
  page->close();
  char byte = 0;
  CHECK(::recv(ends[1], &byte, 1, 0) == 0);  // the other end hears of it at once
  CHECK(page->recv(&byte, 1) < 0);           // and it is read no more
  const int next = ::socket(AF_UNIX, SOCK_STREAM, 0);
  CHECK(next != ends[0]);
  ::close(next);
  page.reset();
  CHECK(::fcntl(ends[0], F_GETFD) == -1);
  ::close(ends[1]);
}

// Shut like that, the connection is found closed by both threads at once, and each writes why. What says it to the
// server gets a copy of the reason: it was the text itself, which the other thread was writing.
TEST_CASE("why a page's connection closed stays as it was said while another thread closes it too", "[server]") {
  int ends[2];
  REQUIRE(::socketpair(AF_UNIX, SOCK_STREAM, 0, ends) == 0);
  const std::string upgrade =
      "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";
  REQUIRE(::send(ends[1], upgrade.data(), upgrade.size(), 0) == static_cast<ssize_t>(upgrade.size()));
  auto socket = std::make_unique<ix::Socket>(ends[0]);
  std::string error;
  REQUIRE(socket->init(error));
  ix::WebSocketTransport page;
  REQUIRE(page.connectToSocket(std::move(socket), 10, false).success);
  std::string said, later;
  std::thread other;
  page.setOnCloseCallback([&](uint16_t, const std::string& why, size_t, bool) {
    if (other.joinable()) return;  // the other thread's own close
    said = why;
    other = std::thread([&] { page.close(1000, "the other thread's reason"); });
    for (int i = 0; i < 30 && why == said; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(10));
    later = why;
  });
  ::close(ends[1]);  // the page is gone
  page.dispatch(page.poll(), [](const std::string&, size_t, bool, ix::WebSocketTransport::MessageKind) {});
  REQUIRE(other.joinable());
  other.join();
  CHECK(said == "Abnormal closure");
  CHECK(later == said);
}

TEST_CASE("window count endpoint enforces its page header and origin and counts sockets", "[server]") {
  ix::initNetSystem();
  const fs::path tmp = fs::temp_directory_path() / ("articula_windows_" + std::to_string(::getpid()));
  fs::remove_all(tmp);
  fs::create_directories(tmp / "dist");
  fs::create_directories(tmp / "run");
  fs::create_directories(tmp / "home");
  std::ofstream(tmp / "dist" / "index.html") << "<!doctype html><html></html>\n";
  const int port = mo::free_port();
  const std::string p = std::to_string(port), here = "127.0.0.1:" + p;
  const pid_t pid = fork();
  REQUIRE(pid >= 0);
  if (pid == 0) {
    setenv("PAPERBOATD", "/bin/false", 1);
    setenv("PAPERBOAT_RUNTIME_DIR", (tmp / "run").c_str(), 1);
    setenv("PAPERBOAT_HOME", (tmp / "home").c_str(), 1);
    setenv("PAPERBOAT_BIN", "/bin/false", 1);
    say_into(tmp / "server.log");
    execl(ARTICULA_SERVER_BIN, ARTICULA_SERVER_BIN, "--port", p.c_str(), "--app", (tmp / "dist").c_str(),
          static_cast<char*>(nullptr));
    _exit(127);
  }
  await_server(pid, port, tmp / "server.log");
  auto stop = [&] {
    kill(pid, SIGTERM);
    int st = 0;
    waitpid(pid, &st, 0);
    fs::remove_all(tmp);
  };
  auto post_win = [&](const std::string& query) {
    const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<uint16_t>(port));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    std::string out;
    if (::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0) {
      const std::string req = "POST /__paperboat/window?" + query + " HTTP/1.1\r\nHost: " + here +
                              "\r\nOrigin: http://" + here +
                              "\r\nX-Paperboat-Page: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
      (void)::send(fd, req.data(), req.size(), 0);
      char buf[512];
      for (ssize_t n; (n = ::recv(fd, buf, sizeof buf, 0)) > 0;) out.append(buf, static_cast<std::size_t>(n));
    }
    ::close(fd);
    return out;
  };
  try {
    // Missing X-Paperboat-Page header -> 405; wrong Origin -> 403
    CHECK(status_of(port, "POST", "/__paperboat/window?page=p1", here, "http://" + here).starts_with("HTTP/1.1 405 "));
    CHECK(status_of(port, "POST", "/__paperboat/window?page=p1", here, "http://elsewhere.example") ==
          "HTTP/1.1 403 Forbidden");

    // Plain POST with X-Paperboat-Page: 1 counts the page
    const std::string r1 = post_win("page=p1&tab=t1");
    CHECK(r1.starts_with("HTTP/1.1 200 OK"));
    const auto body_at = r1.find("\r\n\r\n");
    REQUIRE(body_at != std::string::npos);
    CHECK(json::parse(r1.substr(body_at + 4)).value("windows", 0) == 1);

    // WebSocket from another origin is rejected; own page socket joins and replaces the plain request count
    auto refused = open_from(port, "http://elsewhere.example");
    CHECK(refused.closed != 0);

    std::atomic<int> ws1_last{0}, ws2_last{0};
    auto connect_win = [&](const std::string& query, std::atomic<int>& last) {
      auto ws = std::make_unique<ix::WebSocket>();
      ws->setUrl("ws://" + here + "/__paperboat/window?" + query);
      ws->disableAutomaticReconnection();
      ws->setExtraHeaders({{"Origin", "http://" + here}});
      ws->setOnMessageCallback([&](const ix::WebSocketMessagePtr& m) {
        if (m->type != ix::WebSocketMessageType::Message) return;
        const json j = json::parse(m->str, nullptr, false);
        if (j.is_object() && j.contains("windows")) last = j["windows"].get<int>();
      });
      ws->start();
      return ws;
    };
    auto w1 = connect_win("page=p1&tab=t1", ws1_last);
    for (int i = 0; i < 50 && ws1_last.load() != 1; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(50));
    CHECK(ws1_last.load() == 1);

    auto w2 = connect_win("page=p2&tab=t2", ws2_last);
    for (int i = 0; i < 50 && (ws1_last.load() != 2 || ws2_last.load() != 2); ++i)
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    CHECK(ws1_last.load() == 2);
    CHECK(ws2_last.load() == 2);

    w1->stop();
    for (int i = 0; i < 50 && ws2_last.load() != 1; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(50));
    CHECK(ws2_last.load() == 1);
    w2->stop();
  } catch (...) {
    stop();
    throw;
  }
  stop();
}
#endif
