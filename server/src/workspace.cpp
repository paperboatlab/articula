// The workspace (a folder, a hub, or none: the Start page), switched at runtime, and what goes with it: hubs,
// recent.json, settings.json, the hub's other apps.

#include "articula/allow.hpp"
#include "articula/guard.hpp"
#include "articula/posix.hpp"
#include "articula/splice.hpp"
#include "articula/write.hpp"
#include "ops.hpp"
#include "shared.hpp"
#include "state.hpp"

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

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "text.hpp"

namespace articula {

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

namespace {

// ── Hubs (paperboat#16): Malachite's, read through `paperboat hub list --json` (no Malachite, no hub).
// Articula opens files one by one, so the file decides the hub: Open and Save as pick from a hub's tree.

// The .mo files under `root` and the folders that hold them, in tree order; dot-folders (.paperboat, .git) never.
json hub_tree(const fs::path& root, std::size_t* count = nullptr) {
  json entries = json::array();
  std::size_t mo = 0;
  std::function<void(const fs::path&, int)> walk = [&](const fs::path& dir, int depth) {
    // ponytail: depth 8, 5000 rows; a bigger hub is cut off, read lazily per folder if that bites
    if (depth > 8 || entries.size() >= 5000) return;
    std::vector<fs::path> dirs, files;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      const std::string name = e.path().filename().string();
      if (hidden_name(name)) continue;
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
      const auto at = file_time_to_system(fs::last_write_time(f, ec));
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

}  // namespace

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
    // why a hub can't be used, as the CLI says it, for the page to hand to the kit: the folder is there with no
    // hub.toml (`notHub`), or its hub.toml can't be read (`problem`); `missing` alone is a folder that is gone
    if (missing && h.value("notHub", false)) out.back()["notHub"] = true;
    if (missing && h.contains("problem") && h["problem"].is_string()) out.back()["problem"] = h["problem"];
  }
  return out;
}

json op_hub_files(const json& in) {
  const fs::path root = in.value("root", "");
  if (root.empty() || !fs::is_directory(root)) throw say("articula.msg.no-folder", {{"path", root.string()}});
  return hub_tree(root);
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

// Manage runtimes…: the Paperboat Launcher on Runtimes › omc, started or focused (paperboat#69).
json op_manage_runtimes() {
  const fs::path log = private_file("launcher");
  const int code = run_paperboat({"launcher", "--page", "runtimes", "--runtime", "omc"}, log);
  std::ifstream f(log);
  const std::string why((std::istreambuf_iterator<char>(f)), {});
  f.close();
  std::error_code ec;
  fs::remove(log, ec);
  if (code != 0) throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat launcher failed" : why}});
  return json::object();
}

// Make Podman's virtual machine (`paperboat runtime machine init`): only on the user's key, never by itself.
void make_machine(const std::function<void(const std::string& line)>& on_line, std::stop_token stop) {
  const fs::path log = private_file("machine");
  const int code = run_paperboat_streaming({"runtime", "machine", "init"}, log, on_line, std::move(stop));
  if (code != 0) throw paperboat_failed("runtime machine init", code, log);  // which names the log: it stays
  std::error_code ec;
  fs::remove(log, ec);
}

json op_app_open(const json& in) {
  const std::string app = in.value("app", ""), root = in.value("root", ""), path = in.value("path", "");
  if (app.empty() || !std::all_of(app.begin(), app.end(),
                                  [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; }))
    throw say("articula.msg.bad-request", {{"why", "app_open: an app's name"}});
  std::error_code ec;
  const fs::path base = fs::weakly_canonical(root, ec), file = fs::weakly_canonical(fs::path(root) / path, ec);
  const fs::path rel = file.lexically_relative(base);
  if (!path.empty() && (root.empty() || rel.empty() || *rel.begin() == ".." || !fs::is_regular_file(file, ec)))
    throw say("articula.msg.bad-request", {{"why", "app_open: a file in the workspace"}});
  // no file: the app on the folder; no folder either: its Start page
  const std::string on = root.empty() ? "--start" : quoted_folder(root);
  const std::string url = paperboat_json("app open " + app + " " + on + " --no-open", "app open").value("url", "");
  if (url.empty()) throw say("articula.msg.app-no-page", {{"app", app}});
  if (path.empty()) return {{"url", url}};
  std::string open;  // the path, percent-encoded but for what a path keeps
  for (const unsigned char c : rel.generic_string()) {
    if (std::isalnum(c) || std::strchr("-._~/", c)) open += static_cast<char>(c);
    else open += "%" + std::string(1, "0123456789ABCDEF"[c >> 4]) + "0123456789ABCDEF"[c & 15];
  }
  return {{"url", (url.back() == '/' ? url : url + "/") + "?open=" + open}};
}

// ── The workspace (plans/2026-11-26_11-05_one_file_workflow.md): a folder, a hub, or none (the Start
// page), switched at runtime; omc's lease follows it (its project). One per server, shared by its pages.

Place current_place() {
  std::lock_guard lock(server_state().workspace.mutex);
  return server_state().workspace.place;
}

fs::path workspace_root() { return current_place().root; }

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

namespace {

json place_json(const Place& p) {
  if (p.kind.empty()) return {{"kind", nullptr}};
  json out{{"kind", p.kind}, {"root", p.root.string()}, {"name", p.name}};
  if (!p.hub.empty()) out["hub"] = p.hub;
  if (p.example)
    out["example"] = {{"id", p.example->id},
                      {"name", p.example->name.empty() ? p.name : p.example->name},
                      {"exports", example_exports(p).string()}};
  return out;
}

}  // namespace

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

namespace {

std::string folder_name(const fs::path& dir) { return dir.has_filename() ? dir.filename().string() : dir.string(); }

// The known hub whose folder is `path` (exact) or holds it; null when none (no Malachite, no hub). A link on the way
// changes nothing: a home folder that is a link to a drive still has its hubs (#460). One whose hub.toml can't be read
// (`problem`) is a hub too, never a plain folder (paperboat#751): hub_place refuses it.
json hub_at(const fs::path& path, bool exact) {
  for (const json& h : op_hubs()) {
    if (h.value("missing", false) && !h.contains("problem")) continue;
    const fs::path root = fs::path(h.value("root", "")).lexically_normal();
    std::error_code ec;
    if (exact ? path == root || fs::equivalent(path, root, ec)
              : inside(path, root) || inside(real_path(path), real_path(root)))
      return h;
  }
  return nullptr;
}

// The place a known hub is. One whose hub.toml can't be read is refused with the reason, but for the hub that is open: it
// stays open as it is.
Place hub_place(const json& h) {
  if (h.contains("problem")) {
    if (const Place now = current_place(); now.kind == "hub" && h["id"] == now.hub) return now;
    throw say("articula.msg.paperboat-said", {{"why", h["problem"]}});
  }
  return {"hub", fs::path(h.value("root", "")).lexically_normal(), h.value("name", ""), h["id"].get<std::string>()};
}

}  // namespace

// A shared hub's place: `root` exactly, as the disk has it, under the name the hub has on this computer.
Place shared_place(const fs::path& root) {
  for (const json& h : op_hubs()) {
    std::error_code ec;
    if (fs::equivalent(h.value("root", ""), root, ec)) return {"hub", root, h.value("name", ""), h["id"]};
  }
  return {"hub", root, folder_name(root)};
}

// Where a file lives: the hub holding it, else its folder (the one holding its top package). A hub's file reached
// through a link becomes the path the hub has: omc is given the hub's folder, not the link (#460).
Place place_of_file(fs::path& file) {
  if (const json h = hub_at(file.parent_path(), false); h.is_object()) {
    const Place hub = hub_place(h);
    if (!inside(file, hub.root))
      file = hub.root / (real_path(file.parent_path()) / file.filename()).lexically_relative(real_path(hub.root));
    return hub;
  }
  const fs::path root = workspace_of(file);
  return {"folder", root, folder_name(root)};
}

namespace {

json read_store(const std::string& name) {
  std::ifstream in(paperboat_home() / name);
  json v = in ? json::parse(in, nullptr, false) : json();
  return v.is_object() ? v : json::object();
}

// Whole or not at all (write_file): a reader never sees half of it.
void write_store(const std::string& name, const json& value) {
  const fs::path file = paperboat_home() / name;
  fs::create_directories(file.parent_path());
  write_file(file, value.dump(2) + '\n');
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
    std::lock_guard lock(server_state().workspace.store_mutex);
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

}  // namespace

json op_recent() { return {{"version", 1}, {"recent", recent_list()}, {"home", home_dir()}}; }

// One entry gone ({kind, path}: a folder that is gone), or every one (Clear recent).
json op_recent_forget(const json& in) {
  {
    std::lock_guard lock(server_state().workspace.store_mutex);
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

// Where the pinned runs of a folder or a hub are (pins.hpp).
Pins pins_of(const Place& place) {
  const fs::path root = real_path(place.root);
  return {root, (place.kind == "hub" ? root / ".paperboat" / "articula" : root / ".articula") / "runs"};
}

// Where the Boards of a folder or a hub are (boards.hpp); none on the Start page.
std::optional<Boards::Place> boards_of(const Place& place) {
  if (place.kind.empty()) return std::nullopt;
  const fs::path root = real_path(place.root);
  if (!place.example)
    return Boards::Place{root, place.kind == "hub" ? ".paperboat/articula/boards" : ".articula/boards"};
  const fs::path cache = paperboat_home() / "cache" / "articula";
  std::error_code ec;
  fs::create_directories(cache, ec);
  return Boards::Place{cache, "boards/" + allow::sha256(root.string()).substr(0, 16), true};
}

// An example opened in place (paperboat#75) is read-only: omc gets it read-only (the lease's default; a
// container enforces it), and it stays out of the recent list (its Copy is the user's).
json work_in(Omc& omc, const Place& given) {
  Place next = given;
  example_folders(true);  // the examples as they are now: one may have been fetched since
  if (!next.kind.empty()) next.example = example_at(next.root);
  bool other = false;
  {
    std::lock_guard lock(server_state().workspace.mutex);
    other = server_state().workspace.place.root != next.root;
    server_state().workspace.place = next;
  }
  if (other) {  // the runs were of the folder that was open; those pinned in this one are there
    clear_prepared();
    if (next.kind.empty() || next.example) server_state().kept.clear();
    else {
      // those pinned before the folder was a hub come along
      if (next.kind == "hub") pins_of(next).take_in(real_path(next.root) / ".articula" / "runs");
      server_state().kept.open(pins_of(next), next.root);
    }
  }
  server_state().boards.open(boards_of(next));
  omc.set_project(next.root, !next.example);
  // what the trash has kept longer than it keeps things leaves as the folder opens
  if (!next.kind.empty() && !next.example) {
    try {
      const auto keep = next.kind == "hub" ? trash::kept_in_hub(next.root) : trash::kept_in_folder;
      if (keep) trash_here().clear(*keep);
    } catch (const std::exception& e) {
      std::cerr << "articula: trash: " << e.what() << "\n";
    }
  }
  ++server_state().workspace.opened;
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
    if (h.value("missing", false) && !h.contains("problem"))
      throw say("articula.msg.hub-folder-missing", {{"name", h.value("name", id)}});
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
// switches the workspace to its hub or folder first, so omc sees it. One that isn't there is made for `new` alone: a row
// of a class that somebody else has removed since brings no empty one back (#639). No file: the model the server was
// started on, while its workspace is still open; else none. {file, model, workspace}, and `made` where a file is new.
// With `unread`, a file that omc can't read, for a typing mistake or as it has no class, is opened all the same, to be
// corrected in Text: `model` is then its file's name, and `unread` what omc says of the text.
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
  const bool made = !fs::exists(file);
  // New model: a name that is there is refused, not opened as if it had been made
  if (!made && in.value("new", false)) throw say("articula.msg.already-exists", {{"path", file.string()}});
  if (made && file != session.file && !in.contains("content") && !in.value("new", false))
    throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  // where it lives, when the open workspace doesn't hold it: a hub's file may go by another path from here on
  std::optional<Place> opens;
  if (now.kind.empty() || !inside(file, now.root)) opens = place_of_file(file);
  if (in.contains("content") || made) refuse_in_example(file);  // a drop or a new model writes it
  // a new model's file, and the first folder made for it, removed again if the open fails (#382): a new model whose
  // omc can't start leaves nothing behind (a drop's file is the user's, and stays). omc may take minutes to fail, and
  // another window may save into the file meanwhile: then it is the user's work, and stays with its folders.
  const bool new_model = made && !in.contains("content");
  fs::path made_folder;
  for (fs::path d = file.parent_path(); new_model && !d.empty() && !fs::exists(d) && d != d.parent_path();
       d = d.parent_path())
    made_folder = d;
  files::Beneath::to_write(file).make_parents();
  std::string written;  // the new model's text, as this open wrote it
  std::string model;
  json unread;
  // a new model in the open folder is the window's own write: code that was allowed stays so (allow.hpp)
  const auto before = new_model && !now.kind.empty() && inside(file, now.root) ? omc.may_carry() : std::nullopt;
  try {
    if (in.contains("content") && in["content"].is_string()) {
      // a dropped file lands here: never over another one of that name
      const std::string content = in["content"].get<std::string>();
      std::ifstream there = open_file(file);
      const bool same = there && std::string((std::istreambuf_iterator<char>(there)), {}) == content;
      if (there && !same)
        throw say("articula.msg.already-in",
                  {{"name", file.filename().string()}, {"folder", file.parent_path().string()}});
      there.close();
      if (!same) write_file(file, content);
    } else if (!fs::exists(file)) {
      const std::string name = file.stem().string();
      written = "model " + name + "\nend " + name + ";\n";
      write_file(file, written);
    }
    if (now.kind.empty() || !inside(file, now.root)) {
      now = *opens;
      work_in(omc, now);
    }
    try {
      model = load_file(omc, file, [&](const char* stage) {
        if (session.push)
          session.push(
              wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", stage}, {"fraction", 0}}));
      });
    } catch (const std::runtime_error&) {
      if (new_model || !in.value("unread", false)) throw;
      const std::string text = as_read(as_utf8(read_whole(file)));
      const auto turn = omc.alone();  // what omc says of the text is read by a second call
      omc.errors();
      const std::string classes = omc.call("parseString(" + quote(text) + ", " + quote(file.string()) + ")");
      if (!parse_value(classes).items.empty()) throw;  // the fault is elsewhere: in another file of its package, say
      unread = messages_json(omc.messages());
      model = (file.filename() == "package.mo" ? file.parent_path().filename() : file.stem()).string();
      // no name of a class: one is made of it, so that the window's requests for this text are taken (user_model)
      if (parts_of(model).empty() || model.starts_with('.')) {
        for (char& c : model)
          if (!word_byte(c)) c = '_';
        if (parts_of(model).empty()) model.insert(0, "_");  // it starts with a digit, or is a word of the language
      }
    }
  } catch (...) {
    std::error_code ec;
    std::ifstream now_there = open_file(file);
    const bool untouched = now_there && std::string((std::istreambuf_iterator<char>(now_there)), {}) == written;
    now_there.close();
    try {
      if (const auto left = files::Beneath::to_write(file);
          new_model && untouched && left.what() == files::Beneath::What::file)
        left.remove();
    } catch (const std::runtime_error&) {}  // its folder is another one now: it stays there
    // the folders made for it, deepest first, each only while empty; in a shared hub others see them, and they stay
    if (!made_folder.empty() && !server_state().shared)
      for (fs::path d = file.parent_path(); fs::remove(d, ec) && d != made_folder; d = d.parent_path()) {}
    throw;
  }
  if (before) omc.carry(*before);
  if (!now.example && !example_at(file)) remember("file", file, now.hub);
  json out{{"file", file.string()}, {"model", model}, {"workspace", place_json(now)}};
  if (made) out["made"] = true;
  if (!unread.is_null()) out["unread"] = unread;
  return out;
}

json op_workspace() { return place_json(current_place()); }

json op_close_workspace(Omc& omc) { return work_in(omc, {}); }

json op_about() {
  const std::string version = paperboat_version();
  const auto& shared = server_state().shared;
  return json{{"paperboat", version.empty() ? json(nullptr) : json(version)},
              {"shared", shared ? json{{"execute", guests_may_run()}} : json(nullptr)}};
}

json op_apps() { return cli_list("app list"); }

json op_sessions() { return cli_list("session list"); }

// `paperboat list`, for Ctrl K. Null: a Paperboat before 0.16.1 has none, and the page asks again later.
json op_list() {
  json rows = cli_list("list");
  return rows.empty() ? json() : rows;
}

fs::path default_workspace() {
  if (const char* given = std::getenv("ARTICULA_WORKSPACE"); given && *given) return given;
  const char* home = std::getenv("HOME");
  if (!home || !*home) home = std::getenv("USERPROFILE");
  return fs::path(home && *home ? home : ".") / "Documents" / "paperboat" / "articula";
}

fs::path workspace_of(const fs::path& file) {
  fs::path root = fs::is_directory(file) ? file : file.parent_path();
  while (fs::exists(root / "package.mo") && root.has_parent_path() && root.parent_path() != root)
    root = root.parent_path();
  return root;
}

}  // namespace articula
