#include "articula/omc.hpp"
#include "articula/allow.hpp"
#include "articula/guard.hpp"
#include "articula/said.hpp"
#include "articula/screen.hpp"
#include "articula/splice.hpp"
#include "articula/posix.hpp"
#include "articula/write.hpp"
#include "rig.hpp"
#include "shared.hpp"
#include "text.hpp"

#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <map>
#include <fstream>
#include <future>
#include <iostream>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <thread>
#include <utility>

#include <nlohmann/json.hpp>

namespace articula {

std::filesystem::path paperboat_runtime_dir() {
  const char* run = std::getenv("PAPERBOAT_RUNTIME_DIR");
  if (run && *run) return run;
  const char* xdg = std::getenv("XDG_RUNTIME_DIR");
  if (xdg && *xdg) return std::filesystem::path(xdg) / "paperboat";
  return std::filesystem::temp_directory_path() / ("paperboat-" + std::to_string(getuid()));
}

namespace {

namespace fs = std::filesystem;
using json = nlohmann::json;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

std::string env(const char* name) {
  const char* v = std::getenv(name);
  return v ? v : "";
}

// paperboatd's socket (paperboat/docs/control.md).
fs::path control_socket() { return paperboat_runtime_dir() / "control.sock"; }

// paperboatd: $PAPERBOATD, else beside `paperboat` on PATH.
std::string daemon_path() {
  if (!env("PAPERBOATD").empty()) return env("PAPERBOATD");
  const std::string path = env("PATH");
  for (std::size_t at = 0; at <= path.size();) {
    const std::size_t end = std::min(path.find(':', at), path.size());
    const fs::path p = fs::path(path.substr(at, end - at)) / "paperboatd";
    if (access(p.c_str(), X_OK) == 0) return p.string();
    at = end + 1;
  }
  return "";
}

int connect_unix(const fs::path& path) {
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  std::string p = path.string();
  int dir = -1;
#ifdef __linux__
  // A lease's socket under a long home passes sun_path's 108 bytes: reach it through its folder's fd.
  if (p.size() >= sizeof addr.sun_path && (dir = ::open(path.parent_path().c_str(), O_PATH | O_CLOEXEC)) >= 0)
    p = "/proc/self/fd/" + std::to_string(dir) + "/" + path.filename().string();
#endif
  if (p.size() >= sizeof addr.sun_path) throw OmcError("socket path too long: " + path.string());
  std::memcpy(addr.sun_path, p.c_str(), p.size() + 1);
  const int fd = posix::unix_socket();
  const bool ok = fd >= 0 && ::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0;
  if (dir >= 0) ::close(dir);
  if (ok) return fd;
  if (fd >= 0) ::close(fd);
  return -1;
}

// A connection to paperboatd, started as the CLI starts it when it isn't running. `waiting` is asked between two tries:
// what it throws ends the wait.
int daemon_connection(const std::function<void()>& waiting = {}) {
  const fs::path sock = control_socket();
  if (const int fd = connect_unix(sock); fd >= 0) return fd;
  if (waiting) waiting();
  const std::string d = daemon_path();
  if (d.empty())
    throw OmcError("paperboatd not found: install Paperboat (the paperboat-cli package) or set PAPERBOATD");
  fs::create_directories(sock.parent_path());
  posix::spawn_daemon(fs::absolute(d).string(), {"--socket", fs::absolute(sock).string()},
                      (sock.parent_path() / "paperboatd.log").string());
  for (int i = 0; i < 200; ++i) {  // up to 20 s: a first start probes podman and docker
    if (waiting) waiting();
    std::this_thread::sleep_for(100ms);
    if (waiting) waiting();
    if (const int fd = connect_unix(sock); fd >= 0) return fd;
  }
  throw OmcError("paperboatd did not start; see " + (sock.parent_path() / "paperboatd.log").string());
}

bool write_all(int fd, std::string_view data) {
  while (!data.empty()) {
    const ssize_t n = ::send(fd, data.data(), data.size(), MSG_NOSIGNAL);
    if (n <= 0) return false;
    data.remove_prefix(static_cast<std::size_t>(n));
  }
  return true;
}

// Reads exactly n bytes by `deadline`; false on timeout or a closed socket.
bool read_all(int fd, char* out, std::size_t n, Clock::time_point deadline) {
  while (n > 0) {
    const auto left = std::chrono::ceil<std::chrono::milliseconds>(deadline - Clock::now()).count();
    if (left <= 0) return false;
    pollfd p{fd, POLLIN, 0};
    if (::poll(&p, 1, static_cast<int>(std::min<long long>(left, 1'000'000))) <= 0) continue;
    const ssize_t r = ::recv(fd, out, n, 0);
    if (r <= 0) return false;
    out += r;
    n -= static_cast<std::size_t>(r);
  }
  return true;
}

// Every occurrence of `from` in `s` becomes `to`.
std::string replace_all(std::string s, const std::string& from, const std::string& to) {
  if (from.empty() || from == to) return s;
  for (std::size_t at = s.find(from); at != std::string::npos; at = s.find(from, at + to.size()))
    s.replace(at, from.size(), to);
  return s;
}

}  // namespace

void start_paperboatd() { ::close(daemon_connection()); }
void start_paperboatd_until(const std::function<void()>& waiting) { ::close(daemon_connection(waiting)); }

// ── Modelica libraries are yours, in every workspace (the owner, 2026-12-06): paperboat's packages, its user scope ──

std::pair<int, std::string> paperboat_package(const std::vector<std::string>& args) {
  const std::string bin = env("PAPERBOAT_BIN").empty() ? "paperboat" : env("PAPERBOAT_BIN");
  if (bin.find_first_of("'\"") != std::string::npos) throw OmcError("PAPERBOAT_BIN can't hold a quote");
  std::string words;
  for (const auto& a : args) {
    if (a.empty() || !std::ranges::all_of(a, [](char c) {
          return std::isalnum(static_cast<unsigned char>(c)) || std::string("_.+@-").find(c) != std::string::npos;
        }))
      throw OmcError("not a library's name or version: " + a);
    words += " " + a;
  }
  std::string out;
#ifdef _WIN32
  const std::string cmd = "\"\"" + bin + "\" package" + words + " 2>&1\"";
  FILE* p = _popen(cmd.c_str(), "r");
#else
  const std::string cmd = "'" + bin + "' package" + words + " 2>&1";
  FILE* p = popen(cmd.c_str(), "r");
#endif
  if (!p) return {127, "cannot run " + bin};
  char chunk[4096];
  for (std::size_t n; (n = std::fread(chunk, 1, sizeof chunk, p)) > 0;) out.append(chunk, n);
#ifdef _WIN32
  const int code = _pclose(p);
#else
  const int st = pclose(p);
  const int code = WIFEXITED(st) ? WEXITSTATUS(st) : -1;
#endif
  return {code, out};
}

std::vector<std::pair<std::string, std::string>> user_libraries() {
  const auto [code, out] = paperboat_package({"list", "omc", "--json"});
  // its JSON is the last line (what the CLI said before it, on stderr, comes first)
  const auto at = out.rfind("\n{");
  const json j = json::parse(at == std::string::npos ? out : out.substr(at + 1), nullptr, false);
  if (code != 0 || j.is_discarded() || !j.contains("packages"))
    throw OmcError("paperboat package list omc failed" +
                   (out.empty() ? std::string() : ": " + out.substr(out.size() > 600 ? out.size() - 600 : 0)));
  std::vector<std::pair<std::string, std::string>> libs;
  for (const auto& p : j["packages"]) libs.emplace_back(p.value("name", ""), p.value("version", ""));
  return libs;
}

namespace {

// Articula's folder in Paperboat's home, as the server keeps recent.json ($PAPERBOAT_HOME, else
// XDG_DATA_HOME/paperboat or ~/.local/share/paperboat)
fs::path articula_home() {
  const fs::path home = !env("PAPERBOAT_HOME").empty()  ? fs::path(env("PAPERBOAT_HOME"))
                        : !env("XDG_DATA_HOME").empty() ? fs::path(env("XDG_DATA_HOME")) / "paperboat"
                                                        : fs::path(env("HOME")) / ".local" / "share" / "paperboat";
  return home / "articula";
}

fs::path msl_answered() { return articula_home() / "msl-offer.txt"; }

// paperboat's JSON after what it said on stderr (2>&1): from the last line that opens an object or a list
json last_json(const std::string& out) {
  for (const char* open : {"\n{", "\n["}) {
    const auto at = out.rfind(open);
    if (const json j = json::parse(at == std::string::npos ? out : out.substr(at + 1), nullptr, false);
        !j.is_discarded())
      return j;
  }
  return json::parse(out, nullptr, false);
}

}  // namespace

bool msl_declined() {
  std::error_code ec;
  return fs::exists(msl_answered(), ec);
}

MslOffer msl_offer() {
  constexpr const char* kPackage = "modelica-standard-library";
  if (msl_declined()) return {};
  // installed already: nothing to ask
  if (const json have = last_json(paperboat_package({"list", "--json"}).second); have.is_array())
    for (const auto& p : have)
      if (p.is_object() && p.value("name", "") == kPackage) return {};
  // what its install would do: --replace, so a Modelica of yours in its way is planned as replaced, not refused
  const auto [code, out] = paperboat_package({"install", kPackage, "--replace", "--dry-run", "--json"});
  const json plan = last_json(out);
  if (code != 0 || !plan.is_object() || !plan.value("ok", false) || !plan.contains("addons") ||
      !plan.contains("package"))
    return {};
  const json& addons = plan["addons"];
  const json& manifest = plan["package"];
  MslOffer o{.offer = "install",
             .package = manifest.value("name", kPackage),
             .version = manifest.value("version", ""),
             .adds = {},
             .yours = {}};
  for (std::size_t i = 0; i < addons.size(); ++i) {
    const json& a = addons[i];
    const std::string kind = a.value("kind", ""), name = a.value("name", ""), state = a.value("state", "");
    if (kind == "example" ||
        (state != "install" && state != "adopt" && state != "share" && state != "pending" && state != "replace"))
      continue;
    std::string version;
    if (const auto m = manifest.find("addons");
        m != manifest.end() && m->is_array() && i < m->size() && (*m)[i].contains("source"))
      version = (*m)[i]["source"].value("version", "");
    const std::string label =
        a.contains("handler") && a["handler"].is_object() ? a["handler"].value("label", kind) : kind;
    o.adds.emplace_back(label.empty() ? kind : label, version.empty() ? name : name + " " + version);
    if (state == "replace") {
      o.offer = "replace";
      try {
        for (const auto& [lib, v] : user_libraries())
          if (lib == name) o.yours = v;
      } catch (const OmcError&) {}
    }
  }
  return o;
}

void msl_decline(const std::string& answer) {
  if (answer != "not-now" && answer != "keep-mine")
    throw OmcError("not an answer to the Modelica Standard Library's offer: " + answer);
  std::error_code ec;
  fs::create_directories(articula_home(), ec);
  std::ofstream(msl_answered()) << answer << "\n";
  if (!msl_declined()) throw OmcError("cannot write " + msl_answered().string());
}

// `getErrorString()` as separate messages. omc writes one per line, a source span in brackets
// when it has one: `[/tmp/M.mo:18:5-18:10:writable] Error: …`. A line that goes on a message's open quote goes on
// that message: the lexer quotes the text it stopped at, newlines and all (an unterminated string).
bool lookup_noise(const OmcMessage& message) {
  return message.file.empty() && message.text.starts_with("Class ") &&
         message.text.ends_with(" not found in scope <TOP>.");
}

bool index_lookup(const OmcMessage& message) {
  return message.file.empty() &&
         (message.text.starts_with("Failed to download package index ") ||
          (message.text.starts_with("Curl error for URL ") && message.text.find("/index.json: ") != std::string::npos));
}

std::vector<OmcMessage> parse_messages(std::string_view raw) {
  std::vector<OmcMessage> out;
  std::size_t at = 0;
  while (at < raw.size()) {
    const std::size_t end = raw.find('\n', at);
    std::string line = trim(std::string(raw.substr(at, end == std::string_view::npos ? raw.size() - at : end - at)));
    at = end == std::string_view::npos ? raw.size() : end + 1;
    if (line.empty()) continue;
    const auto headed = [&] {
      for (const char* p : {"Error:", "Warning:", "Notification:", "Info:"})
        if (line.rfind(p, 0) == 0) return true;
      return false;
    };
    const auto open_quote = [&] {
      return !out.empty() && std::count(out.back().text.begin(), out.back().text.end(), '\'') % 2 == 1;
    };
    if (line.front() != '[' && !headed() && open_quote()) {
      out.back().text += "\n" + line;
      continue;
    }
    OmcMessage message;
    std::string text = line;
    if (line.front() == '[') {
      if (const std::size_t close = line.find(']'); close != std::string::npos) {
        const std::string inside = line.substr(1, close - 1);
        // A Windows path starts with its drive, `C:/Users/…/M.mo:18:5-…`: the file ends at the
        // first colon after it.
        const bool drive = inside.size() > 2 && std::isalpha(static_cast<unsigned char>(inside[0])) &&
                           inside[1] == ':' && (inside[2] == '/' || inside[2] == '\\');
        if (const std::size_t colon = inside.find(':', drive ? 2 : 0); colon != std::string::npos) {
          message.file = inside.substr(0, colon);
          std::size_t p = colon + 1;
          const auto number = [&](int& value) {
            const std::size_t start = p;
            while (p < inside.size() && std::isdigit(static_cast<unsigned char>(inside[p]))) ++p;
            if (p == start) return false;
            value = std::stoi(inside.substr(start, p - start));
            return true;
          };
          if (number(message.line) && p < inside.size() && inside[p] == ':') {
            ++p;
            number(message.column);
          }
        }
        text = trim(line.substr(close + 1));
      }
    }
    for (const auto& [prefix, level] : {std::pair{"Error:", "error"}, std::pair{"Warning:", "warning"},
                                        std::pair{"Notification:", "info"}, std::pair{"Info:", "info"}}) {
      if (text.rfind(prefix, 0) == 0) {
        message.level = level;
        text = trim(text.substr(std::string_view(prefix).size()));
        break;
      }
    }
    if (message.level.empty()) message.level = "info";
    if (text.empty()) continue;
    message.text = std::move(text);
    out.push_back(std::move(message));
  }
  return out;
}

std::string_view name(OmcState state) {
  switch (state) {
    case OmcState::Ready: return "ready";
    case OmcState::Checking: return "checking";
    case OmcState::Failed: return "failed";
  }
  return "failed";
}

// Whose calls this thread makes (Omc::Work), and whether they are made after a Stop too (Omc::Undo, Omc::Rest).
thread_local std::stop_token its_work;
thread_local bool regardless = false;

struct Omc::Impl {
  Options options;
  std::recursive_timed_mutex mutex;  // the queue: one request in flight, held from its check (judge) to its answer
  // the paperboatd connection (the lease lives as long as it stays open) and <ipc>/runtime.sock, paperboat-runtime/0;
  // atomic, as a stop cuts them from its own thread while a start waits on them
  std::atomic<int> control = -1;
  std::atomic<int> runtime = -1;
  std::atomic<int> next_id = 1;  // the queue's requests, and Cancel's runtime.cancel from another thread
  json lease;
  // read by any thread (a window that opens, an export, a library's install): written under state_mutex
  using Paths = std::vector<std::pair<std::string, std::string>>;
  Paths paths;  // host folder → the path omc sees (the lease's mounts); empty natively, where they are the same
  fs::path workdir;
  std::string version;
  std::string backend;
  OmcState state = OmcState::Ready;
  int restarts = 0;  // in a row
  bool started_once = false;
  std::atomic<bool> shutting_down{false};  // a stop was asked for; never start again
  std::atomic<bool> starting{false};       // start() is at work, holding the queue for as long as paperboatd takes
  std::atomic<bool> cancelled{false};      // Cancel ended the call in flight: fail it, don't retry it
  // runtime.cancel (paperboat#1): the lease a running session in a container holds ("" natively or while none runs).
  // Cancel asks it on the lease's connection, from its own thread: set once the session runs, cleared before the
  // connection closes.
  std::mutex cancel_mutex;
  std::string cancel_lease;
  // runtime.cancel's limit: a paperboatd that doesn't answer holds Cancel (and, through cancel_mutex, the session's
  // stop) this long at most. After one that didn't answer, it isn't asked again on that connection: what it says
  // late can't be read as the answer to anything else.
  static constexpr std::chrono::milliseconds kCancelWithin{5000};
  bool cancel_unsure = false;
  std::vector<std::string> replay;  // loadModel / loadFile calls that succeeded
  // The Modelica files omc read. What it holds of one is what the file says while the file still holds what was read.
  struct Read {
    std::string digest;    // what the file held then
    bool unsaved = false;  // omc holds changes of it that nobody saved: it isn't read over them
    Edits edits = {};      // and which, of which text
  };
  std::map<fs::path, Read> read_as;
  // A shared hub whose guests may run code: what the live text wrote since the server started, by file, from what each
  // write found to what it left (digests), and the folder's code as the last state they may go on from held it.
  struct Live {
    bool theirs = false;      // somebody who may only edit has written into the code (wrote_without_run)
    bool unasked = false;     // and did since it was last a state the next writes go on from (follow)
    std::streamoff read = 0;  // of the writes it was told of
    std::map<fs::path, std::multimap<std::string, std::string>> wrote;
    std::optional<std::pair<allow::Contents, std::vector<std::string>>> from;  // the files, and the unsaved texts
  } live;
  // Each of the next two by whether what reads this computer's files counts too (strictly()).
  std::array<std::optional<bool>, 2>
      acts;  // what judge() found of the code omc holds; unset once that may have changed
  std::optional<std::set<std::string>> classes;               // the top-level classes omc holds; unset with `acts`
  std::array<std::optional<std::set<std::string>>, 2> names;  // the libraries' names it holds code against
  std::future<void> ahead;                                    // the libraries' names being read
  void forget_acts() { acts = {}, classes.reset(); }
  // Whether what reads this computer's files counts too, as what runs: for whoever may not run code, and for everybody
  // once somebody who may not has written into the folder's code.
  bool strictly() const { return guests_may_not_run() || live.theirs; }
  // `names`, read from `libraries` when unset
  const std::set<std::string>& acting(const std::vector<fs::path>& libraries) {
    auto& kept = names[strictly()];
    if (!kept) kept = screen::acting_names(libraries, strictly());
    return *kept;
  }
  // Takes what the live text says it wrote since this was last read; whether there was anything.
  bool read_live() {
    const std::string told = live_writes_path();
    if (told.empty()) return false;
    std::ifstream in(told, std::ios::binary);
    in.seekg(live.read);
    bool any = false;
    // a line still being written waits for its end
    for (std::string line; std::getline(in, line) && !in.eof();) {
      live.read = in.tellg();
      const json said = json::parse(line, nullptr, false);
      if (!said.is_object()) continue;
      const fs::path file = (options.project / fs::path(said.value("file", ""))).lexically_normal();
      // a write with what somebody typed who may only edit: none before it leads on from what it left
      if (said.value("run", true)) live.wrote[file].emplace(said.value("from", ""), said.value("to", ""));
      else live.wrote.erase(file), wrote_theirs();
      any = true;
    }
    return any;
  }

  // Somebody who may only edit wrote into the code: nothing they could go on from leads to it.
  void wrote_theirs() {
    live.theirs = live.unasked = true;
    live.from.reset();
  }

  // Whether `now` is `was` but for what the live text alone wrote over it.
  bool written_live(const allow::Contents& was, const allow::Contents& now) const {
    return std::ranges::equal(was, now, [&](const auto& before, const auto& after) {
      if (before.first != after.first) return false;
      if (before.second == after.second) return true;
      const auto writes = live.wrote.find(before.first.lexically_normal());
      if (writes == live.wrote.end()) return false;
      std::set<std::string> reached = {before.second};
      std::vector<std::string> next = {before.second};
      while (!next.empty() && !reached.contains(after.second)) {
        const std::string from = std::move(next.back());
        next.pop_back();
        const auto [first, last] = writes->second.equal_range(from);
        for (auto one = first; one != last; ++one)
          if (reached.insert(one->second).second) next.push_back(one->second);
      }
      return reached.contains(after.second);
    });
  }

  // `now`, the folder's code, in a share whose guests may run code: whether it may be evaluated, having been allowed or
  // written by their live text alone over a state they could go on from. One that may, or in which nothing would act, is
  // what the next writes go on from.
  bool follow(const FolderCode& code, const allow::Contents& now, const std::set<std::string>& acting) {
    const std::string key = allow::key(options.project, now, code.unsaved);
    bool may = allow::allowed(key);
    if (!may && live.from && live.from->second == code.unsaved && written_live(live.from->first, now)) {
      allow::allow(key, options.project, now);
      may = true;
    }
    if (may || !files_would_act(options.project, code, acting, strictly())) {
      live.from = {now, code.unsaved};
      live.unasked = false;
    }
    return may;
  }

  int sessions = 0;  // omc sessions started
  StatusFn status_fn;
  LogFn log_fn;
  std::function<void()> daemon_fn;
  mutable std::mutex state_mutex;
  std::string last_raw;  // getErrorString() as the last drain saw it
  std::vector<OmcMessage> last_msgs;
  std::set<std::string> last_classes;
  std::string failure;  // why omc failed, in paperboatd's words (#268); "" unless failed

  void set_state(OmcState s, std::string why = "") {
    {
      std::lock_guard lock(state_mutex);
      if (s != OmcState::Failed) why.clear();
      if (state == s && failure == why) return;
      state = s;
      failure = std::move(why);
    }
    if (status_fn) status_fn(s, version);
  }

  // One paperboat-control/0 request on the lease's connection (or another).
  // `within`: the whole answer's limit (runtime.cancel's); none: 30 min between two bytes (acquire may pull the image).
  // A reply is taken by its id alone: one that comes after its call gave up is skipped by the next.
  json control_call(const std::string& op, const json& args) { return control_call(control, op, args); }
  json control_call(int fd, const std::string& op, const json& args,
                    std::optional<std::chrono::milliseconds> within = std::nullopt) {
    const int id = next_id++;
    const auto until = within ? Clock::now() + *within : Clock::time_point{};
    if (!write_all(fd, json{{"id", id}, {"op", op}, {"args", args}}.dump() + "\n"))
      throw OmcError("paperboatd went away");
    std::string line;
    for (char c;;) {
      if (!read_all(fd, &c, 1, within ? until : Clock::now() + 30min))
        throw OmcError(within ? "paperboatd didn't answer " + op + " in time" : "paperboatd went away");
      if (c != '\n') {
        line += c;
        continue;
      }
      const json m = json::parse(line, nullptr, false);
      line.clear();
      if (!m.is_object() || m.value("id", -1) != id) continue;  // an event
      if (!m.value("ok", false)) throw OmcError("paperboatd: " + m.value("error", std::string("refused ") + op));
      return m["result"];
    }
  }

  // A connection to paperboatd, what listens to its events subscribed first (Omc::on_daemon).
  int open_control() {
    const int fd = daemon_connection([this] { not_stopped(); });
    if (daemon_fn) daemon_fn();
    return fd;
  }

  void not_stopped() const {
    if (shutting_down) throw OmcError("omc is shutting down");
  }

  // A stop may come at any point: it cuts the connections made by then (Omc::shutdown), and what is made after sees it.
  void start() {
    starting = true;
    const struct Done {
      std::atomic<bool>& starting;
      ~Done() { starting = false; }
    } done{starting};
    not_stopped();
    control = open_control();
    not_stopped();
    json args = {{"runtime", options.runtime}, {"mode", "session"}, {"owner", "articula:" + options.project.string()}};
    if (!options.project.empty()) {
      args["project"] = fs::absolute(options.project).string(),
      args["policy"] = {{"writable_project", options.writable_project}};
      // an example (paperboat#91): paperboatd keeps it read-only on every backend (`:ro`, Landlock natively)
      if (!options.writable_project) args["readonly"] = true;
    }
    lease = control_call("acquire", args);
    Paths mounts;
    if (lease.value("backend", "") != "native") {  // the manifest's default mounts (paperboat/docs/control.md)
      if (!options.project.empty()) mounts.emplace_back(fs::absolute(options.project).string(), "/work/project");
      mounts.emplace_back(lease.value("work", ""), "/work/out");
      mounts.emplace_back(lease.value("deps", ""), "/work/deps");
      // the user volume: your libraries, in every workspace (the owner, 2026-12-06); a paperboatd before it said none
      if (!lease.value("user", "").empty()) mounts.emplace_back(lease.value("user", ""), "/work/user");
    }
    {
      std::lock_guard lock(state_mutex);
      backend = lease.value("backend", "");
      workdir = lease.value("work", "");
      paths = std::move(mounts);
    }
    const fs::path sock = fs::path(lease.value("ipc", "")) / "runtime.sock";
    for (const auto until = Clock::now() + 5min;
         (runtime = connect_unix(sock)) < 0;) {  // the image may still be pulling
      if (Clock::now() > until) throw OmcError("omc did not start (" + sock.string() + ")");
      if (const std::string why = ended(); !why.empty()) throw OmcError(why);
      not_stopped();
      std::this_thread::sleep_for(100ms);
    }
    not_stopped();
    json hello;
    if (!read_frame(hello, Clock::now() + 2min) || hello.value("type", "") != "hello")
      throw OmcError("omc said no hello");
    {
      std::lock_guard lock(state_mutex);
      version = hello["runtime"].value("version", "");
    }
    started_once = true;
    exchange("cd(" + quote(workdir.string()) + ")",
             options.timeout);  // builds and results land in the lease's work folder
    const BoardLibrary installed = installed_boards();
    if (!known) known = installed;
    load_boards(installed);
    std::lock_guard lock(cancel_mutex);
    cancel_lease = backend != "native" ? lease.value("id", "") : "";
    cancel_unsure = false;
  }

  // The installed boards as they were last seen: at the first session's start, or by renew_boards
  std::optional<BoardLibrary> known;

  // The boards of the installed toolkits as a Modelica library (rig.cpp), read as the session starts, so that a model
  // that names one loads, and again when a toolkit changes. It goes into the session's own folder, on omc's Modelica
  // path: it is a library like the others there, read-only and not the folder's code.
  void load_boards(const BoardLibrary& now) {
    if (now.files.empty()) return;
    const fs::path path = workdir / "modelica", library = path / "PaperboatHardware";
    std::error_code ec;
    fs::remove_all(library, ec);
    fs::create_directories(library, ec);
    for (const auto& [name, text] : now.files) std::ofstream(library / name, std::ios::binary) << text;
    const auto said = exchange("getModelicaPath()", options.timeout);
    if (!said) return;
    char separator = ':';
#ifdef _WIN32
    if (backend == "native") separator = ';';
#endif
    const std::string there = parse_value(*said).atom;
    if (there.find(path.string()) == std::string::npos)
      exchange("setModelicaPath(" + quote(there + separator + path.string()) + ")", options.timeout);
    // the standard library first, the newest as the window reads it: the boards' own uses() names the oldest they take
    if (exchange("loadModel(Modelica)", options.timeout) == "true")
      exchange("loadModel(PaperboatHardware)", options.timeout);
    exchange("getErrorString()", options.timeout);  // what omc said of it is nobody's to read
  }

  bool renew_boards() {
    const BoardLibrary now = installed_boards();
    if (now == known.value_or(BoardLibrary{})) return false;
    known = now;
    if (runtime >= 0) {  // else the next session reads them as it starts
      exchange("deleteClass(PaperboatHardware)", options.timeout);
      load_boards(now);
      forget_acts();
      names = {};
    }
    return true;
  }

  // Why the lease's runtime ended before it served its socket (paperboatd's error and the runtime's last
  // line); empty while it runs.
  std::string ended() {
    const std::string id = lease.value("id", "");
    for (const auto& l : control_call("ps", json::object())) {
      if (l.value("id", "") != id) continue;
      if (l.value("state", "") != "exited" && l.value("state", "") != "failed") return "";
      const std::string log = trim(control_call("logs", {{"lease", id}}).value("text", ""));
      const std::string tail = trim(log.substr(log.find_last_of('\n') + 1));  // npos + 1: all of it
      const std::string error = l.value("error", "");
      return (error.empty() ? "omc ended at start" : error) + (tail.empty() ? "" : ": " + tail);
    }
    return "";
  }

  bool read_frame(json& out, Clock::time_point deadline) {
    char len[4];
    if (!read_all(runtime, len, 4, deadline)) return false;
    const auto byte = [&len](int i) { return static_cast<std::uint32_t>(static_cast<unsigned char>(len[i])); };
    const std::uint32_t n = byte(0) | byte(1) << 8 | byte(2) << 16 | byte(3) << 24;
    std::string body(n, '\0');
    if (!read_all(runtime, body.data(), n, deadline)) return false;
    out = json::parse(body, nullptr, false);
    return true;
  }

  // Ends connections from another thread than the session's own. Under stop()'s lock: a number it lets go could be
  // another window's connection by then.
  void cut(std::initializer_list<const std::atomic<int>*> connections) {
    std::lock_guard lock(cancel_mutex);
    for (const std::atomic<int>* connection : connections)
      if (const int fd = *connection; fd >= 0) ::shutdown(fd, SHUT_RDWR);
  }

  // The lease goes with its connection: closing it releases omc, wherever it runs.
  void stop() {
    std::lock_guard lock(cancel_mutex);
    cancel_lease.clear();
    if (runtime >= 0) ::close(runtime);
    if (control >= 0) ::close(control);
    runtime = control = -1;
  }

  // a copy: a long text is gone through without the lock
  Paths paths_now() const {
    std::lock_guard lock(state_mutex);
    return paths;
  }
  std::string to_omc(std::string s) const {
    for (const auto& [host, inside] : paths_now()) s = replace_all(std::move(s), host, inside);
    return s;
  }
  std::string from_omc(std::string s) const {
    for (const auto& [host, inside] : paths_now()) s = replace_all(std::move(s), inside, host);
    return s;
  }

  // Why the last exchange had no answer: omc never had the question, its time was over, or omc went away over it.
  enum class Unanswered { unasked, late, gone } unanswered = Unanswered::unasked;

  // One round trip; nullopt on timeout or a dead omc (`unanswered`). Paths go in as omc sees them and come back as
  // the host has them.
  std::optional<std::string> exchange(std::string_view expr, std::chrono::milliseconds timeout) {
    const int id = next_id++;
    const std::string body = json{{"id", id}, {"op", "eval"}, {"args", {{"code", to_omc(std::string(expr))}}}}.dump();
    const std::uint32_t n = static_cast<std::uint32_t>(body.size());
    const char len[4] = {static_cast<char>(n), static_cast<char>(n >> 8), static_cast<char>(n >> 16),
                         static_cast<char>(n >> 24)};
    unanswered = Unanswered::unasked;
    if (!write_all(runtime, std::string_view(len, 4)) || !write_all(runtime, body)) return std::nullopt;
    for (const auto deadline = timeout == kToItsEnd ? Clock::time_point::max() : Clock::now() + timeout;;) {
      json m;
      if (!read_frame(m, deadline)) {
        unanswered = Clock::now() < deadline ? Unanswered::gone : Unanswered::late;
        return std::nullopt;
      }
      if (!m.is_object() || m.value("id", -1) != id || m.contains("type")) continue;  // a notification
      if (!m.value("ok", false)) {
        const json& e = m["error"];
        throw OmcError(e.is_object() ? e.value("message", std::string("omc failed")) : std::string("omc failed"));
      }
      std::string out = m["result"]["data"].value("text/plain", "");
      while (!out.empty() && (out.back() == '\n' || out.back() == '\r')) out.pop_back();
      return from_omc(std::move(out));
    }
  }

  // exchange, noting what a loadFile reads: taken before omc reads it, so that a change meanwhile shows
  std::optional<std::string> load(std::string_view expr, std::chrono::milliseconds timeout) {
    std::map<fs::path, Read> seen;
    if (expr.starts_with("loadFile("))
      for (auto& [file, held] : allow::read_by(first_string(expr)))
        keep_text(file, seen.emplace(file.lexically_normal(), Read{std::move(held)}).first->second);
    auto out = exchange(expr, timeout);
    if (out == "true")
      for (auto& [file, read] : seen) read_as.insert_or_assign(file, std::move(read));
    return out;
  }

  // The text `file` holds, which is what omc reads, of a file of the project: a library's isn't edited.
  void keep_text(const fs::path& file, Read& read) const {
    const fs::path within = file.lexically_relative(options.project);
    if (within.empty() || *within.begin() == "..") return;
    try {
      std::string text = read_whole(file);
      read.digest = allow::sha256(text);
      read.edits.text = std::move(text);
    } catch (const Said&) {  // gone or unreadable: the digest it had says so
    }
  }

  // omc's answer to `expr`, asked with the session up and past every check: a session that gives none is an error.
  std::string answer(std::string_view expr, std::chrono::milliseconds timeout) {
    if (auto out = exchange(expr, timeout)) return *out;
    throw OmcError("omc did not answer");
  }

  // The record of `file`, however it is written; null when omc read none.
  Read* record(const fs::path& file) {
    std::error_code ec;
    const fs::path sought = fs::weakly_canonical(file, ec);
    for (auto& [one, read] : read_as)
      if (fs::weakly_canonical(one, ec) == sought) return &read;
    return nullptr;
  }

  // After a call that changed a class: omc holds what its file doesn't, until that is saved or read again.
  void edited(std::string_view expr, std::chrono::milliseconds timeout) {
    const std::string cls = edited_class(expr);
    if (cls.empty() || read_as.empty()) return;
    const std::string source = parse_value(answer("getSourceFile(" + cls + ")", timeout)).atom;
    if (Read* read = source.empty() ? nullptr : record(source)) read->unsaved = true;
  }

  // Whether `file` still holds what omc read of it.
  static bool current(const fs::path& file, const Read& read) {
    std::error_code ec;
    return fs::exists(file, ec) && allow::digest(file) == read.digest;
  }

  // Whether reading `file` again, or letting it go, would drop what nobody saved: a package.mo stands for its folder.
  bool holds_unsaved(const fs::path& file) const {
    const bool package = file.filename() == "package.mo";
    return std::ranges::any_of(read_as, [&](const auto& one) {
      if (!one.second.unsaved) return false;
      if (!package) return one.first == file;
      const fs::path within = one.first.lexically_relative(file.parent_path());
      return !within.empty() && *within.begin() != "..";
    });
  }

  // A file omc holds something else of than it says, one with unsaved changes before any other; none where what omc
  // holds is what the files say.
  struct Stale {
    fs::path file;
    bool unsaved;
  };
  std::optional<Stale> stale() const {
    std::optional<Stale> out;
    for (const auto& [file, read] : read_as) {
      if (current(file, read)) continue;
      if (holds_unsaved(file)) return Stale{file, true};
      if (!out) out = Stale{file, false};
    }
    return out;
  }

  using Libraries = std::function<std::vector<fs::path>()>;

  // The files read that are gone: their classes go from omc too, so that they count no longer. What it holds unsaved
  // stays, and the packages around it. The installed libraries aren't looked through: none of it is in them.
  void forget_gone(const Libraries& libraries, std::chrono::milliseconds timeout) {
    std::set<fs::path> gone;
    for (const auto& [file, read] : read_as)
      if (std::error_code ec; !fs::exists(file, ec) && !holds_unsaved(file))
        gone.insert(fs::weakly_canonical(file, ec));
    if (gone.empty()) return;
    const std::vector<fs::path> installed = libraries();
    const auto in_library = [&](const fs::path& file) {
      return std::ranges::any_of(installed, [&](const fs::path& dir) {
        const fs::path within = dir.empty() ? fs::path() : file.lexically_relative(dir);
        return !within.empty() && *within.begin() != "..";
      });
    };
    // a file's classes are at the top, or in a package that is a folder
    std::vector<std::string> left;
    const auto list = [&](const std::string& expr) {
      for (const OmValue& cls : parse_value(answer(expr, timeout)).items) left.push_back(cls.atom);
    };
    list("getClassNames()");
    while (!left.empty()) {
      const std::string cls = std::move(left.back());
      left.pop_back();
      const fs::path source = parse_value(answer("getSourceFile(" + cls + ")", timeout)).atom;
      if (std::error_code ec; gone.contains(fs::weakly_canonical(source, ec))) {
        if (answer("deleteClass(" + cls + ")", timeout) != "true") throw OmcError("cannot unload " + cls);
      } else if (source.filename() == "package.mo" && !in_library(source)) {
        list("getClassNames(" + cls + ", qualified=true)");
      }
    }
    std::erase_if(read_as, [&](const auto& one) {
      std::error_code ec;
      return !fs::exists(one.first, ec) && gone.contains(fs::weakly_canonical(one.first, ec));
    });
    forget_acts();
  }

  // Reads again what omc holds of a file that holds something else by now, so that what is evaluated is what the files
  // say, and lets go of the classes of one that is gone: the desktop's and a shared hub's alike. What omc holds unsaved
  // is never read over, and a file it can't read keeps the classes read last. True when it read one.
  bool read_again(const Libraries& libraries, std::chrono::milliseconds timeout) {
    std::set<fs::path> packages, files;
    bool gone = false;
    for (const auto& [file, read] : read_as) {
      if (current(file, read)) continue;
      std::error_code ec;
      const bool there = fs::exists(file, ec);
      gone = gone || !there;
      // a package's own two files are read with the whole package
      if (file.filename() == "package.mo" || file.filename() == "package.encoding") packages.insert(package_of(file));
      else if (there) files.insert(file);
    }
    bool loaded = false;
    const auto again = [&](const fs::path& file) {
      if (file.empty() || holds_unsaved(file)) return;
      call("loadFile(" + quote(file.string()) + ")", timeout);  // "false": what was read last stays
      loaded = true;
    };
    for (const fs::path& file : packages) again(file);
    for (const fs::path& file : files)  // a package, read first, may have taken this one in
      if (const auto one = read_as.find(file); one != read_as.end() && !current(file, one->second)) again(file);
    // what omc said of a half-typed file is nobody's to read: not the Console's, not the next check's
    if (loaded) call("getErrorString()", timeout);
    if (gone) forget_gone(libraries, timeout);
    return loaded;
  }

  // where libraries are installed for this session: yours, the workspace's package volume and omc's home
  std::vector<fs::path> library_places() {
    std::lock_guard lock(mutex);
    const auto at = [&](const char* mount) { return fs::path(lease.is_object() ? lease.value(mount, "") : ""); };
    const fs::path home = env("HOME");
    return {at("user"), at("deps"), home.empty() ? fs::path() : home / ".openmodelica" / "libraries"};
  }

  // The names the libraries' classes are looked into by, read beside omc's own load of them.
  void read_ahead(std::vector<fs::path> libraries) {
    if (ahead.valid() && ahead.wait_for(0s) != std::future_status::ready) return;
    ahead = std::async(std::launch::async,
                       [dirs = std::move(libraries), reading = strictly()] { screen::acting_names(dirs, reading); });
  }

  static void refuse_stopped() {
    if (!regardless && its_work.stop_requested()) throw OmcError("cancelled");
  }
  // The queue's lock, once it is this thread's turn: work that was stopped waits for none.
  std::unique_lock<std::recursive_timed_mutex> turn() {
    std::unique_lock lock(mutex, std::defer_lock);
    do refuse_stopped();
    while (!lock.try_lock_for(100ms));
    return lock;
  }
  // Whose call omc works on. It changes under `ending`, so a Stop that looks at it and ends the call ends no other.
  std::mutex ending;
  std::stop_token at_work;
  struct AtWork {
    Impl& impl;
    std::stop_token before;
    explicit AtWork(Impl& i) : impl(i) {
      std::lock_guard lock(impl.ending);
      before = std::exchange(impl.at_work, regardless ? std::stop_token() : its_work);
    }
    ~AtWork() {
      std::lock_guard lock(impl.ending);
      impl.at_work = before;
    }
    AtWork(const AtWork&) = delete;
    AtWork& operator=(const AtWork&) = delete;
  };

  // `check`: run with the session up, right before `expr` is sent, and again in each new session; it throws to refuse.
  std::string call(std::string_view expr, std::chrono::milliseconds timeout, const std::function<void()>& check = {}) {
    const auto lock = turn();
    const AtWork at_work_now(*this);
    if (regardless && runtime < 0) return "";
    // what was judged of the code, and its class names, are forgotten once a call that may change it is through: its own
    // check looks before it does
    struct Forgets {
      Impl& impl;
      bool due;
      ~Forgets() {
        if (due) impl.forget_acts();
      }
    } forgets{*this, !keeps_code(expr)};
    if (expr.starts_with("loadModel(") || expr.starts_with("loadFile(")) names = {};
    if (shutting_down) throw OmcError("omc is shutting down");
    if (state == OmcState::Failed && restarts > options.max_restarts)
      throw OmcError("omc failed: restarted " + std::to_string(restarts) + " times");
    set_state(OmcState::Checking);
    for (;;) {
      bool checking = false;
      try {
        if (runtime < 0) {
          const bool again = started_once;
          start();
          ++sessions;
          forget_acts();  // what a new session loads is read from the files as they are now
          names = {};
          read_as.clear();
          if (again)  // a restart: load what the old omc had loaded
            for (const auto& r : replay) load(r, timeout);
        }
        if (check) {
          const int session = sessions;
          checking = true;
          check();
          checking = false;
          if (session != sessions) continue;  // omc started again under the check
        }
        cancelled = false;
        refuse_stopped();  // while the session started
        if (auto out = load(expr, timeout)) {
          restarts = 0;
          if ((expr.starts_with("loadModel(") || expr.starts_with("loadFile(")) && *out == "true")
            if (std::find(replay.begin(), replay.end(), expr) == replay.end()) replay.emplace_back(expr);
          if (*out != "false") edited(expr, timeout);
          if (expr == "getClassNames()") {
            std::set<std::string> held;
            for (const auto& c : parse_value(*out).items) held.insert(c.atom);
            std::lock_guard said(state_mutex);
            last_classes = std::move(held);
          }
          set_state(OmcState::Ready);
          return *out;
        }
      } catch (const Said&) {
        set_state(OmcState::Ready);
        throw;
      } catch (const OmcError& e) {
        if (checking) throw;  // the check's own calls have said how the session is
        // omc's own refusal (an `eval` error) leaves the session up; anything else ends it
        const bool session_ok = runtime >= 0 && std::string_view(e.what()).find("went away") == std::string_view::npos;
        if (!session_ok) stop(), set_state(OmcState::Failed, e.what());
        else set_state(OmcState::Ready);
        throw;
      }
      stop();  // timed out or died: a new session, replayed, up to max_restarts in a row
      if (cancelled.exchange(false)) {
        set_state(OmcState::Ready);
        throw OmcError("cancelled");
      }
      if (unanswered == Unanswered::gone && timeout == kToItsEnd) {  // a model that ran isn't run again by itself
        set_state(OmcState::Ready);
        throw say("articula.msg.omc-gone");
      }
      const std::string within =
          unanswered == Unanswered::late ? " within " + std::to_string(timeout.count() / 1000) + " s" : "";
      if (++restarts > options.max_restarts) {
        const std::string why = "omc did not answer `" + std::string(expr.substr(0, 60)) + "`" + within +
                                "; gave up after " + std::to_string(options.max_restarts) + " restarts";
        set_state(OmcState::Failed, why);
        throw OmcError(why);
      }
      if (unanswered != Unanswered::unasked && log_fn)
        log_fn({"warning",
                "omc did not answer `" + std::string(expr.substr(0, 60)) + "`" + within +
                    ": it is started and asked again",
                "", 0, 0});
    }
  }

  // Drain omc's message buffer into the last-drain cache and tell the log listener. One extra
  // round trip; callers decide when it is worth it.
  std::pair<std::string, std::vector<OmcMessage>> drain() {
    const std::string raw = trim(parse_value(call("getErrorString()", options.timeout)).atom);
    std::vector<OmcMessage> messages = parse_messages(raw);
    std::erase_if(messages, lookup_noise);  // the page's lookups, not the user's errors (#152): raw keeps them
    for (OmcMessage& message : messages)
      if (index_lookup(message)) message.level = "info";
    {
      std::lock_guard lock(state_mutex);
      last_raw = raw;
      last_msgs = messages;
    }
    if (log_fn)
      for (const auto& message : messages) log_fn(message);
    return {raw, std::move(messages)};
  }
};

Omc::Omc() : Omc(Options{}) {}
Omc::Omc(Options options) : impl_(std::make_unique<Impl>()) { impl_->options = std::move(options); }

Omc::~Omc() { impl_->stop(); }

std::string Omc::call(std::string_view expr) { return call(expr, impl_->options.timeout); }
Omc::Held Omc::look(bool where) {
  const std::lock_guard lock(impl_->mutex);
  // then what was allowed isn't theirs
  const bool guests = guests_may_not_run();
  const bool share = guests_may_run();  // what their live text writes keeps what was allowed
  Held out;
  try {
    const fs::path& project = impl_->options.project;
    const auto libraries = [&] { return installed_libraries(*this, project, impl_->library_places()); };
    const auto acts = [&] {
      const bool strict = impl_->strictly();
      auto& kept = impl_->acts[strict];
      if (!kept) kept = folder_acts(*this, libraries(), impl_->replay, impl_->names[strict], strict);
      return *kept;
    };
    // unsaved work whose file changed outside, and where that file is as the folder is written
    const auto outside = [&](const Impl::Stale& stale) {
      std::error_code ec;
      out.unsaved = true;
      out.gone = !fs::exists(stale.file, ec);
      const fs::path within =
          fs::weakly_canonical(stale.file, ec).lexically_relative(fs::weakly_canonical(project, ec));
      out.file = !within.empty() && *within.begin() != ".." ? project / within : stale.file;
    };
    const bool wrote = share && impl_->read_live();
    const bool fresh = !impl_->acts[impl_->strictly()];
    if (!acts()) {
      // nothing omc holds would act: their next writes go on from here, where nothing in the files would either
      if (share && (fresh || wrote || !impl_->live.from)) try {
          const std::vector<fs::path> installed = libraries();
          const FolderCode code = folder_code(*this, project, installed, impl_->replay);
          impl_->follow(code, allow::contents(project, code.outside), impl_->acting(installed));
        } catch (const OmcAnswerError&) {
          throw;
        } catch (const std::exception&) {  // not taken: their next write asks
        }
      // the usual folder: nothing is held back, and the line still says where unsaved work's file changed outside
      if (where)
        if (const auto stale = impl_->stale(); stale && stale->unsaved) outside(*stale);
      return out;
    }
    // what is judged, and then evaluated, is what the files say: one changed since omc read it is read again
    if (impl_->runtime >= 0) {
      impl_->read_again(libraries, impl_->options.timeout);
      if (!acts()) return out;
    }
    // omc holds something a file doesn't say, unsaved or unreadable: nothing of it can be allowed
    if (const auto stale = impl_->stale()) {
      out.held = true;
      if (stale->unsaved) outside(*stale);
      return out;
    }
    const std::vector<fs::path> installed = libraries();
    const FolderCode code = folder_code(*this, project, installed, impl_->replay);
    out.files = allow::contents(project, code.outside);
    out.key = allow::key(project, out.files, code.unsaved);
    out.held = guests || !(share ? impl_->follow(code, out.files, impl_->acting(installed)) : allow::allowed(out.key));
    if (!where) return out;
    out.changed = !guests && out.held && allow::changed(project, out.files);
    const CodeAt at = code_at(project, code, impl_->acting(installed), impl_->strictly());
    out.file = at.file;
    out.cls = at.cls;
    out.line = at.line;
  } catch (const OmcAnswerError&) {
    throw;  // the session is suspect: the server starts another
  } catch (const std::exception&) {
    out.held = true;  // what can't be told isn't allowed
  }
  return out;
}

Omc::Held Omc::held_code() { return look(true); }

void Omc::wrote_without_run() {
  const std::lock_guard lock(impl_->mutex);
  impl_->wrote_theirs();
}

bool Omc::allow_code(const std::string& key) {
  const std::lock_guard lock(impl_->mutex);
  const Held now = look(false);
  if (key.empty() || now.key != key) return false;
  allow::allow(key, impl_->options.project, now.files);
  if (guests_may_run()) look(false);  // what their live text writes from here on goes on from this
  return true;
}

void Omc::allow_code() {
  const auto lock = impl_->turn();
  const Held now = look(false);
  if (guests_may_run()) impl_->read_live();  // what was written while the folder was read
  // what somebody who may only edit wrote is allowed by Allow, after a look at it, never by the press that runs it
  if (now.held && impl_->live.unasked) throw say("articula.msg.code-not-run");
  if (!now.key.empty()) {
    allow::allow(now.key, impl_->options.project, now.files);
    if (guests_may_run()) look(false);
  }
}

std::optional<Omc::Before> Omc::may_carry(bool all) {
  const std::lock_guard lock(impl_->mutex);
  try {
    if (guests_may_run()) look(false);  // what their live text wrote until now is taken first
    const fs::path& project = impl_->options.project;
    const std::vector<fs::path> libraries = installed_libraries(*this, project, impl_->library_places());
    const FolderCode code = folder_code(*this, project, libraries, impl_->replay);
    // carried only while omc holds what the files say: what it saves is then read from them
    if (impl_->stale()) return std::nullopt;
    Before before{project, {}};
    if (all) before.files = allow::contents(project, code.outside);
    before.allowed = files_would_act(project, code, impl_->acting(libraries), impl_->strictly());
    if (before.allowed && !allow::allowed(allow::key(project, allow::contents(project, code.outside), code.unsaved)))
      return std::nullopt;
    return before;
  } catch (const std::exception&) {
    return std::nullopt;  // nothing is carried: it asks
  }
}

void Omc::carry(const Before& before, const fs::path& only) {
  const std::lock_guard lock(impl_->mutex);
  try {
    const fs::path& project = impl_->options.project;
    if (project != before.project) return;  // another folder than the one asked of
    const std::vector<fs::path> libraries = installed_libraries(*this, project, impl_->library_places());
    // what this write wrote over omc reads, and a class it took away goes, before omc is asked what it holds
    if (only.empty()) {
      impl_->read_again([&] { return libraries; }, impl_->options.timeout);
      if (impl_->stale()) return;
    }
    const FolderCode code = folder_code(*this, project, libraries, impl_->replay);
    const bool acts = files_would_act(project, code, impl_->acting(libraries), impl_->strictly());
    if (!acts && !guests_may_run()) return;
    const allow::Contents now = allow::contents(project, code.outside);
    if (!only.empty()) {
      const fs::path wrote = (only.is_absolute() ? only : project / only).lexically_normal();
      const auto written = [&](const fs::path& file) {
        const fs::path within = file.lexically_relative(wrote);
        return !within.empty() && *within.begin() != "..";
      };
      for (const auto& [file, held] : now)
        if (const auto was = before.files.find(file);
            !written(file) && (was == before.files.end() || was->second != held))
          return;
      for (const auto& [file, held] : before.files)
        if (!written(file) && !now.contains(file)) return;
    }
    if (acts) allow::allow(allow::key(project, now, code.unsaved), project, now);
    if (guests_may_run()) impl_->live.from = {now, code.unsaved};
  } catch (const std::exception&) {  // not kept: it asks
  }
}

bool Omc::saves(const fs::path& of, bool held, const std::function<bool()>& write) {
  const std::lock_guard lock(impl_->mutex);
  const Impl::Read* before = impl_->record(of);
  const bool was_current = before && Impl::current(of, *before);
  if (!write()) return false;
  if (Impl::Read* read = impl_->record(of)) {
    read->unsaved = false;
    read->edits = {};
    if (held && was_current) {
      read->digest = allow::digest(of);
      impl_->keep_text(of, *read);
    }
  }
  return true;
}

void Omc::holds_unsaved(const fs::path& file) {
  const std::lock_guard lock(impl_->mutex);
  if (Impl::Read* read = impl_->record(file)) read->unsaved = true;
}

void Omc::made(const fs::path& file, Edit edit) {
  const std::lock_guard lock(impl_->mutex);
  if (Impl::Read* read = impl_->record(file)) read->edits.made.push_back(std::move(edit));
}

Omc::Edits Omc::edits(const fs::path& file) {
  const std::lock_guard lock(impl_->mutex);
  const Impl::Read* read = impl_->record(file);
  return read ? read->edits : Edits{};
}

void Omc::left(const fs::path& file, const std::string& cls, const std::vector<Edit>& made) {
  const std::lock_guard lock(impl_->mutex);
  Impl::Read* read = impl_->record(file);
  if (!read) return;
  std::vector<Edit>& all = read->edits.made;
  std::erase_if(all, [&](const Edit& one) { return one.cls == cls; });
  all.insert(all.end(), made.begin(), made.end());
  read->unsaved = !all.empty();
}

void Omc::wrote_prepared(const fs::path& of, const std::string& was, const std::string& text, std::size_t made) {
  const std::lock_guard lock(impl_->mutex);
  Impl::Read* read = impl_->record(of);
  std::error_code ec;
  // read again since, or written by somebody else: the record says what it should
  if (!read || read->digest != allow::sha256(was) || !fs::is_regular_file(of, ec)) return;
  if (const std::string digest = allow::sha256(text); allow::digest(of) != digest) return;
  else read->digest = digest;
  std::vector<Edit>& all = read->edits.made;
  std::vector<Edit> since(all.begin() + static_cast<std::ptrdiff_t>(std::min(made, all.size())), all.end());
  read->unsaved = !since.empty();
  read->edits = {{}, std::move(since)};
  impl_->keep_text(of, *read);
}

void Omc::took_back(const fs::path& file) {
  const std::lock_guard lock(impl_->mutex);
  if (Impl::Read* read = impl_->record(file)) read->unsaved = false, read->edits.made.clear();
}

bool Omc::changed_outside(const fs::path& file) {
  const std::lock_guard lock(impl_->mutex);
  const Impl::Read* read = impl_->record(file);
  return read && !Impl::current(file, *read);
}

void Omc::read_again() {
  const auto lock = impl_->turn();
  if (impl_->runtime < 0) return;  // a new session reads the files as they are
  try {
    if (impl_->read_again([&] { return installed_libraries(*this, impl_->options.project, impl_->library_places()); },
                          impl_->options.timeout))
      load_named(*this);  // what they say now may name another file's class
  } catch (const std::exception& e) {
    std::cerr << "articula: the changed files were not all loaded again: " << e.what() << '\n';
  }
}

void Omc::read_package_again(const fs::path& package) {
  const auto lock = impl_->turn();
  if (impl_->holds_unsaved(package)) return;
  call("loadFile(" + quote(package.string()) + ")");  // "false": what was read last stays
  call("getErrorString()");
}

std::vector<fs::path> Omc::stale_files() {
  const std::lock_guard lock(impl_->mutex);
  std::vector<fs::path> out;
  for (const auto& [file, read] : impl_->read_as)
    if (std::error_code ec; fs::exists(file, ec) && !Impl::current(file, read) && !impl_->holds_unsaved(file))
      out.push_back(file);
  return out;
}

std::vector<fs::path> Omc::read_files() {
  const std::lock_guard lock(impl_->mutex);
  std::vector<fs::path> out;
  for (const auto& [file, read] : impl_->read_as)
    if (std::error_code ec; fs::exists(file, ec)) out.push_back(file);
  return out;
}

void Omc::took_away(const std::vector<fs::path>& before) {
  if (before.empty()) return;
  const std::lock_guard lock(impl_->mutex);
  for (const fs::path& file : before)
    if (std::error_code ec; !fs::exists(file, ec))
      if (const auto one = impl_->read_as.find(file); one != impl_->read_as.end()) one->second.unsaved = false;
}

// Every failure to tell is a refusal too.
void Omc::judge() {
  if (look(false).held) throw say(guests_may_not_run() ? "articula.msg.needs-run" : "articula.msg.code-not-run");
}

// A call of a class runs it: for a run only. The app's own outer calls fit omc's functions, so omc takes its own; a
// guest's may not fit, and omc then takes a class of that name.
void Omc::refuse_class_call(std::string_view expr) {
  const bool guests = guests_may_not_run();
  std::vector<std::string> calls = calls_in(expr);
  if (!guests && !calls.empty()) calls.erase(calls.begin());
  if (calls.empty()) return;
  if (!impl_->classes) {
    std::set<std::string> held;  // asked past this check: with no arguments omc takes its own
    for (const OmValue& cls : parse_value(impl_->call("getClassNames()", impl_->options.timeout)).items)
      held.insert(cls.atom);
    impl_->classes = std::move(held);
  }
  if (runs_a_class(calls, *impl_->classes)) throw say(guests ? "articula.msg.needs-run" : "articula.msg.code-not-run");
}

std::string Omc::call(std::string_view expr, std::chrono::milliseconds timeout) {
  const auto lock = impl_->turn();
  // the library's names are read beside omc's own load of it: the first model read waits the less
  if (expr.starts_with("loadModel(Modelica"))
    impl_->read_ahead(installed_libraries(*this, impl_->options.project, impl_->library_places()));
  std::function<void()> check;
  if (!asked_to_run())
    check = [this, expr] {
      refuse_class_call(expr);
      if (!evaluates_nothing(expr)) judge();
    };
  return impl_->call(expr, timeout, check);
}

bool Omc::library_acts(const std::string& cls) {
  const auto lock = impl_->turn();
  const std::string file = parse_value(call("getSourceFile(" + cls + ")")).atom;
  const std::vector<fs::path> libraries = installed_libraries(*this, impl_->options.project, impl_->library_places());
  return std::ranges::any_of(libraries, [&](const fs::path& dir) { return file.starts_with(dir.string()); }) &&
         impl_->acting(libraries).contains(cls.substr(cls.rfind('.') + 1));
}

std::vector<fs::path> Omc::libraries() {
  const auto lock = impl_->turn();
  return installed_libraries(*this, impl_->options.project, impl_->library_places());
}

std::unique_lock<std::recursive_timed_mutex> Omc::alone() { return impl_->turn(); }

std::unique_lock<std::recursive_timed_mutex> Omc::if_free() { return {impl_->mutex, std::try_to_lock}; }

Omc::Work::Work(std::stop_token stop) : before_(std::exchange(its_work, std::move(stop))) {}
Omc::Work::~Work() { its_work = std::move(before_); }

Omc::Undo::Undo(Omc& omc, std::string expr) : omc_(omc), expr_(std::move(expr)) {}
Omc::Undo::~Undo() {
  if (expr_.empty()) return;
  const bool before = std::exchange(regardless, true);
  try {
    omc_.call(expr_);
  } catch (const std::exception&) {  // omc went away, and what it held with it
  }
  regardless = before;
}

Omc::Rest::Rest() : before_(std::exchange(regardless, regardless || its_work.stop_requested())) {}
Omc::Rest::~Rest() { regardless = before_; }

bool Omc::ending(const std::stop_token& work, const std::function<void()>& end) {
  std::lock_guard lock(impl_->ending);
  if (impl_->at_work != work) return false;
  end();
  return true;
}

void Omc::shutdown() {
  impl_->shutting_down = true;
  // A start holds the queue's lock while paperboatd makes a machine or pulls an image, for minutes: its connections are
  // cut, so it fails at once, and the lease it asked for goes with them (#411).
  if (impl_->starting) impl_->cut({&impl_->control, &impl_->runtime});
  std::lock_guard lock(impl_->mutex);
  impl_->stop();
}

void Omc::set_project(const fs::path& project, bool writable) {
  std::lock_guard lock(impl_->mutex);
  if (impl_->options.project == project && impl_->options.writable_project == writable) return;
  impl_->options.project = project;
  impl_->options.writable_project = writable;
  impl_->stop();
  std::erase_if(impl_->replay, [](const std::string& r) { return r.starts_with("loadFile("); });
}

fs::path Omc::project() const {
  const std::lock_guard lock(impl_->mutex);
  return impl_->options.project;
}

void Omc::cancel() {
  // Not under the queue's lock (the call it ends holds it). omc can't stop a call, so the session
  // ends; the next call starts a new one and loads again what this one had.
  impl_->cancelled = true;
  impl_->cut({&impl_->runtime});
}

int Omc::cancel_run() {
  std::lock_guard lock(impl_->cancel_mutex);
  if (impl_->cancel_lease.empty() || impl_->control < 0 || impl_->cancel_unsure) return -1;
  try {
    return impl_->control_call(impl_->control, "runtime.cancel", {{"lease", impl_->cancel_lease}}, Impl::kCancelWithin)
        .value("stopped", 0);
  } catch (const std::exception& e) {
    // a paperboatd before runtime.cancel, gone, or not answering in time: Cancel ends the session instead
    if (std::string_view(e.what()).find("in time") != std::string_view::npos) impl_->cancel_unsure = true;
    return -1;
  }
}

bool Omc::renew_boards() {
  const auto lock = impl_->turn();
  return impl_->renew_boards();
}

void Omc::restart() {
  std::lock_guard lock(impl_->mutex);
  impl_->stop();
}

std::string Omc::errors() { return impl_->drain().first; }

std::vector<OmcMessage> Omc::messages() { return impl_->drain().second; }

std::vector<OmcMessage> Omc::last_messages() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->last_msgs;
}

std::set<std::string> Omc::last_classes() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->last_classes;
}

std::string Omc::take_errors() {
  std::lock_guard lock(impl_->state_mutex);
  std::string raw = std::move(impl_->last_raw);
  impl_->last_raw.clear();
  impl_->last_msgs.clear();
  return raw;
}

void Omc::clear_messages() {
  std::lock_guard lock(impl_->state_mutex);
  impl_->last_raw.clear();
  impl_->last_msgs.clear();
}

void Omc::on_log(LogFn fn) { impl_->log_fn = std::move(fn); }
void Omc::on_daemon(std::function<void()> fn) { impl_->daemon_fn = std::move(fn); }

OmcState Omc::state() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->state;
}
bool Omc::up() const { return impl_->runtime >= 0; }
std::string Omc::version() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->version;
}
std::string Omc::error() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->failure;
}
void Omc::on_status(StatusFn fn) { impl_->status_fn = std::move(fn); }
std::string Omc::workdir() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->workdir.string();
}
std::string Omc::mode() const {
  std::lock_guard lock(impl_->state_mutex);
  return impl_->backend;
}
std::string Omc::omc_path(const std::string& host) const { return impl_->to_omc(host); }
std::string Omc::host_path(const std::string& omc) const { return impl_->from_omc(omc); }

std::pair<int, std::string> Omc::script(const std::string& mos, bool network, std::chrono::milliseconds timeout,
                                        bool user) {
  // its own connection: the session's keeps its lease, and the two never share replies
  const int fd = impl_->open_control();
  const auto close_fd = [fd] { ::close(fd); };
  try {
    std::string body = "cat > /tmp/articula.mos <<'ARTICULA_MOS'\n" + impl_->to_omc(mos) +
                       "\nARTICULA_MOS\nexec omc /tmp/articula.mos";
    json args = {{"runtime", impl_->options.runtime},
                 {"mode", "exec"},
                 {"owner", "articula:" + impl_->options.project.string() + ":libraries"},
                 {"command", {"sh", "-c", body}}};
    if (user) {
      args["scope"] = "user";  // yours, in every workspace: no project (paperboat's user scope)
    } else if (!impl_->options.project.empty()) {
      args["project"] = fs::absolute(impl_->options.project).string();
      if (!impl_->options.writable_project) args["readonly"] = true;  // an example's, as the session's (paperboat#91)
    }
    if (network) args["policy"] = {{"network", true}};
    const json lease = impl_->control_call(fd, "acquire", args);
    const std::string id = lease.value("id", "");
    int code = -1;
    for (const auto until = Clock::now() + timeout;;) {  // ponytail: polls ps; events when the server subscribes
      bool done = true;
      for (const auto& l : impl_->control_call(fd, "ps", json::object()))
        if (l.value("id", "") == id && l.value("state", "") != "exited" && l.value("state", "") != "failed")
          done = false;
        else if (l.value("id", "") == id) code = l.value("exit_code", l.value("state", "") == "exited" ? 0 : 1);
      if (done) break;
      if (Clock::now() > until) throw OmcError("the omc script did not finish in time");
      std::this_thread::sleep_for(300ms);
    }
    const std::string text = impl_->control_call(fd, "logs", {{"lease", id}}).value("text", "");
    impl_->control_call(fd, "release", {{"lease", id}});
    close_fd();
    return {code, impl_->from_omc(text)};
  } catch (...) {
    close_fd();
    throw;
  }
}

// --- allow-list ---

const std::vector<std::string>& allowed_calls() {
  static const std::vector<std::string> calls = {
      "loadModel",
      "loadFile",
      "getClassNames",
      "getComponents",
      "getInheritedClasses",
      "getClassRestriction",
      "isConnector",
      "getComponentModifierValue",
      "getDerivedClassModifierValue",
      "getConnectionCount",
      "getNthConnection",
      "getSimulationOptions",
      "checkModel",
      "instantiateModel",
      "addComponent",
      "deleteComponent",
      "addConnection",
      "deleteConnection",
      "setComponentModifierValue",
      "list",
      "dumpXMLDAE",
      "buildModelFMU",
      "getVersion",
      "getErrorString",  // read-only, how a client words a failed call
      "isPartial",
      "isReplaceable",  // read-only: Extend… isn't offered on a replaceable class
      "getSourceFile",
      "getClassComment",
      "getDocumentationAnnotation",  // read-only: the library tree, open and Help
      "getImportCount",
      "getNthImport",      // read-only: an enclosing package's imports, for a library class's Duplicate
      "getModelInstance",  // read-only: a model whole in one call (its parts, wires and values), what an open reads
      "uriToFilename",     // read-only: where a modelica:// URI points (an import writes a file as one)
      "getComponentModifierNames",
      "getNthConnectionAnnotation",
      "getElementAnnotation",  // read-only: a part's Placement as it is written, to move it and to put it back
      "getParameterNames",
      "getParameterValue",  // read-only: the canvas
      "setParameterValue",
      "setComponentProperties",
      "renameComponentInClass",  // made in the class's text (page_call): omc's own leaves the old name in modifiers
      "updateComponent",
      "updateConnection",         // a wire's corners, made in the class's text too: omc's own drops what else it says
      "updateConnectionNames",    // a wire's end moved, made in the class's text (page_call): omc's own keeps its Line
      "setElementModifierValue",  // the component dialog: an array's `each fixed`, merged into its modifier
      "getAnnotationNamedModifiers",
      "getAnnotationModifierValue",  // read-only: a class annotation's (Simulation setup)
      "addClassAnnotation"};  // the model's experiment and simulation flags (articula#111); edits, like the rest, of the class named
  return calls;
}

// `expr` in the pieces omc reads it in: a string, a 'quoted name' and a comment are one piece each, so no quote, bracket
// or `;` in them counts here. Each bracket is closed by its own kind, and nothing follows the one that closes the call.
std::optional<std::string> refused_call(std::string_view expr, const IsFunction& function) {
  const auto& calls = allowed_calls();
  const auto listed = [&](std::string_view n) { return std::ranges::find(calls, n) != calls.end(); };
  const std::string unread;  // what is no call, or not one alone
  // the expression is one listed call, unqualified
  constexpr std::string_view space = " \t\r\n";
  const std::size_t start = std::min(expr.find_first_not_of(space), expr.size());
  std::size_t i = start;
  while (i < expr.size() && word_byte(expr[i])) ++i;
  const std::string_view call = expr.substr(start, i - start);
  i = expr.find_first_not_of(space, i);
  if (i == std::string_view::npos || expr[i] != '(') return unread;
  if (!listed(call)) return std::string(call);

  const bool annotation = call == "addClassAnnotation";  // only a model's setup inside, never its icon (set_icon's)
  const bool sets = call == "setComponentModifierValue" || call == "setElementModifierValue" || call == "addComponent";
  std::string open = "(";  // the brackets that are open, the innermost last
  std::size_t value = 0;   // how many are open in a value of the model, `$Code(…)`; 0 outside one
  std::string name;        // what stands just before, its parts joined: `a . /* */ b` is a.b, as omc reads it
  std::string_view last;   // the last of its parts
  bool indexed = false;    // or a `]`: `f[1](…)` calls f too
  // whether `name(…)` may stand inside the call
  const auto fits = [&] {
    // a table's file as a modifier: loadResource only resolves a modelica:// URI
    const bool resource = name == "Modelica.Utilities.Files.loadResource";
    const std::string_view bare = last.starts_with('\'') || last.starts_with('$') ? last.substr(1) : last;
    const bool record = !bare.empty() && std::isupper(static_cast<unsigned char>(bare[0]));
    if (value) {
      const bool own = name == last && (keyword(last) || screen::builtin(last));  // `if (…)`, `sqrt(…)`
      if (own || resource || name == "Connections.isRoot" || name == "Connections.rooted") return true;
      if (name.starts_with("OpenModelica.") || name.starts_with(".OpenModelica.")) return false;
      return (function ? function(name) : std::nullopt).value_or(record);
    }
    // the annotations a model's setup writes: experiment(…) and __OpenModelica_simulationFlags(…) (articula#111)
    const bool setup = name == "experiment" || name == "__OpenModelica_simulationFlags";
    if (annotation || setup) return annotation && setup;  // in addClassAnnotation, and only there
    if (resource || record) return true;
    // unqualified: no OpenModelica.Scripting.x(…)
    return name == last && (listed(last) || last == "transformation" || last == "iconTransformation");
  };
  for (++i; i < expr.size();) {
    const char c = expr[i];
    const std::string_view two = expr.substr(i, 2);
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
    } else if (two == "//") {
      i = std::min(expr.find_first_of("\r\n", i), expr.size());
    } else if (two == "/*") {
      i = expr.find("*/", i + 2);
      if (i == std::string_view::npos) return unread;
      i += 2;
    } else if (open.empty()) {
      return unread;
    } else if (c == '"' || c == '\'' || c == '$' || (word_byte(c) && !std::isdigit(static_cast<unsigned char>(c)))) {
      const std::size_t from = i++;
      if (c == '$' || word_byte(c)) {
        while (i < expr.size() && word_byte(expr[i])) ++i;
      } else {  // to its other quote, past what is escaped
        for (; i < expr.size() && expr[i] != c; ++i)
          if (expr[i] == '\\') ++i;
        if (i++ >= expr.size()) return unread;
      }
      indexed = false;
      last = expr.substr(from, i - from);
      if (!name.ends_with('.')) name.clear();
      name += last;
    } else if (c == '.') {
      if (name == last && keyword(last)) name.clear();  // `then .f`: from the top
      name += c;
      last = {};
      ++i;
    } else {
      if (c == '(' && indexed && value) return unread;
      if (c == '(' && sets && !value && name == "$Code") value = open.size() + 1;
      else if (c == '(' && !name.empty() && !fits()) return name;
      indexed = c == ']';
      name.clear();
      last = {};
      if (c == '(' || c == '[' || c == '{') {
        open += c;
      } else if (c == ')' || c == ']' || c == '}') {
        if (open.back() != (c == ')' ? '(' : c == ']' ? '[' : '{')) return unread;
        open.pop_back();
        if (open.size() < value) value = 0;
      } else if (two == ":=" || (c == ';' && open.back() != '[')) {  // a `;` only between a matrix's rows
        return unread;
      }
      ++i;
    }
  }
  return open.empty() ? std::nullopt : std::optional(unread);
}

bool allowed(std::string_view expr) { return !refused_call(expr); }

// --- values ---

namespace {

struct Parser {
  std::string_view s;
  std::size_t i = 0;

  void ws() {
    while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i;
  }
  OmValue value() {
    ws();
    OmValue v;
    if (i >= s.size()) throw OmcAnswerError("omc answer ended early");
    if (s[i] == '{' || s[i] == '(') {  // lists and tuples alike
      const char close = s[i] == '{' ? '}' : ')';
      v.is_list = true;
      ++i;
      ws();
      if (i < s.size() && s[i] == close) {
        ++i;
        return v;
      }
      for (;;) {
        v.items.push_back(value());
        ws();
        if (i < s.size() && s[i] == ',') {
          ++i;
          continue;
        }
        if (i < s.size() && s[i] == close) {
          ++i;
          return v;
        }
        throw OmcAnswerError("malformed omc answer near: " + std::string(s.substr(i, 40)));
      }
    }
    if (s[i] == '"') {
      v.is_string = true;
      for (++i; i < s.size() && s[i] != '"'; ++i) {
        if (s[i] == '\\' && i + 1 < s.size()) {
          const char e = s[++i];
          v.atom += e == 'n' ? '\n' : e == 't' ? '\t' : e;
        } else {
          v.atom += s[i];
        }
      }
      if (i >= s.size()) throw OmcAnswerError("unterminated string in omc answer");
      ++i;
      return v;
    }
    // An atom runs to the next separator at this depth; it may hold parentheses itself
    // (a record value such as Placement(…)), kept as written.
    int depth = 0;
    const std::size_t start = i;
    for (; i < s.size(); ++i) {
      const char c = s[i];
      if (c == '"') {
        for (++i; i < s.size() && s[i] != '"'; ++i)
          if (s[i] == '\\') ++i;
      } else if (c == '(' || c == '{') {
        ++depth;
      } else if (c == ')' || c == '}') {
        if (depth == 0) break;
        --depth;
      } else if (c == ',' && depth == 0) {
        break;
      }
    }
    v.atom = trim(std::string(s.substr(start, i - start)));
    return v;
  }
};

}  // namespace

OmValue parse_value(std::string_view text) {
  Parser p{text};
  OmValue v = p.value();
  p.ws();
  if (p.i != text.size()) throw OmcAnswerError("trailing text in omc answer: " + std::string(text.substr(p.i, 40)));
  return v;
}

std::string quote(std::string_view text) {
  std::string out = "\"";
  for (const char c : text) {
    if (c == '"' || c == '\\') out += '\\';
    out += c;
  }
  return out + '"';
}

std::filesystem::path package_of(const std::filesystem::path& file) {
  std::filesystem::path top;
  for (auto dir = file.parent_path(); std::filesystem::exists(dir / "package.mo"); dir = dir.parent_path()) {
    top = dir / "package.mo";
    if (dir.parent_path() == dir) break;
  }
  return top;
}

// The outermost package.mo loads the whole package, subpackages included when package.order names
// them; loading a subpackage's package.mo directly would be read as a new top-level package
// ("expected within ;").
void load_packages(Omc& omc, const std::filesystem::path& file, bool force) {
  namespace fs = std::filesystem;
  const fs::path top = package_of(file);
  if (top.empty()) return;
  static std::mutex mutex;
  static std::set<std::string> loaded;
  const std::string key = fs::absolute(top).string();
  {
    std::lock_guard lock(mutex);
    if (!force && loaded.contains(key)) return;
    if (force) loaded.erase(key);
  }
  {
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    if (omc.call("loadFile(" + quote(key) + ")") != "true")
      throw OmcError("cannot load package " + top.parent_path().string() + ": " + omc.errors());
  }
  {
    std::lock_guard lock(mutex);
    loaded.insert(key);
  }
}

void load_class_file(Omc& omc, const std::filesystem::path& file) {
  const std::string expr = "loadFile(" + quote(std::filesystem::absolute(file).string()) + ")";
  load_packages(omc, std::filesystem::absolute(file));
  if (omc.call(expr) == "true") return;
  // omc may have restarted (or be another session) since the package was first loaded: reload it
  // once, then the class.
  load_packages(omc, std::filesystem::absolute(file), /*force=*/true);
  const auto turn = omc.alone();  // a refusal's reason is read by a second call
  if (omc.call(expr) != "true") throw OmcError("cannot load " + file.string() + ": " + omc.errors());
}

namespace {

// Search the tree of loaded user classes, not just the top level, because a class inside a package
// (`Pkg.Sub.B`) is not in getClassNames().
bool find_class(Omc& omc, const std::string& cls, const std::filesystem::path& want, std::string& found, int depth) {
  if (depth > 8) return false;
  std::error_code ec;
  const std::string source = parse_value(omc.call("getSourceFile(" + cls + ")")).atom;
  if (!source.empty() && std::filesystem::weakly_canonical(source, ec) == want) {
    found = cls;
    return true;
  }
  for (const auto& v : parse_value(omc.call("getClassNames(" + cls + ")")).items)
    if (find_class(omc, cls + "." + v.atom, want, found, depth + 1)) return true;
  return false;
}

}  // namespace

std::string class_in_file(Omc& omc, const std::filesystem::path& file) {
  std::error_code ec;
  const std::filesystem::path want = std::filesystem::weakly_canonical(file, ec);
  std::string found;
  for (const auto& v : parse_value(omc.call("getClassNames()")).items) {
    if (v.atom == "Modelica") continue;
    if (find_class(omc, v.atom, want, found, 0)) return found;
  }
  return {};
}

std::vector<std::string> used_kinds() {
  std::vector<std::string> out;
  std::stringstream in(env("PAPERBOAT_USES"));
  for (std::string k; std::getline(in, k, ',');)
    if (!k.empty()) out.push_back(k);
  if (out.empty()) out.push_back("modelica-library");
  return out;
}

std::optional<json> package_change(const json& event, const std::vector<std::string>& kinds) {
  if (!event.is_object() || event.value("event", "") != "packages.changed") return std::nullopt;
  const auto ours = [&](const json& k) {
    return k.is_string() && std::ranges::find(kinds, k.get<std::string>()) != kinds.end();
  };
  const auto mine = [&](const char* key) {
    json out = json::array();
    if (event.contains(key) && event[key].is_array())
      for (const auto& a : event[key])
        if (a.is_object() && a.contains("kind") && ours(a["kind"]))
          out.push_back({{"name", a.value("name", "")}, {"version", a.value("version", "")}});
    return out;
  };
  json change = {
      {"added", mine("added")}, {"removed", mine("removed")}, {"package", nullptr}, {"from", event.value("from", "")}};
  if (change["added"].empty() && change["removed"].empty()) return std::nullopt;
  if (event.contains("packages") && event["packages"].is_array() && !event["packages"].empty() &&
      event["packages"][0].is_object()) {
    const auto& p = event["packages"][0];
    change["package"] = {
        {"name", p.value("name", "")}, {"version", p.value("version", "")}, {"was", p.value("was", "")}};
  }
  return change;
}

std::optional<json> engine_event(const json& event) {
  if (!event.is_object() || !event.contains("event") || !event["event"].is_string()) return std::nullopt;
  static const std::set<std::string> said = {
      "engine.starting", "engine.started",      "engine.start_failed",  "engine.machine_missing", "engine.machine_made",
      "runtime.pulling", "runtime.pull_failed", "packages.native_only", "runtime.emulated",       "list.changed"};
  const std::string name = event["event"];
  if (said.contains(name)) return event;
  // a lease's `why_native` comes with the runtime's start; most starts say nothing of it
  const auto given = [&](const char* key) {
    return event.contains(key) && event[key].is_string() && !event[key].get<std::string>().empty();
  };
  if (name == "runtime.started" && (given("why_native") || given("emulated"))) return event;
  return std::nullopt;
}

// The watch's subscription, for those that wait for it (PackageWatch::subscriber): they may outlive the watch.
struct PackageWatch::Link {
  std::mutex mutex;
  std::condition_variable changed;
  bool subscribed = false, wanted = false, stopped = false;
  void set(bool Link::* what, bool value) {
    std::lock_guard lock(mutex);
    this->*what = value;
    changed.notify_all();
  }
};

PackageWatch::PackageWatch(std::function<void(const json&)> on_change, std::function<void(const json&)> on_engine,
                           std::function<void()> on_gone, std::function<void()> on_packages)
    : link_(std::make_shared<Link>()),
      thread_([link = link_, on_change = std::move(on_change), on_engine = std::move(on_engine),
               on_gone = std::move(on_gone), on_packages = std::move(on_packages)](std::stop_token stop) {
        const std::stop_callback ended(stop, [&] { link->set(&Link::stopped, true); });
        const auto kinds = used_kinds();
        const auto rest = [&] {  // a few seconds, ended early by the stop or by one that waits for the subscription
          std::unique_lock lock(link->mutex);
          link->changed.wait_for(lock, std::chrono::seconds(3), [&] { return link->stopped || link->wanted; });
          link->wanted = false;
        };
        bool missed = false;  // there was none for a while: its list may have changed unheard
        while (!stop.stop_requested()) {
          int fd = -1;
          try {
            fd = connect_unix(control_socket());  // a running paperboatd only
          } catch (const std::exception&) {}
          if (fd < 0) {
            missed = true;
            rest();
            continue;
          }
          std::string buf;
          if (write_all(fd, "{\"id\":1,\"op\":\"subscribe\"}\n"))
            while (!stop.stop_requested()) {
              pollfd p{fd, POLLIN, 0};
              if (const int r = ::poll(&p, 1, 200); r <= 0) {
                if (r < 0 && errno != EINTR) break;
                continue;
              }
              char chunk[4096];
              const ssize_t n = ::recv(fd, chunk, sizeof chunk, 0);
              if (n <= 0) break;  // paperboatd went away: look for the next one
              buf.append(chunk, static_cast<std::size_t>(n));
              for (std::size_t at; (at = buf.find('\n')) != std::string::npos;) {
                json e = json::parse(buf.substr(0, at), nullptr, false);
                buf.erase(0, at + 1);
                if (e.is_object() && e.contains("id") && e["id"] == 1) link->set(&Link::subscribed, true);
                if (missed && e.is_object() && e.contains("id")) {  // subscribed again: the page asks again
                  missed = false;
                  e = json::object({{"event", "list.changed"}});
                }
                const std::string name = e.is_object() ? e.value("event", "") : "";
                if (on_packages && (name == "packages.changed" || name == "list.changed")) on_packages();
                if (auto change = package_change(e, kinds)) try {
                    on_change(*change);
                  } catch (const std::exception& ex) {
                    std::cerr << "articula: a package change: " << ex.what() << '\n';
                  }
                if (on_engine)
                  if (auto said = engine_event(e)) try {
                      on_engine(*said);
                    } catch (const std::exception& ex) {
                      std::cerr << "articula: an engine event: " << ex.what() << '\n';
                    }
              }
            }
          ::close(fd);
          link->set(&Link::subscribed, false);
          missed = true;
          if (on_gone && !stop.stop_requested()) on_gone();
          rest();
        }
      }) {}

PackageWatch::~PackageWatch() = default;  // the jthread asks its stop and joins

std::function<void()> PackageWatch::subscriber(std::chrono::milliseconds within) const {
  return [link = link_, within] {
    std::unique_lock lock(link->mutex);
    if (link->subscribed || link->stopped) return;
    link->wanted = true;
    link->changed.notify_all();
    link->changed.wait_for(lock, within, [&] { return link->subscribed || link->stopped; });
  };
}

}  // namespace articula
