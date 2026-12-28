#pragma once

// /__paperboat/pbr/…: Paperboat's results service for the page (results.cpp).

#include <string>
#include <string_view>

#include <ixwebsocket/IXHttp.h>
#include <paperboat/pbr/relay.hpp>

namespace articula {

// The door to it, for as long as the server on `port` runs. Made once it is known whether this is a shared hub's server,
// whose kept runs have a place of their own (run_spool).
class Results {
 public:
  explicit Results(int port);

  // Whether a request for `path` is its own.
  static bool serves(std::string_view path) { return paperboat::pbr::Relay::serves(path); }

  // The answer, which goes to the page as it comes. The server has asked who the page is; `person`: a guest's name, which
  // the mark of a change says.
  ix::HttpResponsePtr answer(const ix::HttpRequestPtr& request, const std::string& person = {});

 private:
  int port_;
  // One to read by and one to write by: what a guest may not write is looked up only for what may write, and an answer
  // that goes on (events) keeps its folder meanwhile.
  paperboat::pbr::Relay reading_, writing_;
};

}  // namespace articula
