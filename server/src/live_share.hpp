// The host's window while a `paperboat share` of the open hub runs (paperboat::shares). The share has the live copy of
// the hub's models, so this server passes the page's live requests on to it, and joins the page's live WebSockets to it.
// Only the live text goes through the share: running, settings, packages and files outside the hub stay with this server.

#pragma once

#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <paperboat/shares/shares.hpp>

#include "ops.hpp"
#include "outbox.hpp"

namespace articula {

// The running share of the open hub, with Articula's models live in it: none when there is none, or no hub is open.
std::optional<paperboat::shares::Share> open_share();

// Tells the share of the open hub, if one runs, which of its files and folders this server renamed or moved, or put in
// the trash (`to` empty), so that every window on such a file hears of it. A Paperboat whose share doesn't pass this on
// answers 404.
void tell_share(const std::vector<std::pair<fs::path, fs::path>>& gone);

// What a page is told of it: {"op": "share", "hub": its id, or null}. The page's live routes are then under live/<hub>/.
json share_message(const std::optional<paperboat::shares::Share>& share);

// `POST /live/<hub>/<route>`, passed on to the share of that hub, and its answer: 404 for anything that is no live route
// of a page, 503 when that hub has no share.
paperboat::shares::Answer pass_live(const std::string& path, const std::string& body);

// A WebSocket of the page at `live/<hub>/events?window=` or `live/<hub>/socket?window=`, joined to the share's until
// either ends. Events come as messages, after "open" once the share has the stream; the socket's go both ways. The page's
// is closed with 1000 when the share ends it, else with 4000 and the status the share refused it with (503: no share).
class LiveRelay {
 public:
  // None when there is nothing to join `uri` to; the page's socket is then closed. Nothing is handed to the page before
  // start().
  static std::unique_ptr<LiveRelay> open(const std::string& uri, std::shared_ptr<Outbox> page);
  void start();
  ~LiveRelay();
  LiveRelay(const LiveRelay&) = delete;
  LiveRelay& operator=(const LiveRelay&) = delete;

  // What the page says on its socket.
  void heard(const std::string& text);

 private:
  explicit LiveRelay(std::shared_ptr<Outbox> page) : page_(std::move(page)) {}

  const std::shared_ptr<Outbox> page_;
  std::unique_ptr<paperboat::shares::Events> events_;
  std::unique_ptr<paperboat::shares::Socket> socket_;
  std::thread reader_;  // hands what the share says to the page
};

}  // namespace articula
