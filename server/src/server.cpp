// The transport for articula/0: the only file in engine/modelica that knows sockets.

#include "articula/server.hpp"
#include "articula/said.hpp"
#include "articula/trash.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <future>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <string_view>
#include <thread>
#include <vector>

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstring>

#ifdef _WIN32
#define NOMINMAX  // windows.h's min/max macros would break std::max
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>  // before anything pulls in windows.h
#include <ws2tcpip.h>

#include <array>
#include <cstdio>

#include "articula/win32.hpp"
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

#include <ixwebsocket/IXHttpServer.h>
#include <ixwebsocket/IXNetSystem.h>
#include <nlohmann/json.hpp>

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"

namespace articula {
namespace {

namespace fs = std::filesystem;
using nlohmann::json;

#ifdef _WIN32
using pid_t = int;
using socklen_t = int;
void close_socket(SOCKET s) { closesocket(s); }
#else
using SOCKET = int;
void close_socket(int fd) { close(fd); }
#endif

// SIGTERM/SIGINT: a flag the serve loop polls, then stops omc. A handler cannot take locks or
// talk to omc itself, and ixwebsocket's own handlers shouldn't decide when omc goes.
std::atomic<bool> stop_requested{false};
extern "C" void request_stop(int) { stop_requested.store(true, std::memory_order_relaxed); }

// A message for the page. Text that isn't UTF-8 (a log line, a file name) becomes U+FFFD rather than an
// exception: nlohmann's dump() throws on it, and a throw here ended the server.
std::string wire(const json& message) { return message.dump(-1, ' ', false, json::error_handler_t::replace); }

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

std::string status(OmcState state, const std::string& version, const std::string& mode) {
  return wire(json{{"op", "status"}, {"state", name(state)}, {"version", version}, {"mode", mode}});
}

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

ix::HttpResponsePtr respond(int code, const std::string& type, std::string body) {
  ix::WebSocketHttpHeaders headers;
  headers["Content-Type"] = type;
  headers["Cache-Control"] = "no-cache";
  return std::make_shared<ix::HttpResponse>(code,
                                            code == 200   ? "OK"
                                            : code == 403 ? "Forbidden"
                                            : code == 409 ? "Conflict"
                                                          : "Not Found",
                                            ix::HttpErrorCode::Ok, headers, std::move(body));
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

json op_settings();  // settings.json, as `paperboat settings` reads it (below)

// The built app's files, only from inside `app`; `/` is index.html.
json op_settings_write(const json& in);                                      // below
json op_save_screenshot(const std::string& name, const std::string& bytes);  // below

ix::HttpResponsePtr http(const fs::path& app, const ix::HttpRequestPtr& request) {
  if (app.empty()) return respond(404, "text/plain", "articula/0: connect over WebSocket\n");
  std::string path = request->uri.substr(0, request->uri.find('?'));
  // a page's settings flush as it goes (a keepalive request outlives it; the socket's ops wait in turn and go with
  // it); this_computer() has already turned away another site's page
  if (request->method == "POST" && path == "/api/settings") {
    const json patch = json::parse(request->body, nullptr, false);
    if (!patch.is_object()) return respond(400, "text/plain", "a patch: the settings that changed\n");
    try {
      return respond(200, "application/json", op_settings_write({{"patch", patch}}).dump());
    } catch (const std::exception& e) {
      return respond(502, "text/plain", std::string(e.what()) + "\n");
    }
  }
  // Screenshot and annotate's Save (the kit's, Alt S): POST /api/screenshot?name=<file>, the bytes as the body, into
  // the open folder's or hub's screenshots/
  if (request->method == "POST" && path == "/api/screenshot") {
    const auto q = request->uri.find("?name=");
    try {
      if (q == std::string::npos) throw say("articula.msg.bad-request", {{"why", "a name"}});
      return respond(200, "application/json", op_save_screenshot(request->uri.substr(q + 6), request->body).dump());
    } catch (const Said& e) {
      return respond(e.id == "articula.msg.bad-request" ? 400 : 403, "application/json",
                     json{{"error", e.what()}, {"msg", e.id}}.dump());
    } catch (const std::exception& e) {
      return respond(500, "application/json", json{{"error", e.what()}}.dump());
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
                                                           {".png", "image/png"}};
  const auto type = types.find(file.extension().string());
  std::ifstream in(file, std::ios::binary);
  std::stringstream body;
  body << in.rdbuf();
  std::string text = body.str();
  // the page's first frame in the user's theme (a picked light or dark; system: the browser's own), before its script
  if (path == "/index.html") {
    const json s = op_settings();
    const std::string theme = s.contains("theme") && s["theme"].is_string() ? s["theme"].get<std::string>() : "";
    if (const auto at = text.find("<html"); (theme == "light" || theme == "dark") && at != std::string::npos)
      text.insert(at + 5, " data-theme=\"" + theme + "\"");
  }
  return respond(200, type == types.end() ? "application/octet-stream" : type->second, text);
}

// --- Studio's own ops ---

std::string trim(std::string s) {
  while (!s.empty() && std::isspace(static_cast<unsigned char>(s.back()))) s.pop_back();
  std::size_t a = 0;
  while (a < s.size() && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
  return s.substr(a);
}

std::string text_of(const std::string& omc_answer) { return parse_value(omc_answer).atom; }

}  // namespace

std::vector<std::string> newest_first(std::vector<std::string> vs) {
  std::ranges::stable_sort(vs, [](const std::string& a, const std::string& b) {
    // a release, then a build of one to come (a "-" after its numbers: 4.2.0-dev, 2.1.2-master), then a branch (master);
    // "+" is a release's own (4.1.0+maint.om)
    const auto rank = [](const std::string& v) {
      if (v.empty() || !std::isdigit(static_cast<unsigned char>(v[0]))) return 2;
      return v.find('-') == std::string::npos ? 0 : 1;
    };
    if (rank(a) != rank(b)) return rank(a) < rank(b);
    // Newest first, numbers compared as numbers (12.0.0 after 9.1.3).
    std::size_t i = 0, j = 0;
    while (i < a.size() && j < b.size()) {
      if (std::isdigit(static_cast<unsigned char>(a[i])) && std::isdigit(static_cast<unsigned char>(b[j]))) {
        std::size_t ei = i, ej = j;
        while (ei < a.size() && std::isdigit(static_cast<unsigned char>(a[ei]))) ++ei;
        while (ej < b.size() && std::isdigit(static_cast<unsigned char>(b[ej]))) ++ej;
        const unsigned long x = std::stoul(a.substr(i, ei - i)), y = std::stoul(b.substr(j, ej - j));
        if (x != y) return x > y;
        i = ei, j = ej;
      } else {
        if (a[i] != b[j]) return a[i] > b[j];
        ++i, ++j;
      }
    }
    return a.size() > b.size();
  });
  return vs;
}

std::vector<std::string> library_upgrades(const json& installed, const json& index) {
  std::vector<std::string> out;
  for (const auto& lib : installed) {
    const std::string name = lib.value("name", "");
    const auto in = std::ranges::find_if(index, [&](const json& l) { return l.value("name", "") == name; });
    if (in == index.end() || !in->contains("versions") || (*in)["versions"].empty()) continue;
    const std::string newest = (*in)["versions"][0];  // the index's, newest first
    const auto& have = lib["versions"];
    if (std::ranges::find(have, json(newest)) == have.end()) out.push_back(name + "@" + newest);
  }
  return out;
}

namespace {

// The package index omc keeps with your libraries (updatePackageIndex), as omc sees it: in a container your libraries'
// volume, /work/user; natively your own ~/.openmodelica, where they are.
std::string user_index(Omc& omc) {
  const std::string home = text_of(omc.call("getHomeDirectoryPath()"));  // the session first: where it runs
  return (omc.mode() == "native" ? home : std::string("/work/user")) + "/.openmodelica/libraries/index.json";
}

// The libraries panel: your Modelica libraries, in every workspace (the owner, 2026-12-06), through paperboat's packages
// (`paperboat package list|add omc`, its user scope): what it installs is recorded as `paperboat package` and `addon`
// install, and every workspace's omc reads it. The index is OpenModelica's own (updatePackageIndex, in a short omc for
// you with the network for that step).
// status: omc's version and your libraries with their versions; index: the OpenModelica package index (its
// index.json); install: one library at one version; upgrade: each of yours to its newest version in the index.
std::string paperboat_output(const std::string& args);

// The Modelica libraries a package owns, each with its package: `paperboat addon list modelica-library --json`'s rows
// with an owner (`loose` or none: added by hand). None when it can't be read (an older paperboat): nothing refused.
std::map<std::string, std::string> owned_libraries() {
  std::map<std::string, std::string> out;
  const json rows = json::parse(paperboat_output("addon list modelica-library --json"), nullptr, false);
  if (!rows.is_array()) return out;
  for (const auto& r : rows) {
    if (!r.is_object() || r.value("kind", "") != "modelica-library") continue;
    std::string owner;
    if (const auto o = r.find("owners"); o != r.end() && o->is_array() && !o->empty() && o->front().is_string())
      owner = o->front();
    else if (const std::string one = r.value("owner", ""); one != "loose") owner = one;
    if (!owner.empty()) out.emplace(r.value("name", ""), owner);
  }
  return out;
}

json op_packages(Omc& omc, const json& in) {
  const std::string action = in.value("action", "status");
  const auto quoted = [](const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
      if (c == '"' || c == '\\') out += '\\';
      out += c;
    }
    return out + "\"";
  };
  if (action == "status") {
    std::map<std::string, std::vector<std::string>> by_name;
    for (const auto& [name, version] : user_libraries()) by_name[name].push_back(version);
    json libraries = json::array();
    for (const auto& [name, versions] : by_name) libraries.push_back({{"name", name}, {"versions", versions}});
    return {{"version", omc.version()}, {"path", "yours, in every workspace"}, {"libraries", libraries}};
  }
  // what needs the network runs in an omc of its own, the network allowed for that step
  const auto online = [&](const std::string& mos, const std::string& what) {
    const auto [code, log] = omc.script(mos + "\nprint(getErrorString());", true, std::chrono::minutes(10), true);
    if (code != 0)
      throw say(
          "articula.msg.library-failed",
          {{"what", what}, {"said", log.empty() ? "" : ": " + log.substr(log.size() > 800 ? log.size() - 800 : 0)}});
  };
  // paperboat package add omc <spec>, for you
  const auto add = [](const std::string& spec) {
    const auto [code, log] = paperboat_package({"add", "omc", spec});
    if (code != 0)
      throw say("articula.msg.library-failed",
                {{"what", "install " + spec},
                 {"said", log.empty() ? "" : ": " + log.substr(log.size() > 800 ? log.size() - 800 : 0)}});
  };
  if (action == "index") {
    if (in.value("refresh", true))
      online("if not updatePackageIndex() then exit(1); end if;", "update the package index");
    const std::string text = text_of(omc.call("readFile(" + quoted(user_index(omc)) + ")"));
    const json index = json::parse(text, nullptr, false);
    if (index.is_discarded() || !index.contains("libs")) throw say("articula.msg.index-unreadable");
    json out = json::array();
    for (const auto& [name, lib] : index.at("libs").items()) {
      json versions = json::array();
      if (lib.contains("versions") && lib.at("versions").is_object())
        for (const auto& [v, _] : lib.at("versions").items()) versions.push_back(v);
      // Newest first, as the panel lists them: a release ahead of a build (4.2.0-dev) and a branch (master)
      const std::vector<std::string> vs = newest_first(versions.get<std::vector<std::string>>());
      out.push_back({{"name", name}, {"repo", lib.value("git", "")}, {"versions", vs}});
    }
    return {{"libraries", out}};
  }
  const std::string name = in.value("name", "");
  // A library a package owns changes with that package (articula#239): Switch to refuses it, Upgrade all leaves it.
  const auto refuse_owned = [](const std::string& library) {
    const std::map<std::string, std::string> owned = owned_libraries();
    if (const auto o = owned.find(library); o != owned.end())
      throw say("articula.msg.library-of-package", {{"library", library}, {"package", o->second}});
  };
  if (action == "install") {
    if (name.empty() ||
        name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_") != std::string::npos)
      throw say("articula.msg.bad-request", {{"why", "install: a library name, like Buildings"}});
    const std::string version = in.value("version", "");
    if (version.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.+-") !=
        std::string::npos)
      throw say("articula.msg.bad-request", {{"why", "install: a version, like 10.0.0"}});
    refuse_owned(name);
    add(version.empty() ? name : name + "@" + version);
    return op_packages(omc, {{"action", "status"}});
  }
  // The first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4): what to ask, and the answer
  if (action == "msl-offer") {
    const MslOffer o = msl_offer();
    json adds = json::array();
    for (const auto& [what, lib] : o.adds) adds.push_back({{"what", what}, {"name", lib}});
    return {{"offer", o.offer}, {"package", o.package}, {"version", o.version}, {"adds", adds}, {"yours", o.yours}};
  }
  if (action == "msl-answer") {  // Not now or Keep mine; Install and Replace are package_install's
    msl_decline(in.value("answer", ""));
    return {{"declined", true}};
  }
  if (action == "upgrade") {
    const json yours = op_packages(omc, {{"action", "status"}})["libraries"];
    json index;
    try {
      index = op_packages(omc, {{"action", "index"}, {"refresh", false}})["libraries"];
    } catch (const std::exception&) {  // none read yet: fetch it
      index = op_packages(omc, {{"action", "index"}})["libraries"];
    }
    const std::map<std::string, std::string> owned = owned_libraries();
    for (const auto& spec : library_upgrades(yours, index))
      if (!owned.contains(spec.substr(0, spec.find('@')))) add(spec);
    return op_packages(omc, {{"action", "status"}});
  }
  throw say("articula.msg.bad-request", {{"why", "packages: unknown action \"" + action + "\""}});
}

bool is_msl(const std::string& model) { return model == "Modelica" || model.starts_with("Modelica."); }

// A user model, never the library: Studio edits only the user's file.
std::string user_model(const json& in) {
  std::string model = in.value("model", "");
  if (model.empty() || is_msl(model) || model.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "not a model Studio may edit: " + model}});
  return model;
}

// ── Examples are read-only (paperboat#75, #91): one opened in place is run as it is, never changed; its Copy is
// the user's to change. Which folders are examples is the platform's word, not the page's URL: the server
// `paperboat example open` started has PAPERBOAT_EXAMPLE=<id> (its folder is that example), and every entry of
// `paperboat example list --json` names the `root` the examples are in, so a folder opened later (Open folder)
// is one when it lies in a root. A write is refused here whichever way it came (an op, an export, an open that
// would make a file), and omc's lease is `readonly`, so paperboatd refuses what a model's code writes there.

std::string paperboat_output(const std::string& args);
fs::path paperboat_home();

struct ExampleAt {
  fs::path root;
  std::string id, name;
};

// A path as the disk has it (symlinks resolved, as far as it exists), to compare with a root.
fs::path real_path(const fs::path& p) {
  std::error_code ec;
  const fs::path r = fs::weakly_canonical(fs::absolute(p), ec);
  return ec ? fs::absolute(p).lexically_normal() : r;
}

bool at_or_inside(const fs::path& path, const fs::path& root) {
  const fs::path rel = path.lexically_relative(root);
  return !rel.empty() && *rel.begin() != "..";  // "." is the root itself
}

// GitHub's cached copy of the examples: the banner says so (and an older paperboat's examples are there).
fs::path examples_cache() { return paperboat_home() / "cache" / "examples"; }

// The example this server was started on (PAPERBOAT_EXAMPLE, paperboat#91): its id and the folder it opened.
std::optional<ExampleAt> launched_example;

struct Examples {
  std::vector<ExampleAt> listed;  // `example list --json`'s, each at its own folder
  std::vector<fs::path> roots;    // the folders they are in; every folder in one is an example's
};
std::mutex examples_mutex;
std::optional<Examples> examples_known;

// The examples, read once and again when the workspace switches (`refresh`).
Examples example_folders(bool refresh = false) {
  std::lock_guard lock(examples_mutex);
  if (examples_known && !refresh) return *examples_known;
  Examples out;
  bool rooted = false;  // paperboat 0.2.0-beta.9 and later name each one's root
  try {
    const json list = json::parse(paperboat_output("example list --json"));
    if (list.is_array())
      for (const json& x : list) {
        if (!x.is_object()) continue;
        if (x.contains("path") && x["path"].is_string() && !x["path"].get<std::string>().empty())
          out.listed.push_back(
              {real_path(x["path"].get<std::string>()), x.value("id", ""), x.value("name", x.value("id", ""))});
        if (x.contains("root") && x["root"].is_string() && !x["root"].get<std::string>().empty()) {
          rooted = true;
          const fs::path root = real_path(x["root"].get<std::string>());
          if (std::ranges::find(out.roots, root) == out.roots.end()) out.roots.push_back(root);
        }
      }
  } catch (const json::exception&) {
    // no paperboat: only the fallback below
  }
  if (!rooted) {  // an older paperboat, or none: where it keeps them (its checkout, GitHub's copy)
    if (const char* dir = std::getenv("PAPERBOAT_EXAMPLES_DIR"); dir && *dir) out.roots.push_back(real_path(dir));
    out.roots.push_back(real_path(examples_cache()));
  }
  examples_known = out;
  return out;
}

// The example `path` is in (or is), else none.
std::optional<ExampleAt> example_at(const fs::path& path) {
  if (path.empty()) return std::nullopt;
  const fs::path p = real_path(path);
  if (launched_example && at_or_inside(p, launched_example->root)) return launched_example;
  const Examples known = example_folders();
  for (const ExampleAt& x : known.listed)
    if (at_or_inside(p, x.root)) return x;
  for (const fs::path& root : known.roots)
    if (at_or_inside(p, root))
      return ExampleAt{p, "", ""};  // in a root, though no example's own folder: no id, no Copy
  return std::nullopt;
}

// PAPERBOAT_EXAMPLE (paperboat#91): `example open <id>` started this server on `folder`, that example.
void launched_on(const fs::path& folder) {
  launched_example.reset();
  const char* id = std::getenv("PAPERBOAT_EXAMPLE");
  if (!id || !*id || folder.empty()) return;
  ExampleAt x{real_path(folder), id, ""};
  for (const ExampleAt& l : example_folders().listed)
    if (l.id == x.id) x.name = l.name;  // its name as the list has it, else its folder's
  launched_example = x;
}

// Throws when `path` lies in an example: nothing there is written, made, moved or removed.
void refuse_in_example(const fs::path& path) {
  if (const auto x = example_at(path))
    throw say("articula.msg.example-read-only", {{"name", x->name.empty() ? x->root.filename().string() : x->name}});
}

// `stage` hears the steps an open waits on (the page's splash): "library" before the MSL loads.
using Stage = std::function<void(const char*)>;

void ensure_library(Omc& omc, const std::string& cls, const Stage& stage = {}) {
  const std::string top = cls.substr(0, cls.find('.'));
  for (const auto& v : parse_value(omc.call("getClassNames()")).items)
    if (v.atom == top) return;
  if (stage) stage("library");
  if (top == "Modelica") omc.call("loadModel(Modelica)");
}

// The class `file` defines, once loaded.
std::string load_file(Omc& omc, const fs::path& file, const Stage& stage = {}) {
  if (stage) stage("omc");  // the first call starts omc's session
  ensure_library(omc, "Modelica", stage);
  if (stage) stage("file");
  load_class_file(omc, fs::absolute(file));
  if (std::string found = class_in_file(omc, file); !found.empty()) return found;
  throw say("articula.msg.no-class", {{"file", file.string()}});
}

// The kind a .mo declares, for the rail's glyph: skip comments, `within` and a leading
// partial/expandable/operator/pure, then take the class keyword.
std::string class_kind(const fs::path& file) {
  std::ifstream in(file);
  std::string line;
  while (std::getline(in, line)) {
    const std::size_t first = line.find_first_not_of(" \t\r");
    if (first == std::string::npos) continue;
    line.erase(0, first);
    if (line.starts_with("within") || line.starts_with("//") || line.starts_with("/*") || line.starts_with("*"))
      continue;
    std::istringstream words(line);
    std::string word;
    words >> word;
    while (word == "partial" || word == "expandable" || word == "operator" || word == "pure" || word == "impure")
      words >> word;
    if (word == "model" || word == "block" || word == "connector" || word == "record" || word == "function" ||
        word == "package")
      return word;
    return "class";
  }
  return "class";
}

// The workspace's tree, for the Files rail: every package (a folder with a package.mo) down to its
// classes, and the .mo files beside them.
json tree_of(const fs::path& root) {
  const std::set<std::string> skip = {".git", "build", "dist", "node_modules", ".cache", "__pycache__"};
  json entries = json::array();
  std::function<void(const fs::path&, int)> walk = [&](const fs::path& dir, int depth) {
    if (depth > 6 || entries.size() >= 500) return;
    std::vector<fs::path> children;
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec))
      children.push_back(entry.path());
    std::sort(children.begin(), children.end());
    for (const fs::path& path : children) {
      const std::string name = path.filename().string();
      if (skip.contains(name) || name.starts_with(".")) continue;
      if (fs::is_directory(path, ec)) {
        if (!fs::exists(path / "package.mo", ec)) continue;  // only packages make the tree
        entries.push_back({{"name", name}, {"path", path.string()}, {"kind", "package"}, {"depth", depth}});
        walk(path, depth + 1);
      } else if (path.extension() == ".mo" && name != "package.mo") {
        entries.push_back({{"name", path.stem().string()},
                           {"path", path.string()},
                           {"kind", "class"},
                           {"classKind", class_kind(path)},
                           {"depth", depth}});
      }
    }
  };
  walk(root, 0);
  // the .mo files in plain folders (no package.mo, so not in the tree): a hub keeps its models so (pedal/ToneFilter.mo),
  // and the page points to them when the tree is empty
  json loose = json::array();
  std::error_code ec;
  for (auto it = fs::recursive_directory_iterator(root, fs::directory_options::skip_permission_denied, ec);
       it != fs::recursive_directory_iterator() && loose.size() < 20; it.increment(ec)) {
    const fs::path& path = it->path();
    const std::string name = path.filename().string();
    if (it->is_directory(ec)) {
      if (skip.contains(name) || name.starts_with(".") || fs::exists(path / "package.mo", ec) || it.depth() > 3)
        it.disable_recursion_pending();
    } else if (it.depth() > 0 && path.extension() == ".mo" && name != "package.mo") {
      loose.push_back(path.lexically_relative(root).generic_string());
    }
  }
  std::sort(loose.begin(), loose.end());
  return {{"root", root.string()}, {"entries", entries}, {"loose", loose}};
}

// `git -C <root> <args>`, run without a shell: its stdout, or nullopt when git is missing, the
// folder is no repository, or the call fails.
std::optional<std::string> run_git(const fs::path& root, const std::vector<std::string>& args) {
  std::vector<std::string> argv = {"git", "-C", root.string()};
  argv.insert(argv.end(), args.begin(), args.end());
  std::string out;
#ifdef _WIN32
  void* pipe = nullptr;
  const int pid = win32::spawn_piped(argv, &pipe);
  if (pid < 0) return std::nullopt;
  std::string chunk;
  while (win32::read_pipe(pipe, chunk)) out += chunk;
  win32::close_pipe(pipe);
  if (win32::wait(pid) != 0) return std::nullopt;
#else
  int fds[2];
  if (::pipe(fds) != 0) return std::nullopt;
  const pid_t pid = fork();
  if (pid < 0) {
    close(fds[0]);
    close(fds[1]);
    return std::nullopt;
  }
  if (pid == 0) {
    dup2(fds[1], STDOUT_FILENO);
    const int nul = open("/dev/null", O_WRONLY);
    if (nul >= 0) dup2(nul, STDERR_FILENO);
    close(fds[0]);
    close(fds[1]);
    setenv("GIT_OPTIONAL_LOCKS", "0", 1);  // a status read takes no lock
    std::vector<char*> cargv;
    for (std::string& a : argv) cargv.push_back(a.data());
    cargv.push_back(nullptr);
    execvp("git", cargv.data());
    _exit(127);
  }
  close(fds[1]);
  char buf[8192];
  for (ssize_t n; (n = read(fds[0], buf, sizeof buf)) > 0 || (n < 0 && errno == EINTR);)
    if (n > 0) out.append(buf, static_cast<size_t>(n));
  close(fds[0]);
  int status = 0;
  while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
  if (!WIFEXITED(status) || WEXITSTATUS(status) != 0) return std::nullopt;
#endif
  return out;
}

std::vector<std::string> nul_split(const std::string& z) {
  std::vector<std::string> out;
  std::string::size_type at = 0;
  for (auto end = z.find('\0'); end != std::string::npos; at = end + 1, end = z.find('\0', at))
    if (end > at) out.push_back(z.substr(at, end - at));
  if (at < z.size()) out.push_back(z.substr(at));
  return out;
}

// The git gutter (the same shape as MX's /__mx/workspace/git): HEAD's copy of each tracked .mo
// under the workspace root (`head`), the .mo files HEAD lacks (`untracked`: untracked, or staged
// but not committed), and the ones that differ from HEAD on disk (`modified`). Paths are absolute,
// as the workspace entries are. null outside a git repository.
json op_git(const json& in) {
  const std::string root_name = in.value("root", "");
  std::error_code ec;
  const fs::path root = fs::weakly_canonical(fs::absolute(root_name), ec);
  if (root_name.empty() || ec || !fs::is_directory(root, ec))
    throw say("articula.msg.bad-request", {{"why", "git needs the workspace root"}});
  const auto tracked = run_git(root, {"ls-files", "-z", "--", "*.mo"});
  if (!tracked) return nullptr;
  json head = json::object();
  json untracked = json::array();
  const auto others = run_git(root, {"ls-files", "-z", "--others", "--exclude-standard", "--", "*.mo"});
  for (const std::string& rel : nul_split(others.value_or("")))
    untracked.push_back((root / fs::path(rel)).lexically_normal().string());
  // ponytail: one `git show` per tracked file; batch through `git cat-file --batch` if packages grow to hundreds of classes.
  for (const std::string& rel : nul_split(*tracked)) {
    const std::string path = (root / fs::path(rel)).lexically_normal().string();
    if (const auto text = run_git(root, {"show", "HEAD:./" + rel})) head[path] = *text;
    else untracked.push_back(path);
  }
  json modified = json::array();
  const auto changed = run_git(root, {"diff", "--relative", "--name-only", "-z", "HEAD", "--", "*.mo"});
  for (const std::string& rel : nul_split(changed.value_or("")))
    modified.push_back((root / fs::path(rel)).lexically_normal().string());
  return {{"head", head}, {"untracked", untracked}, {"modified", modified}};
}

// A Modelica identifier, or a dotted qualified name (Pkg.Sub).
bool identifier(std::string_view text) {
  if (text.empty() || !(std::isalpha(static_cast<unsigned char>(text.front())) || text.front() == '_')) return false;
  return std::all_of(text.begin() + 1, text.end(),
                     [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; });
}

bool qualified_name(std::string_view text) {
  if (text.empty()) return true;
  std::size_t at = 0;
  while (at <= text.size()) {
    const std::size_t dot = text.find('.', at);
    if (!identifier(text.substr(at, dot == std::string_view::npos ? text.size() - at : dot - at))) return false;
    if (dot == std::string_view::npos) break;
    at = dot + 1;
  }
  return true;
}

// Write a new class beside its package and keep package.order in step. Nothing is loaded here;
// the client opens the file next, so the same path as File > Open reads it back.
fs::path workspace_root();  // the open folder or hub, empty on the Start page (below, with the place)

// The one check every op that writes, moves or deletes a file goes through: the path, its symlinks resolved, is in the
// workspace (not out of it by `..`, an absolute path or a symlinked folder), it isn't a symlink itself (a write would go
// through it), and it holds no NUL. Returns the resolved path, the one to use. `root_ok`: the workspace root itself
// (a parent folder) passes; a file or a package never is the root.
fs::path refuse_outside_workspace(const fs::path& path, bool root_ok = false) {
  const fs::path root = workspace_root();
  if (root.empty()) throw say("articula.msg.into-workspace");
  if (path.empty() || path.native().find('\0') != fs::path::string_type::npos) throw say("articula.msg.bad-path");
  std::error_code ec;
  const fs::path real = real_path(path), base = real_path(root);
  if (fs::is_symlink(path, ec) || !at_or_inside(real, base) || (!root_ok && real == base))
    throw say("articula.msg.outside-workspace", {{"path", fs::absolute(path).string()}, {"root", root.string()}});
  return real;
}
// ── The trash (paperboat-ui#205): Delete… moves a class or a package there, and it comes back (Restore, Ctrl Z in
// Files). In a hub the hub's `.malachite/trash/`, shared with Malachite and Julix; in a folder `.articula/trash/`.
trash::Folder trash_here();
/** How long the trash keeps things, in ms (null: until emptied): 30 days in a folder, a hub's `keep` in a hub. */
json trash_keep();
/** A path in the workspace as the trash names it: relative to the root, with `/`. */
std::string in_root(const fs::path& abs) {
  return abs.lexically_relative(real_path(workspace_root())).generic_string();
}

/** A package's package.order, checked as any file is. */
fs::path order_of(const fs::path& dir) { return refuse_outside_workspace(dir / "package.order"); }

json op_create_class(const json& in) {
  const std::string name = in.value("name", "");
  const std::string kind = in.value("kind", "model");
  const std::string within = in.value("within", "");
  const std::string base = in.value("base", "");
  const std::string target = in.value("file", "");
  if (!identifier(name)) throw say("articula.msg.class-name");
  if (kind != "model" && kind != "block" && kind != "connector" && kind != "record" && kind != "function")
    throw say("articula.msg.bad-request", {{"why", "kind is model, block, connector, record or function"}});
  if (!qualified_name(within)) throw say("articula.msg.not-package-name", {{"name", within}});
  if (!base.empty() && !qualified_name(base)) throw say("articula.msg.not-base-class", {{"name", base}});
  if (target.empty()) throw say("articula.msg.bad-request", {{"why", "create_class needs a file"}});
  // Extend… on a library class (gap 08): its own comment, and the extends alone (no placeholder equations)
  std::string comment = in.value("comment", "A new " + kind + ".");
  std::erase_if(comment, [](char c) { return c == '"' || c == '\\' || c == '\n' || c == '\r'; });
  const bool bare = in.value("bare", false) && !base.empty();
  const fs::path file = refuse_outside_workspace(fs::absolute(target));
  refuse_in_example(file);
  if (fs::exists(file)) throw say("articula.msg.already-exists", {{"path", file.string()}});
  if (!fs::is_directory(file.parent_path()))
    throw say("articula.msg.no-folder", {{"path", file.parent_path().string()}});
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written

  std::string text;
  if (!within.empty()) text += "within " + within + ";\n\n";
  if (in.contains("content") && in["content"].is_string()) {
    // Duplicate… on a library class (gap 08): its own text, renamed, its names made full by the page
    const std::string content = in["content"];
    if (content.find("end " + name + ";") == std::string::npos)
      throw say("articula.msg.class-text-end", {{"name", name}});
    text += content + (content.ends_with("\n") ? "" : "\n");
  } else {
    text += kind + " " + name + "\n  \"" + comment + "\"\n";
    if (!base.empty()) text += "  extends " + base + ";\n";
    if (bare) {
      // the extends alone
    } else if (kind == "model") text += "  Real x;\nequation\n  der(x) = -x;\n";
    else if (kind == "block")
      text +=
          "  Modelica.Blocks.Interfaces.RealInput u;\n  Modelica.Blocks.Interfaces.RealOutput y;\nequation\n  y = u;\n";
    else if (kind == "connector") text += "  Real v;\n  flow Real i;\n";
    else if (kind == "record") text += "  Real x;\n";
    else text += "  input Real u;\n  output Real y;\nalgorithm\n  y := u;\n";
    text += "end " + name + ";\n";
  }
  std::ofstream(file) << text;

  // package.order, when the file landed in a package: keep what is there and add the name.
  const fs::path dir = file.parent_path();
  if (fs::exists(dir / "package.mo")) {
    const fs::path order_file = order_of(dir);
    std::vector<std::string> order;
    if (fs::exists(order_file)) {
      std::ifstream order_in(order_file);
      std::string line;
      while (std::getline(order_in, line)) {
        const std::size_t first = line.find_first_not_of(" \t\r");
        const std::size_t last = line.find_last_not_of(" \t\r");
        if (first != std::string::npos) order.push_back(line.substr(first, last - first + 1));
      }
    } else {
      for (const auto& entry : fs::directory_iterator(dir)) {
        if (entry.path().extension() == ".mo" && entry.path().stem() != "package")
          order.push_back(entry.path().stem().string());
      }
      std::sort(order.begin(), order.end());
    }
    if (std::find(order.begin(), order.end(), name) == order.end()) order.push_back(name);
    std::ofstream order_out(order_file);
    for (const auto& one : order) order_out << one << '\n';
  }

  return {{"file", file.string()}, {"model", within.empty() ? name : within + "." + name}};
}

// The name in a package's package.order, added or removed without touching the rest.
void order_add(const fs::path& dir, const std::string& name) {
  const fs::path order_file = order_of(dir);
  std::vector<std::string> lines;
  if (fs::exists(order_file)) {
    std::ifstream in(order_file);
    for (std::string line; std::getline(in, line);) {
      const std::size_t first = line.find_first_not_of(" \t\r");
      if (first != std::string::npos) lines.push_back(line.substr(first, line.find_last_not_of(" \t\r") - first + 1));
    }
  }
  if (std::find(lines.begin(), lines.end(), name) == lines.end()) lines.push_back(name);
  std::ofstream out(order_file);
  for (const auto& line : lines) out << line << '\n';
}

void order_remove(const fs::path& dir, const std::string& name) {
  const fs::path order_file = order_of(dir);
  if (!fs::exists(order_file)) return;
  std::ifstream in(order_file);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);) {
    const std::size_t first = line.find_first_not_of(" \t\r");
    if (first == std::string::npos) continue;
    const std::string one = line.substr(first, line.find_last_not_of(" \t\r") - first + 1);
    if (one != name) lines.push_back(one);
  }
  std::ofstream out(order_file);
  for (const auto& line : lines) out << line << '\n';
}

// Put `to` where `from` stood in a package.order (append it when `from` is not listed).
void order_rename(const fs::path& dir, const std::string& from, const std::string& to) {
  const fs::path order_file = order_of(dir);
  std::vector<std::string> lines;
  bool found = false;
  if (fs::exists(order_file)) {
    std::ifstream in(order_file);
    for (std::string line; std::getline(in, line);) {
      const std::size_t first = line.find_first_not_of(" \t\r");
      if (first == std::string::npos) continue;
      std::string one = line.substr(first, line.find_last_not_of(" \t\r") - first + 1);
      if (one == from) {
        one = to;
        found = true;
      }
      lines.push_back(one);
    }
  }
  if (!found) lines.push_back(to);
  std::ofstream out(order_file);
  for (const auto& line : lines) out << line << '\n';
}

json op_new_package(const json& in) {
  const std::string name = in.value("name", "");
  const std::string parent = in.value("parent", "");
  const std::string within = in.value("within", "");
  if (!identifier(name)) throw say("articula.msg.package-name");
  if (!qualified_name(within)) throw say("articula.msg.not-package-name", {{"name", within}});
  if (parent.empty()) throw say("articula.msg.bad-request", {{"why", "new_package needs a parent folder"}});
  const fs::path dir = refuse_outside_workspace(refuse_outside_workspace(fs::absolute(parent), true) / name);
  refuse_in_example(dir);
  if (fs::exists(dir)) throw say("articula.msg.already-exists", {{"path", dir.string()}});
  fs::create_directories(dir);
  std::ofstream(dir / "package.mo") << (within.empty() ? "" : "within " + within + ";\n\n") << "package " << name
                                    << "\n  \"A new package.\"\nend " << name << ";\n";
  std::ofstream(dir / "package.order");
  return {{"path", dir.string()}, {"name", name}};
}

json op_duplicate_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string name = in.value("name", "");
  const std::string new_name = in.value("newName", "");
  const std::string within = in.value("within", "");
  if (!identifier(name) || !identifier(new_name)) throw say("articula.msg.names-identifiers");
  if (name == new_name) throw say("articula.msg.duplicate-same-name");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "duplicate_class needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  if (!fs::is_regular_file(file)) throw say("articula.msg.no-file", {{"path", file.string()}});
  const fs::path target = refuse_outside_workspace(file.parent_path() / (new_name + ".mo"));
  refuse_in_example(target);
  if (fs::exists(target)) throw say("articula.msg.already-exists", {{"path", target.string()}});
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written
  std::ifstream source(file);
  const std::string text((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>());
  const std::regex word("\\b" + name + "\\b");
  std::ofstream(target) << std::regex_replace(text, word, new_name);
  if (fs::exists(file.parent_path() / "package.mo")) order_add(file.parent_path(), new_name);
  return {{"file", target.string()}, {"model", within.empty() ? new_name : within + "." + new_name}};
}

// Rename a class: the file (Name.mo), the class name inside it (as duplicate does: every whole
// word), and its line in package.order, keeping its place. Other classes that use it are not edited.
json op_rename_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string name = in.value("name", "");
  const std::string new_name = in.value("newName", "");
  const std::string within = in.value("within", "");
  if (!identifier(name) || !identifier(new_name)) throw say("articula.msg.names-identifiers");
  if (name == new_name) throw say("articula.msg.rename-same-name");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "rename_class needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  if (!fs::is_regular_file(file) || file.extension() != ".mo")
    throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  refuse_in_example(file);
  const fs::path target = refuse_outside_workspace(file.parent_path() / (new_name + ".mo"));
  if (fs::exists(target)) throw trash::Refused(target.filename().string() + " is there now", "taken");
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written
  std::ifstream source(file);
  const std::string text((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>());
  source.close();
  { std::ofstream(target) << std::regex_replace(text, std::regex("\\b" + name + "\\b"), new_name); }
  fs::remove(file);
  if (fs::exists(file.parent_path() / "package.mo")) order_rename(file.parent_path(), name, new_name);
  return {{"file", target.string()}, {"model", within.empty() ? new_name : within + "." + new_name}};
}

json op_delete_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string name = in.value("name", "");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "delete_class needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  if (file.extension() != ".mo") throw say("articula.msg.delete-mo-only");
  refuse_in_example(file);
  if (!fs::exists(file)) throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  if (!name.empty() && fs::exists(file.parent_path() / "package.mo"))
    order_of(file.parent_path());              // before anything goes
  json out = trash_here().put(in_root(file));  // to the trash: it can come back
  if (!name.empty() && fs::exists(file.parent_path() / "package.mo")) order_remove(file.parent_path(), name);
  out["file"] = file.string();
  return out;
}

// Delete a package folder and everything under it. `root` is the workspace the UI shows, so a
// stray path (or the root itself) cannot take the whole workspace with it.
json op_delete_package(const json& in) {
  const std::string dir_name = in.value("dir", "");
  if (dir_name.empty()) throw say("articula.msg.bad-request", {{"why", "delete_package needs a folder"}});
  // the workspace the server has open, not one the page names (`root` is no longer read)
  const fs::path root = real_path(workspace_root());
  if (real_path(fs::absolute(dir_name)) == root) throw say("articula.msg.delete-root");
  const fs::path dir = refuse_outside_workspace(fs::absolute(dir_name));
  refuse_in_example(dir);
  if (!fs::is_directory(dir) || !fs::is_regular_file(dir / "package.mo"))
    throw say("articula.msg.not-modelica-package", {{"path", dir.string()}});
  auto a = dir.begin(), b = root.begin();
  for (; b != root.end(); ++a, ++b)
    if (a == dir.end() || *a != *b)
      throw say("articula.msg.outside-folder", {{"path", dir.string()}, {"root", root.string()}});
  json out = trash_here().put(in_root(dir));  // to the trash, with everything in it: it can come back
  out["dir"] = dir.string();
  return out;
}

// What is in the trash, newest first, and how long it keeps things (ms; null: until emptied).
json op_trash_list() { return {{"list", trash_here().list()}, {"keep", trash_keep()}}; }

// Back where it was (beside a newcomer as "name (restored)"), and into its package's package.order again.
// `entry`: the trash entry's id (never `id`, the message's own: articula#236).
json op_trash_restore(const json& in) {
  const std::string id = in.value("entry", "");
  refuse_in_example(workspace_root());
  trash::Folder bin = trash_here();
  json out = bin.restore(id);
  const fs::path abs = real_path(bin.root() / fs::path(out["path"].get<std::string>()));
  const fs::path dir = abs.parent_path();
  const bool mo_file = abs.extension() == ".mo" && abs.stem() != "package";
  const bool package = fs::is_regular_file(abs / "package.mo");
  // a name beside a newcomer ("Tank (restored).mo") isn't a class name: it stays out of package.order till renamed
  const std::string name = mo_file ? abs.stem().string() : abs.filename().string();
  if ((mo_file || package) && identifier(name) && fs::exists(dir / "package.mo")) order_add(dir, name);
  out["file"] = abs.string();
  return out;
}

json op_trash_delete(const json& in) {
  refuse_in_example(workspace_root());
  trash_here().purge(in.value("entry", ""));
  return json::object();
}

json op_trash_empty() {
  refuse_in_example(workspace_root());
  trash_here().purge();
  return json::object();
}

// The user's config file, articula.toml: $XDG_CONFIG_HOME/paperboat (else ~/.config/paperboat) on
// Linux and macOS, %APPDATA%\paperboat on Windows. The server only reads and writes the text;
// @paperboatlab/ui/editor parses it and patches single keys.
fs::path config_file() {
  const auto env = [](const char* name) {
    const char* v = std::getenv(name);
    return std::string(v ? v : "");
  };
#ifdef _WIN32
  fs::path dir =
      env("APPDATA").empty() ? fs::path(env("USERPROFILE")) / "AppData" / "Roaming" : fs::path(env("APPDATA"));
#else
  fs::path dir = env("XDG_CONFIG_HOME").empty() ? fs::path(env("HOME")) / ".config" : fs::path(env("XDG_CONFIG_HOME"));
#endif
  return dir / "paperboat" / "articula.toml";
}

// Shown to the user, so ~ for the home folder as MX shows it.
std::string config_path() {
  const std::string file = config_file().string();
  const char* home = std::getenv("HOME");
  return home && *home && file.rfind(home, 0) == 0 ? "~" + file.substr(std::strlen(home)) : file;
}

json op_config() {
  const fs::path file = config_file();
  std::ifstream source(file);
  if (!source) return {{"path", config_path()}, {"text", nullptr}};
  return {{"path", config_path()},
          {"text", std::string((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>())}};
}

std::vector<std::string> libraries_dirs(Omc& omc);
bool in_library(Omc& omc, const std::string& file);
fs::path served_install;  // the app's folder this server serves (Paperboat's install of Articula), set at start

// read_file reads the workspace (refuse_outside_workspace) or an installed library's file (the MSL's), never anything
// else on the host: not `..`, an absolute path elsewhere, or a symlink out.
fs::path readable(Omc& omc, const fs::path& file) {
  const fs::path root = workspace_root(), real = real_path(file);
  if (!root.empty() && at_or_inside(real, real_path(root))) return refuse_outside_workspace(file);  // omc not asked
  std::error_code ec;
  for (const auto& dir : libraries_dirs(omc))
    if (const fs::path libraries = real_path(dir);
        !fs::is_symlink(file, ec) && at_or_inside(real, libraries) && real != libraries)
      return real;
  return refuse_outside_workspace(file);
}

// Save as out of the workspace (the system's Save dialog picked it; the workspace then moves there, as on open): a
// .mo file, not a symlink, not in an installed library or Paperboat's own folders. In the workspace: its usual check.
fs::path save_as_target(Omc& omc, const fs::path& file) {
  const fs::path root = workspace_root();
  if (!root.empty() && at_or_inside(real_path(file), real_path(root))) return refuse_outside_workspace(file);
  if (file.native().find('\0') != fs::path::string_type::npos) throw say("articula.msg.bad-path");
  if (file.extension() != ".mo") throw say("articula.msg.save-as-mo-only", {{"path", file.string()}});
  std::error_code ec;
  if (fs::is_symlink(file, ec)) throw say("articula.msg.is-symlink", {{"path", file.string()}});
  const fs::path real = real_path(file);
  std::vector<fs::path> nos = {paperboat_home(), served_install};
  for (const auto& dir : libraries_dirs(omc)) nos.emplace_back(dir);
  for (const fs::path& no : nos)
    if (!no.empty() && at_or_inside(real, real_path(no)))
      throw say("articula.msg.not-users", {{"path", real.string()}, {"place", no.string()}});
  return real;
}

json op_read_file(Omc& omc, const json& in) {
  const std::string file_name = in.value("file", "");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "read_file needs a file"}});
  if (fs::path(file_name).extension() != ".mo") throw say("articula.msg.read-mo-only");
  const fs::path file = readable(omc, fs::absolute(file_name));
  std::ifstream source(file);
  if (!source) throw say("articula.msg.no-file", {{"path", file.string()}});
  return {{"text", as_utf8(std::string((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>()))}};
}

// Move a class file into another package, rewriting its `within` and both package.order files.
json op_move_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string target_dir_name = in.value("targetDir", "");
  const std::string within = in.value("within", "");
  if (file_name.empty() || target_dir_name.empty())
    throw say("articula.msg.bad-request", {{"why", "move_class needs a file and a target folder"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  const fs::path target_dir = refuse_outside_workspace(fs::absolute(target_dir_name), true);
  if (file.extension() != ".mo" || !fs::is_regular_file(file))
    throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  if (!fs::is_directory(target_dir))
    throw trash::Refused(target_dir.filename().string() + " isn't there now", "missing");
  const fs::path target = refuse_outside_workspace(target_dir / file.filename());
  refuse_in_example(file);
  refuse_in_example(target);
  if (target == file)
    return {{"file", file.string()},
            {"model", within.empty() ? file.stem().string() : within + "." + file.stem().string()}};
  if (fs::exists(target)) throw trash::Refused(in_root(target) + " is there now", "taken");
  for (const fs::path& d : {file.parent_path(), target_dir})  // both package.order files, before anything is written
    if (fs::exists(d / "package.mo")) order_of(d);
  std::ifstream source(file);
  std::string text((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>());
  source.close();  // Windows will not remove a file that is still open (below)
  static const std::regex within_line(R"(^\s*within\s+[^;]+;\s*\n?)");
  text = std::regex_replace(text, within_line, "", std::regex_constants::format_first_only);
  // Drop a blank line left at the very top by the within line.
  while (!text.empty() && text.front() == '\n') text.erase(0, 1);
  if (!within.empty()) text = "within " + within + ";\n\n" + text;
  std::ofstream(target) << text;
  fs::remove(file);
  const std::string name = file.stem().string();
  if (fs::exists(file.parent_path() / "package.mo")) order_remove(file.parent_path(), name);
  if (fs::exists(target_dir / "package.mo")) order_add(target_dir, name);
  return {{"file", target.string()}, {"model", within.empty() ? name : within + "." + name}};
}

json op_save(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  std::string file = in.value("file", "");
  if (!file.empty()) refuse_in_example(file);  // before omc: the target alone decides
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  if (file.empty()) file = source;
  if (file.empty()) throw say("articula.msg.no-file-to-save", {{"model", model}});
  refuse_in_example(file);
  const bool content = in.contains("content") && in["content"].is_string();
  // A content save and a save in place stay in the workspace; only Save as may leave it (save_as_target).
  if (content || fs::absolute(file) == fs::absolute(source)) refuse_outside_workspace(fs::absolute(file));
  else save_as_target(omc, fs::absolute(file));
  if (content) {
    std::ofstream(file) << in["content"].get<std::string>();
  } else if (fs::absolute(file) != fs::absolute(source)) {
    // Save as: omc's save() only writes the class's own file, so the server writes the new one
    // (it may be outside the workspace omc sees: a hub's folder).
    const std::string listed = text_of(omc.call("list(" + model + ")"));
    if (listed.empty()) throw say("articula.msg.save-failed", {{"model", model}, {"omc", omc.errors()}});
    fs::create_directories(fs::absolute(file).parent_path());
    std::ofstream out(file);
    if (!(out << listed << "\n")) throw say("articula.msg.cannot-write", {{"path", file}});
  } else {
    if (omc.call("save(" + model + ")") != "true") {
      const std::string listed = text_of(omc.call("list(" + model + ")"));
      if (!listed.empty()) {
        std::ofstream(file) << listed << "\n";
      } else {
        throw say("articula.msg.save-failed", {{"model", model}, {"omc", omc.errors()}});
      }
    }
  }
  return {{"file", file}};
}

json messages_json(const std::vector<OmcMessage>& messages) {
  json out = json::array();
  for (const auto& message : messages) {
    json one{{"level", message.level}, {"text", message.text}};
    if (!message.file.empty()) one["file"] = message.file;
    if (message.line > 0) one["line"] = message.line;
    if (message.column > 0) one["column"] = message.column;
    out.push_back(std::move(one));
  }
  return out;
}

// The balance from checkModel's prose: "Class M has 2 equation(s) and 2 variable(s)."
std::pair<int, int> balance_of(const std::string& text) {
  static const std::regex re(R"((\d+)\s+equation(?:s|\(s\))?\s+and\s+(\d+)\s+(?:variable|unknown)(?:s|\(s\))?)",
                             std::regex::icase);
  std::smatch match;
  if (std::regex_search(text, match, re)) return {std::stoi(match[1]), std::stoi(match[2])};
  return {0, 0};
}

json op_check_model(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const std::string reply = text_of(omc.call("checkModel(" + model + ")"));
  const auto [equations, unknowns] = balance_of(reply);
  return {
      {"reply", reply}, {"equations", equations}, {"unknowns", unknowns}, {"messages", messages_json(omc.messages())}};
}

json op_instantiate_model(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const std::string text = text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2)));
  return {{"model", model}, {"text", text}, {"messages", messages_json(omc.messages())}};
}

// The Text view's check on a pause (gap 09): the text parsed, never loaded (parseString), and what omc said about it,
// by line. `file` names it in omc's words (the model's .mo), so a message points at the right place.
json op_parse_text(Omc& omc, const json& in) {
  if (!in.contains("text") || !in["text"].is_string())
    throw say("articula.msg.bad-request", {{"why", "parse_text needs the text"}});
  omc.call("parseString(" + quote(in["text"].get<std::string>()) + ", " + quote(in.value("file", "<text>")) + ")");
  return {{"messages", messages_json(omc.messages())}};
}

json op_get_messages(Omc& omc) {
  std::vector<OmcMessage> messages = omc.last_messages();
  if (messages.empty()) messages = omc.messages();
  return {{"messages", messages_json(messages)}};
}

// Each workspace opened (work_in): its MSL may be another version, so the icon cache asks again.
std::atomic<unsigned> places_opened{0};

json op_icon(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (cls.empty() || cls.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "icon needs a class name"}});
  static std::mutex cache_mutex;
  static std::map<std::string, json> cache;  // this MSL's classes: they never change under Studio
  static fs::path disk;                      // the file `cache` was read from, and is kept in (#97)
  static unsigned seen = ~0u;                // the places_opened `cache` was chosen at
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    if (seen == places_opened)
      if (const auto it = cache.find(cls); it != cache.end()) return it->second;
  }
  ensure_library(omc, cls);
  if (const fs::path dir = paperboat_home() / "cache" / "articula"; is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    if (seen != places_opened ||
        disk.parent_path() != dir) {  // omc never waits on this lock, so asking it here is safe
      seen = places_opened;
      // shortcut: the build's date and time stand for the importer's version; a dev build of icon.cpp alone keeps the old file
      const std::string key = parse_value(omc.call("getVersion(Modelica)")).atom + " · " + __DATE__ + " " + __TIME__;
      std::string name = "icons-" + key + ".jsonl";  // a file per MSL and build: two of either never write one file
      for (char& c : name)
        if (!std::isalnum(static_cast<unsigned char>(c)) && c != '.' && c != '-') c = '_';
      if (dir / name != disk) cache = read_icon_cache(dir / name, key), disk = dir / name;
      if (const auto it = cache.find(cls); it != cache.end()) return it->second;
    }
  }
  const ImportedModel imp = import_class(omc, cls);
  json out = imp.to_json();
  out["art"] = imp.art;
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    cache[cls] = out;
    add_icon_cache(disk, cls, out);
  }
  return out;
}

// The model's own Diagram(graphics), as `icon` gives a class's Icon: layers the page draws under the parts (gap 05)
json op_diagram(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (cls.empty() || cls.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "diagram needs a class name"}});
  return json{{"art", icon_art({parse_value(omc.call("getDiagramAnnotation(" + cls + ")"))})}};
}

// A string or a comment at i: the index after it, else i.
std::size_t skip_text(std::string_view s, std::size_t i) {
  if (s[i] == '"') {
    for (++i; i < s.size() && s[i] != '"'; ++i)
      if (s[i] == '\\') ++i;
    return std::min(i + 1, s.size());
  }
  if (s.compare(i, 2, "//") == 0) return std::min(s.find('\n', i), s.size());
  if (s.compare(i, 2, "/*") == 0) return std::min(s.find("*/", i + 2), s.size() - 2) + 2;
  return i;
}

// The bracket closing the one at `open`, or npos.
std::size_t closing(std::string_view s, std::size_t open) {
  int depth = 0;
  for (std::size_t i = open; i < s.size();) {
    if (const std::size_t j = skip_text(s, i); j != i) {
      i = j;
      continue;
    }
    if (s[i] == '(' || s[i] == '{' || s[i] == '[') ++depth;
    else if ((s[i] == ')' || s[i] == '}' || s[i] == ']') && --depth == 0) return i;
    ++i;
  }
  return std::string_view::npos;
}

// Where `word` stands outside brackets in s[from, to), followed by `then` (past spaces and a `=`): {word, its bracket}.
// `last`: the last such, else the first.
std::pair<std::size_t, std::size_t> named(std::string_view s, std::size_t from, std::size_t to, std::string_view word,
                                          char then, bool last = false) {
  std::pair<std::size_t, std::size_t> found{std::string_view::npos, std::string_view::npos};
  int depth = 0;
  for (std::size_t i = from; i < to;) {
    if (const std::size_t j = skip_text(s, i); j != i) {
      i = j;
      continue;
    }
    const char c = s[i];
    if (c == '(' || c == '{' || c == '[') ++depth;
    else if (c == ')' || c == '}' || c == ']') --depth;
    else if (depth == 0 && s.compare(i, word.size(), word) == 0 &&
             (i == 0 || !(std::isalnum(static_cast<unsigned char>(s[i - 1])) || s[i - 1] == '_'))) {
      std::size_t k = i + word.size();
      while (k < to && (std::isspace(static_cast<unsigned char>(s[k])) || (then == '{' && s[k] == '='))) ++k;
      if (k < to && s[k] == then) {
        found = {i, k};
        if (!last) return found;
      }
    }
    ++i;
  }
  return found;
}

// T, ▭, ╱ on the canvas (gap 05): a graphic on the model's Diagram. addClassAnnotation replaces the Diagram and keeps the
// class's other annotations, so the Diagram goes back as its source has it (the class's text from omc) with the graphic
// added: what it had keeps its words. The page sends a tool and a place; the Modelica is the server's.
json op_add_graphic(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  if (!in.contains("x") || !in["x"].is_number() || !in.contains("y") || !in["y"].is_number())
    throw say("articula.msg.bad-request", {{"why", "add_graphic needs x and y"}});
  const std::string graphic = new_graphic(in.value("tool", ""), in["x"].get<double>(), in["y"].get<double>());
  refuse_in_example(text_of(omc.call("getSourceFile(" + model + ")")));
  const std::string diagram = diagram_with(text_of(omc.call("list(" + model + ")")), graphic);
  if (omc.call("addClassAnnotation(" + model + ", annotate=" + diagram + ")") != "true")
    throw say("articula.msg.draw-failed", {{"omc", omc.errors()}});
  return json::object();
}

json op_set_icon(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  if (!in.contains("icon") || !in["icon"].is_object())
    throw say("articula.msg.bad-request", {{"why", "set_icon needs an icon"}});
  const std::string icon = icon_annotation(in["icon"]);
  refuse_in_example(text_of(omc.call("getSourceFile(" + model + ")")));  // set_icon is saved next
  if (omc.call("addClassAnnotation(" + model + ", annotate=" + icon + ")") != "true")
    throw say("articula.msg.icon-failed", {{"omc", omc.errors()}});
  return json::object();
}

json op_generate(Omc& omc, const json& in, const Session& session) {
  GenerateOptions o{.source = in.value("source", ""),
                    .model = in.value("model", ""),
                    .out = in.value("out", ""),
                    .path = in.value("path", "auto"),
                    .dry = in.value("dry", false),
                    .live = true};
  if (const json l = in.value("linear", json()); l.is_object()) {  // a linear station: Model::linear()'s matrices
    using M = std::vector<std::vector<double>>;
    using N = std::vector<std::string>;
    o.linear = LinearSpec{.states = l.value("states", N{}),
                          .inputs = l.value("inputs", N{}),
                          .outputs = l.value("outputs", N{}),
                          .A = l.value("A", M{}),
                          .B = l.value("B", M{}),
                          .C = l.value("C", M{}),
                          .D = l.value("D", M{})};
  }
  if (o.source.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs a source .mo"}});
  if (!o.dry && o.out.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs an out folder"}});
  if (!o.dry) refuse_in_example(o.out);
  const json id = in.value("id", json());
  if (session.push)
    o.progress = [&](std::string_view stage, double fraction) {
      session.push(wire(json{{"op", "progress"}, {"id", id}, {"stage", stage}, {"fraction", fraction}}));
    };
  const GenerateResult r = generate(omc, o);
  json out{{"model", r.model}, {"path", r.path}, {"reason", r.reason}, {"out", r.out.string()}, {"notices", r.notices}};
  if (o.dry) out["files"] = r.files;
  return out;
}

// A free TCP port: bind to 0 and read back what the kernel chose.
int free_port() {
  const SOCKET fd = socket(AF_INET, SOCK_STREAM, 0);
#ifdef _WIN32
  const bool valid = fd != INVALID_SOCKET;
#else
  const bool valid = fd >= 0;
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t n = sizeof a;
  const bool ok = valid && bind(fd, reinterpret_cast<sockaddr*>(&a), n) == 0 &&
                  getsockname(fd, reinterpret_cast<sockaddr*>(&a), &n) == 0;
  if (valid) close_socket(fd);
  if (!ok) throw say("articula.msg.no-free-port");
  return ntohs(a.sin_port);
}

// The paperboat CLI: $PAPERBOAT_BIN or the one on PATH. It runs the installed apps' commands too:
// `pack` and `run` are Simplicial's (paperboat app install simplicial).
std::string paperboat_bin() {
  const char* e = std::getenv("PAPERBOAT_BIN");
  return e && *e ? e : "paperboat";
}

// What `paperboat <args>` prints on stdout, or "" when it can't be run. `args` are plain words.
std::string paperboat_output(const std::string& args) {
  std::string out;
#ifdef _WIN32
  // _popen runs `cmd /c <cmd>`, which strips one outer pair of quotes: hence the extra pair.
  const std::string cmd = "\"\"" + paperboat_bin() + "\" " + args + " 2>NUL\"";
  if (FILE* p = _popen(cmd.c_str(), "r")) {
    char line[512];
    while (std::fgets(line, sizeof line, p)) out += line;
    _pclose(p);
  }
#else
  const std::string cmd = "\"" + paperboat_bin() + "\" " + args + " 2>/dev/null";
  if (FILE* p = popen(cmd.c_str(), "r")) {
    char line[512];
    while (std::fgets(line, sizeof line, p)) out += line;
    pclose(p);
  }
#endif
  return out;
}

// The installed paperboat's version, or "" when it can't be run. Cached: About asks once.
std::string paperboat_version() {
  static const std::string version = [] {
    const std::string out = paperboat_output("--version");
    const auto first = out.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return std::string();
    const auto end = out.find_first_of("\r\n", first);
    const std::string text = out.substr(first, end == std::string::npos ? std::string::npos : end - first);
    const auto space = text.find(' ');
    return space == std::string::npos ? text : text.substr(space + 1);
  }();
  return version;
}

// Spawns paperboat in its own session, stdout and stderr to `log`; returns its pid.
// `input`: a file its stdin reads (else nothing; on Windows its text goes as the last argument).
pid_t spawn_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input = {}) {
  const std::string bin = paperboat_bin();
#ifdef _WIN32
  // its own job (setsid's session): serve_stop ends it and what it started
  std::vector<std::string> argv{bin};
  argv.insert(argv.end(), args.begin(), args.end());
  if (!input.empty()) {
    std::ifstream in(input, std::ios::binary);
    argv.push_back(std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>()));
  }
  const int pid = win32::spawn(argv, {}, log, win32::Err::Same, false);
  if (pid < 0) throw say("articula.msg.cannot-run", {{"program", bin}, {"log", log.string()}});
  return pid;
#else
  std::vector<char*> argv{const_cast<char*>(bin.c_str())};
  for (const auto& a : args) argv.push_back(const_cast<char*>(a.c_str()));
  argv.push_back(nullptr);
  const int fd = open(log.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0644);
  if (fd < 0) throw say("articula.msg.cannot-write", {{"path", log.string()}});
  const pid_t pid = fork();
  if (pid == 0) {
    setsid();
    const int null = open(input.empty() ? "/dev/null" : input.c_str(), O_RDONLY);
    dup2(null, 0);
    dup2(fd, 1);
    dup2(fd, 2);
    // nothing else of the server's: a station that kept its listening socket would hold the
    // server's port after the server is gone
    close_range(3, ~0U, 0);
    execvp(bin.c_str(), argv.data());
    dprintf(2, "cannot run %s: %s\n", bin.c_str(), std::strerror(errno));
    _exit(127);
  }
  close(fd);
  if (pid < 0) throw say("articula.msg.fork-failed");
  return pid;
#endif
}

// Runs paperboat to the end; its exit code (127: it could not be started).
// `timeout` (0: none): past it, it and what it started are ended and the answer is -2 (a lock its holder never lets go).
int run_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input = {},
                  std::chrono::milliseconds timeout = std::chrono::milliseconds(0)) {
  const pid_t pid = spawn_paperboat(args, log, input);
#ifdef _WIN32
  if (timeout.count() == 0) return win32::wait(pid);
  auto done = std::async(std::launch::async, [pid] { return win32::wait(pid); });
  if (done.wait_for(timeout) == std::future_status::ready) return done.get();
  win32::kill_tree(pid);
  done.get();
  return -2;
#else
  int st = 0;
  const auto end = std::chrono::steady_clock::now() + timeout;
  while (timeout.count() > 0 && waitpid(pid, &st, WNOHANG) == 0) {
    if (std::chrono::steady_clock::now() >= end) {
      kill(-pid, SIGKILL);  // its own session (setsid): it and what it started
      waitpid(pid, &st, 0);
      return -2;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
  }
  if (timeout.count() == 0) waitpid(pid, &st, 0);
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
#endif
}

// Runs a program with its output going to `log` and to `on_line` as it arrives, so a slow build
// shows why it is slow while it runs (a packed archive reports its progress too).
int run_process_streaming(const std::string& bin, const std::vector<std::string>& args, const fs::path& log,
                          const std::function<void(const std::string&)>& on_line) {
#ifdef _WIN32
  std::vector<std::string> command{bin};
  command.insert(command.end(), args.begin(), args.end());
  void* pipe = nullptr;
  const int pid = win32::spawn_piped(command, &pipe);
  if (pid < 0) return 127;  // could not be started, as exec failing in the child
  std::ofstream out(log, std::ios::binary | std::ios::trunc);
  std::string pending;
  for (std::string chunk; win32::read_pipe(pipe, chunk);) {
    out.write(chunk.data(), static_cast<std::streamsize>(chunk.size()));
    out.flush();
    pending += chunk;
    for (std::size_t at; (at = pending.find('\n')) != std::string::npos;) {
      std::string line = pending.substr(0, at);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      on_line(line);
      pending.erase(0, at + 1);
    }
  }
  win32::close_pipe(pipe);
  if (!pending.empty()) on_line(pending);
  return win32::wait(pid);
#else
  std::vector<char*> argv{const_cast<char*>(bin.c_str())};
  for (const auto& a : args) argv.push_back(const_cast<char*>(a.c_str()));
  argv.push_back(nullptr);
  int fds[2];
  if (pipe2(fds, O_CLOEXEC) != 0) throw say("articula.msg.pipe-failed");
  const pid_t pid = fork();
  if (pid == 0) {
    setsid();
    const int null = open("/dev/null", O_RDONLY);
    dup2(null, 0);
    dup2(fds[1], 1);
    dup2(fds[1], 2);
    close_range(3, ~0U, 0);
    execvp(bin.c_str(), argv.data());
    dprintf(2, "cannot run %s: %s\n", bin.c_str(), std::strerror(errno));
    _exit(127);
  }
  close(fds[1]);
  if (pid < 0) {
    close(fds[0]);
    throw say("articula.msg.fork-failed");
  }
  std::ofstream out(log, std::ios::binary | std::ios::trunc);
  std::string pending;
  std::array<char, 8192> buf{};
  for (ssize_t n; (n = read(fds[0], buf.data(), buf.size())) > 0;) {
    out.write(buf.data(), n);
    out.flush();
    pending.append(buf.data(), static_cast<std::size_t>(n));
    for (std::size_t at; (at = pending.find('\n')) != std::string::npos;) {
      on_line(pending.substr(0, at));
      pending.erase(0, at + 1);
    }
  }
  close(fds[0]);
  if (!pending.empty()) on_line(pending);
  int st = 0;
  waitpid(pid, &st, 0);
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
#endif
}

int run_paperboat_streaming(const std::vector<std::string>& args, const fs::path& log,
                            const std::function<void(const std::string&)>& on_line) {
  return run_process_streaming(paperboat_bin(), args, log, on_line);
}

// The CLI's --json answer at the end of what it said (stdout and stderr share the log): on one line, or pretty-printed over
// many (paperboat 0.3.1 writes dump(2): QA A), its first line starting at the margin with { or [. What it said before
// (on stderr) comes first and is skipped. Discarded when there is none.
json json_at_end(const std::vector<std::string>& lines) {
  for (std::size_t i = lines.size(); i-- > 0;) {
    if (lines[i].empty() || (lines[i][0] != '{' && lines[i][0] != '[')) continue;
    std::string text;
    for (std::size_t k = i; k < lines.size(); ++k) text += lines[k] + "\n";
    if (json j = json::parse(text, nullptr, false); !j.is_discarded()) return j;
  }
  return json(json::value_t::discarded);
}

// The last lines of a log, for an error the user can act on.
std::string log_tail(const fs::path& log, std::size_t lines = 12) {
  std::ifstream f(log);
  std::vector<std::string> all;
  for (std::string l; std::getline(f, l);) all.push_back(l);
  std::string out;
  for (std::size_t i = all.size() > lines ? all.size() - lines : 0; i < all.size(); ++i) out += all[i] + "\n";
  return out;
}

Said paperboat_failed(const std::string& what, int code, const fs::path& log) {
  const std::string tail = log_tail(log);
  return say("articula.msg.paperboat-failed",
             {{"what", what},
              {"code", std::to_string(code)},
              {"hint", code == 127 ? "; is paperboat on PATH or PAPERBOAT_BIN set?" : ""},
              {"said", tail.empty() ? "" : ":\n" + tail},
              {"log", log.string()}});
}

}  // namespace

// The station module, built in Paperboat's build image by `paperboat module build` (paperboat#300): no compiler or
// CMake on this host, only podman or docker, which omc needs here anyway.
ModuleBuild build_station_module(const fs::path& station, const fs::path& log,
                                 const std::function<void(const std::string&)>& on_line) {
  // what paperboat said: its last "paperboat: …" line, the cause and its fix (no podman or docker: install podman). Not
  // the log's last line, which may be another's (the daemon's "(… no backend can run …)" after it)
  std::string said;
  const int code = run_paperboat_streaming({"module", "build", station.string()}, log, [&](const std::string& line) {
    if (line.starts_with("paperboat: ")) said = line.substr(11);
    if (on_line) on_line(line);
  });
  if (code == 0 && fs::is_regular_file(station / "build-wasm" / "station.wasm") &&
      fs::is_regular_file(station / "build-wasm" / "station.wasm.json"))
    return {true, ""};
  std::error_code ec;
  fs::remove_all(station / "build-wasm", ec);  // nothing half-built is packed
  while (!said.empty() && (said.back() == '\n' || said.back() == '\r')) said.pop_back();
  if (code == 127) said = "paperboat can't be run (is it on PATH, or PAPERBOAT_BIN set?)";
  return {false, "no station module: " + (said.empty() ? "its build failed" : said) + " (" + log.string() + ")"};
}

namespace {

bool listening(int port) {
  const SOCKET fd = socket(AF_INET, SOCK_STREAM, 0);
#ifdef _WIN32
  const bool valid = fd != INVALID_SOCKET;
#else
  const bool valid = fd >= 0;
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  a.sin_port = htons(static_cast<uint16_t>(port));
  const bool ok = valid && connect(fd, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0;
  if (valid) close_socket(fd);
  return ok;
}

// Stations started by "serve": port -> (`paperboat start` pid, its log).
std::mutex served_mutex;
std::map<int, std::pair<pid_t, fs::path>> served;

// "status": building (not listening yet), running, or exited (with the log's tail). `offset`
// asks for the log from that byte on: the console streams a long build instead of re-reading it.
json serve_status(int port, std::size_t offset) {
  std::lock_guard lock(served_mutex);
  const auto it = served.find(port);
  if (it == served.end()) throw say("articula.msg.no-station", {{"port", std::to_string(port)}});
  const auto [pid, log] = it->second;
  std::string state = listening(port) ? "running" : "building";
#ifdef _WIN32
  if (!win32::running(pid)) {
    win32::wait(pid);
#else
  int st = 0;
  if (waitpid(pid, &st, WNOHANG) == pid) {
#endif
    state = "exited";
    served.erase(it);
  }
  std::error_code ec;
  const auto size = fs::file_size(log, ec);
  std::string chunk;
  std::size_t at = offset;
  if (!ec) {
    // the first call (offset 0) shows the last 64 KiB, not a whole old log
    if (at == 0 && size > 64 * 1024) at = size - 64 * 1024;
    if (at > size) at = 0;
    if (at < size) {
      std::ifstream f(log, std::ios::binary);
      f.seekg(static_cast<std::streamoff>(at));
      chunk.resize(static_cast<std::size_t>(size - at));
      f.read(chunk.data(), static_cast<std::streamsize>(chunk.size()));
      chunk.resize(static_cast<std::size_t>(f.gcount()));
      at += chunk.size();
    }
  }
  json out{{"port", port}, {"name", log.stem().string()}, {"state", state}, {"log", chunk},
           {"offset", at}, {"tail", log_tail(log)}};
  // While it builds, paperboat says how far (pb#332): stage (prepare, configure, compile, waiting),
  // elapsed seconds, and a failure's one-line error. Absent with a paperboat older than `status`.
  if (state == "building") {
    try {
      for (const auto& b :
           json::parse(paperboat_output("status " + std::to_string(port) + " --json")).value("stations", json::array()))
        if (b.value("port", 0) == port && b.value("state", "") != "running") {
          for (const char* key : {"stage", "elapsed", "error"})
            if (b.contains(key)) out[key] = b[key];
          if (b.value("state", "") == "failed") out["failed"] = true;
        }
    } catch (...) {}
  }
  return out;
}

// "stop": end the session it was started in (Simplicial's `run` and the station under it).
json serve_stop(int port) {
  std::lock_guard lock(served_mutex);
  if (const auto it = served.find(port); it != served.end()) {
#ifdef _WIN32
    win32::kill_tree(it->second.first);  // its job: the build or station it started too
    win32::wait(it->second.first);
#else
    kill(-it->second.first, SIGTERM);
    waitpid(it->second.first, nullptr, 0);
#endif
    served.erase(it);
  }
  return json{{"port", port}, {"state", "stopped"}};
}

// Export without a folder of the user's, into <tmp>/articula_<model>: mode "pst" packs it there and returns its
// path (`pst_path`, which transfer copies into the workspace); "serve" starts it on the given port if free, else a free one and returns at once (poll "status": the
// first start builds the engine, minutes); "stop" ends one.
json op_export(Omc& omc, const json& in, const Session& session) {
  const std::string mode = in.value("mode", "pst");
  if (mode == "status") return serve_status(in.value("port", 0), in.value("offset", 0));
  if (mode == "stop") return serve_stop(in.value("port", 0));
  if (mode != "pst" && mode != "serve")
    throw say("articula.msg.bad-request", {{"why", "export mode is pst, serve, status or stop"}});
  const std::string model = user_model(in);
  const std::string restriction = text_of(omc.call("getClassRestriction(" + model + ")"));
  if (restriction != "model" && restriction != "block") throw say("articula.msg.station-model-only");
  std::string stem = model;
  stem = stem.substr(stem.rfind('.') == std::string::npos ? 0 : stem.rfind('.') + 1);
  for (auto& c : stem)
    if (!std::isalnum(static_cast<unsigned char>(c))) c = '_';
  const fs::path dir = fs::temp_directory_path() / ("articula_" + stem);
  json g = in;
  g["out"] = dir.string();
  g["dry"] = false;
  json out = op_generate(omc, g, session);
  if (session.push)
    session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", "build"}, {"fraction", 0.8}}));
  const fs::path log = dir.string() + ".log";
  if (mode == "pst") {
    const fs::path pst = dir.string() + ".pst";
    // the station module for Julix (simplicial#256), built in Paperboat's build image (paperboat#300); pack packs it
    if (session.push)
      session.push(
          wire(json{{"op", "log"}, {"level", "info"}, {"text", "building the station module (station.wasm)…"}}));
    const ModuleBuild module = build_station_module(dir, dir.string() + ".module.log", [&](const std::string& line) {
      if (session.push && !line.empty()) session.push(wire(json{{"op", "log"}, {"level", "info"}, {"text", line}}));
    });
    // a station runs from its module everywhere (paperboat#301): without one there is no .pst, and the export says why
    if (!module.built) throw say("articula.msg.station-not-packed", {{"why", module.note}});
    out["module"] = true;
    // pack verifies first, and the catalog check builds a C++ station: minutes on a cold build/
    const auto tell = [&](const std::string& line) {
      if (session.push && !line.empty()) session.push(wire(json{{"op", "log"}, {"level", "info"}, {"text", line}}));
    };
    const int code = run_paperboat_streaming(
        {"pack", dir.string(), "--out", pst.string(), "--json-stream"}, log, [&](const std::string& line) {
          // its JSON-stream lines are progress, not prose: show the readable milestones only
          try {
            const json e = json::parse(line);
            if (e.value("event", "") == "progress") {
              const int files = e.value("files", 0), total = e.value("total", 0);
              if (total > 0 && (files == total || files % std::max(1, total / 10) == 0))
                tell("packing " + std::to_string(files) + "/" + std::to_string(total) + " files…");
            } else if (e.value("event", "") == "result") {
              if (e.value("ok", false))
                tell("packed " + e.value("name", std::string("station")) + " · " + std::to_string(e.value("files", 0)) +
                     " files");
            } else {
              tell(line);
            }
          } catch (const std::exception&) {
            tell(line);
          }
        });
    if (code != 0) throw paperboat_failed("pack", code, log);
    out["pst_path"] = pst.string();  // transfer's Station and Linear station copy it into the workspace
  } else {
    // a restart asks for the port it just left, so a paperboat tab on it reconnects
    const int want = in.value("port", 0);
    const int port = want > 0 && !listening(want) ? want : free_port();
    const pid_t pid =
        spawn_paperboat({"run", dir.string(), "--port", std::to_string(port), "--verbose", "--time"}, log);
    {
      std::lock_guard lock(served_mutex);
      served[port] = {pid, log};
    }
    out["name"] = stem;
    out["state"] = "building";
    out["port"] = port;
    out["log"] = log.string();
  }
  return out;
}

// A CSV header's cells: quoted ones may hold commas ("R.T[1,1]").
std::vector<std::string> csv_cells(const std::string& line) {
  std::vector<std::string> out(1);
  bool quoted = false;
  for (const char c : line) {
    if (c == '"') quoted = !quoted;
    else if (c == ',' && !quoted) out.emplace_back();
    else if (c != '\r') out.back() += c;
  }
  return out;
}

// One CSV row of numbers; NaN and infinity become null (JSON has neither).
std::vector<json> numbers(const std::string& line) {
  std::vector<json> out;
  std::stringstream row(line);
  for (std::string cell; std::getline(row, cell, ',');) {
    const double v = std::strtod(cell.c_str(), nullptr);
    out.push_back(std::isfinite(v) ? json(v) : json());
  }
  return out;
}

// A test stimulus for a top-level input, as Modelica: {kind: constant|step|ramp|sine, k, t0, f}.
std::string stimulus(const json& s, bool boolean) {
  const auto num = [&](const char* key, double fallback) {
    const double v = s.contains(key) && s[key].is_number() ? s[key].get<double>() : fallback;
    if (!std::isfinite(v)) throw say("articula.msg.stimulus-number", {{"name", key}});
    std::ostringstream out;
    out.precision(17);
    out << v;
    return "(" + out.str() + ")";
  };
  const std::string kind = s.value("kind", "constant");
  const std::string k = num("k", 0), t0 = num("t0", 0);
  if (boolean) return kind == "constant" ? (s.value("k", 0.0) != 0 ? "true" : "false") : "time >= " + t0;
  if (kind == "constant") return k;
  if (kind == "step") return "if time >= " + t0 + " then " + k + " else 0";
  if (kind == "ramp") return "if time >= " + t0 + " then " + k + " * (time - " + t0 + ") else 0";
  if (kind == "sine") return k + " * sin(2 * 3.141592653589793 * " + num("f", 1) + " * time)";
  throw say("articula.msg.bad-request", {{"why", "stimulus is constant, step, ramp or sine, not " + kind}});
}

// The model's top-level inputs (a RealInput connector, or `input Real u`) and whether each is Boolean.
std::map<std::string, bool> top_inputs(Omc& omc, const std::string& model) {
  std::map<std::string, bool> out;
  for (const auto& c : parse_value(omc.call("getComponents(" + model + ")")).items) {
    if (c.size() < 11) continue;
    const std::string cls = c[0].atom, name = c[1].atom;
    const std::string shortcls = cls.substr(cls.rfind('.') + 1);
    const bool causal = shortcls == "RealInput" || shortcls == "IntegerInput" || shortcls == "BooleanInput";
    if (c[3].atom != "protected" && (causal || c[10].atom == "input"))
      out[name] = shortcls == "BooleanInput" || cls == "Boolean";
  }
  return out;
}

// --- a run's processes -------------------------------------------------------------------------
// omc compiles a model (make, gcc, ld) and runs its executable in its own work folder. Natively
// and in podman (the folder is mounted at the same path, the processes are the user's) they show
// in /proc with that folder as their cwd: how Simulate tells compiling from simulating, and how
// Cancel stops it. omc itself and a container's init live there too and are left alone.

std::atomic<bool> g_cancelled{false};

struct RunProc {
  int pid;
  bool simulator;  // the model's executable (in the work folder), not the compiler
};

// `workdir` as the host and as omc see it (a container's processes show its own paths in /proc).
std::vector<RunProc> run_processes(const Omc& omc) {
  const std::string workdir = omc.workdir(), inside = omc.omc_path(workdir);
  std::vector<RunProc> out;
#ifdef __linux__
  static const std::set<std::string> keep = {"omc",    "catatonit", "tini", "docker-init",
                                             "conmon", "podman",    "sh",   "bash"};
  std::error_code ec;
  for (const auto& e : fs::directory_iterator("/proc", ec)) {
    const std::string name = e.path().filename().string();
    if (name.empty() ||
        !std::all_of(name.begin(), name.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)); }))
      continue;
    std::error_code ignore;
    const std::string cwd = fs::read_symlink(e.path() / "cwd", ignore).string();
    if (cwd != workdir && cwd != inside) continue;
    std::ifstream comm_file(e.path() / "comm");
    std::string comm;
    std::getline(comm_file, comm);
    if (keep.contains(comm)) continue;
    const std::string exe = fs::read_symlink(e.path() / "exe", ignore).string();
    out.push_back({std::stoi(name), exe.starts_with(cwd + "/")});
  }
#else
  (void)omc;  // ponytail: /proc only; the phase needs Linux for now
#endif
  return out;
}

/** Cancel: stop whatever the run has going in omc's work folder, for a second (make starts the next
    step); when none shows (not Linux, or omc itself is busy), end omc's session instead. */
json op_cancel(Omc& omc) {
  g_cancelled = true;
  int stopped = 0;
#ifdef __linux__
  for (int i = 0; i < 10; ++i) {
    for (const auto& p : run_processes(omc)) stopped += ::kill(p.pid, SIGTERM) == 0;
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }
#endif
  if (stopped == 0) omc.cancel();
  return json{{"stopped", stopped}};
}

json simulate_run(Omc& omc, const json& in);

// The last build of each model (articula#109): Re-simulate runs its executable again with -override, no compile.
struct Built {
  std::string result, prefix, signature, fingerprint;
};
std::mutex built_mutex;
std::map<std::string, Built> g_built;

/** "-override=a=1,b=2" from {"a": 1, "b": 2}: names as Modelica writes them, finite numbers only. */
std::string override_flag(const json& overrides, const std::string& prefix) {
  std::string out;
  const auto num = [](double v) {
    std::ostringstream o;
    o.precision(17);
    o << v;
    return o.str();
  };
  for (const auto& [name, value] : overrides.items()) {
    if (name.empty() || !(std::isalpha(static_cast<unsigned char>(name[0])) || name[0] == '_') ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.[]") !=
            std::string::npos)
      throw say("articula.msg.not-parameter", {{"name", name}});
    if (!value.is_number() || !std::isfinite(value.get<double>()))
      throw say("articula.msg.needs-number", {{"name", name}});
    out += (out.empty() ? "" : ",") + prefix + name + "=" + num(value.get<double>());
  }
  return out.empty() ? "" : "-override=" + out;
}

/** What a build compiled: the text of every class omc has that isn't an installed library's (the model, the
    classes it uses from the workspace, a package of them), so an edit anywhere in them, an equation too,
    makes the build stale (articula#109's review). A number: only compared. */
/** Where omc finds installed libraries (its library path, as the host has it: yours, in every workspace, and a
    workspace's from before; natively also the system's): a file in one is a library's, never the user's. */
std::vector<std::string> libraries_dirs(Omc& omc) {
  std::vector<std::string> dirs;
#ifdef _WIN32
  const char sep = ';';
#else
  const char sep = ':';
#endif
  std::stringstream path(text_of(omc.call("getModelicaPath()")));
  for (std::string d; std::getline(path, d, sep);)
    if (!d.empty()) dirs.push_back(d.ends_with('/') ? d : d + "/");
  return dirs;
}

bool in_library(Omc& omc, const std::string& file) {
  return std::ranges::any_of(libraries_dirs(omc), [&](const std::string& d) { return file.starts_with(d); });
}

std::string build_fingerprint(Omc& omc) {
  const std::vector<std::string> libraries = libraries_dirs(omc);
  std::string all;
  for (const auto& c : parse_value(omc.call("getClassNames()")).items) {
    if (c.atom == "ArticulaSimHarness") continue;  // rebuilt from the run's inputs, which the signature has
    const std::string source = text_of(omc.call("getSourceFile(" + c.atom + ")"));
    if (std::ranges::any_of(libraries, [&](const std::string& d) { return source.starts_with(d); })) continue;
    all += c.atom + "\n" + omc.call("list(" + c.atom + ")") + "\n";
  }
  return std::to_string(std::hash<std::string>{}(all));
}

/** A run that built but stopped (articula#124), from omc's log: what kind ("assert", "init" or "other"), when, its
    own words, where in the model, the assert's condition; and the log, folded under the card. Lines are
    `STREAM | level | text`, continued as `| | | text`. */
json run_failure(const std::string& log) {
  json f{{"kind", "other"}, {"log", trim(log)}};
  std::string error;
  bool asserted = false;
  std::istringstream in(log);
  for (std::string line; std::getline(in, line);) {
    const auto bar = line.rfind("| ");
    const std::string text = trim(bar == std::string::npos ? line : line.substr(bar + 2));
    const std::string head = line.substr(0, line.find('|'));
    const bool is_error = line.find("| error") != std::string::npos;
    if (const auto at = text.find('['); at != std::string::npos && !f.contains("file")) {
      // [/w/Tank.mo:7:3-7:60:writable]
      // from the end: the path may hold a '-' or a ':'; then file:line:col-line:col:writable
      std::string inside = text.substr(at + 1, text.find(']', at) - at - 1);
      inside = inside.substr(0, inside.rfind(':'));
      const auto dash = inside.rfind('-');
      const std::string start = inside.substr(0, dash);
      const auto c2 = start.rfind(':'), c1 = start.rfind(':', c2 - 1);
      if (dash != std::string::npos && c1 != std::string::npos && c2 != std::string::npos) {
        try {
          f["line"] = std::stoi(start.substr(c1 + 1, c2 - c1 - 1)), f["column"] = std::stoi(start.substr(c2 + 1));
          f["file"] = start.substr(0, c1);
        } catch (const std::exception&) {  // not a location
        }
      }
    }
    // "…has been violated at time 0.6", or "…violated during initialization at time 0" (a parameter's check)
    if (const auto v = text.find("has been violated"); v != std::string::npos) {
      asserted = true;
      f["kind"] = text.find("during initialization", v) != std::string::npos ? "init" : "assert";
      if (const auto t = text.find("at time ", v); t != std::string::npos)
        f["time"] = std::strtod(text.c_str() + t + 8, nullptr);
    }
    if (const auto arrow = text.find("-->"); arrow != std::string::npos && asserted) {
      std::string cond = trim(text.substr(0, arrow)), said = trim(text.substr(arrow + 3));
      while (cond.size() > 1 && cond.front() == '(' && cond.back() == ')') cond = cond.substr(1, cond.size() - 2);
      if (said.size() > 1 && said.front() == '"' && said.back() == '"') said = said.substr(1, said.size() - 2);
      f["condition"] = cond, f["text"] = said;
    }
    if (is_error && error.empty() && !text.empty() && text.front() != '[')
      error = text;  // a location alone isn't the words
    if (is_error && head.find("LOG_INIT") != std::string::npos) f["kind"] = "init";
  }
  if (!asserted && error.find("initialization") != std::string::npos) f["kind"] = "init";
  if (!f.contains("text")) f["text"] = error.empty() ? trim(log.substr(0, log.find('\n'))) : error;
  return f;
}

/** A run's failure, with `readonly` when its line is in an installed library's file (the MSL's): the page doesn't open
    that as the user's model. omc marks such a file :writable when the library was copied in, so its place says it. */
json failure_of(Omc& omc, const std::string& log) {
  json f = run_failure(log);
  if (f.contains("file") && in_library(omc, f["file"].get<std::string>())) f["readonly"] = true;
  return f;
}

/** Whether Re-simulate can run `model`'s last build: built, and nothing it compiled has changed since. */
bool build_fresh(Omc& omc, const std::string& model) {
  std::string fingerprint;
  {
    std::lock_guard lock(built_mutex);
    const auto it = g_built.find(model);
    if (it == g_built.end()) return false;
    fingerprint = it->second.fingerprint;
  }
  return build_fingerprint(omc) == fingerprint;
}

json op_build_fresh(Omc& omc, const json& in) { return json{{"fresh", build_fresh(omc, user_model(in))}}; }

/** A shell word for omc's system(): single-quoted. */
std::string sh_word(const std::string& s) {
  std::string out = "'";
  for (const char c : s) out += c == '\'' ? std::string("'\\''") : std::string(1, c);
  return out + "'";
}

json op_simulate(Omc& omc, const json& in, const Session& session) {
  g_cancelled = false;
  // While omc works, say whether it compiles or simulates (progress pushes for this request).
  std::jthread watch([&](std::stop_token stop) {
    if (!session.push) return;
    std::string said;
    while (!stop.stop_requested()) {
      const auto procs = run_processes(omc);
      const std::string stage = std::any_of(procs.begin(), procs.end(), [](const RunProc& p) { return p.simulator; })
                                    ? "simulating"
                                : procs.empty() ? said
                                                : "compiling";
      if (!stage.empty() && stage != said) {
        session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", stage}, {"fraction", 0}}));
        said = stage;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(150));
    }
  });
  try {
    return simulate_run(omc, in);
  } catch (const std::exception&) {
    if (g_cancelled) throw say("articula.msg.cancelled");
    throw;
  }
}

json simulate_run(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const double stop = in.value("stop", 1.0);
  if (!(stop > 0.0) || !std::isfinite(stop)) throw say("articula.msg.stop-time");
  // The solver settings (Studio's Simulate ▸ solver): omc's method, its tolerance, the output
  // intervals and the start time.
  static const std::set<std::string> methods = {"dassl",      "ida",      "cvode",     "euler", "heun",
                                                "rungekutta", "impeuler", "trapezoid", "gbode"};
  const std::string method = in.value("method", "dassl");
  if (!methods.contains(method)) throw say("articula.msg.no-solver", {{"name", method}});
  const double tolerance = in.value("tolerance", 1e-6), start = in.value("start", 0.0);
  const int intervals = in.value("intervals", 500);
  if (!(tolerance > 0.0) || !(tolerance < 1.0)) throw say("articula.msg.tolerance");
  if (intervals < 1 || intervals > 1000000) throw say("articula.msg.intervals");
  if (!(start < stop) || !std::isfinite(start)) throw say("articula.msg.start-time");
  // Simulation setup ▸ Output and Simulation flags (articula#111): the result's format and filter, and the run's flags
  const std::string format = in.value("format", "mat"), wanted = in.value("filter", "");
  if (format != "mat" && format != "csv") throw say("articula.msg.bad-request", {{"why", "the result is mat or csv"}});
  std::vector<std::string> run_flags;
  if (in.value("protected", false)) run_flags.push_back("-emit_protected");
  if (!in.value("equidistant", true)) run_flags.push_back("-noEquidistantTimeGrid");
  if (!in.value("events", true)) run_flags.push_back("-noEventEmit");
  if (const std::string iim = in.value("iim", ""); !iim.empty()) {
    if (iim != "symbolic" && iim != "none")
      throw say("articula.msg.bad-request", {{"why", "the initialization is symbolic or none"}});
    run_flags.push_back("-iim=" + iim);
  }
  if (const json lv = in.value("lv", json::array()); !lv.empty()) {
    std::string list;
    for (const auto& l : lv) {
      const std::string name = l.is_string() ? l.get<std::string>() : "";
      if (name.size() < 5 || !name.starts_with("LOG_") ||
          name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ_") != std::string::npos)
        throw say("articula.msg.not-log-stream", {{"name", name}});
      list += (list.empty() ? "" : ",") + name;
    }
    run_flags.push_back("-lv=" + list);
  }
  // any other flag, as -name or -name=value: a word omc's shell can't take for anything else
  for (std::istringstream more(in.value("flags", "")); !more.eof();) {
    std::string flag;
    more >> flag;
    if (flag.empty()) continue;
    const auto eq = flag.find('=');
    const std::string name = flag.substr(1, eq == std::string::npos ? std::string::npos : eq - 1);
    if (name == "r" || name == "override" || name == "s") throw say("articula.msg.flag-own", {{"flag", flag}});
    if (flag[0] != '-' || name.empty() || !std::isalpha(static_cast<unsigned char>(name[0])) ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_") !=
            std::string::npos ||
        (eq != std::string::npos &&
         flag.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.,:+-=", eq) !=
             std::string::npos))
      throw say("articula.msg.not-flag", {{"flag", flag}});
    run_flags.push_back(flag);
  }
  const auto joined = [&](std::string first) {
    for (const auto& f : run_flags) first += (first.empty() ? "" : " ") + f;
    return first;
  };

  // Top-level inputs have nothing driving them on their own: simulate a harness that holds the
  // model as `m` and feeds each input its stimulus (0 unless given), then name things as the model does.
  const auto inputs = top_inputs(omc, model);
  const json given = in.value("inputs", json::object());
  const std::string harness = "ArticulaSimHarness";
  const std::string prefix = inputs.empty() ? "" : "m.";
  if (!inputs.empty()) {
    std::string text = "model " + harness + "\n  " + model + " m;\nequation\n";
    for (const auto& [name, boolean] : inputs)
      text += "  m." + name + " = " + stimulus(given.contains(name) ? given[name] : json::object(), boolean) + ";\n";
    omc.call("deleteClass(" + harness + ")");
    if (omc.call("loadString(" + quote(text + "end " + harness + ";\n") + ")") != "true")
      throw say("articula.msg.harness-failed", {{"omc", omc.errors()}});
  }
  struct Drop {
    Omc& omc;
    std::string cls;
    ~Drop() {
      if (!cls.empty()) omc.call("deleteClass(" + cls + ")");
    }
  } drop{omc, inputs.empty() ? "" : harness};

  std::string filter;
  const json overrides = in.value("overrides", json::object());
  if (!overrides.is_object()) throw say("articula.msg.bad-request", {{"why", "overrides are {name: number}"}});
  for (const auto& v : in.value("vars", json::array())) {
    const std::string name = prefix + v.get<std::string>();
    if (name.empty() ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.[](),") !=
            std::string::npos)
      throw say("articula.msg.not-variable", {{"name", name}});
    std::string re;
    for (const char c : name)
      re += (std::string_view(".[]()").find(c) != std::string_view::npos ? "\\" : "") + std::string(1, c);
    filter += (filter.empty() ? "" : "|") + re;
  }
  // .mat, as it alone keeps parameters: a shape's sizes are often parameters, read back with val().
  // -d=visxml writes <model>_visual.xml next to it: the MultiBody shapes and what drives them.
  omc.call("setCommandLineOptions(\"-d=visxml\")");
  const auto num = [](double v) {
    std::ostringstream o;
    o.precision(17);
    o << v;
    return o.str();
  };
  // what a build depends on beyond the parameters, the times and the solver (which -override and -s set)
  // the times, the intervals and the tolerance too: the runtime takes none of them as -override (articula#130)
  const std::string signature = given.dump() + "\n" + filter + "\n" + format + "\n" + wanted + "\n" + num(start) + " " +
                                num(stop) + " " + std::to_string(intervals) + " " + num(tolerance);
  std::string mat, answer;
  std::string failed;  // the log of a run that built but stopped (articula#124): read what it wrote, say why
  bool rebuilt = true;
  if (in.value("rerun", false)) {
    Built last;
    {
      std::lock_guard lock(built_mutex);
      if (const auto it = g_built.find(model); it != g_built.end() && it->second.signature == signature)
        last = it->second;
    }
    const auto cut = last.result.rfind("_res.");
    const fs::path exe = cut == std::string::npos ? fs::path() : fs::path(last.result.substr(0, cut));
    // a model edited since its build (an equation, a class it uses) is built again: the old executable would run the old model
    if (!last.result.empty() && fs::exists(exe) && build_fingerprint(omc) == last.fingerprint) {
      // the built executable again, in its folder, with the run's own settings and the overrides
      const std::string flags = override_flag(overrides, last.prefix);
      const std::string log = exe.string() + ".rerun.log";
      std::string cmd = "cd " + sh_word(exe.parent_path().string()) + " && " + sh_word("./" + exe.filename().string()) +
                        " " + sh_word("-s=" + method);
      if (!flags.empty()) cmd += " " + sh_word(flags);
      for (const auto& f : run_flags) cmd += " " + sh_word(f);
      cmd += " -r=" + sh_word(last.result) + " > " + sh_word(log) + " 2>&1";
      const std::string code = text_of(omc.call("system(" + quote(cmd) + ")", std::chrono::minutes(5)));
      if (code != "0") {
        std::ifstream f(log);
        std::string text((std::istreambuf_iterator<char>(f)), {});
        failed = text.empty() ? "exit " + code
                              : omc.host_path(text);  // the executable wrote the container's paths (/work/project/…)
      }
      omc.call("closeSimulationResultFile()");  // omc keeps a result it read open: the run just wrote it again
      answer = "resultFile = \"" + last.result + "\"";
      mat = last.result;
      rebuilt = false;
    }
  }
  if (rebuilt) {
    std::string expr = "simulate(" + (inputs.empty() ? model : harness) + ", startTime=" + num(start) +
                       ", stopTime=" + num(stop) + ", numberOfIntervals=" + std::to_string(intervals) + ", method=\"" +
                       method + "\", tolerance=" + num(tolerance);
    // a filtered run is plain CSV: just those variables, no shapes
    if (!filter.empty()) expr += ", outputFormat=\"csv\", variableFilter=" + quote(filter);
    else if (format == "csv" || !wanted.empty())
      expr += ", outputFormat=" + quote(format) + (wanted.empty() ? "" : ", variableFilter=" + quote(wanted));
    if (const std::string flags = joined(override_flag(overrides, prefix)); !flags.empty())
      expr += ", simflags=" + quote(flags);
    answer = omc.call(expr + ")", std::chrono::minutes(5));
    const auto at = answer.find("resultFile = \"");
    if (at != std::string::npos) mat = answer.substr(at + 14, answer.find('"', at + 14) - at - 14);
    // built, but the run stopped: omc names no result, yet the executable wrote one up to the stop
    if (const auto m = answer.find("messages = \"Simulation execution failed"); mat.empty() && m != std::string::npos) {
      failed = answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
      for (std::size_t q; (q = failed.find("\\\"")) != std::string::npos;) failed.replace(q, 2, "\"");
      const bool csv = !filter.empty() || format == "csv";
      const fs::path partial =
          fs::path(text_of(omc.call("cd()"))) / ((inputs.empty() ? model : harness) + (csv ? "_res.csv" : "_res.mat"));
      if (fs::exists(partial)) mat = partial.string();
    }
  }
  // the scopes read CSV: the run's variables (parameters can't be CSV columns)
  const bool csv_out = mat.ends_with(".csv");
  const std::string file = mat.empty() || csv_out ? mat : mat.substr(0, mat.size() - 4) + ".csv";
  if (!mat.empty() && !csv_out &&
      omc.call("filterSimulationResults(" + quote(mat) + ", " + quote(file) + ", readSimulationResultVars(" +
                   quote(mat) + ", readParameters=false, openmodelicaStyle=true))",
               std::chrono::minutes(1)) != "true" &&
      failed.empty())
    throw say("articula.msg.result-unreadable", {{"omc", omc.errors()}});
  std::ifstream csv(file);
  std::string header;
  // what omc said while it translated (articula#153): an initialization or a start value it assumed, for Messages
  const auto said = [&](json out) {
    if (rebuilt)
      if (json m = messages_json(omc.messages()); !m.empty()) out["messages"] = std::move(m);
    return out;
  };
  if (!failed.empty() &&
      (file.empty() || !std::getline(csv, header)))  // stopped before it wrote a row: nothing to plot
    return said(json{{"t", json::array()},
                     {"series", json::object()},
                     {"names", json::array()},
                     {"rebuilt", rebuilt},
                     {"failure", failure_of(omc, failed)}});
  if (file.empty() || (failed.empty() && !std::getline(csv, header))) {
    const auto m = answer.find("messages = \"");
    std::string why = m == std::string::npos ? "" : answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
    // "Failed to build model: X" says nothing; omc's first Error line says why
    const std::string errors = omc.errors();
    const auto e = errors.find("Error: ");
    const std::string cause = e == std::string::npos ? "" : errors.substr(e + 7, errors.find('\n', e) - e - 7);
    throw say("articula.msg.simulation-failed", {{"why", trim(!cause.empty() ? cause : why.empty() ? errors : why)}});
  }
  // the harness's m.x is the model's x, der(m.x) its der(x)
  const auto unprefix = [&](std::string cell) {
    for (const std::string& from : {prefix, "der(" + prefix})
      if (!prefix.empty() && cell.starts_with(from))
        return (from.size() > prefix.size() ? "der(" : "") + cell.substr(from.size());
    return cell;
  };
  json names = json::array();
  std::vector<std::vector<json>> columns;
  for (const auto& cell : csv_cells(header)) names.push_back(unprefix(cell));
  columns.resize(names.size());
  for (std::string line; std::getline(csv, line);) {
    const auto row = numbers(line);
    for (std::size_t i = 0; i < columns.size() && i < row.size(); ++i) columns[i].push_back(row[i]);
  }
  json series = json::object();
  json all = json::array();
  for (std::size_t i = 1; i < names.size(); ++i) {
    series[names[i].get<std::string>()] = columns[i];
    all.push_back(names[i]);
  }
  json out{{"t", columns.empty() ? std::vector<json>{} : columns[0]},
           {"series", series},
           {"names", all},
           {"rebuilt", rebuilt}};
  if (!failed.empty()) out["failure"] = failure_of(omc, failed);
  if (rebuilt) {
    const std::string fingerprint = build_fingerprint(omc);
    std::lock_guard lock(built_mutex);
    g_built[model] = {mat, prefix, signature, fingerprint};
  }
  // A filtered run lacks what the shapes read: shapes only for a full one (and one that ran to its end).
  if (filter.empty() && wanted.empty() && !csv_out && failed.empty()) {
    std::ifstream xml(mat.substr(0, mat.size() - 8) + "_visual.xml");
    std::stringstream text;
    text << xml.rdbuf();
    out["shapes"] = visual_shapes(text.str(), [&](const std::string& cref) -> json {
      const std::string name = unprefix(cref);
      if (series.contains(name)) return name;
      const double v = std::strtod(text_of(omc.call("val(" + cref + ", 0.0, " + quote(mat) + ")")).c_str(), nullptr);
      return std::isfinite(v) ? json(v) : json(0.0);
    });
    // the harness's m.world is the model's world
    for (auto& sh : out["shapes"]) sh["ident"] = unprefix(sh["ident"].get<std::string>());
  }
  return said(std::move(out));
}

}  // namespace

std::string new_graphic(const std::string& tool, double x, double y) {
  // a place on the diagram, held to a hundred times the default coordinate system ({-100, 100}): 1e300 would round
  // to LONG_MIN; nobody draws that far out
  constexpr double far = 10000;
  const long a = std::lround(std::clamp(x, -far, far)), b = std::lround(std::clamp(y, -far, far));
  const auto n = [](long v) { return std::to_string(v); };
  if (tool == "text")
    return "Text(extent = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 60) + ", " + n(b - 10) +
           "}}, textString = \"A note\")";
  if (tool == "rect")
    return "Rectangle(extent = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 60) + ", " + n(b - 35) + "}})";
  if (tool == "line") return "Line(points = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 70) + ", " + n(b) + "}})";
  throw say("articula.msg.bad-request", {{"why", "add_graphic draws a text, a rect or a line"}});
}

std::string diagram_with(std::string_view cls, const std::string& graphic) {
  constexpr auto none = std::string_view::npos;
  const auto [ann, a_open] =
      named(cls, 0, cls.size(), "annotation", '(', true);  // the class's own: the last outside brackets
  const std::size_t a_close = ann == none ? none : closing(cls, a_open);
  const auto [d, d_open] = a_close == none ? std::pair{none, none} : named(cls, a_open + 1, a_close, "Diagram", '(');
  if (d == none) return "Diagram(graphics = {" + graphic + "})";
  const std::size_t d_close = closing(cls, d_open);
  if (d_close == none) throw say("articula.msg.diagram-annotation");
  const auto [g, g_open] = named(cls, d_open + 1, d_close, "graphics", '{');
  const auto blank = [&](std::size_t from, std::size_t to) {
    return cls.substr(from, to - from).find_first_not_of(" \t\r\n") == none;
  };
  if (g == none)
    return std::string(cls.substr(d, d_close - d)) + (blank(d_open + 1, d_close) ? "" : ", ") + "graphics = {" +
           graphic + "})";
  const std::size_t g_close = closing(cls, g_open);
  if (g_close == none || g_close > d_close) throw say("articula.msg.diagram-graphics");
  return std::string(cls.substr(d, g_close - d)) + (blank(g_open + 1, g_close) ? "" : ", ") + graphic +
         std::string(cls.substr(g_close, d_close + 1 - g_close));
}

std::map<std::string, json> read_icon_cache(const fs::path& file, const std::string& key) {
  std::map<std::string, json> out;
  std::error_code ec;
  std::ifstream in(file);
  std::string line;
  if (in && std::getline(in, line)) {
    if (const json head = json::parse(line, nullptr, false); head.is_object() && head.value("key", json()) == key) {
      while (std::getline(in, line))
        if (const json e = json::parse(line, nullptr, false);
            e.is_object() && e.contains("class") && e["class"].is_string() && e.contains("icon"))
          out[e["class"].get<std::string>()] = e["icon"];
      fs::last_write_time(file, fs::file_time_type::clock::now(), ec);  // used: what the pruning below goes by
      return out;
    }
  }
  in.close();
  fs::create_directories(file.parent_path(), ec);
  std::ofstream(file, std::ios::binary | std::ios::trunc) << json{{"key", key}}.dump() << '\n';
  // a new file: the ones beside it unused for 30 days (an old MSL's, an old build's) go
  for (const auto& e : fs::directory_iterator(file.parent_path(), ec)) {
    const std::string n = e.path().filename().string();
    if (e.path() != file && n.starts_with("icons-") && n.ends_with(".jsonl") &&
        fs::last_write_time(e.path(), ec) < fs::file_time_type::clock::now() - std::chrono::hours(24 * 30))
      fs::remove(e.path(), ec);
  }
  return out;
}

void add_icon_cache(const fs::path& file, const std::string& cls, const json& icon) {
  if (file.empty()) return;
  const std::string line = json{{"class", cls}, {"icon", icon}}.dump() + "\n";
  std::ofstream(file, std::ios::binary | std::ios::app).write(line.data(), static_cast<std::streamsize>(line.size()));
}

nlohmann::json visual_shapes(const std::string& xml, const std::function<json(const std::string&)>& resolve) {
  // ponytail: a scan for omc's fixed layout, not an XML parser; fine for what omc writes
  const auto inner = [](const std::string& text, const std::string& tag, std::size_t from = 0) -> std::string {
    const auto a = text.find("<" + tag + ">", from);
    if (a == std::string::npos) return "";
    const auto b = text.find("</" + tag + ">", a);
    return text.substr(a + tag.size() + 2, b - a - tag.size() - 2);
  };
  // a field's values in order: <exp>1.0</exp> a number, <cref>x</cref> what resolve says
  const auto values = [&](const std::string& field) {
    json out = json::array();
    for (std::size_t i = 0; (i = field.find('<', i)) != std::string::npos;) {
      const bool cref = field.compare(i, 6, "<cref>") == 0;
      if (!cref && field.compare(i, 5, "<exp>") != 0) {
        ++i;
        continue;
      }
      const auto a = i + (cref ? 6 : 5), b = field.find('<', a);
      const std::string v = trim(field.substr(a, b - a));
      out.push_back(cref ? resolve(v) : json(std::strtod(v.c_str(), nullptr)));
      i = b + 1;
    }
    return out;
  };
  json shapes = json::array();
  for (std::size_t at = 0; (at = xml.find("<shape>", at)) != std::string::npos;) {
    const auto end = xml.find("</shape>", at);
    const std::string s = xml.substr(at, end - at);
    json shape{{"ident", trim(inner(s, "ident"))}, {"type", trim(inner(s, "type"))}};
    for (const char* v : {"T", "r", "r_shape", "lengthDir", "widthDir", "color"}) shape[v] = values(inner(s, v));
    for (const char* v : {"length", "width", "height", "extra"}) {
      const json one = values(inner(s, v));
      shape[v] = one.empty() ? json(0.0) : one[0];
    }
    shapes.push_back(shape);
    at = end;
  }
  return shapes;
}

namespace {

// ── Hubs (paperboat#16): Malachite's, read through `paperboat hub list --json` (no Malachite, no hub).
// Articula opens files one by one, so the file decides the hub: Open and Save as pick from a hub's tree.

// The .mo files under `root` and the folders that hold them, in tree order; dot-folders (.malachite, .git) never.
json hub_tree(const fs::path& root, std::size_t* count = nullptr) {
  const std::set<std::string> skip = {"build", "dist", "node_modules", "__pycache__"};
  json entries = json::array();
  std::size_t mo = 0;
  std::function<void(const fs::path&, int)> walk = [&](const fs::path& dir, int depth) {
    // ponytail: depth 8, 5000 rows; a bigger hub is cut off, read lazily per folder if that bites
    if (depth > 8 || entries.size() >= 5000) return;
    std::vector<fs::path> dirs, files;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      const std::string name = e.path().filename().string();
      if (name.empty() || name[0] == '.' || skip.contains(name)) continue;
      (e.is_directory(ec) ? dirs : files).push_back(e.path());
    }
    std::sort(dirs.begin(), dirs.end());
    std::sort(files.begin(), files.end());
    for (const fs::path& d : dirs) {
      entries.push_back({{"name", d.filename().string()},
                         {"path", fs::relative(d, root).generic_string()},
                         {"kind", "folder"},
                         {"depth", depth}});
      walk(d, depth + 1);
    }
    for (const fs::path& f : files) {
      if (f.extension() == ".mo" && f.filename() != "package.mo") ++mo;
      const auto at = std::chrono::clock_cast<std::chrono::system_clock>(fs::last_write_time(f, ec));
      entries.push_back({{"name", f.filename().string()},
                         {"path", fs::relative(f, root).generic_string()},
                         {"kind", "file"},
                         {"depth", depth},
                         {"size", fs::file_size(f, ec)},
                         {"at", std::chrono::duration_cast<std::chrono::seconds>(at.time_since_epoch()).count()}});
    }
  };
  walk(root, 0);
  if (count) *count = mo;
  return entries;
}

// The hubs this machine knows, each with how many models it holds; null without paperboat or Malachite
// (no Malachite, no hub words), [] when it knows none.
json op_hubs() {
  json list;
  try {
    list = json::parse(paperboat_output("hub list --json"));
  } catch (const json::exception&) {
    return nullptr;
  }
  if (!list.is_array()) return nullptr;
  json out = json::array();
  for (const json& h : list) {
    if (!h.is_object() || !h.contains("id") || !h.contains("path")) continue;
    const fs::path root = h.value("path", "");
    if (example_at(root)) continue;  // an example's hub (Malachite's, opened in place) is no hub of the user's
    const bool missing = h.value("missing", false) || !fs::is_directory(root);
    std::size_t models = 0;
    if (!missing) hub_tree(root, &models);
    out.push_back({{"id", h["id"]},
                   {"name", h.value("name", root.filename().string())},
                   {"place", h.value("place", "local")},
                   {"path", h.value("shown", root.string())},
                   {"root", root.string()},
                   {"missing", missing},
                   {"conflicts", h.contains("conflicts") && h["conflicts"].is_array() ? h["conflicts"].size() : 0},
                   {"holds", models == 1 ? "1 model" : std::to_string(models) + " models"}});
  }
  return out;
}

json op_hub_files(const json& in) {
  const fs::path root = in.value("root", "");
  if (root.empty() || !fs::is_directory(root)) throw say("articula.msg.no-folder", {{"path", root.string()}});
  return hub_tree(root);
}

// New hub… : `paperboat hub new <name>` makes it in the default folder (Malachite's); the list again.
json op_hub_new(const json& in) {
  const std::string name = in.value("name", "");
  if (name.empty() || name.size() > 64 || name[0] == '-' || name.find_first_of("/\\") != std::string::npos)
    throw say("articula.msg.hub-name");
  const fs::path log = fs::temp_directory_path() / "articula-hub-new.log";
  if (run_paperboat({"hub", "new", name}, log) != 0) {
    std::ifstream f(log);
    std::string why((std::istreambuf_iterator<char>(f)), {});
    throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat hub new failed" : why}});
  }
  return op_hubs();
}

// Simplicial's page (started when it isn't running, no window: the page opens one) on a station Articula
// started: `<its url>?station=ws://localhost:<port>`, which opens on the station's starter.
json op_open_simplicial(const json& in) {
  const int port = in.value("port", 0);
  if (port <= 0) throw say("articula.msg.bad-request", {{"why", "open_simplicial: the station's port"}});
  std::string url;
  try {
    url = json::parse(paperboat_output("app open simplicial --start --no-open --json")).value("url", "");
  } catch (const json::exception&) {}
  if (url.empty()) throw say("articula.msg.simplicial-missing");
  return {{"url", url + "?station=ws://localhost:" + std::to_string(port)}};
}

std::string quoted_folder(const std::string& given);
json paperboat_json(const std::string& args, const std::string& what);

// Open in Malachite (the well's menu, Settings › Hub): Malachite's page on the workspace (`paperboat app open malachite
// <root> --no-open`), for the page to morph into or open as the setting says (the kit's openInApp). It opened a second
// window and server, whatever the setting said (articula#175; QA of Morph mode, B3).
json op_hub_open_malachite(const json& in) {
  const std::string root = in.value("root", "");
  if (root.empty() || !fs::is_directory(root)) throw say("articula.msg.no-folder", {{"path", root}});
  const std::string url =
      paperboat_json("app open malachite " + quoted_folder(root) + " --no-open", "app open").value("url", "");
  if (url.empty()) throw say("articula.msg.app-no-page", {{"app", "Malachite"}});
  return {{"url", url.back() == '/' ? url : url + "/"}};
}

// Manage runtimes…: the Paperboat Launcher on Runtimes › omc, started or focused (paperboat#69).
json op_manage_runtimes() {
  const fs::path log = fs::temp_directory_path() / "articula-launcher.log";
  if (run_paperboat({"launcher", "--page", "runtimes", "--runtime", "omc"}, log) != 0) {
    std::ifstream f(log);
    std::string why((std::istreambuf_iterator<char>(f)), {});
    throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat launcher failed" : why}});
  }
  return json::object();
}

// ── What a model needs (paperboat#259, P7, articula#204): its uses() asked of `paperboat package check`, the one
// version rule every app shares; what the kit's NeedsNotice offers installed with `paperboat package install`.

fs::path private_file(const std::string& what);

// A model's uses(): each library its top-level class names, with the version it asks for (omc's getUses) and, when
// this session has that library loaded, the version loaded (`have`: what omc has that Paperboat may not know, such as
// its own Modelica). `[{name, version, have?}]`.
json op_uses(Omc& omc, const json& in) {
  static const std::regex name(R"([A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*)");
  const std::string model = in.value("model", "");
  if (!std::regex_match(model, name)) throw say("articula.msg.bad-request", {{"why", "uses: which model?"}});
  const std::string top = model.substr(0, model.find('.'));
  std::set<std::string> loaded;
  for (const auto& v : parse_value(omc.call("getClassNames()")).items) loaded.insert(v.atom);
  json out = json::array();
  for (const auto& u : parse_value(omc.call("getUses(" + top + ")")).items) {
    if (!u.is_list || u.size() == 0 || !std::regex_match(u[0].atom, name)) continue;
    json one{{"name", u[0].atom}, {"version", u.size() > 1 ? u[1].atom : ""}};
    if (loaded.contains(u[0].atom))
      if (const std::string have = text_of(omc.call("getVersion(" + u[0].atom + ")")); !have.empty())
        one["have"] = have;
    out.push_back(one);
  }
  return out;
}

// `paperboat package check --needs <needs> --json`: a row per need, as the CLI answers; its words when it refuses.
json op_package_check(const json& in) {
  const json needs = in.value("needs", json());
  if (!needs.is_array()) throw say("articula.msg.bad-request", {{"why", "package_check: the needs, a list"}});
  const fs::path log = private_file("check");
  std::vector<std::string> said_lines;
  const int code = run_paperboat_streaming({"package", "check", "--needs", needs.dump(), "--json"}, log,
                                           [&](const std::string& line) { said_lines.push_back(line); });
  const std::string said = log_tail(log, 6);
  std::error_code ec;
  fs::remove(log, ec);
  const json rows = code == 0 ? json_at_end(said_lines) : json();
  if (!rows.is_array())
    throw say("articula.msg.paperboat-said", {{"why", said.empty() ? "can't run " + paperboat_bin() : said}});
  return rows;
}

// One install in the background (it may build for minutes, and a connection answers one op at a time): `{job}`, then
// `package_install_state {job}` for its state, the CLI's latest line, and its words when it fails (`job`, not `id`: a
// message's own id is its reply's).
struct PackageJob {
  std::string package, version, state, line, error;
  int installed = -1;  // how many add-ons it put in, from its --json answer (a made package's install); -1: not said
};
std::mutex package_jobs_lock;
std::map<int, PackageJob> package_jobs;
int package_jobs_next = 1;

// `paperboat <args>` as an install job, named `package` (and `version`): the one already at work for them, else a new one.
json start_install(const std::vector<std::string>& args, const std::string& package, const std::string& version) {
  std::lock_guard lock(package_jobs_lock);
  for (const auto& [id, j] : package_jobs)
    if (j.package == package && j.version == version && j.state == "working") return {{"job", id}};
  const int id = package_jobs_next++;
  package_jobs[id] = PackageJob{package, version, "working", "", ""};
  while (package_jobs.size() > 32) package_jobs.erase(package_jobs.begin());
  std::thread([args, id] {
    const auto set = [&](auto&& change) {
      std::lock_guard l(package_jobs_lock);
      if (const auto it = package_jobs.find(id); it != package_jobs.end()) change(it->second);
    };
    try {
      const fs::path log = private_file("install");
      std::vector<std::string> lines;
      const int code = run_paperboat_streaming(args, log, [&](const std::string& raw) {
        std::string t = raw;
        while (!t.empty() && (t.back() == '\r' || t.back() == ' ')) t.pop_back();
        if (t.empty()) return;
        lines.push_back(t);
        // its --json answer, pretty-printed, is read whole at the end, never shown as its latest line
        if (t.front() == '{' || t.front() == '}' || t.front() == '[' || t.front() == ']' || t.front() == ' ') return;
        set([&](PackageJob& j) { j.line = t; });
      });
      std::error_code ec;
      fs::remove(log, ec);
      // its words: from the CLI's own "paperboat: …" on, else all it said
      std::string said;
      const auto from = std::ranges::find_if(lines, [](const std::string& l) { return l.starts_with("paperboat:"); });
      for (auto it = from == lines.end() ? lines.begin() : from; it != lines.end(); ++it) said += *it + "\n";
      const json answer = json_at_end(lines);
      set([&](PackageJob& j) {
        if (answer.is_object() && answer.contains("installed") && answer["installed"].is_array())
          j.installed = static_cast<int>(answer["installed"].size());
        if (code == 0) return void(j.state = "done");
        j.state = "failed";
        j.error = code == 127    ? "can't run " + paperboat_bin() + "\n"
                  : said.empty() ? "paperboat package install failed\n"
                                 : said;
      });
    } catch (const std::exception& e) {
      set([&](PackageJob& j) { j.state = "failed", j.error = std::string("the install stopped: ") + e.what(); });
    }
  }).detach();
  return {{"job", id}};
}

json op_package_install(const json& in) {
  const std::string package = in.value("package", ""), version = in.value("version", "");
  const auto word = [](const std::string& w, const char* also) {
    return !w.empty() && w.size() <= 128 && w.front() != '-' && std::ranges::all_of(w, [&](char c) {
      return std::isalnum(static_cast<unsigned char>(c)) || std::strchr(also, c);
    });
  };
  if (!word(package, "-_") || !word(version, ".-+"))
    throw say("articula.msg.bad-request", {{"why", "package_install: which package, at which version?"}});
  // replace: a library of yours in the package's way goes and the package's takes its place (paperboat#453; the first
  // run's offer of the Modelica Standard Library, paperboat's QA of P8, B4)
  if (in.value("replace", false))
    return start_install({"package", "install", package + "@" + version, "--replace"}, package, version);
  return start_install({"package", "install", package + "@" + version}, package, version);
}

json op_package_install_state(const json& in) {
  std::lock_guard lock(package_jobs_lock);
  const int job = in.contains("job") && in["job"].is_number_integer() ? in["job"].get<int>() : 0;
  const auto it = package_jobs.find(job);
  if (it == package_jobs.end()) throw say("articula.msg.bad-request", {{"why", "no install " + std::to_string(job)}});
  const PackageJob& j = it->second;
  json out = {{"package", j.package}, {"version", j.version}, {"state", j.state}, {"line", j.line}, {"error", j.error}};
  if (j.installed >= 0)
    out["installed"] = j.installed;  // for the made toast (QA E): what it put in, never the dry run's count
  return out;
}

// Find in Packages… (a need no index has): the Paperboat Launcher on its Packages page.
json op_open_packages() {
  const fs::path log = private_file("launcher");
  const int code = run_paperboat({"launcher", "--page", "packages"}, log, {}, std::chrono::seconds(20));
  std::ifstream f(log);
  const std::string why((std::istreambuf_iterator<char>(f)), {});
  f.close();
  std::error_code ec;
  fs::remove(log, ec);
  if (code != 0) throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat launcher failed" : why}});
  return json::object();
}

// The examples (paperboat#72): paperboat-examples' `modelica/` group, `[{id, name, description, path, …}]`
// for Ctrl K's Open example: <name>; [] without paperboat or when it fails (Articula works without it).
// With the examples of packages you don't have (--index, paperboat#296: source "index", package, version, index,
// install); a paperboat without --index answers an error, and its list without them is read instead.
json op_examples() {
  for (const char* args : {"example list --app articula --index --json", "example list --app articula --json"}) {
    const json list = json::parse(paperboat_output(args), nullptr, /*allow_exceptions=*/false);
    if (list.is_array()) return list;
  }
  return json::array();
}

// An example id goes through a shell (paperboat_output): plain path words only, never an option. It is `example`, never
// `id`, the message's own (articula#236).
std::string example_id(const json& in) {
  const std::string id = in.value("example", "");
  if (id.empty() || id[0] == '-' ||
      id.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._/-") != std::string::npos)
    throw say("articula.msg.no-example", {{"id", id}});
  return id;
}

fs::path user_path(std::string p);

// A folder as one shell word for paperboat_output: absolute (~ is the home folder), never an option.
// POSIX: single quotes, each ' as '\''. Windows: double quotes; cmd can't escape " and expands %, so
// those are refused.
std::string quoted_folder(const std::string& given) {
  const std::string folder =
      given == "~" || given.starts_with("~/") || given.starts_with("~\\") ? user_path(given).string() : given;
  if (folder.empty() || folder[0] == '-' || !fs::path(folder).is_absolute())
    throw say("articula.msg.not-absolute", {{"path", folder}});
#ifdef _WIN32
  if (folder.find_first_of("\"%\r\n") != std::string::npos) throw say("articula.msg.folder-quote");
  // the CLI's argv parser reads \" as a quote: double the trailing backslashes (C:\ is "C:\\")
  const auto last = folder.find_last_not_of('\\');
  return "\"" + folder + std::string(folder.size() - (last == std::string::npos ? 0 : last + 1), '\\') + "\"";
#else
  std::string q = "'";
  for (const char c : folder) q += c == '\'' ? std::string("'\\''") : std::string(1, c);
  return q + "'";
#endif
}

// `paperboat <args> --json`'s object, or its error thrown; `what` names the command for the messages.
json paperboat_json(const std::string& args, const std::string& what) {
  json out;
  try {
    out = json::parse(paperboat_output(args + " --json"));
  } catch (const json::exception&) {
    throw say("articula.msg.paperboat-missing", {{"what", what}});
  }
  if (!out.is_object()) throw say("articula.msg.paperboat-said", {{"why", "paperboat " + what + " failed"}});
  if (out.contains("error"))
    throw say("articula.msg.paperboat-said",
              {{"why", out["error"].is_string() ? out["error"].get<std::string>() : wire(out["error"])}});
  return out;
}

// The hub's other apps (paperboat-ui#129): the installed ones and the types each opens (`paperboat app list`, apps.toml
// `opens`), what runs now (`paperboat session list`, Switch app…), [] without the CLI; and another app's page on the
// workspace at one of its files (`paperboat app open <app> <root> --no-open`, `?open=<path in it>`).
json cli_list(const std::string& args) {
  try {
    const json list = json::parse(paperboat_output(args + " --json"));
    return list.is_array() ? list : json::array();
  } catch (const std::exception&) {
    return json::array();
  }
}
json op_app_open(const json& in) {
  const std::string app = in.value("app", ""), root = in.value("root", ""), path = in.value("path", "");
  if (app.empty() || !std::all_of(app.begin(), app.end(),
                                  [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; }))
    throw say("articula.msg.bad-request", {{"why", "app_open: an app's name"}});
  std::error_code ec;
  const fs::path base = fs::weakly_canonical(root, ec), file = fs::weakly_canonical(fs::path(root) / path, ec);
  const fs::path rel = file.lexically_relative(base);
  if (root.empty() || path.empty() || rel.empty() || *rel.begin() == ".." || !fs::is_regular_file(file, ec))
    throw say("articula.msg.bad-request", {{"why", "app_open: a file in the workspace"}});
  const std::string url =
      paperboat_json("app open " + app + " " + quoted_folder(root) + " --no-open", "app open").value("url", "");
  if (url.empty()) throw say("articula.msg.app-no-page", {{"app", app}});
  std::string open;  // the path, percent-encoded but for what a path keeps
  for (const unsigned char c : rel.generic_string()) {
    if (std::isalnum(c) || std::strchr("-._~/", c)) open += static_cast<char>(c);
    else open += "%" + std::string(1, "0123456789ABCDEF"[c >> 4]) + "0123456789ABCDEF"[c & 15];
  }
  return {{"url", (url.back() == '/' ? url : url + "/") + "?open=" + open}};
}

// Open example (paperboat#75): `paperboat example open <id> [--to <folder>]` opens it where it is (its
// examples checkout or GitHub's cached copy) in a new window, whose banner offers to copy it into `to`,
// the folder it was opened from; its entry, or why not.
// One of a package you don't have (paperboat#296): {error, install} ({package, version, command}), not thrown, so the
// page offers to install it (the kit's ExampleOffer).
json op_example_open(const json& in) {
  const std::string id = example_id(in);
  const std::string to = in.value("to", "");
  const std::string args = "example open " + id + (to.empty() ? "" : " --to " + quoted_folder(to));
  const json said = json::parse(paperboat_output(args + " --json"), nullptr, /*allow_exceptions=*/false);
  if (!said.is_object()) throw say("articula.msg.paperboat-missing", {{"what", "example open"}});
  if (said.contains("error")) {
    if (said.contains("install") && said["install"].is_object())
      return {{"error", said["error"]}, {"install", said["install"]}};
    throw say("articula.msg.paperboat-said",
              {{"why", said["error"].is_string() ? said["error"].get<std::string>() : wire(said["error"])}});
  }
  return said;
}

// What installing an example's package would add (`paperboat package install <name> --dry-run`), for the offer. The
// name goes through a shell: a package's name only.
json op_package_plan(const json& in) {
  static const std::regex kName("[a-z0-9][a-z0-9-]{0,63}");
  const std::string name = in.value("package", "");
  if (!std::regex_match(name, kName))
    throw say("articula.msg.bad-request", {{"why", "package_plan: no package named"}});
  return paperboat_json("package install " + name + " --dry-run", "package install");
}

// The banner's Copy: `paperboat example copy <id> --to <folder> --open` copies it into <folder>/<its
// folder name> (refused when that is there already) and opens the copy in a new window; its entry, or why not.
json op_example_copy(const json& in) {
  const std::string id = example_id(in);
  if (const std::string to = in.value("to", ""); !to.empty()) refuse_in_example(user_path(to));
  return paperboat_json("example copy " + id + " --to " + quoted_folder(in.value("to", "")) + " --open",
                        "example copy");
}

// ── The workspace (plans/2026-11-26_11-05_one_file_workflow.md): a folder, a hub, or none (the Start
// page), switched at runtime; omc's lease follows it (its project). One per server, shared by its pages.

struct Place {
  std::string kind;  // "folder", "hub", or "" (none)
  fs::path root = {};
  std::string name = {};
  std::string hub = {};                   // a hub's id
  std::optional<ExampleAt> example = {};  // an example opened in place: read-only
};
std::mutex place_mutex;
Place place;

Place current_place() {
  std::lock_guard lock(place_mutex);
  return place;
}
fs::path workspace_root() { return current_place().root; }
trash::Folder trash_here() {
  const Place p = current_place();
  if (p.root.empty()) throw say("articula.msg.no-folder-open");
  const fs::path root = real_path(p.root);
  return trash::Folder(root, p.kind == "hub" ? root / ".malachite" / "trash" : root / ".articula" / "trash",
                       "Articula");
}
json trash_keep() {
  const Place p = current_place();
  if (p.kind != "hub") return 30LL * 86400000LL;
  std::ifstream in(p.root / ".malachite" / "hub.toml");
  static const std::regex keep_line(R"re(^\s*keep\s*=\s*"([^"]*)".*)re");
  std::string k = "always";
  std::smatch m;
  for (std::string line; std::getline(in, line);)
    if (std::regex_match(line, m, keep_line)) {
      k = m.str(1);
      break;
    }
  return k == "90d" ? json(90LL * 86400000LL) : k == "1y" ? json(365LL * 86400000LL) : json(nullptr);
}

// A write into an example that paperboatd refused (omc's lease is read-only, paperboat#91): omc and a model's code
// say only "Permission denied" (Landlock) or "Read-only file system" (a container's `:ro`); add what paperboat's
// Julia and Python runtimes say of one.
std::string readonly_hint(const std::string& error, const Place& p, const std::string& work) {
  if (!p.example || error.find("is read-only: it is an example") != std::string::npos) return error;
  if (error.find("Permission denied") == std::string::npos && error.find("Read-only file system") == std::string::npos)
    return error;
  const std::string root = p.root.string(), real = real_path(p.root).string();
  if (error.find(root) == std::string::npos && error.find(real) == std::string::npos) return error;
  return error + " (the project " + root +
         " is read-only: it is an example; copy it to change it, or write under the working directory, " + work + ")";
}

// Where an example's exports go, as nothing is written into it: Articula's own folder, exports/<its folder>.
fs::path example_exports(const Place& p) { return default_workspace() / "exports" / p.root.filename(); }

json place_json(const Place& p) {
  if (p.kind.empty()) return {{"kind", nullptr}};
  json out{{"kind", p.kind}, {"root", p.root.string()}, {"name", p.name}};
  if (!p.hub.empty()) out["hub"] = p.hub;
  if (p.example)
    out["example"] = {{"id", p.example->id},
                      {"name", p.example->name.empty() ? p.name : p.example->name},
                      {"exports", example_exports(p).string()},
                      {"cache", at_or_inside(real_path(p.root), real_path(examples_cache()))}};  // GitHub's copy
  return out;
}

std::string home_dir() {
  const char* home = std::getenv("HOME");
  if (!home || !*home) home = std::getenv("USERPROFILE");
  return home ? home : "";
}

// A path as the user gave it: ~ is the home folder; the result absolute, without a trailing separator.
fs::path user_path(std::string p) {
  if (p == "~" || p.starts_with("~/") || p.starts_with("~\\")) p = home_dir() + p.substr(1);
  fs::path out = fs::absolute(fs::path(p)).lexically_normal();
  return out.has_filename() || out == out.root_path() ? out : out.parent_path();
}

bool inside(const fs::path& path, const fs::path& root) {
  const fs::path rel = path.lexically_relative(root);
  return !rel.empty() && *rel.begin() != "..";
}

std::string folder_name(const fs::path& dir) { return dir.has_filename() ? dir.filename().string() : dir.string(); }

// The known hub whose folder is `path` (exact) or holds it; null when none (no Malachite, no hub).
json hub_at(const fs::path& path, bool exact) {
  for (const json& h : op_hubs()) {
    const fs::path root = fs::path(h.value("root", "")).lexically_normal();
    if (!h.value("missing", false) && (exact ? path == root : inside(path, root))) return h;
  }
  return nullptr;
}

Place hub_place(const json& h) {
  return {"hub", fs::path(h.value("root", "")).lexically_normal(), h.value("name", ""), h["id"].get<std::string>()};
}

// Where a file lives: the hub holding it, else its folder (the one holding its top package).
Place place_of_file(const fs::path& file) {
  if (const json h = hub_at(file, false); h.is_object()) return hub_place(h);
  const fs::path root = workspace_of(file);
  return {"folder", root, folder_name(root)};
}

// ── The shared store under $PAPERBOAT_HOME (as paperboat/src/lib/paths.cpp): recent.json, settings.json.

fs::path paperboat_home() {
  const auto env = [](const char* key) {
    const char* v = std::getenv(key);
    return std::string(v ? v : "");
  };
  if (const auto v = env("PAPERBOAT_HOME"); !v.empty()) return v;
#ifdef _WIN32
  if (const auto v = env("LOCALAPPDATA"); !v.empty()) return fs::path(v) / "paperboat";
#endif
  if (const auto v = env("XDG_DATA_HOME"); !v.empty()) return fs::path(v) / "paperboat";
  return fs::path(env("HOME")) / ".local" / "share" / "paperboat";
}

std::mutex store_mutex;  // this server's writers; another app's write in between is last-writer-wins

json read_store(const std::string& name) {
  std::ifstream in(paperboat_home() / name);
  json v = in ? json::parse(in, nullptr, false) : json();
  return v.is_object() ? v : json::object();
}

// Written whole to a temp file, then renamed over: a reader never sees half of it.
void write_store(const std::string& name, const json& value) {
  const fs::path file = paperboat_home() / name;
  fs::create_directories(file.parent_path());
  const fs::path tmp =
      file.string() + "." + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".tmp";
  {
    std::ofstream out(tmp, std::ios::binary);
    out << value.dump(2) << '\n';
    if (!out) throw say("articula.msg.cannot-write", {{"path", tmp.string()}});
  }
  fs::rename(tmp, file);
}

constexpr std::size_t recent_max = 40;

long long now_seconds() {
  return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

// recent.json's entries, newest first, without the ones that aren't entries.
json recent_list() {
  const json store = read_store("recent.json");
  json out = json::array();
  if (store.contains("recent") && store["recent"].is_array())
    for (const json& e : store["recent"])
      if (e.is_object() && e.contains("kind") && e["kind"].is_string() && e.contains("path") && e["path"].is_string() &&
          e.contains("at") && e["at"].is_number())
        out.push_back(e);
  return out;
}

// One thing opened, first in the list: an older entry of the same kind and path goes.
void remember(const std::string& kind, const fs::path& path, const std::string& hub = "") {
  try {
    std::lock_guard lock(store_mutex);
    json entry{{"kind", kind}, {"path", path.string()}, {"app", "articula"}, {"at", now_seconds()}};
    if (!hub.empty()) entry["hub"] = hub;
    json list = json::array({entry});
    for (const json& e : recent_list())
      if (list.size() < recent_max && !(e["kind"] == kind && e["path"] == path.string())) list.push_back(e);
    write_store("recent.json", {{"version", 1}, {"recent", list}});
  } catch (const std::exception&) {
    // the list is a convenience: never a reason to fail an open
  }
}

json op_recent() { return {{"version", 1}, {"recent", recent_list()}, {"home", home_dir()}}; }

// One entry gone ({kind, path}: a folder that is gone), or every one (Clear recent).
json op_recent_forget(const json& in) {
  {
    std::lock_guard lock(store_mutex);
    json list = json::array();
    if (in.contains("path"))
      for (const json& e : recent_list())
        if (!(e["kind"] == in.value("kind", "") && e["path"] == in["path"])) list.push_back(e);
    write_store("recent.json", {{"version", 1}, {"recent", list}});
  }
  return op_recent();
}

// A file of this server's own for a CLI's input or answer that holds the user's settings: in the user's runtime
// directory, made new (never one that is there, nor a link) and readable by the user alone. The caller removes it.
fs::path private_file(const std::string& what) {
  const char* run = std::getenv("PAPERBOAT_RUNTIME_DIR");
  const char* xdg = std::getenv("XDG_RUNTIME_DIR");
  const fs::path dir = run && *run   ? fs::path(run)
                       : xdg && *xdg ? fs::path(xdg) / "paperboat"
                                     : fs::temp_directory_path();
  std::error_code ec;
  fs::create_directories(dir, ec);
#ifdef _WIN32
  static std::atomic<int> n{0};
  return dir / ("articula-" + what + "-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) +
                "-" + std::to_string(++n));
#else
  std::string tmpl = (dir / ("articula-" + what + "-XXXXXX")).string();
  const int fd = mkstemp(tmpl.data());  // O_EXCL, 0600
  if (fd < 0) throw say("articula.msg.cannot-make-file", {{"path", dir.string()}, {"why", std::strerror(errno)}});
  close(fd);
  return tmpl;
#endif
}

// settings.json as it is: every app's and the Launcher's settings, which the page reads through the kit's schema
// (paperboat-ui#124).
json op_settings() {
  // read by `paperboat settings` too, the one reader as it is the one writer: its checks (a file nested past any
  // setting's depth is none) are every app's. {} when it can't be read or run.
  const fs::path log = private_file("settings");
  const int code = run_paperboat({"settings", "--json"}, log, {}, std::chrono::seconds(10));
  std::ifstream said(log);
  const json s = code == 0 ? json::parse(said, nullptr, false) : json();
  said.close();
  std::error_code ec;
  fs::remove(log, ec);
  return s.is_object() ? s : json::object();
}

// A change: the page's patch, written by `paperboat settings set` (its stdin), the one writer every app shares: under
// its lock, the other keys as they are, last writer wins per key. The file as it is after.
json op_settings_write(const json& in) {
  if (!in.contains("patch") || !in["patch"].is_object())
    throw say("articula.msg.bad-request", {{"why", "settings_write takes a patch: the settings that changed"}});
  const fs::path input = private_file("patch"), log = private_file("set");
  { std::ofstream(input, std::ios::binary | std::ios::trunc) << in["patch"].dump(); }
  // what changed, by name only: the values are the user's
  std::string keys;
  for (const auto& [k, v] : in["patch"].items()) keys += (keys.empty() ? "" : ", ") + k;
  std::cerr << "settings: " << keys << '\n';
  const int code = run_paperboat({"settings", "set", "--json"}, log, input, std::chrono::seconds(10));
  std::ifstream said(log);
  const std::string out((std::istreambuf_iterator<char>(said)), std::istreambuf_iterator<char>());
  std::error_code ec;
  fs::remove(input, ec), fs::remove(log, ec);
  if (code == -2) throw say("articula.msg.settings-locked");
  if (code != 0) {
    const json j = json::parse(out, nullptr, false);
    throw say("articula.msg.paperboat-said",
              {{"why", j.is_object() && j.contains("error")
                           ? j["error"].get<std::string>()
                           : "paperboat settings set: " + (out.empty() ? "exit " + std::to_string(code) : out)}});
  }
  return op_settings();
}

// ── Switching: Open folder, Connect to a hub, Close; and a file from outside (op_open).

// An example opened in place (paperboat#75) is read-only: omc gets it read-only (the lease's default; a
// container enforces it), and it stays out of the recent list (its Copy is the user's).
json work_in(Omc& omc, const Place& given) {
  Place next = given;
  example_folders(true);  // the examples as they are now: one may have been fetched since
  if (!next.kind.empty()) next.example = example_at(next.root);
  {
    std::lock_guard lock(place_mutex);
    place = next;
  }
  omc.set_project(next.root, !next.example);
  // what the trash has kept longer than it keeps things leaves as the folder opens
  if (!next.kind.empty() && !next.example) {
    try {
      const json keep = trash_keep();
      if (keep.is_number()) trash_here().clear(std::chrono::milliseconds(keep.get<long long>()));
    } catch (const std::exception& e) {
      std::cerr << "articula: trash: " << e.what() << "\n";
    }
  }
  ++places_opened;
  if (!next.kind.empty() && !next.example) remember(next.kind, next.root, next.hub);
  return place_json(next);
}

// Open folder…: a folder that is a known hub's opens as the hub; a package's folder opens the folder
// holding its top package (omc loads a package from there).
json op_open_folder(Omc& omc, const json& in) {
  const std::string given = in.value("path", "");
  if (given.empty()) throw say("articula.msg.bad-request", {{"why", "open_folder needs a path"}});
  const fs::path dir = user_path(given);
  if (!fs::is_directory(dir)) throw say("articula.msg.no-folder", {{"path", dir.string()}});
  const fs::path root = workspace_of(dir);
  if (const json h = hub_at(root, true); h.is_object()) return work_in(omc, hub_place(h));
  return work_in(omc, {"folder", root, folder_name(root)});
}

json op_connect(Omc& omc, const json& in) {
  const std::string id = in.value("hub", "");
  for (const json& h : op_hubs()) {
    if (h["id"] != id) continue;
    if (h.value("missing", false)) throw say("articula.msg.hub-folder-missing", {{"name", h.value("name", id)}});
    return work_in(omc, hub_place(h));
  }
  throw say("articula.msg.no-hub", {{"id", id}});
}

json op_tree() {
  const Place now = current_place();
  if (now.kind.empty()) throw say("articula.msg.nothing-open");
  return tree_of(now.root);
}

// Open a .mo: a relative name lands in the workspace (none: Articula's own folder); one from outside
// switches the workspace to its hub or folder first, so omc sees it. No file: the model the server was
// started on, while its workspace is still open; else none. {file, model, workspace}.
json op_open(Omc& omc, const json& in, const Session& session) {
  Place now = current_place();
  fs::path file;
  if (in.contains("file") && in["file"].is_string() && !in["file"].get<std::string>().empty()) {
    const std::string given = in["file"].get<std::string>();
    file = given.starts_with("~") ? user_path(given) : fs::path(given);
    if (file.is_relative()) file = (now.kind.empty() ? default_workspace() : now.root) / file;
    file = file.lexically_normal();
  } else if (!session.file.empty() && !now.kind.empty() && inside(session.file, now.root)) {
    file = session.file;
  } else {
    return {{"file", nullptr}, {"model", nullptr}, {"workspace", place_json(now)}};
  }
  if (file.extension() != ".mo") throw say("articula.msg.not-mo", {{"name", file.filename().string()}});
  if (in.contains("content") || !fs::exists(file)) refuse_in_example(file);  // a drop or a new model writes it
  fs::create_directories(file.parent_path());
  if (in.contains("content") && in["content"].is_string()) {
    // a dropped file lands here: never over another one of that name
    const std::string content = in["content"].get<std::string>();
    std::ifstream there(file, std::ios::binary);
    if (there && std::string((std::istreambuf_iterator<char>(there)), {}) != content)
      throw say("articula.msg.already-in",
                {{"name", file.filename().string()}, {"folder", file.parent_path().string()}});
    there.close();
    std::ofstream(file, std::ios::binary) << content;
  } else if (!fs::exists(file)) {
    const std::string name = file.stem().string();
    std::ofstream(file) << "model " << name << "\nend " << name << ";\n";
  }
  if (now.kind.empty() || !inside(file, now.root)) {
    now = place_of_file(file);
    work_in(omc, now);
  }
  const std::string model = load_file(omc, file, [&](const char* stage) {
    if (session.push)
      session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", stage}, {"fraction", 0}}));
  });
  if (!now.example && !example_at(file)) remember("file", file, now.hub);
  return {{"file", file.string()}, {"model", model}, {"workspace", place_json(now)}};
}

// ── Make a package from these… (paperboat#259, P7, articula#204): the kit's MakePackage over `paperboat package make`.

// A folder the user gave (a made package, where a .pbpkg goes): a full path (~ is home), never an option.
std::optional<fs::path> given_folder(const std::string& typed) {
  if (typed.empty() || typed.front() == '-' || typed.size() > 4096) return std::nullopt;
  if (!typed.starts_with("~") && !fs::path(typed).is_absolute()) return std::nullopt;
  return user_path(typed);
}

// The folders this server's make wrote: Install it for me now and Save as .pbpkg… take only these, so the page can
// install or pack nothing but what was just made from its own files.
std::mutex made_lock;
std::set<fs::path> made_folders;
fs::path made_key(const fs::path& p) {
  std::error_code ec;
  const fs::path c = fs::weakly_canonical(p, ec);
  return ec ? p.lexically_normal() : c;
}

bool is_package(const std::optional<fs::path>& p) {
  std::error_code ec;
  if (!p || !fs::is_regular_file(*p / "paperboat-package.toml", ec)) return false;
  std::lock_guard lock(made_lock);
  return made_folders.contains(made_key(*p));
}

// {name, files: [paths in the folder or hub], dry?, to? (the folder it goes in; none in a hub: its packages/), license?}:
// `paperboat package make <name> <files> [--dry-run] [--to <to> | --hub <hub>] [--license <licence>] --json`, its JSON.
// Only the workspace's own files; nothing is written into an example.
// The name taken (articula#225): the package of that name you have already, `paperboat package list --json`'s row
// ({name, version, source, hub, …}), or null; the kit's MakePackage warns of it, never refuses. A list that can't be
// read is no warning. A CLI since paperboat#375 says it in the dry run itself, and that is passed through; this asks
// only an older one.
json installed_named(const std::string& name) {
  const fs::path log = private_file("list");
  std::vector<std::string> lines;
  const int code = run_paperboat_streaming({"package", "list", "--json"}, log,
                                           [&](const std::string& line) { lines.push_back(line); });
  std::error_code ec;
  fs::remove(log, ec);
  const json rows = code == 0 ? json_at_end(lines) : json();
  for (const auto& row : rows.is_array() ? rows : json::array())
    if (row.is_object() && row.value("name", "") == name) return row;
  return nullptr;
}

json op_package_make(const json& in) {
  static const std::regex name_rule("[a-z0-9][a-z0-9-]{0,63}"), licence_rule("[A-Za-z0-9(][A-Za-z0-9.+() -]{0,127}");
  const std::string name = in.value("name", ""), licence = in.value("license", ""), to = in.value("to", "");
  const bool dry = in.value("dry", false);
  if (!std::regex_match(name, name_rule)) throw say("articula.msg.make-package-name");
  if (!licence.empty() && !std::regex_match(licence, licence_rule)) throw say("articula.msg.licence");
  const Place now = current_place();
  const json files = in.value("files", json::array());
  if (now.kind.empty() || !files.is_array() || files.empty() || files.size() > 500)
    throw say("articula.msg.bad-request", {{"why", "which files of the folder?"}});
  const fs::path root = real_path(now.root);
  std::vector<std::string> args = {"package", "make", name};
  for (const auto& f : files) {
    const std::string given = f.is_string() ? f.get<std::string>() : f.dump();
    std::error_code ec;
    const fs::path at =
        f.is_string() ? real_path(fs::path(given).is_absolute() ? fs::path(given) : now.root / given) : fs::path();
    if (at.empty() || !inside(at, root) || !fs::is_regular_file(at, ec))
      throw say("articula.msg.not-in-folder", {{"path", given}});
    args.push_back(at.string());
  }
  if (dry) args.push_back("--dry-run");
  if (!to.empty()) {
    const auto out = given_folder(to);
    if (!out) throw say("articula.msg.bad-request", {{"why", "where: a folder's full path"}});
    if (!dry) refuse_in_example(*out);
    args.insert(args.end(), {"--to", out->string()});
  } else if (now.kind == "hub") {
    if (!dry && now.example)
      throw say("articula.msg.example-read-only",
                {{"name", now.example->name.empty() ? now.example->root.filename().string() : now.example->name}});
    args.insert(args.end(), {"--hub", now.root.string()});
  } else if (!dry) {
    throw say("articula.msg.bad-request", {{"why", "where: the folder to make it in"}});
  }
  if (!dry && !licence.empty()) args.insert(args.end(), {"--license", licence});
  args.push_back("--json");
  const fs::path log = private_file("make");
  std::vector<std::string> lines;
  const int code = run_paperboat_streaming(args, log, [&](const std::string& line) { lines.push_back(line); });
  std::string said = log_tail(log, 6);
  std::error_code ec;
  fs::remove(log, ec);
  json out = code == 0 ? json_at_end(lines) : json();
  if (!out.is_object()) {
    // its words: from the CLI's own "paperboat: …" on
    if (const auto at = said.find("paperboat:"); at != std::string::npos) said = said.substr(at);
    throw say("articula.msg.paperboat-said", {{"why", said.empty() ? "can't run " + paperboat_bin() : said}});
  }
  if (!dry && out.contains("folder") && out["folder"].is_string()) {
    std::lock_guard lock(made_lock);
    made_folders.insert(made_key(out["folder"].get<std::string>()));
  }
  if (dry && !out.contains("installed")) out["installed"] = installed_named(name);  // the CLI's own since paperboat#375
  return out;
}

// Install it for me now: `package install --from <folder>` (`--hub <hub>` when it was made in the hub's packages/), in
// the background as any install.
json op_package_install_made(const json& in) {
  const auto from = given_folder(in.value("folder", ""));
  if (!is_package(from)) throw say("articula.msg.not-made-here");
  const Place now = current_place();
  std::vector<std::string> args = {"package", "install", "--from", from->string()};
  if (now.kind == "hub" && inside(*from, now.root / "packages")) args.insert(args.end(), {"--hub", now.root.string()});
  args.push_back("--json");  // its answer says what it put in
  return start_install(args, from->filename().string(), "");
}

// Save as .pbpkg…: `paperboat package pack <folder> --to <to>`, the CLI's line.
json op_package_pack(const json& in) {
  const auto from = given_folder(in.value("folder", "")), to = given_folder(in.value("to", ""));
  if (!is_package(from)) throw say("articula.msg.not-made-here");  // as Install it for me now says
  if (!to) throw say("articula.msg.not-a-folder", {{"path", in.value("to", "")}});
  const fs::path log = private_file("pack");
  const int code =
      run_paperboat({"package", "pack", from->string(), "--to", to->string()}, log, {}, std::chrono::minutes(2));
  const std::string said = log_tail(log, 6);
  std::error_code ec;
  fs::remove(log, ec);
  if (code != 0)
    throw say("articula.msg.paperboat-said", {{"why", said.empty() ? "can't run " + paperboat_bin() : said}});
  std::string line = said;
  while (!line.empty() && (line.back() == '\n' || line.back() == ' ')) line.pop_back();
  return {{"line", line.substr(line.rfind('\n') == std::string::npos ? 0 : line.rfind('\n') + 1)}};
}

// ── Export as ▸ (the kit's TransferDialog; plans/2026-11-27_10-55_articula_export_import.md): writes into the workspace.

// `alpha0=0,u=1` → omc's -override list; names and numbers only, so nothing else reaches the simulator's flags.
std::string overrides(const json& set) {
  static const std::regex name(R"([A-Za-z_][A-Za-z0-9_.\[\]]*)"), number(R"([-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)");
  std::string out;
  if (!set.is_object()) return out;
  for (const auto& [k, v] : set.items()) {
    const std::string value = v.is_number() ? v.dump() : v.get<std::string>();
    if (!std::regex_match(k, name) || !std::regex_match(value, number))
      throw say("articula.msg.set-syntax", {{"name", k}, {"value", value}});
    out += (out.empty() ? "" : ",") + k + "=" + value;
  }
  return out;
}

std::string slurp(const fs::path& p) {
  std::ifstream f(p, std::ios::binary);
  if (!f) throw say("articula.msg.no-file", {{"path", p.string()}});
  return {std::istreambuf_iterator<char>(f), {}};
}

// omc's linearize at the operating point, its model written in `lang` (julia, python, matlab, modelica): the file.
fs::path linearize(Omc& omc, const std::string& model, const json& in, const std::string& lang) {
  static const std::map<std::string, std::string> ext{
      {"julia", "jl"}, {"python", "py"}, {"matlab", "m"}, {"modelica", "mo"}};
  if (!ext.contains(lang))
    throw say("articula.msg.bad-request", {{"why", "the language is julia, python, matlab or modelica, not " + lang}});
  const double at = in.value("at", 0.0);
  const std::string flags = overrides(in.value("set", json::object()));
  omc.call("setCommandLineOptions(\"--linearizationDumpLanguage=" + lang + "\")");
  const fs::path file = fs::path(omc.workdir()) / ("linearized_model." + ext.at(lang));
  std::error_code ec;
  fs::remove(file, ec);
  const std::string said = omc.call("linearize(" + model + ", startTime=0, stopTime=" + std::to_string(at) +
                                        (flags.empty() ? "" : ", simflags=\"-override=" + flags + "\"") + ")",
                                    std::chrono::minutes(10));
  omc.call("setCommandLineOptions(\"--linearizationDumpLanguage=modelica\")");
  if (!fs::is_regular_file(file)) throw say("articula.msg.linearize-failed", {{"omc", omc.errors()}, {"said", said}});
  return file;
}

// The julia dump's matrices and names (`local A = [0 1; …]`, `inputVars = ["u"]`).
struct Linear {
  std::vector<std::vector<double>> A, B, C, D;
  std::vector<std::string> states, inputs, outputs;
};
Linear read_linear(const std::string& text) {
  const auto block = [&](const std::string& key) -> std::string {
    const std::size_t at = text.find("local " + key + " = [");
    if (at == std::string::npos) return "";
    const std::size_t open = text.find('[', at), close = text.find(']', open);
    return text.substr(open + 1, close - open - 1);
  };
  const auto matrix = [&](const std::string& key) {
    std::vector<std::vector<double>> rows;
    std::stringstream all(block(key));
    for (std::string row; std::getline(all, row, ';');) {
      std::stringstream cells(row);
      std::vector<double> r;
      for (std::string c; cells >> c;) r.push_back(std::stod(c));
      if (!r.empty()) rows.push_back(r);
    }
    return rows;
  };
  const auto names = [&](const std::string& key) {
    std::vector<std::string> out;
    const std::size_t at = text.find(key);  // `inputVars  = ["u"]`: the spaces vary
    if (at == std::string::npos) return out;
    const std::size_t open = text.find('[', at);
    const std::string list = text.substr(open, text.find(']', open) - open);
    static const std::regex quoted("\"([^\"]*)\"");
    for (std::sregex_iterator i(list.begin(), list.end(), quoted), e; i != e; ++i) out.push_back((*i)[1]);
    return out;
  };
  return {matrix("A"),        matrix("B"),        matrix("C"),        matrix("D"),
          names("stateVars"), names("inputVars"), names("outputVars")};
}

std::string ident(std::string s) {
  for (auto& c : s)
    if (!std::isalnum(static_cast<unsigned char>(c)) && c != '_') c = '_';
  return s.empty() || std::isdigit(static_cast<unsigned char>(s[0])) ? "v" + s : s;
}

// The linear model as a Modelica class the generator turns into a station: x the states' deviation from the
// operating point, one RealInput per input, one RealOutput per output (deviations too).
std::string linear_class(const Linear& l, const std::string& name, const std::string& comment) {
  const std::size_t n = l.A.size(), m = l.inputs.size(), p = l.outputs.size();
  if (!n || !m || !p)
    throw say("articula.msg.linear-sizes",
              {{"states", std::to_string(n)}, {"inputs", std::to_string(m)}, {"outputs", std::to_string(p)}});
  const auto mat = [](const std::vector<std::vector<double>>& M, std::size_t r, std::size_t c) {
    std::ostringstream o;
    o.precision(17);
    o << "[";
    for (std::size_t i = 0; i < r; ++i) {
      for (std::size_t j = 0; j < c; ++j) o << (j ? ", " : "") << (i < M.size() && j < M[i].size() ? M[i][j] : 0.0);
      if (i + 1 < r) o << "; ";
    }
    return o.str() + "]";
  };
  std::ostringstream o;
  std::vector<std::string> ins, outs;
  for (const auto& u : l.inputs) ins.push_back(ident(u));
  for (const auto& y : l.outputs) outs.push_back(ident(y));
  const auto list = [](const std::vector<std::string>& v) {
    std::string s;
    for (const auto& x : v) s += (s.empty() ? "" : ", ") + x;
    return "{" + s + "}";
  };
  std::string states;
  for (const auto& x : l.states) states += (states.empty() ? "" : ", ") + x;
  o << "model " << name << " " << quote(comment) << "\n"
    << "  parameter Real A[" << n << ", " << n << "] = " << mat(l.A, n, n) << ";\n"
    << "  parameter Real B[" << n << ", " << m << "] = " << mat(l.B, n, m) << ";\n"
    << "  parameter Real C[" << p << ", " << n << "] = " << mat(l.C, p, n) << ";\n"
    << "  parameter Real D[" << p << ", " << m << "] = " << mat(l.D, p, m) << ";\n"
    << "  Real x[" << n << "](each start = 0, each fixed = true) " << quote("from the operating point: " + states)
    << ";\n";
  for (const auto& u : ins)
    o << "  Modelica.Blocks.Interfaces.RealInput " << u << " \"from its value at the operating point\";\n";
  for (const auto& y : outs)
    o << "  Modelica.Blocks.Interfaces.RealOutput " << y << " \"from its value at the operating point\";\n";
  o << "equation\n  der(x) = A * x + B * " << list(ins) << ";\n  " << list(outs) << " = C * x + D * " << list(ins)
    << ";\nend " << name << ";\n";
  return o.str();
}

}  // namespace

// Export as ▸ one kind, into `root` (the workspace; the CLI: the current folder). See server.hpp.
nlohmann::json transfer_export(Omc& omc, const nlohmann::json& in, const fs::path& root, bool confined,
                               const Session& session) {
  const std::string kind = in.value("kind", "");
  const std::string model = user_model(in);
  const std::string rel = in.value("out", "");
  if (rel.empty()) throw say("articula.msg.bad-request", {{"why", "an export needs out: where it goes"}});
  // relative to the workspace, or (outside a hub) anywhere: an absolute path or ~/…
  const fs::path given = rel == "~" || rel.starts_with("~/") ? fs::path(home_dir() + rel.substr(1)) : fs::path(rel);
  const fs::path out = (given.is_absolute() ? given : root / given).lexically_normal();
  if (confined && !inside(out, root)) throw say("articula.msg.export-in-hub", {{"path", rel}});
  refuse_in_example(out);
  static const std::set<std::string> kinds{"station", "linear",    "linear-station", "fmu",
                                           "flat",    "equations", "results"};
  if (!kinds.contains(kind))
    throw say("articula.msg.bad-request",
              {{"why", "export as " + kind + ": unknown kind"}});  // before making any folder
  // a file there already: say so and write nothing, unless the caller asked (and so the user agreed) to replace it
  const auto shown = [&] { return inside(out, root) ? out.lexically_relative(root).generic_string() : out.string(); };
  if (fs::exists(out) && !in.value("replace", false)) return {{"exists", shown()}};
  fs::create_directories(out.parent_path());
  const auto stage = [&](const char* s) {
    if (session.push)
      session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", s}, {"fraction", 0}}));
  };
  const auto copy = [&](const fs::path& from) { fs::copy_file(from, out, fs::copy_options::overwrite_existing); };
  json notes = json::array();
  if (kind == "station") {
    json g = in;
    g["mode"] = "pst";
    const json r = op_export(omc, g, session);
    copy(r.at("pst_path").get<std::string>());
    notes.push_back(r.value("reason", ""));
    notes.push_back("with its station module (station.wasm)");
  } else if (kind == "linear") {
    stage("linearizing");
    copy(linearize(omc, model, in, in.value("lang", "julia")));
  } else if (kind == "linear-station") {
    stage("linearizing");
    const Linear l = read_linear(slurp(linearize(omc, model, in, "julia")));
    std::string stem = model.substr(model.rfind('.') == std::string::npos ? 0 : model.rfind('.') + 1) + "Linear";
    std::string at = overrides(in.value("set", json::object()));
    const std::string comment = model + " linearised at " + (at.empty() ? "its start" : at) + " (Articula)";
    const fs::path file = fs::path(omc.workdir()) / (stem + ".mo");
    std::ofstream(file) << linear_class(l, stem, comment);
    if (omc.call("loadFile(" + quote(omc.omc_path(file.string())) + ")") != "true")
      throw say("articula.msg.linear-load", {{"omc", omc.errors()}});
    json g = in;
    g["mode"] = "pst";
    g["model"] = stem;
    g["source"] = file.string();
    g["path"] = "ode";
    // the exact matrices, so the station gives them (Model::linear()) over the ports and states it names
    json ins = json::array(), outs = json::array(), states = json::array();
    for (const auto& u : l.inputs) ins.push_back(ident(u));
    for (const auto& y : l.outputs) outs.push_back(ident(y));
    for (std::size_t k = 0; k < l.A.size(); ++k)
      states.push_back(k < l.states.size() ? l.states[k] : "x[" + std::to_string(k + 1) + "]");
    g["linear"] = {{"states", states}, {"inputs", ins}, {"outputs", outs}, {"A", l.A},
                   {"B", l.B},         {"C", l.C},      {"D", l.D}};
    try {
      const json r = op_export(omc, g, session);
      copy(r.at("pst_path").get<std::string>());
      notes.push_back("with its station module (station.wasm)");
    } catch (...) {
      omc.call("deleteClass(" + stem + ")");
      throw;
    }
    omc.call("deleteClass(" + stem + ")");
    notes.push_back(std::to_string(l.A.size()) + " states, inputs and outputs from the operating point");
  } else if (kind == "fmu") {
    stage("building the FMU");
    const std::string version = in.value("fmi", "2.0"), type = in.value("fmuType", "cs"),
                      solver = in.value("fmu_solver", "cvode");
    if (version != "2.0" && version != "3.0") throw say("articula.msg.bad-request", {{"why", "FMI is 2.0 or 3.0"}});
    if (type != "cs" && type != "me") throw say("articula.msg.bad-request", {{"why", "the FMU is cs or me"}});
    if (solver != "cvode" && solver != "euler")
      throw say("articula.msg.bad-request", {{"why", "the FMU solver is cvode or euler"}});
    if (type == "cs") omc.call("setCommandLineOptions(\"--fmiFlags=s:" + solver + "\")");
    const OmValue built =
        parse_value(omc.call("buildModelFMU(" + model + ", version=" + quote(version) + ", fmuType=" + quote(type) +
                                 ", fileNamePrefix=" + quote(out.stem().string()) + ", platforms={\"static\"})",
                             std::chrono::minutes(10)));
    omc.call("setCommandLineOptions(\"--fmiFlags=\")");
    if (!fs::is_regular_file(built.atom))
      throw say("articula.msg.omc-failed", {{"call", "buildModelFMU"}, {"omc", omc.errors()}});
    copy(built.atom);
  } else if (kind == "flat") {
    stage("flattening");
    const std::string text = text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2)));
    if (text.empty()) throw say("articula.msg.omc-failed", {{"call", "instantiateModel"}, {"omc", omc.errors()}});
    std::ofstream(out, std::ios::binary) << text;
  } else if (kind == "equations") {
    stage("flattening");
    const std::string level = in.value("stage", "backEnd");
    if (level != "flat" && level != "optimiser" && level != "backEnd")
      throw say("articula.msg.bad-request", {{"why", "the stage is flat, optimiser or backEnd"}});
    const OmValue dump = parse_value(omc.call("dumpXMLDAE(" + model + ", translationLevel=" + quote(level) +
                                                  ", addMathMLCode=" + (in.value("mathml", false) ? "true" : "false") +
                                                  ", addSolvingInfo=" + (in.value("solving", true) ? "true" : "false") +
                                                  ", fileNamePrefix=" + quote(out.stem().string()) + ")",
                                              std::chrono::minutes(5)));
    if (!dump.is_list || dump.size() < 2 || dump[0].atom != "true")
      throw say("articula.msg.omc-failed", {{"call", "dumpXMLDAE"}, {"omc", omc.errors()}});
    copy(dump[1].atom);
  } else if (kind == "results") {
    const std::string text = in.value("text", "");
    if (text.empty()) throw say("articula.msg.no-results");
    std::ofstream(out, std::ios::binary) << text;
  } else {
    throw say("articula.msg.bad-request", {{"why", "export as " + kind + ": unknown kind"}});
  }
  return {{"path", shown()}, {"bytes", fs::file_size(out)}, {"notes", notes}};
}

fs::path keep_old(const fs::path& pst) {
  // never over one kept before (QA 0.4.0 B2): the first, <name>.old.pst, is the original; the later ones are numbered
  const std::string stem = pst.stem().string();
  fs::path old = pst.parent_path() / (stem + ".old.pst");
  for (int n = 2; fs::exists(old); ++n) old = pst.parent_path() / (stem + ".old-" + std::to_string(n) + ".pst");
  fs::rename(pst, old);
  return old;
}

namespace {
// Whether a file can be made in `dir`: asked before the export and the module build, not after (QA 0.4.0 N3).
void writable_or_throw(const fs::path& dir) {
  if (!fs::is_directory(dir)) return;  // made later, with the package
  const fs::path probe =
      dir / (".articula-write-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::ofstream f(probe, std::ios::binary);
  if (!f) throw say("articula.msg.pst-unwritable", {{"dir", dir.string()}, {"why", std::strerror(errno)}});
  f.close();
  std::error_code ec;
  fs::remove(probe, ec);
}
}  // namespace

json export_from_pst(Omc& omc, const fs::path& pst, const fs::path& out_path, bool replace, const Session& session) {
  const fs::path from = fs::absolute(pst).lexically_normal();
  const fs::path out = out_path.empty() ? from : fs::absolute(out_path).lexically_normal();
  const bool in_place = out == from;
  if (!fs::is_regular_file(from)) throw say("articula.msg.pst-not-found", {{"path", from.string()}});
  if (!in_place && fs::exists(out) && !replace) return {{"exists", out.string()}};
  // in place, the old package goes to <name>.old.pst. One already there (an earlier run's: the original) is never
  // written over: without --replace it stops here; with it, this one goes beside it, numbered (keep_old)
  const fs::path old_path = from.parent_path() / (from.stem().string() + ".old.pst");
  if (in_place && fs::exists(old_path) && !replace) return {{"exists", old_path.string()}, {"kept", true}};
  writable_or_throw(in_place ? from.parent_path() : out.parent_path().empty() ? fs::path(".") : out.parent_path());
  // what generate keeps of a station it writes again: its manifest, descriptor and README (yours to edit), so its name,
  // props, inputs and outputs stay, and with them the flows saved against it; and the Modelica source it was made from
  const auto files = read_pst(from, [](const std::string& name) {
    return name == "station.toml" || name == "descriptor.toml" || name == "README.md" ||
           (name.starts_with("modelica/") && name.ends_with(".mo") && name.find('/', 9) == std::string::npos);
  });
  std::vector<std::string> sources;
  for (const auto& [name, bytes] : files)
    if (name.starts_with("modelica/")) sources.push_back(name);
  if (sources.size() != 1)
    throw say(sources.empty() ? "articula.msg.pst-no-source" : "articula.msg.pst-many-sources",
              {{"path", from.string()}});
  const std::string label =
      fs::path(sources[0]).stem().string();  // generate's modelica/<label>.mo: the model's short name
  std::string stem = label;
  for (auto& c : stem)
    if (!std::isalnum(static_cast<unsigned char>(c))) c = '_';
  const fs::path dir = fs::temp_directory_path() / ("articula_" + stem);  // where op_export generates it
  std::error_code ec;
  fs::remove_all(dir, ec);
  for (const auto& [name, bytes] : files) {
    fs::create_directories((dir / name).parent_path());
    std::ofstream(dir / name, std::ios::binary) << bytes;
  }
  // the model: the class named <label> that its source defines (a model, or one inside the package the file is), loaded
  // from omc's own folder (omc may run in a container that sees no other)
  const fs::path source = fs::path(omc.workdir()) / "from-pst" / fs::path(sources[0]).filename();
  fs::create_directories(source.parent_path());
  std::ofstream(source, std::ios::binary) << files.at(sources[0]);
  const auto names = [&](const std::string& call) {
    std::set<std::string> out_names;
    const OmValue v = parse_value(omc.call(call));
    for (std::size_t i = 0; i < v.size(); ++i) out_names.insert(v[i].atom);
    return out_names;
  };
  omc.call("loadModel(Modelica)");
  const std::set<std::string> before = names("getClassNames()");
  if (omc.call("loadFile(" + quote(omc.omc_path(source.string())) + ")") != "true")
    throw say("articula.msg.pst-source-unloaded",
              {{"source", sources[0]}, {"path", from.string()}, {"omc", omc.errors()}});
  std::vector<std::string> found;
  for (const auto& top : names("getClassNames()")) {
    if (before.contains(top)) continue;
    if (top == label) found.push_back(top);
    for (const auto& n : names("getClassNames(" + top + ", recursive=true, qualified=true)"))
      if (n != top && n.ends_with("." + label)) found.push_back(n);
  }
  if (found.size() != 1)
    throw say(found.empty() ? "articula.msg.pst-no-class" : "articula.msg.pst-many-classes",
              {{"source", sources[0]}, {"path", from.string()}, {"label", label}});
  const json g{{"source", source.string()},
               {"model", found[0]},
               {"mode", "pst"},
               {"path", "auto"}};  // auto: the equations path, its reason said, not "asked for --path ode" (QA N1)
  const json r = op_export(omc, g, session);
  // the new package lands only now, the old one (in place) kept beside it as <name>.old.pst
  json notes = json::array({r.value("reason", ""), "with its station module (station.wasm)"});
  fs::path old;
  if (in_place) old = keep_old(from);
  fs::create_directories(out.parent_path());
  fs::copy_file(r.at("pst_path").get<std::string>(), out, fs::copy_options::overwrite_existing);
  for (const auto& n : r.value("notices", json::array())) notes.push_back(n);
  json res{{"path", out.string()}, {"bytes", fs::file_size(out)}, {"model", found[0]}, {"notes", notes}};
  if (!old.empty()) res["old"] = old.string();  // where the old package went, in place
  return res;
}

namespace {

json op_transfer(Omc& omc, const json& in, const Session& session) {
  const Place p = current_place();
  if (p.kind.empty()) throw say("articula.msg.export-needs-place");
  if (in.value("mode", "export") != "export")
    throw say("articula.msg.bad-request", {{"why", "transfer exports; an import runs in the app"}});
  // an example's exports go to Articula's own folder (exports/<its name>), relative paths too: nothing lands in it
  if (p.example) return transfer_export(omc, in, example_exports(p), false, session);
  return transfer_export(omc, in, p.root, p.kind == "hub",
                         session);  // a hub keeps its exports; a folder lets them go anywhere
}

// Screenshot and annotate's Save: <name>.webp, .png or .scene.toml (the kit's names: letters, digits, _ . -), bytes
// of that kind and at most kShotMax, into screenshots/ in the open folder or hub; never into an example, never through
// a link that leads out of it or stands in the file's place. Written whole: to a temporary name, then renamed.
constexpr std::size_t kShotMax = std::size_t{32} << 20;  // a 4K window as PNG is well under it
json op_save_screenshot(const std::string& name, const std::string& bytes) {
  const Place p = current_place();
  if (p.kind.empty()) throw say("articula.msg.no-folder-open");
  if (bytes.size() > kShotMax) throw say("articula.msg.bad-request", {{"why", "a screenshot is at most 32 MiB"}});
  const bool named = !name.empty() && name[0] != '.' && std::all_of(name.begin(), name.end(), [](unsigned char c) {
    return std::isalnum(c) || c == '_' || c == '.' || c == '-';
  });
  const bool kind = name.ends_with(".png") ? bytes.starts_with(std::string_view("\x89PNG\r\n\x1a\n", 8))
                    : name.ends_with(".webp")
                        ? bytes.size() >= 12 && bytes.starts_with("RIFF") && bytes.compare(8, 4, "WEBP") == 0
                        : name.ends_with(".scene.toml") && bytes.find('\0') == std::string::npos;
  if (!named || !kind) throw say("articula.msg.bad-request", {{"why", "not a screenshot: " + name}});
  if (p.example)
    throw say("articula.msg.example-read-only",
              {{"name", p.example->name.empty() ? p.root.filename().string() : p.example->name}});
  const fs::path dir = p.root / "screenshots", file = dir / name;
  refuse_in_example(file);
  std::error_code ec;
  const auto through_link = [&] {
    return !at_or_inside(real_path(dir), real_path(p.root)) || fs::is_symlink(fs::symlink_status(file, ec));
  };
  if (through_link()) throw say("articula.msg.bad-request", {{"why", "screenshots/ leads out of the folder: " + name}});
  fs::create_directories(dir);
  if (through_link()) throw say("articula.msg.bad-request", {{"why", "screenshots/ leads out of the folder: " + name}});
  const fs::path tmp = file.string() + ".saving";
  fs::remove(tmp, ec);  // a link left at the temporary name goes, never written through
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    if (!(out << bytes)) throw say("articula.msg.cannot-write", {{"path", file.string()}});
  }
  fs::rename(tmp, file, ec);
  if (ec) {
    fs::remove(tmp, ec);
    throw say("articula.msg.cannot-write", {{"path", file.string()}});
  }
  return {{"path", "screenshots/" + name}};
}

// A data file in the workspace, for an import to read (a CSV's columns, a TOML's values): its first `limit` bytes.
json op_read_data(const json& in) {
  const Place p = current_place();
  const fs::path file = (p.root / in.value("file", "")).lexically_normal();
  if (p.kind.empty() || !inside(file, p.root)) throw say("articula.msg.read-in-workspace");
  static const std::set<std::string> ok{".csv", ".txt", ".toml", ".json", ".jl"};
  if (!ok.contains(file.extension().string()))
    throw say("articula.msg.bad-request", {{"why", "read_data reads .csv, .txt, .toml, .json or .jl"}});
  const std::size_t limit = std::min<std::size_t>(in.value("limit", 1u << 20), 16u << 20);
  std::ifstream f(file, std::ios::binary);
  if (!f) throw say("articula.msg.no-file", {{"path", file.string()}});
  std::string text(limit, '\0');
  f.read(text.data(), static_cast<std::streamsize>(limit));
  text.resize(static_cast<std::size_t>(f.gcount()));
  return {{"text", text}, {"bytes", fs::file_size(file)}, {"truncated", fs::file_size(file) > text.size()}};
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
  json out{{"id", in.value("id", json())}};
  const std::string op = in.value("op", "");
  // Cancel comes on its own connection while a run holds this one; it never asks omc anything.
  if (op == "cancel") {
    out["ok"] = true;
    out["result"] = op_cancel(omc);
    return wire(out);
  }
  // A client asking for getErrorString wants the messages from the previous operation, which
  // the log drain already read. Everything else starts a fresh read.
  const bool errors_read = op == "omc" && in.contains("expr") && in["expr"].is_string() &&
                           in["expr"].get<std::string>() == "getErrorString()";
  if (!errors_read) omc.clear_messages();
  bool restarted = false;
  try {
    if (errors_read) {
      out["result"] = omc.take_errors();
    } else if (op == "omc" && in.contains("expr") && in["expr"].is_string()) {
      const std::string expr = in["expr"];
      if (!allowed(expr)) {
        out["ok"] = false;
        out["error"] = words("articula.msg.not-allowed", {{"call", expr.substr(0, expr.find('('))}});
        out["msg"] = "articula.msg.not-allowed";
        return wire(out);
      }
      // an example's models take no edits (paperboat#75): omc would only change them in memory, but the page
      // offers Copy instead, and a save would be refused anyway
      static const std::set<std::string> edits = {
          "addComponent",      "deleteComponent",           "addConnection",
          "deleteConnection",  "setComponentModifierValue", "setElementModifierValue",
          "setParameterValue", "setComponentProperties",    "updateComponent",
          "updateConnection",  "addClassAnnotation"};
      if (const Place now = current_place(); now.example && edits.contains(trim(expr.substr(0, expr.find('(')))))
        throw say("articula.msg.example-read-only",
                  {{"name", now.example->name.empty() ? now.example->root.filename().string() : now.example->name}});
      out["result"] = omc.call(expr);
    } else if (op == "open") {
      out["result"] = op_open(omc, in, session);
    } else if (op == "packages") {
      out["result"] = op_packages(omc, in);
    } else if (op == "workspace") {
      out["result"] = place_json(current_place());
    } else if (op == "open_folder") {
      out["result"] = op_open_folder(omc, in);
    } else if (op == "connect") {
      out["result"] = op_connect(omc, in);
    } else if (op == "close_workspace") {
      out["result"] = work_in(omc, {});
    } else if (op == "tree") {
      out["result"] = op_tree();
    } else if (op == "recent") {
      out["result"] = op_recent();
    } else if (op == "recent_forget") {
      out["result"] = op_recent_forget(in);
    } else if (op == "settings") {
      out["result"] = op_settings();
    } else if (op == "settings_write") {
      out["result"] = op_settings_write(in);
    } else if (op == "git") {
      out["result"] = op_git(in);
    } else if (op == "config") {
      out["result"] = op_config();

    } else if (op == "about") {
      const std::string version = paperboat_version();
      out["result"] = json{{"paperboat", version.empty() ? json(nullptr) : json(version)}};
    } else if (op == "hubs") {
      out["result"] = op_hubs();
    } else if (op == "hub_files") {
      out["result"] = op_hub_files(in);
    } else if (op == "hub_new") {
      out["result"] = op_hub_new(in);
    } else if (op == "open_simplicial") {
      out["result"] = op_open_simplicial(in);
    } else if (op == "hub_open_malachite") {
      out["result"] = op_hub_open_malachite(in);
    } else if (op == "apps") {
      out["result"] = cli_list("app list");
    } else if (op == "sessions") {
      out["result"] = cli_list("session list");
    } else if (op == "app_open") {
      out["result"] = op_app_open(in);
    } else if (op == "uses") {
      out["result"] = op_uses(omc, in);
    } else if (op == "package_check") {
      out["result"] = op_package_check(in);
    } else if (op == "package_install") {
      out["result"] = op_package_install(in);
    } else if (op == "package_install_state") {
      out["result"] = op_package_install_state(in);
    } else if (op == "package_make") {
      out["result"] = op_package_make(in);
    } else if (op == "package_install_made") {
      out["result"] = op_package_install_made(in);
    } else if (op == "package_pack") {
      out["result"] = op_package_pack(in);
    } else if (op == "open_packages") {
      out["result"] = op_open_packages();
    } else if (op == "manage_runtimes") {
      out["result"] = op_manage_runtimes();
    } else if (op == "examples") {
      out["result"] = op_examples();
    } else if (op == "example_open") {
      out["result"] = op_example_open(in);
    } else if (op == "package_plan") {
      out["result"] = op_package_plan(in);
    } else if (op == "example_copy") {
      out["result"] = op_example_copy(in);
    } else if (op == "create_class") {
      out["result"] = op_create_class(in);
    } else if (op == "new_package") {
      out["result"] = op_new_package(in);
    } else if (op == "duplicate_class") {
      out["result"] = op_duplicate_class(in);
    } else if (op == "rename_class") {
      out["result"] = op_rename_class(in);
    } else if (op == "delete_class") {
      out["result"] = op_delete_class(in);
    } else if (op == "move_class") {
      out["result"] = op_move_class(in);
    } else if (op == "delete_package") {
      out["result"] = op_delete_package(in);
    } else if (op == "trash_list") {
      out["result"] = op_trash_list();
    } else if (op == "trash_restore") {
      out["result"] = op_trash_restore(in);
    } else if (op == "trash_delete") {
      out["result"] = op_trash_delete(in);
    } else if (op == "trash_empty") {
      out["result"] = op_trash_empty();
    } else if (op == "read_file") {
      out["result"] = op_read_file(omc, in);
    } else if (op == "save") {
      out["result"] = op_save(omc, in);
    } else if (op == "check_model") {
      out["result"] = op_check_model(omc, in);
    } else if (op == "instantiate_model") {
      out["result"] = op_instantiate_model(omc, in);
    } else if (op == "get_messages") {
      out["result"] = op_get_messages(omc);
    } else if (op == "parse_text") {
      out["result"] = op_parse_text(omc, in);
    } else if (op == "icon") {
      out["result"] = op_icon(omc, in);
    } else if (op == "diagram") {
      out["result"] = op_diagram(omc, in);
    } else if (op == "add_graphic") {
      out["result"] = op_add_graphic(omc, in);
    } else if (op == "set_icon") {
      out["result"] = op_set_icon(omc, in);
    } else if (op == "generate") {
      out["result"] = op_generate(omc, in, session);
    } else if (op == "export") {
      out["result"] = op_export(omc, in, session);
    } else if (op == "transfer") {
      out["result"] = op_transfer(omc, in, session);
    } else if (op == "read_data") {
      out["result"] = op_read_data(in);
    } else if (op == "build_fresh") {
      out["result"] = op_build_fresh(omc, in);
    } else if (op == "simulate") {
      out["result"] = op_simulate(omc, in, session);
    } else {
      out["ok"] = false;
      out["error"] = words(
          "articula.msg.bad-request",
          {{"why",
            "unknown op; articula/0 has omc, open, workspace, open_folder, connect, close_workspace, tree, recent, "
            "recent_forget, settings, settings_write, config, about, hubs, hub_files, hub_new, hub_open_malachite, "
            "open_simplicial, manage_runtimes, examples, example_open, example_copy, create_class, new_package, "
            "duplicate_class, delete_class, delete_package, trash_list, trash_restore, trash_delete, trash_empty, "
            "move_class, read_file, save, check_model, instantiate_model, get_messages, parse_text, icon, diagram, "
            "add_graphic, set_icon, generate, export, simulate, cancel"}});
      out["msg"] = "articula.msg.bad-request";
      return wire(out);
    }
    out["ok"] = true;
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
  // If an op already read the messages (errors() or its own drain), keep that read. The ops that only
  // read or write files never start omc for it (the Start page needs none), nor does `open` with nothing to open.
  static const std::set<std::string> disk_only = {"workspace",
                                                  "open_folder",
                                                  "connect",
                                                  "close_workspace",
                                                  "tree",
                                                  "recent",
                                                  "recent_forget",
                                                  "settings",
                                                  "settings_write",
                                                  "config",
                                                  "about",
                                                  "git",
                                                  "hubs",
                                                  "hub_files",
                                                  "hub_new",
                                                  "hub_open_malachite",
                                                  "open_simplicial",
                                                  "read_data",
                                                  "manage_runtimes",
                                                  "examples",
                                                  "example_open",
                                                  "example_copy",
                                                  "package_check",
                                                  "package_install",
                                                  "package_install_state",
                                                  "open_packages",
                                                  "package_make",
                                                  "package_install_made",
                                                  "package_pack",
                                                  "package_plan"};
  // a never-started omc has said nothing, nor has one just ended (the next call starts it)
  if (!errors_read && !restarted && !disk_only.contains(op) && !omc.version().empty()) {
    try {
      if (omc.last_messages().empty()) omc.messages();
    } catch (const OmcAnswerError&) {
      omc.restart();  // as above: a new session for the next call
    } catch (...) {
      // omc failed: the reply already says so
    }
  }
  return wire(out);
}

fs::path default_workspace() {
  if (const char* given = std::getenv("ARTICULA_WORKSPACE"); given && *given) return given;
  const char* home = std::getenv("HOME");
  if (!home || !*home) home = std::getenv("USERPROFILE");
  return fs::path(home && *home ? home : ".") / "Documents" / "paperboat" / "articula";
}

void note_launched_example(const fs::path& folder) { launched_on(folder); }

fs::path workspace_of(const fs::path& file) {
  fs::path root = fs::is_directory(file) ? file : file.parent_path();
  while (fs::exists(root / "package.mo") && root.has_parent_path() && root.parent_path() != root)
    root = root.parent_path();
  return root;
}

int serve_articula(int port, const fs::path& app, Omc::Options options, const fs::path& given) {
  if (!app.empty()) served_install = real_path(app).parent_path();
  ix::initNetSystem();
  // Nothing named: no workspace (the Start page). A folder: it, no model yet. A file: its folder or hub.
  const fs::path file = given.empty() || fs::is_directory(given) ? fs::path() : user_path(given.string());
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
  Omc omc(std::move(options));
  if (!given.empty()) note_launched_example(workspace_of(file.empty() ? user_path(given.string()) : file));
  if (!file.empty()) work_in(omc, place_of_file(file));
  else if (!given.empty()) op_open_folder(omc, {{"path", given.string()}});
  // port 0: Articula's home port 30472, else the first free one of 30500..30599 (further folders)
  if (port == 0 && !listening(30472)) port = 30472;
  for (int p = 30500; port == 0 && p <= 30599; ++p)
    if (!listening(p)) port = p;
  if (port == 0) {
    std::cerr << "no free port: 30472 and 30500..30599 are taken\n";
    return 1;
  }
  ix::HttpServer server(port, "127.0.0.1");
  // Recursive: sending to a client that has just gone away runs its Close handler on this same
  // thread, which takes the lock again. The send loop walks a copy for the same reason.
  std::recursive_mutex mutex;
  std::set<ix::WebSocket*> clients;

  omc.on_status([&](OmcState state, const std::string& version) {
    const std::string text = status(state, version, omc.mode());
    std::lock_guard lock(mutex);
    for (auto* ws : std::set<ix::WebSocket*>(clients)) ws->sendText(text);
  });
  // omc's own messages, as they are drained: the Console's live log in every client.
  omc.on_log([&](const OmcMessage& message) {
    json one{{"op", "log"}, {"level", message.level}, {"text", message.text}};
    if (!message.file.empty()) one["file"] = message.file;
    if (message.line > 0) one["line"] = message.line;
    if (message.column > 0) one["column"] = message.column;
    const std::string text = wire(one);
    std::lock_guard lock(mutex);
    for (auto* ws : std::set<ix::WebSocket*>(clients)) ws->sendText(text);
  });
  server.setOnConnectionCallback(
      [&app, port](const ix::HttpRequestPtr& request, const std::shared_ptr<ix::ConnectionState>&) {
        if (!this_computer(request->headers, port))
          return respond(403, "text/plain", "only for this computer's own page\n");
        const auto asked = request->headers.find(kServerHeader);
        auto response = asked != request->headers.end() && !asked->second.empty() && asked->second != server_id()
                            ? respond(409, "text/plain", "another server: the one this page came from stopped\n")
                            : http(app, request);
        response->headers[kServerHeader] = server_id();
        return response;
      });
  server.setOnClientMessageCallback(
      [&](std::shared_ptr<ix::ConnectionState>, ix::WebSocket& ws, const ix::WebSocketMessagePtr& msg) {
        if (msg->type == ix::WebSocketMessageType::Open && !this_computer(msg->openInfo.headers, port)) {
          ws.close(4403, "only for this computer's own page");  // never a client: what it sends is never run
        } else if (msg->type == ix::WebSocketMessageType::Open) {
          {
            std::lock_guard lock(mutex);
            clients.insert(&ws);
          }
          ws.sendText(wire({{"type", "server"}, {"id", server_id()}}));  // who it is, first (ServerHello)
          ws.sendText(status(omc.state(), omc.version(), omc.mode()));
        } else if (msg->type == ix::WebSocketMessageType::Close) {
          std::lock_guard lock(mutex);
          clients.erase(&ws);
        } else if (msg->type == ix::WebSocketMessageType::Message) {
          {
            // a refused socket: IXWebSocket has already answered its upgrade, so what it sends still arrives here
            std::lock_guard lock(mutex);
            if (!clients.contains(&ws)) return;
          }
          // Each connection has its own callback thread; omc serialises the calls.
          const Session session{[&ws](const std::string& text) { ws.sendText(text); }, file};
          if (std::string reply = handle(omc, msg->str, session); !reply.empty()) ws.sendText(reply);
        }
      });
  if (auto [ok, error] = server.listen(); !ok) {
    std::cerr << "cannot listen on port " << port << ": " << error << '\n';
    return 1;
  }
  server.start();
  // settings.json changed (any app, the Launcher, a hand edit): every page hears it as it is now
  // the server's own thread: it uses this scope's clients and lock, so it is joined before they go
  std::atomic<bool> stop_watch{false};
  std::thread watch([&] {
    fs::file_time_type seen{};
    std::uintmax_t size = 0;
    for (bool first = true; !stop_watch.load();
         first = false, std::this_thread::sleep_for(std::chrono::milliseconds(250))) {
      std::error_code ec;
      const fs::path f = paperboat_home() / "settings.json";
      const auto t = fs::last_write_time(f, ec);
      const auto z = ec ? 0 : fs::file_size(f, ec);
      if (ec || (t == seen && z == size)) continue;
      seen = t, size = z;
      if (first) continue;
      const std::string text = wire({{"op", "settings"}, {"settings", op_settings()}});
      std::lock_guard lock(mutex);
      for (auto* ws : std::set<ix::WebSocket*>(clients)) ws->sendText(text);
    }
  });
  // a Modelica library installed or removed anywhere (paperboat#258): every page hears it, loads it and refreshes its
  // Library; gone before the server stops, so nothing is sent after
  std::optional<PackageWatch> packages;
  packages.emplace([&](const json& change) {
    json m = change;
    m["op"] = "packages";
    const std::string text = wire(m);
    std::lock_guard lock(mutex);
    for (auto* ws : std::set<ix::WebSocket*>(clients)) ws->sendText(text);
  });
  std::cout << "Articula server (articula/0) on ws://localhost:" << port
            << (app.empty() ? std::string() : "  app: http://localhost:" + std::to_string(port) + "/") << '\n'
            << "opens "
            << (file.empty() ? given.empty() ? std::string("the Start page") : given.string() : file.string())
            << std::endl;
  // Start omc now so the first status a client sees is real.
  try {
    omc.call("getVersion()");
  } catch (const std::exception& e) {
    std::cerr << "omc: " << e.what() << '\n';
  }
  // Wait for a stop signal (or forever), polling so the handler's flag is seen.
  while (!stop_requested.load(std::memory_order_relaxed)) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  stop_watch = true;
  watch.join();
  packages.reset();
  omc.shutdown();
  server.stop();
  return 0;
}

}  // namespace articula
