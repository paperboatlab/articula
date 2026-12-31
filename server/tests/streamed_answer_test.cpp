// An answer whose body is sent as it comes (HttpResponse::stream, cmake/patch-ixwebsocket.cmake), in a server of the
// library alone: each part arrives whole, however large, and the answer ends with its page and with its server.

#include "support.hpp"

#ifndef _WIN32
#include <ctime>
#include <functional>
#include <sys/time.h>

#include <ixwebsocket/IXHttpServer.h>

#include "../src/ops.hpp"

using namespace std::chrono_literals;

namespace {

using Send = std::function<bool(const std::string&)>;
using Stream = std::function<bool(const Send&)>;

// Larger than any send buffer of the system's, with no two pieces alike.
std::string large(std::size_t bytes) {
  std::string out;
  for (std::size_t i = 0; out.size() < bytes; ++i) out += std::to_string(i) + "\r\n";
  return out;
}

// Answers every request with `stream`'s body.
struct Server {
  std::unique_ptr<ix::HttpServer> http;
  int port = 0;

  explicit Server(Stream stream) {
    ix::initNetSystem();
    for (int i = 0; i < 50 && !http; ++i) {
      port = mo::free_port();  // another one, if one was taken before the server had it
      http = std::make_unique<ix::HttpServer>(port, "127.0.0.1");
      if (!http->listen().first) http.reset();
    }
    REQUIRE(http);
    http->setOnConnectionCallback(
        [stream = std::move(stream)](const ix::HttpRequestPtr&, const std::shared_ptr<ix::ConnectionState>&) {
          auto answer = std::make_shared<ix::HttpResponse>(200, "OK");
          answer->stream = stream;
          return answer;
        });
    http->start();
  }
};

// A page that has asked, and reads when it is told to. It waits 20 s for a byte, so a test ends.
struct Page {
  int fd = ::socket(AF_INET, SOCK_STREAM, 0);

  explicit Page(int port) {
    const int small = 32 << 10;  // of what is under way, little is in the page's own buffer
    ::setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &small, sizeof small);
    const timeval wait{20, 0};
    ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof wait);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<uint16_t>(port));
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    REQUIRE(::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
    const std::string ask = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
    REQUIRE(::send(fd, ask.data(), ask.size(), 0) == static_cast<ssize_t>(ask.size()));
  }
  ~Page() { leave(); }
  void leave() {
    if (fd != -1) ::close(fd);
    fd = -1;
  }

  // What comes until the connection ends, `most` bytes of it.
  std::string read(std::size_t most = std::string::npos) const {
    std::string out;
    char piece[16 << 10];
    while (out.size() < most) {
      const ssize_t n = ::recv(fd, piece, std::min(sizeof piece, most - out.size()), 0);
      if (n <= 0) break;
      out.append(piece, static_cast<std::size_t>(n));
    }
    return out;
  }
};

struct Body {
  std::string text;
  int parts = 0;
  bool whole = false;  // its end came
};

Body body_of(const std::string& answer) {
  const auto head = answer.find("\r\n\r\n");
  REQUIRE(head != std::string::npos);
  CHECK(answer.substr(0, head).find("Transfer-Encoding: chunked") != std::string::npos);
  CHECK(answer.substr(0, head).find("Content-Length") == std::string::npos);
  Body body;
  for (auto at = head + 4; at < answer.size();) {
    const auto line = answer.find("\r\n", at);
    if (line == std::string::npos) break;
    const std::size_t size = std::stoul(answer.substr(at, line - at), nullptr, 16);
    if (size == 0) {
      body.whole = answer.substr(line) == "\r\n\r\n";
      break;
    }
    if (answer.size() < line + 2 + size + 2) break;
    body.text += answer.substr(line + 2, size);
    ++body.parts;
    at = line + 2 + size + 2;
  }
  return body;
}

double seconds_of_this_thread() {
  timespec t{};
  ::clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
  return static_cast<double>(t.tv_sec) + static_cast<double>(t.tv_nsec) / 1e9;
}

}  // namespace

TEST_CASE("a streamed answer sends a part larger than the send buffer whole, and waits for a slow page", "[server]") {
  const std::string first = large(24 << 20);
  std::promise<double> worked;
  Server server([&](const Send& send) {
    const double before = seconds_of_this_thread();
    const bool sent = send(first);
    worked.set_value(seconds_of_this_thread() - before);
    return sent && send("") && send("the last");  // an empty part sends nothing, and never the end
  });
  const Page page(server.port);
  std::this_thread::sleep_for(1500ms);  // the page is busy: the answer waits for it, and does no work meanwhile
  const Body body = body_of(page.read());
  CHECK(body.whole);
  CHECK(body.parts == 2);
  CHECK((body.text == first + "the last"));
  CHECK(worked.get_future().get() < 1.0);
}

TEST_CASE("a page that goes away ends its streamed answer", "[server]") {
  std::promise<bool> over;
  auto ended = over.get_future();
  Server server([&](const Send& send) {
    const std::string part = large(64 << 10);
    while (send(part)) {}
    over.set_value(send(part));  // and it stays so
    return true;
  });
  Page page(server.port);
  CHECK(page.read(1 << 20).size() == 1 << 20);
  CHECK(ended.wait_for(0s) == std::future_status::timeout);
  page.leave();
  REQUIRE(ended.wait_for(20s) == std::future_status::ready);
  CHECK_FALSE(ended.get());
}

TEST_CASE("a server that stops ends its streamed answers", "[server]") {
  std::atomic<int> begun = 0;
  std::atomic<bool> late = false;  // the server did not stop: the test ends all the same
  Server server([&](const Send& send) {
    // the first page's answer waits for room, the second's for something to send
    if (begun++ == 0) {
      const std::string part = large(64 << 10);
      while (send(part) && !late) {}
    } else {
      while (send("") && !late) std::this_thread::sleep_for(5ms);
    }
    return true;
  });
  const Page full(server.port);
  while (begun < 1) std::this_thread::sleep_for(1ms);
  const Page idle(server.port);
  while (begun < 2) std::this_thread::sleep_for(1ms);
  auto stopped = std::async(std::launch::async, [&] { server.http->stop(); });
  const bool in_time = stopped.wait_for(20s) == std::future_status::ready;
  CHECK(in_time);
  late = !in_time;
  CHECK_FALSE(body_of(full.read()).whole);
}

TEST_CASE("a streamed answer that breaks off has no end, so no page takes it for the whole", "[server]") {
  Server server([](const Send& send) {
    send("half of it");
    return false;
  });
  const Body body = body_of(Page(server.port).read());
  CHECK(body.text == "half of it");
  CHECK_FALSE(body.whole);
}
#endif
