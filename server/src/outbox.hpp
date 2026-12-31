// What any thread says to one page (a status, a log line, the run), sent in that order by a thread of the page's own.
// A page that reads nothing (its window frozen, its computer asleep) fills its connection, and a send to it then waits
// for as long as that lasts. It holds up this thread alone: sent by who said it, it kept every other page from hearing
// more, and a new one from its greeting.

#pragma once

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>

#include <ixwebsocket/IXWebSocket.h>

namespace articula {

class Outbox {
 public:
  explicit Outbox(std::shared_ptr<ix::WebSocket> socket)
      : socket_(std::move(socket)), thread_([this] { send_all(); }) {}
  // Not on its own thread: a send that finds the page gone runs the socket's Close handler there, which only ends it.
  ~Outbox() {
    end();
    thread_.join();
  }
  Outbox(const Outbox&) = delete;
  Outbox& operator=(const Outbox&) = delete;

  // Never waits for the page.
  void say(std::string text) {
    std::lock_guard lock(mutex_);
    if (over_) return;
    unread_ += text.size();
    texts_.push_back(std::move(text));
    ++said_;
    if (unread_ > kMost) behind_ = true, finish();
    changed_.notify_all();
  }
  // Until all said before now is sent: the page's own thread answers it after that, as the page expects.
  void wait() {
    std::unique_lock lock(mutex_);
    changed_.wait(lock, [this, last = said_] { return over_ || sent_ >= last; });
  }
  // After all said before now is sent, the connection is closed with `code`.
  void close(std::uint16_t code) {
    wait();
    socket_->close(code);
  }
  // The page is gone: nothing more is sent.
  void end() {
    std::lock_guard lock(mutex_);
    finish();
    changed_.notify_all();
  }

 private:
  // What may wait for one page. One that leaves more unread is let go once it reads again: it has missed some.
  static constexpr std::size_t kMost = 16 * 1024 * 1024;

  void finish() {
    over_ = true;
    texts_.clear();
  }
  void send_all() {
    std::unique_lock lock(mutex_);
    for (;;) {
      changed_.wait(lock, [this] { return over_ || !texts_.empty(); });
      if (over_) break;
      const std::string text = std::move(texts_.front());
      texts_.pop_front();
      lock.unlock();
      socket_->sendText(text);
      lock.lock();
      unread_ -= text.size();
      ++sent_;
      changed_.notify_all();
    }
    const bool behind = behind_;
    lock.unlock();
    if (behind) socket_->close(1013, "too much left unread");
  }

  const std::shared_ptr<ix::WebSocket> socket_;
  std::mutex mutex_;  // guards the rest; nothing is sent while it is held
  std::condition_variable changed_;
  std::deque<std::string> texts_;
  std::size_t unread_ = 0;  // bytes, the text on its way too
  std::size_t said_ = 0, sent_ = 0;
  bool over_ = false, behind_ = false;
  std::thread thread_;  // last: it uses the others
};

}  // namespace articula
