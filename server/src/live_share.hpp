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

#include <paperboat/pbr/client.hpp>
#include <paperboat/shares/shares.hpp>

#include "ops.hpp"
#include "outbox.hpp"
#include "shared.hpp"

namespace articula {

// The running share of the open hub, with Articula's models live in it: none when there is none, or no hub is open.
std::optional<paperboat::shares::Share> open_share();

// Tells the share of the open hub, if one runs, what this server did to its files and folders (moved_said of shared.hpp),
// so that every window on such a file hears of it. A Paperboat whose share doesn't pass this on answers 404.
void tell_share(const std::vector<Moved>& moved);

// What a page is told of it: {"op": "share", "hub": its id, or null}. The page's live routes are then under live/<hub>/.
json share_message(const std::optional<paperboat::shares::Share>& share);

// `POST /live/<hub>/<route>`, passed on to the share of that hub, and its answer: 404 for anything that is no live route
// of a page, 503 when that hub has no share.
paperboat::shares::Answer pass_live(const std::string& path, const std::string& body);

// A WebSocket of the page that this server hands something on through: at `live/<hub>/events?window=` or
// `live/<hub>/socket?window=`, joined to the share's until either ends, or the results service's event stream (news).
// An event stream's messages are its text, the first once it is there; the socket's go both ways. The page's is closed
// with 1000 when the stream ends, with 4000 and the status it was refused with, and with 1011 or 1013 where the page
// should try again.
class LiveRelay {
 public:
  // None when there is nothing to join `uri` to; the page's socket is then closed. Nothing is handed to the page before
  // start().
  static std::unique_ptr<LiveRelay> open(const std::string& uri, std::shared_ptr<Outbox> page);
  // The results service's event stream: `answer` is what it said to the page's request (Results::events).
  static std::unique_ptr<LiveRelay> news(std::unique_ptr<paperboat::pbr::ServiceAnswer> answer,
                                         std::shared_ptr<Outbox> page);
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
  std::unique_ptr<paperboat::pbr::ServiceAnswer> news_;
  std::thread reader_;  // hands what the share says to the page
};

}  // namespace articula
