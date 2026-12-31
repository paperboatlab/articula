#pragma once

// /__paperboat/pbr/…: Paperboat's results service for the page (results.cpp).

#include <memory>
#include <string>
#include <string_view>

#include <ixwebsocket/IXHttp.h>
#include <paperboat/pbr/relay.hpp>

namespace articula {

// What a plain request for an event stream is answered: held open it would keep one of the six connections a browser
// has to this address. A page's socket that could not open asks, and learns that it is to try again.
ix::HttpResponsePtr socket_only();

// The door to it, for as long as the server on `port` runs. Made once it is known whether this is a shared hub's server,
// whose kept runs have a place of their own (run_spool).
class Results {
 public:
  explicit Results(int port);

  // Whether a request for `path` is its own.
  static bool serves(std::string_view path) { return paperboat::pbr::Relay::serves(path); }
  // Whether it is the service's event stream that `target` asks for, which is read over a WebSocket only (events).
  static bool news(std::string_view target) { return target.substr(0, target.find('?')) == "/__paperboat/pbr/events"; }

  // The answer, which goes to the page as it comes. The server has asked who the page is; `person`: a guest's name, which
  // the mark of a change says.
  ix::HttpResponsePtr answer(const ix::HttpRequestPtr& request, const std::string& person = {});

  // The service's answer to the event stream a page's socket asks for (live_share.hpp), checked as a request is.
  std::unique_ptr<paperboat::pbr::ServiceAnswer> events(const std::string& uri, const ix::WebSocketHttpHeaders& headers,
                                                        const std::string& person = {});

 private:
  int port_;
  // One to read by and one to write by: what a guest may not write is looked up only for what may write, and an answer
  // that goes on (events) keeps its folder meanwhile.
  paperboat::pbr::Relay reading_, writing_;
};

}  // namespace articula
