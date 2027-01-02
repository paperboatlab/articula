// The transport for articula/0: the only file in engine/modelica that knows sockets.

#include "ops.hpp"
#include "live_share.hpp"
#include "rig.hpp"
#include "shape_files.hpp"
#include "outbox.hpp"
#include "state.hpp"

#include "articula/server.hpp"
#include "articula/guard.hpp"
#include "articula/said.hpp"

#include <cmath>
#include <ctime>
#include <shared_mutex>

#include "common.hpp"

#ifdef _WIN32
#include <io.h>
#endif

#include <ixwebsocket/IXHttpServer.h>
#include <ixwebsocket/IXNetSystem.h>
#include <nlohmann/json.hpp>
#include <paperboat/local/local.hpp>
#include <paperboat/session/session.hpp>

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "results.hpp"
#include "text.hpp"

namespace articula {

ServerState& server_state() {
  static ServerState one;
  return one;
}

namespace {

// SIGTERM/SIGINT: a flag the serve loop polls, then stops omc. A handler cannot take locks or
// talk to omc itself, and ixwebsocket's own handlers shouldn't decide when omc goes.
std::atomic<bool> stop_requested{false};

extern "C" void request_stop(int) { stop_requested.store(true, std::memory_order_relaxed); }

void forget_env(const char* name) {
#ifdef _WIN32
  _putenv_s(name, "");
#else
  ::unsetenv(name);
#endif
}

// A shared hub's server ends with the front that started it, however that ends: its stdin is the front's pipe.
void stop_with_stdin() {
  std::thread([] {
    char heard[64];
    for (;;) {
#ifdef _WIN32
      if (_read(0, heard, sizeof heard) <= 0) break;
#else
      const auto n = ::read(0, heard, sizeof heard);
      if (n == 0 || (n < 0 && errno != EINTR)) break;
#endif
    }
    request_stop(0);
  }).detach();
}

}  // namespace

namespace {

// Text that isn't UTF-8 (a log line, a file name) becomes U+FFFD rather than an exception: nlohmann's dump() throws
// on it, and a throw here ended the server.
std::string dumped(const json& message) { return message.dump(-1, ' ', false, json::error_handler_t::replace); }

}  // namespace

// A message for the page; a shared hub's page gets none of the host's paths (shared.hpp).
std::string wire(const json& message) {
  const auto& shared = server_state().shared;
  return shared ? dumped(guest_paths(*shared, message)) : dumped(message);
}

namespace {

// Who this server is (the kit's ServerHello): a new id each start, first on each WebSocket and on every HTTP answer
// (X-Paperboat-Server). A page opened from another start, whose server stopped and left it the port, hears another id
// and stops (the kit's ServerGone); a request it makes naming another id is refused (409), so nothing of it lands here.
const std::string& server_id() {
  static const std::string id = [] {
    std::random_device random;
    std::string made;
    static constexpr char kHex[] = "0123456789abcdef";
    for (int i = 0; i < 4; ++i)
      for (unsigned v = random(), b = 0; b < 8; ++b, v >>= 4) made += kHex[v & 15];
    return made;
  }();
  return id;
}

constexpr const char* kServerHeader = "X-Paperboat-Server";

}  // namespace

// `error`: why omc failed, sent only then: the page says it instead of "the server went away" (#268).
std::string status(OmcState state, const std::string& version, const std::string& mode, const std::string& error) {
  json m{{"op", "status"}, {"state", name(state)}, {"version", version}, {"mode", mode}};
  if (!error.empty()) m["error"] = error;
  return wire(m);
}

namespace {

bool valid_utf8(std::string_view s) {
  for (std::size_t i = 0; i < s.size();) {
    const auto c = static_cast<unsigned char>(s[i]);
    const std::size_t n = c < 0x80 ? 1 : (c >> 5) == 0x6 ? 2 : (c >> 4) == 0xE ? 3 : (c >> 3) == 0x1E ? 4 : 0;
    if (n == 0 || i + n > s.size()) return false;
    for (std::size_t k = 1; k < n; ++k)
      if ((static_cast<unsigned char>(s[i + k]) >> 6) != 0x2) return false;
    if (n == 2 && c < 0xC2) return false;  // overlong
    if (n == 3) {
      const auto d = static_cast<unsigned char>(s[i + 1]);
      if ((c == 0xE0 && d < 0xA0) || (c == 0xED && d >= 0xA0)) return false;  // overlong, or a surrogate
    }
    if (n == 4) {
      const auto d = static_cast<unsigned char>(s[i + 1]);
      if ((c == 0xF0 && d < 0x90) || c > 0xF4 || (c == 0xF4 && d >= 0x90)) return false;
    }
    i += n;
  }
  return true;
}

}  // namespace

// A .mo file as text for the editor: UTF-8, as the Modelica specification has it; a file that isn't (an older
// library's Latin-1) is read as Latin-1, so its é shows, and is saved back as UTF-8.
std::string as_utf8(std::string bytes) {
  if (valid_utf8(bytes)) return bytes;
  std::string out;
  out.reserve(bytes.size() + bytes.size() / 8);
  for (const char ch : bytes) {
    const auto c = static_cast<unsigned char>(ch);
    if (c < 0x80) out += ch;
    else out += static_cast<char>(0xC0 | (c >> 6)), out += static_cast<char>(0x80 | (c & 0x3F));
  }
  return out;
}

// A query's value as it was before the page escaped it (encodeURIComponent): %XX back to its byte; a bad escape stays.
std::string unescape(std::string_view s) {
  std::string out;
  out.reserve(s.size());
  const auto hex = [](char c) {
    return c >= '0' && c <= '9'   ? c - '0'
           : c >= 'a' && c <= 'f' ? c - 'a' + 10
           : c >= 'A' && c <= 'F' ? c - 'A' + 10
                                  : -1;
  };
  for (std::size_t i = 0; i < s.size(); ++i) {
    const int hi = s[i] == '%' && i + 2 < s.size() ? hex(s[i + 1]) : -1, lo = hi < 0 ? -1 : hex(s[i + 2]);
    if (lo < 0) {
      out += s[i];
      continue;
    }
    out += static_cast<char>(hi * 16 + lo);
    i += 2;
  }
  return out;
}

namespace {

ix::HttpResponsePtr respond(int code, const std::string& type, std::string body) {
  ix::WebSocketHttpHeaders headers;
  headers["Content-Type"] = type;
  headers["Cache-Control"] = "no-cache";
  return std::make_shared<ix::HttpResponse>(code,
                                            code == 200   ? "OK"
                                            : code == 403 ? "Forbidden"
                                            : code == 409 ? "Conflict"
                                            : code == 415 ? "Unsupported Media Type"
                                                          : "Not Found",
                                            ix::HttpErrorCode::Ok, headers, std::move(body));
}

// The page's policy: its own script files run, its worker among them, and no other script.
constexpr const char* kPagePolicy = "script-src 'self'; object-src 'none'; base-uri 'none'";

// Whether a request says its body is JSON, in any letter case and with or without parameters.
bool says_json(const ix::WebSocketHttpHeaders& headers) {
  const auto said = headers.find("Content-Type");
  if (said == headers.end()) return false;
  std::string type = said->second.substr(0, said->second.find(';'));
  std::erase_if(type, [](unsigned char c) { return std::isspace(c); });
  std::ranges::transform(type, type.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return type == "application/json";
}

// This server by this computer's name: localhost, 127.0.0.1 or [::1], at its own port.
bool local_name(std::string_view host, int port) {
  for (const std::string_view name : {"localhost", "127.0.0.1", "[::1]"})
    if (host.starts_with(name) && host.substr(name.size()) == ":" + std::to_string(port)) return true;
  return false;
}

// The check every request and WebSocket passes first, as Julix, Malachite and Simplicial do: a Host of this
// computer's name (not another site's, which its DNS rebinds to 127.0.0.1), and an Origin, when one is sent, of
// this server's own page, not another site's. A program sends none, or IXWebSocket's own ws://127.0.0.1:<port>.
bool this_computer(const ix::WebSocketHttpHeaders& headers, int port) {
  const auto host = headers.find("Host");
  if (host == headers.end() || !local_name(host->second, port)) return false;
  const auto origin = headers.find("Origin");
  if (origin == headers.end()) return true;
  const std::string_view o = origin->second;
  for (const std::string_view scheme : {"http://", "ws://"})
    if (o.starts_with(scheme)) return local_name(o.substr(scheme.size()), port);
  return false;
}

// And of this computer's programs only those of the user the server runs as: what another's is answered, else empty.
std::string not_ours(ix::ConnectionState& from, int port) {
  return paperboat::local::refusal("Articula", from.getRemoteIp(), static_cast<std::uint16_t>(from.getRemotePort()),
                                   "127.0.0.1", static_cast<std::uint16_t>(port));
}

// The value of `key` in a request's query, unescaped; empty where it has none.
std::string param(const std::string& uri, std::string_view key) {
  for (std::size_t at = uri.find('?'); at != std::string::npos; at = uri.find('&', at + 1)) {
    const std::size_t from = at + 1, eq = from + key.size();
    if (eq < uri.size() && uri.compare(from, key.size(), key) == 0 && uri[eq] == '=')
      return unescape(uri.substr(eq + 1, uri.find('&', eq) - eq - 1));
  }
  return {};
}

// A page is on another folder or hub than the open one: `named` is the root it gave, when it gave one.
bool elsewhere(const json& named) {
  return named.is_string() && named.get<std::string>() != current_place().root.string();
}

// The same of a page's HTTP request (`x-articula-workspace`, percent-encoded): refused.
ix::HttpResponsePtr refused_elsewhere(const ix::HttpRequestPtr& request) {
  const auto named = request->headers.find("x-articula-workspace");
  if (named == request->headers.end()) return nullptr;
  const auto& shared = server_state().shared;
  const std::string root = unescape(named->second);
  if (!elsewhere(json(shared ? host_path(*shared, root) : root))) return nullptr;
  return respond(409, "application/json",
                 wire({{"error", words("articula.msg.other-hub")}, {"msg", "articula.msg.other-hub"}}));
}

// Who a page of a shared hub is, as its front says. Read only from what carries the token (fronted).
Person person_of(const ix::WebSocketHttpHeaders& headers) {
  const auto said = [&](const char* name) {
    const auto it = headers.find(name);
    return it == headers.end() ? std::string() : it->second;
  };
  const std::string may = said("X-Articula-May");
  return {said("X-Articula-Person"), unescape(said("X-Articula-Name")), std::atoi(said("X-Articula-Color").c_str()),
          may.empty() ? std::nullopt : std::optional(may == "run"), said("X-Articula-Session")};
}

// The token every request and upgrade of a shared server carries (shared.hpp): only its own front has it.
bool fronted(const ix::WebSocketHttpHeaders& headers) {
  const auto& shared = server_state().shared;
  if (!shared) return true;
  const auto given = headers.find(kSharedHeader);
  return given != headers.end() && token_matches(*shared, given->second);
}

// What a shared hub's page may ask over HTTP (guest_http): the refusal for anything else.
ix::HttpResponsePtr refused_guest(const ix::HttpRequestPtr& request, const std::string& path) {
  const auto& shared = server_state().shared;
  if (!shared) return nullptr;
  const auto q = request->uri.find("?path=");
  try {
    // a drop's path is one parameter among others; /api/file's is the rest of the query, as that route reads it
    const std::string name = path == "/api/add"       ? param(request->uri, "path")
                             : q == std::string::npos ? ""
                                                      : unescape(request->uri.substr(q + 6));
    guest_http(*shared, request->method, path, name.empty() ? name : host_path(*shared, name));
    return nullptr;
  } catch (const Said& e) {
    return respond(403, "application/json", wire({{"error", e.what()}, {"msg", e.id}}));
  } catch (const std::exception& e) {
    return respond(500, "application/json", wire({{"error", e.what()}}));
  }
}

// The built app's files, only from inside `app`; `/` is index.html.

ix::HttpResponsePtr http(Omc& omc, const fs::path& app, Results& results, const ix::HttpRequestPtr& request) {
  if (app.empty()) return respond(404, "text/plain", "articula/0: connect over WebSocket\n");
  std::string path = request->uri.substr(0, request->uri.find('?'));
  if (const auto no = refused_guest(request, path)) return no;
  // the page's live requests, for the share of the open hub (live_share.hpp); a shared hub's go to its front
  if (!server_state().shared && request->method == "POST" && path.starts_with("/live/")) {
    if (!says_json(request->headers)) return respond(415, "text/plain", "a live request, as application/json\n");
    const auto answer = pass_live(path, request->body);
    const ix::WebSocketHttpHeaders headers(answer.headers.begin(), answer.headers.end());
    return std::make_shared<ix::HttpResponse>(answer.status, "", ix::HttpErrorCode::Ok, headers, answer.body);
  }
  if (!server_state().shared && request->method == "GET" && path.starts_with("/live/") && path.ends_with("/events"))
    return socket_only();
  // a page's settings flush as it goes (a keepalive request outlives it; the socket's ops wait in turn and go with
  // it); this_computer() has already turned away another site's page
  if (request->method == "POST" && path == "/api/settings") {
    if (!says_json(request->headers)) return respond(415, "text/plain", "a patch, as application/json\n");
    const json patch = json::parse(request->body, nullptr, false);
    if (!patch.is_object()) return respond(400, "text/plain", "a patch: the settings that changed\n");
    try {
      return respond(200, "application/json", op_settings_write({{"patch", patch}}).dump());
    } catch (const std::exception& e) {
      return respond(502, "text/plain", std::string(e.what()) + "\n");
    }
  }
  // Screenshot and annotate's Save (the kit's): POST /api/screenshot?name=<file>, the bytes as the body, into
  // the open folder's or hub's screenshots/; GET /api/screenshot lists what is there
  // the open folder's or hub's files, for the page that is on it
  std::shared_lock<std::shared_mutex> staying(server_state().workspace.moving, std::defer_lock);
  if (path == "/api/screenshot" || path == "/api/file" || path == "/api/add" || Results::serves(path)) {
    staying.lock();
    if (const auto no = refused_elsewhere(request)) return no;
  }
  if (Results::serves(path))
    return results.answer(request, server_state().shared ? person_of(request->headers).name : "");
  if (request->method == "GET" && path == "/api/screenshot") {
    try {
      return respond(200, "application/json", wire(op_screenshots()));
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  if (request->method == "POST" && path == "/api/screenshot") {
    const auto q = request->uri.find("?name=");
    try {
      if (q == std::string::npos) throw say("articula.msg.bad-request", {{"why", "a name"}});
      return respond(200, "application/json", wire(op_save_screenshot(request->uri.substr(q + 6), request->body)));
    } catch (const Said& e) {
      return respond(e.id == "articula.msg.bad-request" ? 400 : 403, "application/json",
                     wire({{"error", e.what()}, {"msg", e.id}}));
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  // a drop from outside into Files (paperboat-ui's drop.ts): a new folder, or a new file a part at a time (op_drop)
  if (request->method == "POST" && path == "/api/add") {
    const std::string& uri = request->uri;
    const Drop drop{.path = param(uri, "path"),
                    .folder = param(uri, "dir") == "1",
                    .stop = param(uri, "stop") == "1",
                    .id = param(uri, "id"),
                    .at = param(uri, "at"),
                    .size = param(uri, "size")};
    try {
      return respond(200, "application/json", wire(op_drop(drop, request->body)));
    } catch (const Said& e) {
      return respond(e.id == "articula.msg.drop-exists"      ? 412  // the page takes the next free name
                     : e.id == "articula.msg.drop-too-large" ? 413
                     : e.id == "articula.msg.drop-broken"    ? 409
                     : e.id == "articula.msg.bad-request"    ? 400
                     : e.id == "articula.msg.cannot-write"   ? 500
                                                             : 403,
                     "application/json", wire({{"error", e.what()}, {"msg", e.id}}));
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  // the preview of another app's file (the kit's useFilePreview): GET /api/file?path=<in the workspace>, its bytes up
  // to the kit's largest (a picture's 20 MiB) and one more, so a bigger one reads as too big without all of it sent
  if (request->method == "GET" && path == "/api/file") {
    const auto q = request->uri.find("?path=");
    try {
      if (q == std::string::npos) throw say("articula.msg.bad-request", {{"why", "a path"}});
      const auto& shared = server_state().shared;
      std::string name = unescape(request->uri.substr(q + 6));
      if (shared) name = host_path(*shared, name);
      auto response = respond(200, "application/octet-stream", workspace_file(name, (std::size_t{20} << 20) + 1));
      response->headers["X-Content-Type-Options"] = "nosniff";
      response->headers["Content-Disposition"] = "attachment";
      return response;
    } catch (const Said& e) {
      return respond(e.id == "articula.msg.no-file"       ? 404
                     : e.id == "articula.msg.bad-request" ? 400
                                                          : 403,
                     "application/json", wire({{"error", e.what()}, {"msg", e.id}}));
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  // a mesh a run's shape is drawn from, or a file that one names: GET /api/shape-file?name=<as the run's answer has it>
  if (request->method == "GET" && path == "/api/shape-file") {
    const auto q = request->uri.find("?name=");
    try {
      auto response =
          respond(200, "application/octet-stream",
                  shape_bytes(q == std::string::npos ? std::string() : unescape(request->uri.substr(q + 6))));
      response->headers["X-Content-Type-Options"] = "nosniff";
      response->headers["Content-Disposition"] = "attachment";
      return response;
    } catch (const Said& e) {
      return respond(404, "application/json", wire({{"error", e.what()}, {"msg", e.id}}));
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  // a picture that a library's documentation names: GET /api/library-picture?name=<its modelica:// address>
  if (request->method == "GET" && path == "/api/library-picture") {
    const auto q = request->uri.find("?name=");
    try {
      auto picture =
          library_picture(omc, q == std::string::npos ? std::string() : unescape(request->uri.substr(q + 6)));
      if (!picture) return respond(404, "text/plain", "no such picture\n");
      auto response = respond(200, picture->type, std::move(picture->bytes));
      response->headers["X-Content-Type-Options"] = "nosniff";
      response->headers["Content-Security-Policy"] = "sandbox";  // an SVG opened by itself runs no script
      return response;
    } catch (const std::exception& e) {
      return respond(500, "application/json", wire({{"error", e.what()}}));
    }
  }
  if (path == "/") path = "/index.html";
  std::error_code ec;
  const fs::path root = fs::weakly_canonical(app, ec);
  const fs::path file = fs::weakly_canonical(app / path.substr(1), ec);
  const auto inside = file.lexically_relative(root);
  if (ec || inside.empty() || *inside.begin() == ".." || !fs::is_regular_file(file))
    return respond(404, "text/plain", "not found\n");
  static const std::map<std::string, std::string> types = {{".html", "text/html; charset=utf-8"},
                                                           {".js", "text/javascript; charset=utf-8"},
                                                           {".css", "text/css; charset=utf-8"},
                                                           {".svg", "image/svg+xml"},
                                                           {".json", "application/json"},
                                                           {".woff2", "font/woff2"},
                                                           {".woff", "font/woff"},
                                                           {".ttf", "font/ttf"},
                                                           {".png", "image/png"},
                                                           {".webp", "image/webp"}};
  const auto type = types.find(file.extension().string());
  std::ifstream in(file, std::ios::binary);
  std::stringstream body;
  body << in.rdbuf();
  std::string text = body.str();
  // the page's first frame in the user's theme (a picked light or dark; system: the browser's own), before its script
  if (path == "/index.html" && !server_state().shared) {  // a guest's theme is the browser's own
    const json s = op_settings();
    const std::string theme = s.contains("theme") && s["theme"].is_string() ? s["theme"].get<std::string>() : "";
    if (const auto at = text.find("<html"); (theme == "light" || theme == "dark") && at != std::string::npos)
      text.insert(at + 5, " data-theme=\"" + theme + "\"");
  }
  auto response = respond(200, type == types.end() ? "application/octet-stream" : type->second, text);
  if (inside == "index.html") response->headers["Content-Security-Policy"] = kPagePolicy;
  return response;
}

// One articula/0 op: what answers it, and whether it only reads or writes files. A disk-only op never starts omc for
// the Console's messages (the Start page needs none), nor does `open` with nothing to open.
// Every op but one that asks nothing of the open folder or hub (`anywhere`) reads or writes it, and is refused from a
// page that is on another one. One that `moves` may switch it, and runs alone; a `run` of a model (long, nothing written
// in the folder) holds no switch back.
struct Op {
  using Run = std::function<json(Omc&, const json&, const Session&)>;
  Run run;
  bool disk_only = false;
  bool anywhere = false;
  bool moves = false;
  bool runs = false;
  bool asked = false;   // a person's Simulate or Export, or a station's Run or Build: it runs the model's code
  bool writes = false;  // the window writes in the folder: code that was allowed stays so (allow.hpp)
};

// An op's function as the table calls it, whatever of (omc, in, session) it takes.
Op::Run route(json (*f)(Omc&, const json&, const Session&)) { return f; }

Op::Run route(json (*f)(Omc&, const json&)) {
  return [f](Omc& omc, const json& in, const Session&) { return f(omc, in); };
}

Op::Run route(json (*f)(Omc&)) {
  return [f](Omc& omc, const json&, const Session&) { return f(omc); };
}

Op::Run route(json (*f)(const json&)) {
  return [f](Omc&, const json& in, const Session&) { return f(in); };
}

Op::Run route(json (*f)(const json&, const Session&)) {
  return [f](Omc&, const json& in, const Session& session) { return f(in, session); };
}

Op::Run route(json (*f)()) {
  return [f](Omc&, const json&, const Session&) { return f(); };
}

// Every articula/0 op by its name, but `omc` and `cancel`, which handle() answers itself.
const std::map<std::string, Op>& ops() {
  static const std::map<std::string, Op> table = {
      {"open", {.run = route(op_open), .disk_only = false, .moves = true}},
      {"packages", {.run = route(op_packages), .disk_only = false}},
      {"workspace", {.run = route(op_workspace), .disk_only = true, .anywhere = true}},
      {"open_folder", {.run = route(op_open_folder), .disk_only = true, .anywhere = true, .moves = true}},
      {"connect", {.run = route(op_connect), .disk_only = true, .anywhere = true, .moves = true}},
      {"close_workspace", {.run = route(op_close_workspace), .disk_only = true, .moves = true}},
      {"tree", {.run = route(op_tree), .disk_only = true}},
      {"recent", {.run = route(op_recent), .disk_only = true, .anywhere = true}},
      {"recent_forget", {.run = route(op_recent_forget), .disk_only = true, .anywhere = true}},
      {"settings", {.run = route(op_settings), .disk_only = true, .anywhere = true}},
      {"settings_write", {.run = route(op_settings_write), .disk_only = true, .anywhere = true}},
      {"git", {.run = route(op_git), .disk_only = true}},
      {"config", {.run = route(op_config), .disk_only = true, .anywhere = true}},
      {"about", {.run = route(op_about), .disk_only = true, .anywhere = true}},
      {"hubs", {.run = route(op_hubs), .disk_only = true, .anywhere = true}},
      {"hub_files", {.run = route(op_hub_files), .disk_only = true, .anywhere = true}},
      {"open_simplicial", {.run = route(op_open_simplicial), .disk_only = true, .anywhere = true}},
      {"apps", {.run = route(op_apps), .disk_only = false, .anywhere = true}},
      {"sessions", {.run = route(op_sessions), .disk_only = false, .anywhere = true}},
      {"list", {.run = route(op_list), .disk_only = true, .anywhere = true}},
      {"app_open", {.run = route(op_app_open), .disk_only = false, .anywhere = true}},
      {"app_reopen", {.run = route(op_app_reopen), .disk_only = true, .anywhere = true}},
      {"uses", {.run = route(op_uses), .disk_only = false}},
      {"package_check", {.run = route(op_package_check), .disk_only = true, .anywhere = true}},
      {"package_install", {.run = route(op_package_install), .disk_only = true, .anywhere = true}},
      {"package_install_state", {.run = route(op_package_install_state), .disk_only = true, .anywhere = true}},
      {"package_make", {.run = route(op_package_make), .disk_only = true}},
      {"package_install_made", {.run = route(op_package_install_made), .disk_only = true}},
      {"package_pack", {.run = route(op_package_pack), .disk_only = true, .anywhere = true}},
      {"open_packages", {.run = route(op_open_packages), .disk_only = true, .anywhere = true}},
      {"manage_runtimes", {.run = route(op_manage_runtimes), .disk_only = true, .anywhere = true}},
      {"examples", {.run = route(op_examples), .disk_only = true, .anywhere = true}},
      {"example_open", {.run = route(op_example_open), .disk_only = true, .anywhere = true}},
      {"package_plan", {.run = route(op_package_plan), .disk_only = true, .anywhere = true}},
      {"example_copy", {.run = route(op_example_copy), .disk_only = true, .anywhere = true}},
      {"create_class", {.run = route(op_create_class), .disk_only = false, .writes = true}},
      {"new_package", {.run = route(op_new_package), .disk_only = false, .writes = true}},
      {"duplicate_class", {.run = route(op_duplicate_class), .disk_only = false, .writes = true}},
      {"class_uses", {.run = route(op_class_uses), .disk_only = false}},
      {"rename_class", {.run = route(op_rename_class), .disk_only = false, .writes = true}},
      {"delete_class", {.run = route(op_delete_class), .disk_only = false, .writes = true}},
      {"move_class", {.run = route(op_move_class), .disk_only = false, .writes = true}},
      {"delete_package", {.run = route(op_delete_package), .disk_only = false, .writes = true}},
      {"trash_list", {.run = route(op_trash_list), .disk_only = false}},
      {"added", {.run = route(op_added), .disk_only = true}},
      {"delete_file", {.run = route(op_delete_file), .disk_only = true, .writes = true}},
      {"trash_restore", {.run = route(op_trash_restore), .disk_only = false, .writes = true}},
      {"trash_delete", {.run = route(op_trash_delete), .disk_only = false}},
      {"trash_empty", {.run = route(op_trash_empty), .disk_only = false}},
      {"code", {.run = route(op_code), .disk_only = false}},
      {"allow_code", {.run = route(op_allow_code), .disk_only = false}},
      {"read_file", {.run = route(op_read_file), .disk_only = true}},
      {"save", {.run = route(op_save), .disk_only = false, .writes = true}},
      {"save_typed", {.run = route(op_save_typed), .disk_only = true}},
      {"prepare_save", {.run = route(op_prepare_save), .disk_only = false}},
      {"save_prepared", {.run = route(op_save_prepared), .disk_only = true}},
      {"saved_prepared", {.run = route(op_saved_prepared), .disk_only = false}},
      {"catch_up", {.run = route(op_catch_up), .disk_only = false}},
      {"check_model", {.run = route(op_check_model), .disk_only = false}},
      {"instantiate_model", {.run = route(op_instantiate_model), .disk_only = false}},
      {"parse_text", {.run = route(op_parse_text), .disk_only = false}},
      {"icon", {.run = route(op_icon), .disk_only = false}},
      {"parts", {.run = route(op_parts), .disk_only = false}},
      {"library_parts", {.run = route(op_library_parts), .disk_only = false}},
      {"folder_parts", {.run = route(op_folder_parts), .disk_only = true}},
      {"load_part", {.run = route(op_load_part), .disk_only = false}},
      {"diagram", {.run = route(op_diagram), .disk_only = false}},
      {"components", {.run = route(op_components), .disk_only = false}},
      {"put_back", {.run = route(op_put_back), .disk_only = false}},
      {"set_graphic", {.run = route(op_set_graphic), .disk_only = false}},
      {"set_diagram", {.run = route(op_set_diagram), .disk_only = false}},
      {"draw", {.run = route(op_draw), .disk_only = true}},
      {"set_icon", {.run = route(op_set_icon), .disk_only = false}},
      {"generate", {.run = route(op_generate), .disk_only = false, .writes = true}},
      {"export", {.run = route(op_export), .disk_only = false, .asked = true}},
      {"transfer", {.run = route(op_transfer), .disk_only = false, .asked = true, .writes = true}},
      {"read_data", {.run = route(op_read_data), .disk_only = true}},
      {"build_fresh", {.run = route(op_build_fresh), .disk_only = false}},
      {"inputs", {.run = route(op_inputs), .disk_only = false}},
      {"simulate", {.run = route(op_simulate), .disk_only = false, .runs = true, .asked = true}},
      {"runs", {.run = route(op_runs), .disk_only = true}},
      {"run_result", {.run = route(op_run_result), .disk_only = true}},
      {"runs_remove", {.run = route(op_runs_remove), .disk_only = true}},
      {"run_pin", {.run = route(op_run_pin), .disk_only = true}},
      {"boards", {.run = route(op_boards), .disk_only = true}},
      {"board_put", {.run = route(op_board_put), .disk_only = true}},
      {"board_rename", {.run = route(op_board_rename), .disk_only = true}},
      {"board_remove", {.run = route(op_board_remove), .disk_only = true}},
      {"board_pin", {.run = route(op_board_pin), .disk_only = true}},
      {"board_keep_pin", {.run = route(op_board_keep_pin), .disk_only = true}},
      {"board_forget_pin", {.run = route(op_board_forget_pin), .disk_only = true}},
  };
  return table;
}

// What the other pages hear of a request that changed which files the open folder or hub has, so that their Files show
// it too (#639): `by`, who asked (in a shared hub), and `gone`, each file or folder that isn't where it was: `to` where it
// is now, without it in the trash.
std::optional<json> files_news(const std::string& op, const json& in, const json& result, const std::string& by) {
  static const std::set<std::string> others = {"create_class", "duplicate_class", "example_copy", "new_package",
                                               "transfer",     "trash_delete",    "trash_empty",  "trash_restore"};
  json gone = json::array();
  if (op == "delete_class") gone.push_back({{"file", result.value("file", "")}});
  else if (op == "delete_package") gone.push_back({{"file", result.value("dir", "")}});
  else if (op == "delete_file") gone.push_back({{"file", result.value("file", "")}});
  else if (op == "rename_class" || op == "move_class")
    gone.push_back({{"file", in.value("file", "")}, {"to", result.value("file", "")}});
  else if (!others.contains(op) && !(result.is_object() && result.contains("made"))) return std::nullopt;
  return json{{"op", "files"}, {"by", by}, {"gone", gone}};
}

// The same for the writer of a shared hub's live text, which keeps a file's text while it is in the trash: with the
// trash's entry where it went, came back from or is deleted for good.
std::vector<Moved> writer_news(const std::string& op, const json& in, const json& result, const json& gone) {
  std::vector<Moved> moved;
  for (const json& g : gone)
    if (const std::string from = g.value("file", ""); !from.empty())
      moved.push_back({from, g.value("to", ""), g.contains("to") ? "" : result.value("id", "")});
  if (op == "trash_restore")
    moved.push_back({result.value("from", ""), result.value("file", ""), in.value("entry", "")});
  for (const json& id : result.value("went", json::array())) moved.push_back({{}, {}, id.get<std::string>()});
  return moved;
}

}  // namespace

std::string handle(Omc& omc, const std::string& message, const Session& session) {
  json in;
  try {
    in = json::parse(message);
  } catch (const json::exception&) {
    return wire(json{{"ok", false},
                     {"error", words("articula.msg.bad-request", {{"why", "not JSON"}})},
                     {"msg", "articula.msg.bad-request"}});
  }
  // JSON, but not a request: a number, a list, an op that is no word. Answered, never thrown on the connection's thread.
  if (!in.is_object() || (in.contains("op") && !in["op"].is_string()))
    return wire(json{{"id", in.is_object() ? in.value("id", json()) : json()},
                     {"ok", false},
                     {"error", words("articula.msg.bad-request", {{"why", "a request is an object with an op"}})},
                     {"msg", "articula.msg.bad-request"}});
  const auto& shared = server_state().shared;
  if (shared) in = host_paths(*shared, std::move(in));
  json out{{"id", in.value("id", json())}};
  const std::string op = in.value("op", "");
  const Asking asking(session.person.may_run);  // what is refused and held back below is by this person's right
  // Cancel comes on its own connection while a run holds this one; it never asks omc anything.
  if (op == "cancel") {
    // an export, by the name its page gave it: one's own alone. Else the run that goes; a shared hub's is one's own, or
    // the one the page names, having asked
    auto& stops = server_state().stops;
    const json named = in.value("run", json()), job = in.value("job", json());
    const bool an_export = job.is_string();
    const auto work = an_export ? stops.job(session.person, job) : stops.run();
    const auto the_run = [&] {
      if (shared && guests_may_not_run()) return false;  // who may only edit stops nobody's run
      const auto n = named.is_number_integer() ? std::optional(named.get<int>()) : std::nullopt;
      return !shared || (work && server_state().runs.stop(session.person, n));
    };
    const bool may = an_export ? work.has_value() : the_run();
    out["ok"] = true;
    out["result"] = may && (!work || stops.stop(*work)) ? op_cancel(omc, work) : json{{"stopped", 0}};
    return wire(out);
  }
  const auto known = ops().find(op);
  const Op* entry = known == ops().end() ? nullptr : &known->second;  // none: `omc`, which is of the open folder or hub
  auto& switching = server_state().workspace.moving;
  std::unique_lock<std::shared_mutex> alone(switching, std::defer_lock);
  std::shared_lock<std::shared_mutex> staying(switching, std::defer_lock);
  // An open waits for the run or export that holds omc before it holds the folder: it would keep every other request
  // waiting that long, a window's save of its text too (#1064).
  if (op == "open" && server_state().stops.any()) omc.alone();
  if (entry && entry->moves) alone.lock();
  else if (!entry || !(entry->anywhere || entry->runs)) staying.lock();
  // A page names the folder or hub it is on (`workspace`: its root, "" on the Start page): for another than the open
  // one, nothing is read or written. A program that names none is served.
  if (!(entry && entry->anywhere) && elsewhere(in.value("workspace", json()))) {
    out["ok"] = false;
    out["error"] = words("articula.msg.other-hub");
    out["msg"] = "articula.msg.other-hub";
    out["workspace"] = op_workspace();
    return wire(out);
  }
  // A client asking for getErrorString wants the messages from the previous operation, which
  // the log drain already read. Everything else starts a fresh read.
  const bool errors_read = op == "omc" && in.contains("expr") && in["expr"].is_string() &&
                           in["expr"].get<std::string>() == "getErrorString()";
  if (!errors_read) omc.clear_messages();
  bool restarted = false;
  // A shared hub's page is a guest (shared.hpp): what it may not do is refused before anything is read or written, and
  // what can write a .mo runs with the writer of the live text held, let go as this returns.
  std::optional<Held> held;
  // what somebody who may only edit writes into the hub's code is theirs: it runs for nobody until it is allowed. Said
  // before it is written, and again after: what was read in between was read without it
  struct Theirs {
    Omc& omc;
    bool writes = false;
    ~Theirs() {
      if (writes) omc.wrote_without_run();
    }
  };
  try {
    std::unique_lock<std::recursive_timed_mutex> its_turn;
    Theirs theirs{omc};
    if (shared) {
      const bool writes = guest_op(*shared, in);
      const bool others = writes && guests_may_not_run();
      // the writer of the live text also hears what leaves the trash for good, as the hold ends
      if (writes || op == "trash_delete" || op == "trash_empty") {
        // While the text is held, nobody's typing is taken. So it is held once omc is free, not while this waits for a
        // run, which has omc for minutes (#1064).
        if (!(entry && entry->disk_only) || others) its_turn = omc.alone();
        held.emplace(*shared);
      }
      if (others) omc.wrote_without_run(), theirs.writes = true;
      if (its_turn && entry && entry->asked) its_turn.unlock();  // an export takes long: the others go on
    }
    // omc reads a shared hub's files as they are now: what the live text wrote since is loaded again first. A run's once
    // it is its turn (op_simulate): one that is refused waits for nothing.
    if (shared && !errors_read && !(entry && (entry->disk_only || entry->runs))) omc.read_again();
    // an edit, a save or a check of a class names the file the page read it from
    // (catch_up looks for that file itself, first; a run once it is its turn)
    if (in.contains("from") && in["from"].is_string() && !(entry && entry->runs)) {
      // nothing of a shared hub is in a window alone: omc reads the file again where it has another one's class, and
      // keeps it until this is answered. So two people at two files with a class of one name don't take it from each other.
      if (shared) its_turn = omc.alone(), load_own_file(omc, in);
      if (op != "catch_up") refuse_other_file(omc, in);
      if (its_turn && entry && entry->asked) its_turn.unlock();  // an export takes long: the others go on
    }
    if (errors_read) {
      out["result"] = omc.take_errors();
    } else if (op == "omc" && in.contains("expr") && in["expr"].is_string()) {
      const std::string expr = in["expr"];
      const std::string cls = edited_class(expr);
      // it goes into calls of the server's own below
      if (!cls.empty() && parts_of(cls).empty())
        throw say("articula.msg.bad-request", {{"why", "not a class's name: " + cls}});
      const auto function = [&](const std::string& name) {
        const auto may = may_call(omc, cls, name);
        if (may || cls.empty()) return may;
        // it may be in a file of the folder that nothing names yet
        const std::size_t at = name.starts_with('.') ? 1 : 0;
        const std::string first = name.substr(at, name.find('.', at) - at);
        return load_named(omc, text_of(omc.call("getSourceFile(" + cls + ")")), first).empty()
                   ? may
                   : may_call(omc, cls, name);
      };
      if (const auto call = refused_call(expr, function)) {
        const std::string named = call->empty() ? trim(expr.substr(0, expr.find('('))) : *call;
        if (cls.empty()) throw say("articula.msg.not-allowed", {{"call", named}});
        if (call->empty()) throw say("articula.msg.value-not-read");
        throw say("articula.msg.value-call", {{"call", named}});
      }
      // an example's models take no edits (paperboat#75): omc would only change them in memory, but the page
      // offers Copy instead, and a save would be refused anyway
      static const std::set<std::string> edits = {
          "addComponent",         "deleteComponent",           "addConnection",
          "deleteConnection",     "setComponentModifierValue", "setElementModifierValue",
          "setParameterValue",    "setComponentProperties",    "updateComponent",
          "updateConnection",     "addClassAnnotation",        "renameComponentInClass",
          "updateConnectionNames"};
      if (const Place now = current_place(); now.example && edits.contains(trim(expr.substr(0, expr.find('(')))))
        throw say("articula.msg.example-read-only",
                  {{"name", now.example->name.empty() ? now.example->root.filename().string() : now.example->name}});
      if (expr.starts_with("checkModel(") || expr.starts_with("instantiateModel(")) load_named(omc);
      const std::string answer = page_call(omc, expr);
      if (!cls.empty() && answer.starts_with("Error occurred building AST")) throw say("articula.msg.value-not-read");
      if (!cls.empty() && answer != "false" && !answer.empty())
        omc.made(text_of(omc.call("getSourceFile(" + cls + ")")), {cls, expr});
      out["result"] = answer;
    } else if (entry) {
      std::optional<AskedToRun> asked;
      // asking after a served export, or stopping it, runs nothing
      const auto mode = in.find("mode");
      const bool runs = entry->asked && !(mode != in.end() && (*mode == "status" || *mode == "stop"));
      const bool waits = shared && entry->runs;  // a shared hub's run, for its turn (op_simulate)
      if (runs) asked.emplace();
      // a shared hub's export takes omc before it asks, and keeps it until its last call of it (done_with_omc): a right
      // taken away while it waited counts, as for a run, and nothing else is read into omc meanwhile
      if (runs && !waits && shared) its_turn = omc.alone();
      // What the window's own server runs, or writes out, is what the files say by now, also where its page hasn't read
      // them yet: a share writes there what its guests type. Read before it is judged and allowed (allow_code, below).
      if (runs && !shared) omc.read_again();
      // a class the model names may be in a file that came into the folder since the model was opened
      if ((runs && !waits) || op == "check_model" || op == "instantiate_model" || op == "generate") load_named(omc);
      if (runs && !waits) {
        // an export that waited for omc while its person's right was taken away doesn't start
        if (shared && !still_may_run(*shared, session.person)) throw say("articula.msg.needs-run");
        refuse_unread(omc, in.value("model", ""));
        omc.allow_code();  // whoever asks to run it has allowed it
      }
      // a guest who may not run code is given nothing
      const bool carries = entry->writes && !guests_may_not_run();
      auto before = carries ? omc.may_carry(entry->asked) : std::nullopt;
      // what comes back from the trash wasn't written here: allowed code stays allowed with it, and it gives nothing
      if (before && op == "trash_restore" && !before->allowed) before.reset();
      const auto there = carries ? omc.read_files() : std::vector<fs::path>{};
      Session mine = session;
      mine.done_with_omc = [&] {
        if (its_turn) its_turn.unlock();
      };
      out["result"] = entry->run(omc, in, mine);
      omc.took_away(there);
      // a save that took in what another program wrote meanwhile: that wasn't written here
      if (out["result"].contains("others")) before.reset();
      if (before && !entry->asked) omc.carry(*before);
      else if (before && out["result"].contains("path"))  // an export, which takes long: what it wrote, and no more
        omc.carry(*before, out["result"]["path"].get<std::string>());
    } else {
      out["ok"] = false;
      out["error"] = words(
          "articula.msg.bad-request",
          {{"why",
            "unknown op; articula/0 has omc, open, workspace, open_folder, connect, close_workspace, tree, recent, "
            "recent_forget, settings, settings_write, config, about, hubs, hub_files, "
            "open_simplicial, manage_runtimes, make_machine, examples, example_open, example_copy, create_class, "
            "new_package, "
            "duplicate_class, delete_class, delete_package, trash_list, trash_restore, trash_delete, trash_empty, "
            "move_class, read_file, save, catch_up, check_model, instantiate_model, parse_text, icon, "
            "diagram, "
            "put_back, set_graphic, set_diagram, set_icon, generate, export, simulate, runs, run_result, runs_remove, "
            "run_pin, "
            "boards, board_put, board_rename, board_remove, board_pin, board_keep_pin, board_forget_pin, cancel"}});
      out["msg"] = "articula.msg.bad-request";
      return wire(out);
    }
    out["ok"] = true;
    if (op == "rename_class" || op == "move_class")
      server_state().kept.moved(in.value("file", ""), out["result"].value("file", ""),
                                out["result"].value("model", ""));
    if (shared) out["result"] = guest_result(*shared, op, std::move(out["result"]), omc.last_classes());
    if (const auto news = files_news(op, in, out["result"], session.person.name)) {
      if (session.tell) session.tell(wire(*news));
      // what it did to files, for the live text of a shared hub: the guests' server says it to the writer as the hold
      // ends, the host's to the share of its hub
      const std::vector<Moved> moved = writer_news(op, in, out["result"], (*news)["gone"]);
      if (held) held->moved(moved, session.person.name);
      else if (!shared && !moved.empty()) tell_share(moved);
    }
  } catch (const Said& e) {
    out["ok"] = false;
    out["error"] = readonly_hint(e.what(), current_place(), omc.workdir());
    out["msg"] = e.id;
  } catch (const trash::Refused& e) {
    // undo in Files reads the reason: something in the way, gone, not in the trash any more, refused
    out["ok"] = false;
    out["error"] = e.what();
    out["reason"] = e.reason;
    out["msg"] = e.reason == "taken"        ? "articula.msg.file-in-the-way"
                 : e.reason == "missing"    ? "articula.msg.file-gone"
                 : e.reason == "trash-gone" ? "articula.msg.not-in-trash"
                                            : "articula.msg.file-refused";
  } catch (const trash::Failed& e) {
    out["ok"] = false;
    out["error"] = e.what();
    out["msg"] =
        (op == "delete_class" || op == "delete_package") ? "articula.msg.not-trashed" : "articula.msg.server-failed";
  } catch (const OmcAnswerError& e) {
    // omc answered something that can't be read (empty or cut short: an omc the OOM killer took, articula#237): its
    // session is suspect, so the next call starts a new one, with what this one had loaded
    omc.restart();
    restarted = true;
    out["ok"] = false;
    out["error"] = words("articula.msg.omc-restarts", {{"error", e.what()}});
    out["msg"] = "articula.msg.omc-restarts";
  } catch (const std::exception& e) {
    out["ok"] = false;
    out["error"] = readonly_hint(e.what(), current_place(), omc.workdir());
    out["msg"] = "articula.msg.server-failed";
  }
  // Drain once per operation so the Console hears omc, and a later getErrorString can read it.
  // If an op already read the messages (errors() or its own drain), keep that read. The disk-only ops never start omc
  // for it.
  const bool disk_only = entry && entry->disk_only;
  // a never-started omc has said nothing, nor has one just ended (the next call starts it). A run or an export holds omc
  // until it ends: no answer waits for somebody else's only to hear omc, least of all that of a run stopped as it waited
  const bool running = server_state().stops.any();
  if (!errors_read && !restarted && !disk_only && !running && omc.up()) {
    try {
      if (omc.last_messages().empty()) omc.messages();
    } catch (const OmcAnswerError&) {
      omc.restart();  // as above: a new session for the next call
    } catch (...) {
      // omc failed: the reply already says so
    }
  }
  return shared ? dumped(guest_paths(*shared, std::move(out), op)) : wire(out);
}

constexpr const char* kWindowPath = "/__paperboat/window";

// settings.json `keepMinutes`, read as the Launcher reads it: how long a window that went to another app is still ours.
std::chrono::seconds kept_for_another_app() {
  const json s = op_settings();
  double minutes = s.contains("keepMinutes") && s["keepMinutes"].is_number() ? s["keepMinutes"].get<double>() : 10.0;
  if (minutes < 0.0 || minutes > 1440.0) minutes = 10.0;
  return std::chrono::seconds(static_cast<long long>(std::ceil(minutes * 60.0)));
}

json session_entry(int port, const std::string& project, const std::string& example, std::int64_t started) {
  return {{"id", "articula-" + std::to_string(port)},
          {"app", "articula"},
          {"project", project},
          {"example", example},
          {"port", port},
          {"url", "http://127.0.0.1:" + std::to_string(port) + "/"},
          {"log", ""},
          {"started", started}};
}

// The windows on this server, by the socket each page holds here for as long as its window lives (paperboat/docs/
// control.md, "What runs"). The session in paperboatd's list is told how many there are, and so is each page: it asks
// before the last one closes with something still running. A page with no socket says with a plain request that it is
// there, and is counted until it says it is gone or has said nothing for a while.
// A window that went on to another app stays counted in paperboatd for Settings' "Keep the previous app running", or
// until its tab is back; what still runs then is not cut off.
class PageWindows {
 public:
  PageWindows(ix::HttpServer& server, paperboat::session::Holder* holder) : server_(server), holder_(holder) {}

  void came(const ix::WebSocket* key, const std::string& page, const std::string& tab) {
    Snapshot snap;
    {
      std::lock_guard lock(mutex_);
      away_.erase(tab);
      for (const auto& client : server_.getClients())
        if (client.get() == key) open_.emplace(key, Socket{page, client});
      asked_.erase(page);
      snap = snapshot_locked();
    }
    notify(snap);
  }

  bool went(const ix::WebSocket* key) {
    Snapshot snap;
    {
      std::lock_guard lock(mutex_);
      if (open_.erase(key) == 0) return false;
      snap = snapshot_locked();
    }
    notify(snap);
    return true;
  }

  std::size_t asked(const std::string& page, bool gone, const std::string& tab, std::chrono::seconds away) {
    Snapshot snap;
    bool changed = false;
    std::size_t now = 0;
    {
      std::lock_guard lock(mutex_);
      const bool has_socket = std::ranges::any_of(open_, [&](const auto& o) { return o.second.page == page; });
      if (gone) {
        changed = asked_.erase(page) > 0;
        if (away.count() > 0 && !tab.empty()) {
          away_[tab] = std::chrono::steady_clock::now() + away;
          changed = true;
        }
      } else {
        changed = away_.erase(tab) > 0;
        if (!has_socket && asked_.insert_or_assign(page, std::chrono::steady_clock::now()).second) changed = true;
      }
      now = count_locked();
      if (changed) snap = snapshot_locked();
    }
    if (changed) notify(snap);
    return now;
  }

  bool away_over() const {
    std::lock_guard lock(mutex_);
    const auto now = std::chrono::steady_clock::now();
    return std::ranges::any_of(away_, [&](const auto& a) { return a.second < now; });
  }

  void wait_on() {
    std::lock_guard lock(mutex_);
    const auto now = std::chrono::steady_clock::now();
    for (auto& [tab, until] : away_)
      if (until < now) until = now + kLookAgain;
  }

  void forget_silent() {
    Snapshot snap;
    bool changed = false;
    {
      std::lock_guard lock(mutex_);
      const auto now = std::chrono::steady_clock::now();
      const auto silent = std::erase_if(asked_, [&](const auto& a) { return a.second < now - kSaidFor; });
      const auto over = std::erase_if(away_, [&](const auto& a) { return a.second < now; });
      changed = silent + over > 0;
      if (changed) snap = snapshot_locked();
    }
    if (changed) notify(snap);
  }

 private:
  static constexpr std::chrono::seconds kSaidFor{150};
  static constexpr std::chrono::seconds kLookAgain{5};
  struct Socket {
    std::string page;
    std::shared_ptr<ix::WebSocket> ws;
  };
  struct Snapshot {
    int total = 0;
    std::string message;
    std::vector<std::shared_ptr<ix::WebSocket>> sockets;
  };
  std::size_t count_locked() const { return open_.size() + asked_.size(); }
  Snapshot snapshot_locked() const {
    Snapshot out;
    const std::size_t active = count_locked();
    out.total = static_cast<int>(active + away_.size());
    out.message = json{{"windows", active}}.dump();
    out.sockets.reserve(open_.size());
    for (const auto& [k, entry] : open_) out.sockets.push_back(entry.ws);
    return out;
  }
  void notify(const Snapshot& snap) const {
    if (holder_) holder_->windows(snap.total);
    for (const auto& ws : snap.sockets) ws->sendText(snap.message);
  }

  ix::HttpServer& server_;
  paperboat::session::Holder* holder_;
  mutable std::mutex mutex_;
  std::map<const ix::WebSocket*, Socket> open_;
  std::map<std::string, std::chrono::steady_clock::time_point> asked_;
  std::map<std::string, std::chrono::steady_clock::time_point> away_;
};

int serve_articula(int port, const fs::path& app, Omc::Options options, const fs::path& given) {
  if (!app.empty()) server_state().install = real_path(app).parent_path();
  server_state().shared = shared_from_env(given);
  const auto& shared = server_state().shared;
  if (shared) {
    if (given.empty() || !fs::is_directory(given)) {
      std::cerr << "articula: a shared server takes the hub's folder\n";
      return 1;
    }
    // what this server runs (omc, the CLI, a simulation) gets neither the token nor where the writer listens
    for (const char* name :
         {"ARTICULA_SHARED_TOKEN", "ARTICULA_SHARED_RUN", "ARTICULA_HOLD_URL", "ARTICULA_LIVE_WRITES"})
      forget_env(name);
  }
  ix::initNetSystem();
  // Nothing named: no workspace (the Start page). A folder: it, no model yet. A file: its folder or hub.
  fs::path file = given.empty() || fs::is_directory(given) ? fs::path() : user_path(given.string());
  // SIGTERM (a closed terminal, `paperboat stop`, systemd) and SIGINT (Ctrl-C) both mean
  // "stop": wake the loop below so omc is stopped on purpose, not just orphaned.
  stop_requested.store(false, std::memory_order_relaxed);
#ifdef _WIN32
  // Ctrl-C and Ctrl-Break arrive as SIGINT/SIGBREAK. `paperboat stop` ends the process outright,
  // and omc's job (kill on close) takes omc with it.
  std::signal(SIGINT, request_stop);
  std::signal(SIGBREAK, request_stop);
  std::signal(SIGTERM, request_stop);
#else
  struct sigaction sa{};
  sa.sa_handler = request_stop;
  sigemptyset(&sa.sa_mask);
  sa.sa_flags = 0;  // no SA_RESTART: a polled sleep returns early
  sigaction(SIGTERM, &sa, nullptr);
  sigaction(SIGINT, &sa, nullptr);
#endif
  // port 0: Articula's home port 30472, else the first free one of 30500..30599 (further folders)
  if (port == 0 && !listening(30472)) port = 30472;
  for (int p = 30500; port == 0 && p <= 30599; ++p)
    if (!listening(p)) port = p;
  if (port == 0) {
    std::cerr << "no free port: 30472 and 30500..30599 are taken\n";
    return 1;
  }
  // Held before omc or any child starts, so what this server starts gets PAPERBOAT_SESSION and PAPERBOAT_OWNED and
  // ends with the session. A shared hub's server holds nothing: closing a window ends nothing there.
  std::atomic<bool> stop_holder{false};
  std::optional<paperboat::session::Holder> holder;
  // Declared after `holder` so it runs before ~Holder() joins the thread blocked in daemon startup.
  struct StopHolder {
    std::atomic<bool>& flag;
    ~StopHolder() { flag.store(true, std::memory_order_relaxed); }
  } stop_holder_on_exit{stop_holder};
  const std::int64_t started_at = static_cast<std::int64_t>(std::time(nullptr));
  const char* example_env = std::getenv("PAPERBOAT_EXAMPLE");
  const std::string example = example_env ? example_env : "";
  if (!shared)
    holder.emplace(paperboat::session::Daemon{paperboat_runtime_dir() / "control.sock", [&stop_holder] {
                                                try {
                                                  start_paperboatd_until([&stop_holder] {
                                                    if (stop_requested.load(std::memory_order_relaxed) ||
                                                        stop_holder.load(std::memory_order_relaxed))
                                                      throw OmcError("server is stopping");
                                                  });
                                                } catch (const std::exception&) {}
                                              }});
  Omc omc(std::move(options));
  if (shared) {
    stop_with_stdin();
    files::no_links_in(shared->root);          // others work in it too: a file in it is opened beneath it
    work_in(omc, shared_place(shared->root));  // the hub, for as long as the server runs
  } else {
    if (!given.empty()) note_launched_example(workspace_of(file.empty() ? user_path(given.string()) : file));
    try {
      if (!file.empty()) work_in(omc, place_of_file(file));
      else if (!given.empty()) op_open_folder(omc, {{"path", given.string()}});
    } catch (const Said& e) {  // a hub whose hub.toml can't be read (paperboat#751)
      std::cerr << "articula: " << e.what() << '\n';
      return 1;
    }
  }
  std::string held_project = current_place().root.string();
  if (holder) {
    holder->session(session_entry(port, held_project, example, started_at));
    holder->said(std::chrono::milliseconds(3000));
  }
  ix::HttpServer server(port, "127.0.0.1");
  PageWindows windows(server, holder ? &*holder : nullptr);
  // `mutex` guards the pages and what a new one is told. What is said to pages is said under it, so all hear it in one
  // order and a new page its hello first; it is sent by each page's own thread (Outbox), never under `mutex`. A send that
  // finds its page gone runs that socket's Close handler, which takes `mutex` with the socket's state locked; so does the
  // socket's own thread as it closes: sent under `mutex`, the two waited for each other and no page was answered again.
  std::mutex mutex;
  struct Page {
    std::shared_ptr<Outbox> out;
    Person person;  // who, in a shared hub
  };
  std::map<ix::WebSocket*, Page> clients;
  std::vector<std::shared_ptr<Outbox>> gone;  // of pages that went: their threads are joined by `watch`, below
  // A page's live sockets, joined to the share's (live_share.hpp): not clients, they hear only the share. Those that
  // went are ended by `watch`, as above. Under `mutex`, with what a page is told of the share.
  std::map<ix::WebSocket*, std::shared_ptr<LiveRelay>> relays;
  std::vector<std::shared_ptr<LiveRelay>> over;
  json share_said = share_message(std::nullopt);
  // What paperboatd said of the engine that still holds: a start with no end, a start that failed, a missing machine.
  // omc starts as the server does, before any page is there, so each socket is told as it connects (julix#308). Under
  // `mutex` with `clients`: a page hears an event here or as it is said to all, never both.
  json engine_now;

  // `text` to every page but `but`; push() for a caller that doesn't hold `mutex`
  const auto say_all = [&](const std::string& text, const ix::WebSocket* but = nullptr) {
    for (const auto& [ws, page] : clients)
      if (ws != but) page.out->say(text);
  };
  const auto push = [&](const std::string& text, const ix::WebSocket* but = nullptr) {
    std::lock_guard lock(mutex);
    say_all(text, but);
  };

  omc.on_status(
      [&](OmcState state, const std::string& version) { push(status(state, version, omc.mode(), omc.error())); });
  // omc's own messages, as they are drained: the Console's live log in every client.
  omc.on_log([&](const OmcMessage& message) {
    json one{{"op", "log"}, {"level", message.level}, {"text", message.text}};
    if (!message.file.empty()) one["file"] = message.file;
    if (message.line > 0) one["line"] = message.line;
    if (message.column > 0) one["column"] = message.column;
    push(wire(one));
  });
  Results results(port);
  server.setOnConnectionCallback(
      [&omc, &app, &results, &windows, port](const ix::HttpRequestPtr& request,
                                             const std::shared_ptr<ix::ConnectionState>& from) {
        if (!this_computer(request->headers, port) || !fronted(request->headers))
          return respond(403, "text/plain", "only for this computer's own page\n");
        if (std::string no = not_ours(*from, port); !no.empty()) return respond(403, "text/plain", std::move(no));
        const auto asked = request->headers.find(kServerHeader);
        ix::HttpResponsePtr response;
        const std::string path = request->uri.substr(0, request->uri.find('?'));
        if (asked != request->headers.end() && !asked->second.empty() && asked->second != server_id()) {
          response = respond(409, "text/plain", "another server: the one this page came from stopped\n");
        } else if (path == kWindowPath) {
          const auto page_hdr = request->headers.find("X-Paperboat-Page");
          const std::string page_id = param(request->uri, "page");
          if (request->method != "POST" || page_hdr == request->headers.end() || page_hdr->second != "1" ||
              page_id.empty() || page_id.size() > 64) {
            response = respond(405, "application/json", "{}");
          } else if (server_state().shared) {
            response = respond(200, "application/json", "{}");
          } else {
            const auto away = param(request->uri, "away").empty() ? std::chrono::seconds(0) : kept_for_another_app();
            const std::size_t count = windows.asked(page_id, !param(request->uri, "gone").empty(),
                                                    param(request->uri, "tab").substr(0, 64), away);
            response = respond(200, "application/json", json{{"windows", count}}.dump());
          }
          response->headers["X-Content-Type-Options"] = "nosniff";
        } else {
          response = http(omc, app, results, request);
        }
        response->headers[kServerHeader] = server_id();
        return response;
      });
  // Podman's machine is made on a thread of its own, one at a time: a download of 936 MB must not hold this connection's
  // other calls (a save, an open) on its callback thread. Each page that asked hears every line as a `machine.progress`
  // and the end as the reply to its own ask; a page that went meanwhile is sent nothing.
  struct Making {
    std::mutex mutex;
    std::vector<std::pair<ix::WebSocket*, json>> asked;  // each connection and the id of its ask
    bool running = false;
    std::jthread thread;
  } making;
  // `text` to `ws` if it is still a client
  const auto send_to = [&](ix::WebSocket* ws, const std::string& text) {
    std::lock_guard lock(mutex);
    if (const auto it = clients.find(ws); it != clients.end()) it->second.out->say(text);
  };
  const auto make_machine_asked = [&](ix::WebSocket& ws, const json& id) {
    std::lock_guard lock(making.mutex);
    making.asked.emplace_back(&ws, id);
    if (making.running) return;  // its lines and its end come to this ask too
    making.running = true;
    making.thread = std::jthread([&](std::stop_token stop) {
      const auto asking = [&] {
        std::lock_guard lock(making.mutex);
        return making.asked;
      };
      json said = {{"ok", true}, {"result", json::object()}};
      try {
        make_machine(
            [&](const std::string& line) {
              if (line.empty()) return;
              const std::string text =
                  wire(json{{"op", "runtime"}, {"event", {{"event", "machine.progress"}, {"line", line}}}});
              for (const auto& [ws, id] : asking()) send_to(ws, text);
            },
            stop);
        std::lock_guard pages(mutex);  // made: a page that connects from now on is not offered it
        if (!engine_now.is_null() && engine_now["event"] == "engine.machine_missing") engine_now = nullptr;
      } catch (const Said& e) {
        said = {{"ok", false}, {"error", e.what()}, {"msg", e.id}};
      } catch (const std::exception& e) {
        said = {{"ok", false}, {"error", e.what()}};
      }
      // the end: each ask answered, and the next ask starts another
      std::lock_guard lock(making.mutex);
      for (const auto& [ws, id] : making.asked) {
        json reply = said;
        reply["id"] = id;
        send_to(ws, wire(reply));
      }
      making.asked.clear();
      making.running = false;
    });
  };
  // each page of a shared hub hears the run as its own
  const auto say_run = [&](const Page& page) {
    if (const auto said = server_state().runs.message(page.person)) page.out->say(wire(*said));
  };
  if (shared)
    server_state().runs.changed = [&] {
      std::lock_guard lock(mutex);
      for (const auto& [_, page] : clients) say_run(page);
    };
  // a run was kept, or made room for one: every page has the model's list as it is now
  server_state().kept.changed = [&](const std::string& of) {
    std::lock_guard lock(mutex);
    for (const auto& [_, page] : clients) {
      json said = server_state().kept.list(of, page.person);
      said["op"] = "runs";
      page.out->say(wire(said));
    }
  };
  // a kept run is a results file in the service's kept runs, written and read through it
  server_state().kept.write = [](const std::string& group, const RunFile& run, const Values& values,
                                 const std::function<bool()>& cancelled) {
    const paperboat::pbr::Client service(paperboat_runtime_dir() / "pbr.sock", start_paperboatd);
    return write_run_file(service, run_spool(), group, run, values, cancelled);
  };
  server_state().kept.read = [](const fs::path& file, const std::vector<std::string>& ids,
                                const std::stop_token& stop) {
    const paperboat::pbr::Client service(paperboat_runtime_dir() / "pbr.sock", start_paperboatd);
    return read_run_blocks(service, file, ids, stop);
  };
  server_state().boards.changed = [&] { push(wire({{"op", "boards"}})); };
  server_state().boards.wrote = [&](const std::string& board, const std::string& name, const std::string& why) {
    push(wire({{"op", "board_write"}, {"file", board}, {"name", name}, {"error", why.empty() ? json() : json(why)}}));
  };
  std::atomic<bool> started = false;  // the file the server was started on has been there
  server.setOnClientMessageCallback(
      [&](const std::shared_ptr<ix::ConnectionState>& from, ix::WebSocket& ws, const ix::WebSocketMessagePtr& msg) {
        if (msg->type == ix::WebSocketMessageType::Open &&
            (!this_computer(msg->openInfo.headers, port) || !fronted(msg->openInfo.headers))) {
          ws.close(4403, "only for this computer's own page");  // never a client: what it sends is never run
        } else if (msg->type == ix::WebSocketMessageType::Open) {
          if (const std::string no = not_ours(*from, port); !no.empty()) return ws.close(4403, no);
          const std::string ws_path = msg->openInfo.uri.substr(0, msg->openInfo.uri.find('?'));
          if (ws_path == kWindowPath) {
            const std::string page_id = param(msg->openInfo.uri, "page");
            if (shared || page_id.empty() || page_id.size() > 64) return ws.close(4403, "not from this server's page");
            windows.came(&ws, page_id, param(msg->openInfo.uri, "tab").substr(0, 64));
            return;
          }
          bool being_made = false;  // the machine, now: `making.mutex` is taken alone, before the others
          {
            std::lock_guard lock(making.mutex);
            being_made = making.running;
          }
          Page page;
          for (const auto& socket : server.getClients())  // the server holds it before it says Open
            if (socket.get() == &ws) page.out = std::make_shared<Outbox>(socket);
          // the results service's event stream: not a client of the server's, it hears only the service
          if (Results::news(msg->openInfo.uri)) {
            std::unique_ptr<paperboat::pbr::ServiceAnswer> answer;
            {
              const std::shared_lock<std::shared_mutex> staying(server_state().workspace.moving);
              answer = results.events(msg->openInfo.uri, msg->openInfo.headers,
                                      shared ? person_of(msg->openInfo.headers).name : "");
            }
            std::shared_ptr<LiveRelay> relay = LiveRelay::news(std::move(answer), page.out);
            std::lock_guard lock(mutex);
            relays.emplace(&ws, relay);
            relay->start();
            return;
          }
          if (msg->openInfo.uri.starts_with("/live/")) {
            std::shared_ptr<LiveRelay> relay = shared ? nullptr : LiveRelay::open(msg->openInfo.uri, page.out);
            // an event stream's page tries again, as for any stream that isn't there
            const bool stream = msg->openInfo.uri.find("/events?") != std::string::npos;
            if (!relay) return ws.close(stream ? 1013 : 4503, "no share to join");
            std::lock_guard lock(mutex);  // as for a page: a socket found gone as it is sent to is taken out after
            relays.emplace(&ws, relay);
            relay->start();
            return;
          }
          if (shared) page.person = person_of(msg->openInfo.headers);
          const std::vector<std::string> no_part = installed_boards().notes;  // read before the lock is taken
          std::lock_guard lock(mutex);
          page.out->say(wire({{"type", "server"}, {"id", server_id()}}));  // who it is, first (ServerHello)
          page.out->say(status(omc.state(), omc.version(), omc.mode(), omc.error()));
          // no key to make a machine that is being made
          if (!engine_now.is_null() && !(being_made && engine_now["event"] == "engine.machine_missing"))
            page.out->say(wire(json{{"op", "runtime"}, {"event", engine_now}}));
          if (shared && server_state().runs.going()) say_run(page);
          if (!share_said["hub"].is_null()) page.out->say(wire(share_said));
          // why an installed board has no part in models: in the Console, where omc's own words are too
          for (const std::string& note : no_part)
            page.out->say(wire(json{{"op", "log"}, {"level", "info"}, {"text", note}}));
          clients.emplace(&ws, std::move(page));
        } else if (msg->type == ix::WebSocketMessageType::Close) {
          if (windows.went(&ws)) return;
          std::lock_guard lock(mutex);
          if (auto page = clients.extract(&ws)) {
            page.mapped().out->end();
            gone.push_back(std::move(page.mapped().out));  // not let go here: this may be its own thread
          } else if (auto relay = relays.extract(&ws)) {
            over.push_back(std::move(relay.mapped()));
          }
        } else if (msg->type == ix::WebSocketMessageType::Message) {
          Person person;
          std::shared_ptr<Outbox> out;
          std::shared_ptr<LiveRelay> relay;
          {
            // a refused socket: IXWebSocket has already answered its upgrade, so what it sends still arrives here
            std::lock_guard lock(mutex);
            if (const auto live = relays.find(&ws); live != relays.end()) {
              relay = live->second;
            } else {
              const auto it = clients.find(&ws);
              if (it == clients.end()) return;
              person = it->second.person;
              out = it->second.out;
            }
          }
          if (relay) return relay->heard(msg->str);
          // Podman's machine: on a thread of its own, answered when it ends (above)
          // (a guest's is the host's to make: handle() refuses it)
          if (const json in = json::parse(msg->str, nullptr, false);
              !server_state().shared && in.is_object() && in.contains("op") && in["op"] == "make_machine") {
            make_machine_asked(ws, in.value("id", json()));
            return;
          }
          // Each connection has its own callback thread; omc serialises the calls.
          const auto answer = [&](const std::string& text) {
            out->wait();
            ws.sendText(text);
          };
          // the server may be started on a new model's file; once it was there, one that is gone is made no second time
          std::error_code ec;
          if (!file.empty() && fs::exists(file, ec)) started = true;
          const Session session{.push = answer,
                                .file = started && !fs::exists(file, ec) ? fs::path() : file,
                                .person = person,
                                .tell = [&](const std::string& text) { push(text, &ws); },
                                // while it is answered, this connection's thread hears nothing: only sending finds
                                // that the page went
                                .there = [&] { return ws.ping("").success; }};
          const fs::path was = current_place().root;
          if (std::string reply = handle(omc, msg->str, session); !reply.empty()) answer(reply);
          // the open folder or hub switched: the other pages hear it
          if (current_place().root != was) push(wire({{"op", "workspace"}, {"workspace", op_workspace()}}), &ws);
        }
      });
  if (auto [ok, error] = server.listen(); !ok) {
    std::cerr << "cannot listen on port " << port << ": " << error << '\n';
    return 1;
  }
  // a Modelica library installed or removed anywhere (paperboat#258): every page hears it, loads it and refreshes its
  // Library; gone before the server stops, so nothing is sent after
  std::atomic<bool> parts_due{false};  // a toolkit may have brought or changed boards: looked at between omc's calls
  std::optional<PackageWatch> packages;
  packages.emplace(
      [&](const json& change) {
        json m = change;
        m["op"] = "packages";
        const auto told = shared ? guest_news(*shared, m, omc.last_classes()) : std::optional(m);
        if (told) push(wire(*told));
      },
      // the engine's news (Podman starting, its machine missing…): every page says it, once, through the kit's toasts
      [&](const json& news) {
        const json m{{"op", "runtime"}, {"event", news}};
        const auto told = shared ? guest_news(*shared, m) : std::optional(m);
        if (!told) return;
        const json event = told->at("event");
        const std::string name = event.value("event", "");
        std::lock_guard lock(mutex);
        if (name == "engine.starting" || name == "engine.start_failed" || name == "engine.machine_missing")
          engine_now = event;
        else if (name == "engine.started" || name == "engine.machine_made") engine_now = nullptr;
        say_all(wire(json{{"op", "runtime"}, {"event", event}}));
      },
      [&] {  // paperboatd went: what it said may no longer hold
        std::lock_guard lock(mutex);
        engine_now = nullptr;
      },
      [&] { parts_due = true; });
  // paperboatd says the engine's start once, to who has subscribed: the watch is, before omc asks for its runtime
  omc.on_daemon(packages->subscriber(std::chrono::seconds(2)));
  server.start();
  // settings.json changed (any app, the Launcher, a hand edit): every page hears it as it is now
  // the server's own thread: it uses this scope's clients and locks, so it is joined before they go
  std::atomic<bool> stop_watch{false};
  std::thread watch([&] {
    fs::file_time_type seen{};
    std::uintmax_t size = 0;
    int turn = 0;
    for (bool first = true; !stop_watch.load();
         first = false, std::this_thread::sleep_for(std::chrono::milliseconds(250))) {
      std::vector<std::shared_ptr<Outbox>> done;  // joined without `mutex`: a last send of theirs may be waiting for it
      std::vector<std::shared_ptr<LiveRelay>> ended;
      bool watched = false;  // a page is there
      {
        std::lock_guard lock(mutex);
        done.swap(gone);
        ended.swap(over);
        watched = !clients.empty();
      }
      // every 2 s while a page is there: the share of the open hub, said to every page when it comes or goes
      if (!shared && watched && turn % 8 == 0) {
        json now = share_message(open_share());
        std::lock_guard lock(mutex);
        if (now != share_said) {
          share_said = std::move(now);
          say_all(wire(share_said));
        }
      }
      if (turn++ % 4 == 0) {
        server_state().boards.look();
        if (holder) {
          const std::string now_project = current_place().root.string();
          if (now_project != held_project) {
            held_project = now_project;
            holder->session(session_entry(port, held_project, example, started_at));
          }
          if (windows.away_over() && server_state().stops.any()) windows.wait_on();
          windows.forget_silent();
        }
      }
      // a toolkit with boards installed, updated or removed: omc's library of them is made anew and the pages read what
      // they show of it again. While a call holds omc, after it.
      bool parts = false;
      if (parts_due.load()) {
        if (const auto held = omc.if_free(); held) {
          parts_due = false;
          try {
            parts = omc.renew_boards();
          } catch (const std::exception& e) {
            std::cerr << "articula: the boards' library: " << e.what() << '\n';
          }
        }
      }
      if (parts) {
        for (const std::string& note : installed_boards().notes)  // why a board has no part, as a page hears it first
          push(wire({{"op", "log"}, {"level", "info"}, {"text", note}}));
        push(wire({{"op", "parts"}}));
      }
      std::error_code ec;
      const fs::path f = paperboat_home() / "settings.json";
      const auto t = fs::last_write_time(f, ec);
      const auto z = ec ? 0 : fs::file_size(f, ec);
      if (ec || (t == seen && z == size)) continue;
      seen = t, size = z;
      if (first || shared) continue;  // a guest's settings stay in the browser
      push(wire({{"op", "settings"}, {"settings", op_settings()}}));
    }
  });
  std::cout << "Articula server (articula/0) on ws://localhost:" << port
            << (app.empty() ? std::string() : "  app: http://localhost:" + std::to_string(port) + "/") << '\n'
            << "opens "
            << (file.empty() ? given.empty() ? std::string("the Start page") : given.string() : file.string())
            << std::endl;
  // Start omc now so the first status a client sees is real: aside, as a start can take minutes and a stop must not wait
  // for it (#411).
  std::thread first([&] {
    try {
      omc.call("getVersion()");
    } catch (const std::exception& e) {
      std::cerr << "omc: " << e.what() << '\n';
    }
  });
  // Wait for a stop signal (or forever), polling so the handler's flag is seen.
  while (!stop_requested.load(std::memory_order_relaxed)) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  stop_watch = true;
  watch.join();
  packages.reset();
  {
    std::map<ix::WebSocket*, std::shared_ptr<LiveRelay>> ending;  // ended without `mutex`, as `watch` ends them
    std::vector<std::shared_ptr<LiveRelay>> ended;
    std::lock_guard lock(mutex);
    ending.swap(relays);
    ended.swap(over);
  }
  {
    // the machine's making ends with the server (its program is told to stop), before the sockets it writes to go
    std::lock_guard lock(making.mutex);
    making.thread.request_stop();
  }
  making.thread = {};
  // omc goes once its call is through, which a run's or an export's may never be: those are stopped first (#672)
  for (const std::stop_source& work : server_state().stops.end()) op_cancel(omc, work);
  server_state().kept.end();  // server.stop() waits for every request, and some wait for a run's results file
  omc.shutdown();
  first.join();
  server.stop();
  server_state().boards.open(std::nullopt);
  server_state().runs.changed = nullptr;  // what they tell is this scope's
  server_state().kept.clear();
  server_state().kept.written();  // what was being written is given up, and tells nothing any more
  server_state().kept.changed = nullptr;
  server_state().kept.write = nullptr;
  server_state().kept.read = nullptr;
  server_state().boards.changed = nullptr;
  server_state().boards.wrote = nullptr;
  leave_stations();
  return 0;
}

}  // namespace articula
