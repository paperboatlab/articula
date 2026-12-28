// /__paperboat/pbr/…: the results service (paperboat's docs/pbr/api.md) for the page. What the page asks goes to
// paperboatd's service by paperboat::pbr::Relay, which knows one folder: the one that is open. Every route that reads or
// writes a .pbr is the service's; here is only what the page, or a shared hub's guest, may do with it: with the folder's
// files, and with the runs that this server keeps.

#include "results.hpp"

#include <algorithm>
#include <cctype>
#include <functional>
#include <memory>
#include <optional>
#include <string>

#include "kept.hpp"
#include "state.hpp"

namespace articula {

namespace {

namespace pbr = paperboat::pbr;

std::string lower(std::string s) {
  std::ranges::transform(s, s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return s;
}

// The folder or hub that is open, and what is never written in it: an example, and for a guest the hub's packages and a
// hub inside it (hosts_places). A hidden folder, as .paperboat, is no .pbr's place: the service refuses it. To `read`
// no right to write is asked for, and what a guest may not write isn't looked up.
std::optional<pbr::Relay::Open> opened(bool read) {
  const auto& shared = server_state().shared;
  const Place place = current_place();
  const fs::path root = shared ? shared->root : place.root;
  if (root.empty()) return std::nullopt;
  pbr::Relay::Open open{real_path(root), !read && !example_at(root)};
  if (!open.write) return open;
  for (const fs::path& examples : example_folders().roots) {
    const std::string in = examples.lexically_relative(open.folder).generic_string();
    if (!in.empty() && in != "." && !in.starts_with("..")) open.readonly_paths.push_back(in);
  }
  if (shared) {
    try {
      const auto kept = hosts_places(*shared);
      open.readonly_paths.insert(open.readonly_paths.end(), kept.begin(), kept.end());
    } catch (const std::exception&) {  // hub.toml can't be read: nothing says which folders are packages
      open.write = false;
    }
  }
  return open;
}

pbr::Client service() { return pbr::Client(paperboat_runtime_dir() / "pbr.sock", start_paperboatd); }

// The open folder, and this server's own kept runs, which a page reads and saves by what the list of them says
// (kept.hpp): it lists none there, and changes and removes none.
pbr::Relay::Options asks(bool read) {
  return {.open = [read] { return opened(read); }, .spool = run_spool(), .runs_by_name = true};
}

}  // namespace

Results::Results(int port) : port_(port), reading_(service(), asks(true)), writing_(service(), asks(false)) {}

ix::HttpResponsePtr Results::answer(const ix::HttpRequestPtr& request, const std::string& person) {
  pbr::Relay::Request asked{.method = request->method, .target = request->uri, .headers = {}, .body = request->body};
  asked.port = static_cast<std::uint16_t>(port_);
  for (const auto& [name, value] : request->headers) asked.headers[lower(name)] = value;
  asked.person = person;
  const bool reads = request->method == "GET" || request->method == "HEAD";
  const auto answer = std::make_shared<pbr::ServiceAnswer>((reads ? reading_ : writing_).answer(asked));
  auto out = std::make_shared<ix::HttpResponse>(answer->status, answer->status < 400 ? "OK" : "Refused");
  for (const auto& [name, value] : answer->headers)
    if (name != "content-length" && name != "trailer")
      out->headers[name] = value;  // it goes in chunks, with none after
  if (request->method != "HEAD" && answer->status != 204 && answer->status != 304)
    out->stream = [answer](const std::function<bool(const std::string&)>& send) {
      for (std::string piece; answer->next(piece);)
        if (!send(piece)) return false;
      return true;
    };
  return out;
}

}  // namespace articula
