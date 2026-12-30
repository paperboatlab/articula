#include "live_share.hpp"

#include "common.hpp"

namespace articula {

namespace shares = paperboat::shares;

namespace {

// A value of a query, as a request line has it.
std::string escaped(const std::string& value) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  std::string out;
  for (const char c : value) {
    const auto b = static_cast<unsigned char>(c);
    if (std::isalnum(b) || c == '-' || c == '_' || c == '.') out += c;
    else out += '%', out += kHex[b >> 4], out += kHex[b & 15];
  }
  return out;
}

// The share of `hub`, if that is the open one.
std::optional<shares::Share> share_of(const std::string& hub) {
  auto share = open_share();
  if (share && share->hub != hub) share.reset();
  return share;
}

// Who the host is in the share ("host", or their person's id once a link has made them one, so it is asked each time):
// its events are only for who asks as that.
std::optional<std::string> who_am_i(const shares::Share& share) {
  const auto answer = shares::pass_on(share, {"GET", "/auth/people", {}, {}});
  // Paperboat 0.17 has no such route on the socket, and there the host is "host"
  if (answer.status == 404) return "host";
  const auto said = json::parse(answer.body, nullptr, false);
  if (answer.status != 200 || !said.is_object() || !said.contains("me") || !said["me"].is_string()) return std::nullopt;
  return said["me"].get<std::string>();
}

}  // namespace

std::optional<shares::Share> open_share() {
  const Place place = current_place();
  if (place.kind != "hub") return std::nullopt;
  auto share = shares::find(paperboat_runtime_dir(), place.root);
  if (share && (share->hub != place.hub || !share->live.contains("articula"))) share.reset();
  return share;
}

void tell_share(const std::vector<Moved>& moved) {
  const auto share = open_share();
  if (!share) return;
  shares::pass_on(*share, {"POST",
                           "/articula/live/moved",
                           {{"content-type", "application/json"}},
                           json{{"moved", moved_said(current_place().root, moved)}}.dump()});
}

json share_message(const std::optional<shares::Share>& share) {
  return {{"op", "share"}, {"hub", share ? json(share->hub) : json()}};
}

shares::Answer pass_live(const std::string& path, const std::string& body) {
  static const std::regex asked("/live/([^/]+)/(join|steps|save|keep|here|leave)");
  std::smatch at;
  const shares::Answer gone{503, {{"cache-control", "no-store"}, {"content-type", "application/json"}}, "{}"};
  if (!std::regex_match(path, at, asked)) return {404, {}, {}};
  const auto share = share_of(at[1]);
  if (!share) return gone;
  auto answer =
      shares::pass_on(*share, {"POST", "/articula/live/" + at[2].str(), {{"content-type", "application/json"}}, body});
  // gone while it was asked: the page reads JSON of every answer
  if (answer.status == 503 && answer.body.empty()) return gone;
  return answer;
}

std::unique_ptr<LiveRelay> LiveRelay::open(const std::string& uri, std::shared_ptr<Outbox> page) {
  static const std::regex asked(R"(/live/([^/?]+)/(events|socket)\?window=([a-f0-9-]{36}))");
  std::smatch at;
  if (!std::regex_match(uri, at, asked)) return nullptr;
  const auto share = share_of(at[1]);
  if (!share) return nullptr;
  const std::string window = at[3];
  std::unique_ptr<LiveRelay> relay(new LiveRelay(std::move(page)));
  if (at[2] == "events") {
    const auto me = who_am_i(*share);
    if (!me) return nullptr;
    relay->events_ =
        std::make_unique<shares::Events>(*share, "/articula/live/events?window=" + window + "&actor=" + escaped(*me));
  } else {
    relay->socket_ = std::make_unique<shares::Socket>(*share, "/articula/live/socket?window=" + window);
    if (!relay->socket_->open()) return nullptr;
  }
  return relay;
}

std::unique_ptr<LiveRelay> LiveRelay::news(std::unique_ptr<paperboat::pbr::ServiceAnswer> answer,
                                           std::shared_ptr<Outbox> page) {
  std::unique_ptr<LiveRelay> relay(new LiveRelay(std::move(page)));
  relay->news_ = std::move(answer);
  return relay;
}

void LiveRelay::start() {
  reader_ = std::thread([this] {  // ends before this does: the destructor joins it
    const auto refused = [this](int status) {
      // signed out or not allowed: for good. Anything else, a share or a service on its way back, is tried again
      page_->close(static_cast<std::uint16_t>(status == 401 || status == 403 ? 4000 + status : 1011));
    };
    if (events_) {
      const int status = events_->read(
          [this](const std::string& data) {
            page_->say("data: " + data + "\n\n");
            return true;
          },
          [this] { page_->say(":\n\n"); });
      if (status == 200) page_->close(1000);
      else refused(status);
    } else if (news_) {
      if (news_->status != 200) return page_->close(static_cast<std::uint16_t>(4000 + news_->status));
      page_->say(":\n\n");
      try {
        std::string said, piece;
        while (news_->next(piece)) {
          said += piece;
          // whole lines only: a piece may end within a character
          const auto end = said.rfind('\n');
          if (end == std::string::npos) continue;
          page_->say(said.substr(0, end + 1));
          said.erase(0, end + 1);
        }
        page_->close(1000);
      } catch (const std::exception&) {  // the service went, or the page did (stop)
        page_->close(1011);
      }
    } else {
      while (const auto said = socket_->receive()) page_->say(*said);
      page_->close(1000);
    }
  });
}

LiveRelay::~LiveRelay() {
  if (events_) events_->close();
  if (socket_) socket_->close();
  if (news_) news_->stop();
  if (reader_.joinable()) reader_.join();
}

void LiveRelay::heard(const std::string& text) {
  if (socket_) socket_->send(text);
}

}  // namespace articula
