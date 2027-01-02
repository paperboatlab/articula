// What a guest of a shared hub may do (shared.hpp): a row for every op of the server, the files a guest may name and
// write, the omc expressions that only read, and the writer of the live text held around what writes.

#include "shared.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <mutex>
#include <set>
#include <utility>

#include <ixwebsocket/IXHttpClient.h>

#include "guest_list.hpp"
#include "results.hpp"
#include "state.hpp"

namespace articula {

namespace {

// ── Files a guest names ──

// The hub's file or folder `given` names, as an op will read it: absolute, or (`relative`: the op takes it so) from the
// hub's folder. None when it is outside the hub, has a `..`, is or passes a link, or is hidden (.paperboat, .git).
std::optional<fs::path> in_hub(const Shared& shared, const std::string& given, bool relative = false) {
  const fs::path named(given);
  if (given.empty() || given.starts_with('~') || given.find('\0') != std::string::npos ||
      (!relative && !named.is_absolute()) ||
      std::any_of(named.begin(), named.end(), [](const fs::path& part) { return part == ".."; }))
    return std::nullopt;
  fs::path at = (shared.root / named).lexically_normal();
  if (!at.has_filename()) at = at.parent_path();
  const fs::path rel = at.lexically_relative(shared.root);
  std::error_code ec;
  if (rel.empty() || std::any_of(rel.begin(), rel.end(),
                                 [](const fs::path& part) { return part != "." && part.string().starts_with('.'); }))
    return std::nullopt;
  if (fs::weakly_canonical(at, ec) != at || ec) return std::nullopt;
  return at;
}

fs::path hub_path(const Shared& shared, const std::string& given, bool relative = false) {
  if (const auto at = in_hub(shared, given, relative)) return *at;
  throw say("articula.msg.outside-workspace", {{"path", given}, {"root", shared.root.string()}});
}

fs::path hub_model(const Shared& shared, const std::string& given, bool relative = false) {
  const fs::path at = hub_path(shared, given, relative);
  if (at.extension() != ".mo") throw say("articula.msg.not-mo", {{"name", at.filename().string()}});
  return at;
}

// ── What only the host writes ──

std::string lower(std::string s) {
  for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return s;
}

// What each `path = "…"` in hub.toml names, wherever it stands. Read by hand: libstdc++'s regex calls itself for each
// character, and a long line would end the server.
std::vector<std::string> named_paths(std::string_view toml) {
  std::vector<std::string> out;
  const auto skip = [&](std::size_t& i) {
    while (i < toml.size() && std::isspace(static_cast<unsigned char>(toml[i]))) ++i;
  };
  const auto quote = [&](std::size_t i) { return i < toml.size() && (toml[i] == '"' || toml[i] == '\''); };
  for (std::size_t at = toml.find("path"); at != std::string_view::npos; at = toml.find("path", at + 1)) {
    std::size_t i = at + 4;
    if (quote(i)) ++i;  // a quoted key
    skip(i);
    if (i >= toml.size() || toml[i] != '=') continue;
    skip(++i);
    if (!quote(i)) continue;
    const std::size_t end = toml.find_first_of(std::string{toml[i], '\n'}, i + 1);
    if (end != std::string_view::npos && toml[end] == toml[i]) out.emplace_back(toml.substr(i + 1, end - i - 1));
  }
  return out;
}

// The folders of the hub's own packages, from its root, in lower case: `packages/`, and every folder hub.toml names, as
// written and where a link leads. The host's computer installs them, so a guest writes nothing there (Malachite's rule,
// which collab's ./hub keeps for the live text). While hub.toml can't be read, or is empty (a sync client's
// placeholder), the last list read stands; with none, this throws.
std::vector<std::string> own_packages(const fs::path& root) {
  static std::mutex mutex;
  static std::map<fs::path, std::vector<std::string>> read;
  std::ifstream source(root / ".paperboat" / "hub.toml", std::ios::binary);
  const std::string toml{std::istreambuf_iterator<char>(source), {}};
  const std::lock_guard lock(mutex);
  if (toml.find_first_not_of(" \t\r\n") == std::string::npos) {
    if (const auto it = read.find(root); it != read.end()) return it->second;
    throw say("articula.msg.hub-unread");
  }
  std::vector<std::string> names = named_paths(toml), dirs;
  names.emplace_back("packages");
  for (const std::string& name : names) {
    const fs::path written = (root / name).lexically_normal();
    std::error_code ec;
    const fs::path led = fs::canonical(written, ec);
    for (const fs::path& dir : {written, ec ? written : led}) {
      std::string rel = lower(dir.lexically_relative(root).generic_string());
      while (rel.ends_with('/')) rel.pop_back();
      if (!rel.empty() && rel != "." && !rel.starts_with("..")) dirs.push_back(rel);
    }
  }
  return read[root] = dirs;
}

// Whether the folder `dir` is a hub, or nothing can say so: its .paperboat can't be looked into.
bool is_hub(const fs::path& dir) {
  std::error_code ec;
  return fs::status(dir / ".paperboat" / "hub.toml", ec).type() != fs::file_type::not_found;
}

// Throws when `at` (a path in_hub gave) is in the hub's packages or in a hub inside the hub.
void refuse_hosts_place(const Shared& shared, const fs::path& at) {
  const std::vector<std::string> packages = own_packages(shared.root);
  fs::path down = shared.root;
  std::string under;
  for (const fs::path& part : at.lexically_relative(shared.root)) {
    if (part == ".") continue;
    down /= part;
    under += (under.empty() ? "" : "/") + lower(part.generic_string());
    if (std::find(packages.begin(), packages.end(), under) != packages.end() || is_hub(down))
      throw say("articula.msg.hub-packages", {{"path", at.string()}});
  }
}

// The same for a folder that goes or comes back whole (`contents`: what it holds): nothing of the host's inside it.
void refuse_holding_hosts_place(const Shared& shared, const fs::path& at, const fs::path& contents) {
  refuse_hosts_place(shared, at);
  const auto refuse = [&] { throw say("articula.msg.hub-packages", {{"path", at.string()}}); };
  const std::string under = lower(at.lexically_relative(shared.root).generic_string()) + "/";
  for (const std::string& dir : own_packages(shared.root))
    if (dir.starts_with(under)) refuse();
  std::error_code ec;
  if (!fs::is_directory(contents, ec)) return;
  for (const auto& entry : fs::recursive_directory_iterator(contents))
    if (entry.path().filename() == "hub.toml" && entry.path().parent_path().filename() == ".paperboat") refuse();
}

// A file or folder of the hub that a guest's op writes.
fs::path written(const Shared& shared, const std::string& given, bool relative = false) {
  const fs::path at = hub_path(shared, given, relative);
  refuse_hosts_place(shared, at);
  return at;
}

// ── omc expressions ──

// One call of one function, its arguments plain: names, numbers and strings, each perhaps named (`recursive=true`).
// Nothing in them is a call, so omc evaluates nothing of the guest's.
struct Call {
  std::string function;
  std::vector<std::string_view> args;  // as written
};

std::optional<Call> plain_call(std::string_view s) {
  std::size_t i = 0;
  const auto at = [&](auto&& is) { return i < s.size() && is(static_cast<unsigned char>(s[i])); };
  const auto space = [&] {
    while (at([](int c) { return std::isspace(c); })) ++i;
  };
  const auto take = [&](char c) {
    space();
    return i < s.size() && s[i] == c && ++i;
  };
  const auto quoted = [&] {  // from the quote at i to its pair, escapes skipped
    for (const char quote = s[i++]; i < s.size(); ++i)
      if (s[i] == '\\') ++i;
      else if (s[i] == quote) return ++i, true;
    return false;
  };
  const auto word = [&] {
    if (!at([](int c) { return std::isalpha(c) || c == '_'; })) return false;
    while (at([](int c) { return std::isalnum(c) || c == '_'; })) ++i;
    return true;
  };
  const auto digits = [&] {
    if (!at([](int c) { return std::isdigit(c); })) return false;
    while (at([](int c) { return std::isdigit(c); })) ++i;
    return true;
  };
  const auto value = [&] {
    space();
    if (i < s.size() && s[i] == '"') return quoted();
    if (i < s.size() && (s[i] == '-' || std::isdigit(static_cast<unsigned char>(s[i])))) {
      if (s[i] == '-') ++i;
      if (!digits()) return false;
      if (i < s.size() && s[i] == '.' && (++i, !digits())) return false;
      if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
        if (++i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
        return digits();
      }
      return true;
    }
    do {  // a name: identifiers, plain or 'quoted', joined by dots
      if (i < s.size() && s[i] == '\'' ? !quoted() : !word()) return false;
    } while (i < s.size() && s[i] == '.' && ++i);
    return true;
  };

  Call call;
  space();
  const std::size_t start = i;
  if (!word()) return std::nullopt;
  call.function = s.substr(start, i - start);
  if (!take('(')) return std::nullopt;
  if (!take(')')) {
    do {
      space();
      const std::size_t from = i;
      if (!value() || (take('=') && !value())) return std::nullopt;
      call.args.push_back(s.substr(from, i - from));
    } while (take(','));
    if (!take(')')) return std::nullopt;
  }
  space();
  return i == s.size() ? std::optional(call) : std::nullopt;
}

// A call of a class and nothing else: `f(Pkg.Model)`.
bool of_one_class(const Call& call) {
  if (call.args.size() != 1) return false;
  const auto first = static_cast<unsigned char>(call.args[0].front());
  return (std::isalpha(first) || first == '_' || first == '\'') && call.args[0].find('=') == std::string_view::npos;
}

// ── The table ──

// A row: throws the refusal; true when the op can write a .mo file of the hub.
using Rule = bool (*)(const Shared&, const json&);

bool reads(const Shared&, const json&) { return false; }
bool host(const Shared&, const json&) { throw say("articula.msg.host-only"); }
bool use_draw(const Shared&, const json&) { throw say("articula.msg.use-draw"); }

// What the front says of who asks, for this thread (Asking); none: the share's one word.
thread_local std::optional<bool> asking;

bool may_run(const Shared& shared) { return asking.value_or(shared.run); }

bool runs(const Shared& shared, const json&) {
  if (!may_run(shared)) throw say("articula.msg.needs-run");
  return false;
}

// the word of a guest who may run code, kept for this share
bool allows(const Shared& shared, const json& in) { return runs(shared, in); }

// The hub's Boards are everybody's, as its models are, and no .mo file.
bool boards(const Shared&, const json&) { return false; }

// The file a `loadFile` argument names: a string with no escape but `\\` and `\"`, so that what is checked is what omc
// reads. None else.
std::optional<std::string> file_of(std::string_view arg) {
  if (arg.size() < 2 || arg.front() != '"' || arg.back() != '"') return std::nullopt;
  std::string file;
  for (std::size_t i = 1; i + 1 < arg.size(); ++i) {
    if (arg[i] == '\\' && (++i + 1 >= arg.size() || (arg[i] != '\\' && arg[i] != '"'))) return std::nullopt;
    file += arg[i];
  }
  return file;
}

bool omc_rule(const Shared& shared, const json& in) {
  const auto expr = in.find("expr");
  if (expr != in.end() && expr->is_string()) {
    const std::string& text = expr->get_ref<const std::string&>();
    if (reads_only(text)) return false;
    if (const auto call = plain_call(text)) {
      // a check: omc runs nothing for it that writes or runs something (guard.hpp)
      if (of_one_class(*call) && (call->function == "checkModel" || call->function == "instantiateModel")) return false;
      // loading evaluates nothing: an installed library by its name, or a model file of the hub
      if (of_one_class(*call) && call->function == "loadModel") return false;
      if (call->function == "loadFile" && call->args.size() == 1) {
        const auto file = file_of(call->args[0]);
        const auto at = file ? in_hub(shared, *file) : std::nullopt;
        if (!at) throw say("articula.msg.host-only");
        if (at->extension() != ".mo") throw say("articula.msg.not-mo", {{"name", at->filename().string()}});
        return false;
      }
    }
  }
  return use_draw(shared, in);
}

// A file that isn't there yet (a new model), or one dropped on the window, is written.
bool open_rule(const Shared& shared, const json& in) {
  const auto file = in.find("file");
  if (file == in.end() || !file->is_string() || file->get_ref<const std::string&>().empty())
    return in.contains("content");
  const fs::path at = hub_model(shared, file->get<std::string>(), true);
  if (!in.contains("content") && fs::exists(at)) return false;
  refuse_hosts_place(shared, at);
  return true;
}

// Outside the hub, op_read_file reads an installed library's file and nothing else.
bool read_file_rule(const Shared& shared, const json& in) {
  const std::string file = in.value("file", "");
  const fs::path named = fs::path(file).lexically_normal(), rel = named.lexically_relative(shared.root);
  if (!named.is_absolute() || (!rel.empty() && *rel.begin() != "..")) hub_path(shared, file);
  return false;
}

bool read_data_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("file", ""), true);
  return false;
}

bool git_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("root", ""));
  return false;
}

// The diagram's edit in the live text, which the page changes itself: it writes nothing.
bool draw_rule(const Shared& shared, const json& in) {
  hub_model(shared, in.value("path", ""));
  return false;
}

// create, duplicate, rename, delete: a class's file.
bool class_rule(const Shared& shared, const json& in) {
  refuse_hosts_place(shared, hub_model(shared, in.value("file", "")));
  return true;
}

bool move_rule(const Shared& shared, const json& in) {
  written(shared, in.value("targetDir", ""));
  return class_rule(shared, in);
}

bool new_package_rule(const Shared& shared, const json& in) {
  const fs::path parent = written(shared, in.value("parent", ""));
  refuse_hosts_place(shared, (parent / in.value("name", "")).lexically_normal());
  return true;
}

bool delete_package_rule(const Shared& shared, const json& in) {
  const fs::path dir = hub_path(shared, in.value("dir", ""));
  refuse_holding_hosts_place(shared, dir, dir);
  return true;
}

// The Undo of a drop: nothing of the host's in what goes.
bool delete_file_rule(const Shared& shared, const json& in) {
  const fs::path at = hub_path(shared, in.value("file", ""));
  refuse_holding_hosts_place(shared, at, at);
  return true;
}

// Of the examples a guest is told of; another is answered as one there isn't.
bool example_copy_rule(const Shared& shared, const json& in) {
  written(shared, in.value("to", ""));
  const std::string id = in.value("example", "");
  for (const json& x : guest_result(shared, "examples", op_examples()))
    if (x["id"] == id) return true;
  throw say("articula.msg.no-example", {{"id", id}});
}

// Back where the trash's entry says it was.
bool restore_rule(const Shared& shared, const json& in) {
  const trash::Folder bin(shared.root, shared.root / ".paperboat" / "trash", "Articula");
  const std::string id = in.value("entry", "");
  for (const json& entry : bin.list())
    if (entry.value("id", "") == id)
      refuse_holding_hosts_place(shared, hub_path(shared, entry.value("path", ""), true), bin.dir() / id);
  return true;
}

// The status of the libraries; installing, upgrading and the index are the host's.
bool packages_rule(const Shared& shared, const json& in) {
  if (in.value("action", "status") != "status") host(shared, in);
  return false;
}

// A station's folder holds a copy of the .mo.
bool generate_rule(const Shared& shared, const json& in) {
  runs(shared, in);
  if (in.value("dry", false)) return false;
  written(shared, in.value("out", ""));
  return true;
}

bool transfer_rule(const Shared& shared, const json& in) {
  runs(shared, in);
  return written(shared, in.value("out", ""), true).extension() == ".mo";
}

const std::map<std::string, Rule>& rules() {
  static const std::map<std::string, Rule> table = [] {
    // the ops that name files, or are more than one thing
    std::map<std::string, Rule> rows = {{"create_class", class_rule},
                                        {"delete_class", class_rule},
                                        {"delete_file", delete_file_rule},
                                        {"delete_package", delete_package_rule},
                                        {"draw", draw_rule},
                                        {"duplicate_class", class_rule},
                                        {"example_copy", example_copy_rule},
                                        {"generate", generate_rule},
                                        {"git", git_rule},
                                        {"move_class", move_rule},
                                        {"new_package", new_package_rule},
                                        {"omc", omc_rule},
                                        {"open", open_rule},
                                        {"packages", packages_rule},
                                        {"read_data", read_data_rule},
                                        {"read_file", read_file_rule},
                                        {"rename_class", class_rule},
                                        {"transfer", transfer_rule},
                                        {"trash_restore", restore_rule}};
    // trash_delete and trash_empty only take from the trash
    for (const char* op :
         {"about",      "added",     "build_fresh", "cancel",       "catch_up",    "code",         "components",
          "config",     "diagram",   "examples",    "icon",         "parse_text",  "parts",        "recent",
          "run_result", "runs",      "settings",    "trash_delete", "trash_empty", "trash_list",   "tree",
          "uses",       "workspace", "class_uses",  "folder_parts", "load_part",   "library_parts"})
      rows.emplace(op, reads);
    // a check, which omc screens (guard.hpp)
    for (const char* op : {"check_model", "inputs", "instantiate_model"}) rows.emplace(op, reads);
    for (const char* op : {"export", "run_pin", "runs_remove", "simulate"}) rows.emplace(op, runs);
    for (const char* op :
         {"board_forget_pin", "board_keep_pin", "board_pin", "board_put", "board_remove", "board_rename", "boards"})
      rows.emplace(op, boards);
    for (const char* op : {"put_back", "save", "set_diagram", "set_graphic", "set_icon"}) rows.emplace(op, use_draw);
    rows.emplace("allow_code", allows);
    for (const char* op : {"app_open",
                           "app_reopen",
                           "apps",
                           "close_workspace",
                           "connect",
                           "example_open",
                           "hub_files",
                           "hubs",
                           "list",
                           "make_machine",
                           "manage_runtimes",
                           "open_folder",
                           "open_packages",
                           "open_simplicial",
                           "package_check",
                           "package_install",
                           "package_install_made",
                           "package_install_state",
                           "package_make",  // making and packing: as Julix and Malachite answer a guest
                           "package_pack",
                           "package_plan",
                           "prepare_save",  // no shared hub saves: its live text has every edit
                           "recent_forget",
                           "save_prepared",
                           "save_typed",
                           "saved_prepared",
                           "sessions",
                           "settings_write"})
      rows.emplace(op, host);
    return rows;
  }();
  return table;
}

// ── The hold ──

// `said` to the share's writer: the status it answered with, 0 where it didn't.
int tell_writer(const Shared& shared, const json& said) {
  ix::HttpClient client;
  const auto args = client.createRequest();
  args->extraHeaders[kSharedHeader] = shared.token;
  args->extraHeaders["Content-Type"] = "application/json";
  args->connectTimeout = 5;
  args->transferTimeout = 5;
  args->followRedirects = false;  // the token goes nowhere else
  const auto answer = client.post(shared.hold_url, said.dump(), args);
  return answer && answer->errorCode == ix::HttpErrorCode::Ok ? answer->statusCode : 0;
}

bool took(int status) { return status / 100 == 2; }

// {"may": …, "session": …}: 200 while they may run code, 403 once not; 200 where there is no front to ask.
int ask_may(const Shared& shared, const Person& who) {
  if (shared.hold_url.empty() || who.id.empty()) return 200;
  return tell_writer(shared, {{"may", who.id}, {"session", who.session}});
}

}  // namespace

bool still_may_run(const Shared& shared, const Person& who) { return took(ask_may(shared, who)); }

bool may_go_on(const Shared& shared, const Person& who) { return ask_may(shared, who) != 403; }

std::optional<Shared> shared_from_env(const fs::path& root) {
  const auto env = [](const char* name) {
    const char* v = std::getenv(name);
    return std::string(v ? v : "");
  };
  const std::string token = env("ARTICULA_SHARED_TOKEN");
  if (token.empty()) return std::nullopt;
  std::vector<std::string> homes;
  if (const std::string home = home_dir(); home.size() > 1) {
    homes = {home};
    if (const std::string real = real_path(home).string(); real != home) homes.push_back(real);
  }
  return Shared{token, env("ARTICULA_SHARED_RUN") == "1", env("ARTICULA_HOLD_URL"), real_path(root),
                homes, env("ARTICULA_LIVE_WRITES")};
}

// ── Paths ──

namespace {

// The hub's folder as a guest sees it.
std::string shown_root(const Shared& shared) { return "/" + shared.root.filename().string(); }

// Whether what stands at `at` goes on a file name: the path before it is then only how another one starts.
bool goes_on(std::string_view text, std::size_t at) {
  const auto name = [&](std::size_t i) {
    if (i >= text.size()) return false;
    const auto c = static_cast<unsigned char>(text[i]);
    return std::isalnum(c) || c == '_' || c == '-' || c >= 0x80;
  };
  return name(at) || (at < text.size() && text[at] == '.' && name(at + 1));
}

// `text` with the host's paths as a guest sees them, wherever in it they stand. Each both as the computer writes it
// and with `/`, as omc does: the two differ on Windows.
std::string shown(const Shared& shared, const std::string& text) {
  std::vector<std::pair<std::string, std::string>> said;
  const auto say = [&](const fs::path& path, const std::string& as) {
    said.emplace_back(path.string(), as);
    said.emplace_back(path.generic_string(), as);
  };
  say(shared.root, shown_root(shared));
  for (const std::string& home : shared.home) say(home, "~");
  std::ranges::sort(said, [](const auto& a, const auto& b) { return a.first.size() > b.first.size(); });
  std::string out;
  std::size_t done = 0;
  while (true) {
    std::size_t at = std::string::npos, size = 0;
    const std::string* as = nullptr;
    for (const auto& [path, named] : said)  // the first of them; the longest of those starting there
      for (std::size_t i = text.find(path, done); i != std::string::npos && i < at; i = text.find(path, i + 1))
        if (!goes_on(text, i + path.size())) at = i, size = path.size(), as = &named;
    if (!as) return out.append(text, done);
    out.append(text, done, at - done) += *as;
    done = at + size;
  }
}

void show(const Shared& shared, json& value) {
  if (value.is_string()) {
    value = shown(shared, value.get_ref<const std::string&>());
  } else if (value.is_structured()) {
    for (json& each : value) show(shared, each);
    if (!value.is_object()) return;
    std::vector<std::string> paths;  // a key that is a path
    for (const auto& [key, each] : value.items())
      if (key.find('/') != std::string::npos) paths.push_back(key);
    for (const std::string& key : paths) {
      json each = std::move(value[key]);
      value.erase(key);
      value[shown(shared, key)] = std::move(each);
    }
  }
}

}  // namespace

std::string host_path(const Shared& shared, std::string path) {
  const std::string named = shown_root(shared);
  if (path == named || path.starts_with(named + "/")) return shared.root.string() + path.substr(named.size());
  return path;
}

json host_paths(const Shared& shared, json request) {
  // the fields that name a file or a folder; a `text`, and what a drawing writes (`edit`), goes into a file
  for (const char* key :
       {"file", "targetDir", "parent", "dir", "to", "out", "folder", "path", "from", "source", "root", "workspace"})
    if (const auto at = request.find(key); at != request.end() && at->is_string())
      *at = host_path(shared, at->get<std::string>());
  // a library's file is read by the ~ it was shown with
  if (const auto file = request.find("file");
      request.value("op", "") == "read_file" && file != request.end() && file->is_string() && !shared.home.empty())
    if (const std::string at = file->get<std::string>(); at.starts_with("~/")) *file = shared.home[0] + at.substr(1);
  // an omc call names a file in a string of its own
  if (const auto expr = request.find("expr"); expr != request.end() && expr->is_string()) {
    std::string said = expr->get<std::string>();
    // with / : in an omc string a \ begins an escape
    const std::string named = "\"" + shown_root(shared), root = "\"" + shared.root.generic_string();
    for (std::size_t i = said.find(named); i != std::string::npos; i = said.find(named, i + 1)) {
      const std::size_t end = i + named.size();
      if (end < said.size() && (said[end] == '/' || said[end] == '"')) said.replace(i, named.size(), root);
    }
    *expr = said;
  }
  return request;
}

json guest_paths(const Shared& shared, json message, std::string_view op) {
  const auto result = message.find("result");
  const bool object = result != message.end() && result->is_object();
  // a file's own text goes as it is: a path in it is what its writer typed
  const bool has_text =
      object && result->contains("text") && (op == "read_file" || op == "config" || op == "read_data" || op == "draw");
  const bool has_head = object && result->contains("head") && op == "git";  // {file: its text at the last commit}
  const char* const board = op == "boards" ? "files" : op.starts_with("board_") ? "conflict" : nullptr;
  const bool has_board = object && board && result->contains(board);
  json kept;
  if (has_board) kept = std::exchange((*result)[board], nullptr);
  if (has_text) kept = std::exchange((*result)["text"], nullptr);
  if (has_head) kept = std::exchange((*result)["head"], nullptr);
  show(shared, message);
  if (has_board) message["result"][board] = std::move(kept);
  if (has_text) message["result"]["text"] = std::move(kept);
  if (has_head) {
    json head = json::object();
    for (const auto& [file, text] : kept.items()) head[shown(shared, file)] = text;
    message["result"]["head"] = std::move(head);
  }
  return message;
}

bool shared_server() { return server_state().shared.has_value(); }

Asking::Asking(std::optional<bool> may) : before_(std::exchange(asking, may)) {}
Asking::~Asking() { asking = before_; }

bool guests_may_run() {
  const auto& shared = server_state().shared;
  return shared && may_run(*shared);
}

std::string live_writes_path() {
  const auto& shared = server_state().shared;
  return shared ? shared->live_writes : std::string();
}

bool guests_may_not_run() {
  const auto& shared = server_state().shared;  // the environment no longer says once the server runs
  return shared && !may_run(*shared);
}

bool token_matches(const Shared& shared, std::string_view given) {
  if (shared.token.empty()) return false;
  unsigned differs = given.size() != shared.token.size();
  for (std::size_t i = 0; i < given.size(); ++i)
    differs |= static_cast<unsigned char>(given[i] ^ shared.token[i % shared.token.size()]);
  return differs == 0;
}

bool guest_op(const Shared& shared, const json& request) {
  const auto row = rules().find(request.value("op", ""));
  const bool writes = row == rules().end() ? host(shared, request) : row->second(shared, request);
  // a class's file, which omc reads again where it holds another one's (load_own_file): a model of the hub
  if (const auto from = request.find("from"); from != request.end() && from->is_string())
    hub_model(shared, from->get<std::string>());
  return writes;
}

bool only_the_hosts(const Shared& shared, const fs::path& at) {
  try {
    refuse_hosts_place(shared, at);
  } catch (const Said&) {
    return true;
  }
  return false;
}

std::vector<std::string> guest_rows() {
  std::vector<std::string> out;
  for (const auto& [op, rule] : rules()) out.push_back(op);
  return out;
}

namespace {

// The hubs inside the hub at `root`, by their paths from it; and a folder that can't be looked into, as nothing says what
// is in it: that one alone, the walk goes on beside it. A link is none of the hub's folders.
std::vector<std::string> inner_hubs(const fs::path& root) {
  std::vector<std::string> out;
  for (std::vector<fs::path> left{root}; !left.empty();) {
    const fs::path dir = std::move(left.back());
    left.pop_back();
    std::error_code ec;
    for (fs::directory_iterator at(dir, ec), end; !ec && at != end; at.increment(ec)) {
      std::error_code gone;
      if (at->path().filename().string().starts_with('.') ||
          at->symlink_status(gone).type() != fs::file_type::directory)
        continue;
      if (is_hub(at->path())) out.push_back(at->path().lexically_relative(root).generic_string());
      else left.push_back(at->path());
    }
    if (!ec) continue;
    if (dir == root) throw say("articula.msg.hub-unread");
    out.push_back(dir.lexically_relative(root).generic_string());
  }
  return out;
}

}  // namespace

std::vector<std::string> hosts_places(const Shared& shared) {
  using Clock = std::chrono::steady_clock;
  static std::mutex mutex;
  static std::map<fs::path, std::pair<Clock::time_point, std::vector<std::string>>> found;
  std::vector<std::string> out = own_packages(shared.root);
  const std::lock_guard lock(mutex);
  // a run is saved in many requests, and only the host makes a hub inside the hub: they aren't looked for in each
  const auto known = found.find(shared.root);
  if (known == found.end() || Clock::now() - known->second.first > std::chrono::seconds(3))
    found[shared.root] = {Clock::now(), inner_hubs(shared.root)};
  const auto& inner = found[shared.root].second;
  out.insert(out.end(), inner.begin(), inner.end());
  return out;
}

void guest_http(const Shared& shared, std::string_view method, std::string_view path, const std::string& name) {
  if (path == "/api/screenshot" && method == "GET") return;
  if (path == "/api/screenshot" && method == "POST") return refuse_hosts_place(shared, shared.root / "screenshots");
  if (path == "/api/file" && method == "GET") return void(hub_path(shared, name, true));
  // a drop from outside: a place a guest writes, as for a new model
  if (path == "/api/add" && method == "POST") {
    // a name with a dot at its start is never a guest's (in_hub): refused by the name, not as a place outside
    for (const fs::path& part : fs::path(name))
      if (const std::string s = part.string(); s.starts_with('.') && s != "." && s != "..")
        throw say("articula.msg.drop-name", {{"name", name}});
    return void(written(shared, name, true));
  }
  if (path == "/api/shape-file" && method == "GET") return;       // a run's own, which shape_file gave a guest
  if (path == "/api/library-picture" && method == "GET") return;  // library_picture keeps the host's to the host
  if (Results::serves(path)) return;                              // the hub's results files, with a guest's rights
  if ((method != "GET" && method != "HEAD") || path.starts_with("/api/")) throw say("articula.msg.host-only");
}

namespace {

// The Modelica libraries a guest may hear of: omc's own, those omc has loaded, those Paperboat tells them of (GuestList),
// and those a file of the hub asks for, by its `uses` or by the package in hub.toml that brings them.
class GuestLibraries {
 public:
  GuestLibraries(const Shared& shared, const std::set<std::string>& loaded)
      : root_(shared.root), loaded_(loaded), known_(GuestList::ask(shared.root)) {}
  // `brings`: the package it comes in, where that is known: a package with one library has no row for the library.
  bool operator()(const std::string& library, std::string brings = {}) {
    if (comes_with_omc(library) || loaded_.contains(library) || known_.library(library)) return true;
    if (!used_) used_ = libraries_used(root_), asked_ = packages_asked_for(root_), owned_ = owned_libraries();
    if (const auto owner = owned_.find(library); brings.empty() && owner != owned_.end()) brings = owner->second;
    return used_->contains(library) || package(brings);
  }
  bool package(const std::string& name) const { return known_.package(name) || asked_.contains(name); }

 private:
  const fs::path root_;
  const std::set<std::string>& loaded_;
  const GuestList known_;
  std::optional<std::set<std::string>> used_;  // read when a name isn't known otherwise, as `asked_` and `owned_`
  std::set<std::string> asked_;
  std::map<std::string, std::string> owned_;
};

// Paperboat's examples and the hub's own, with no path of the host's and nothing to install with. From a Paperboat that
// doesn't say which those are: the ones it ships and the ones in the hub's folder.
json guest_examples(const Shared& shared, const json& all) {
  const auto known = GuestList::ask(shared.root);
  json out = json::array();
  for (const json& x : all) {
    if (!x.is_object() || !x.contains("id") || !x["id"].is_string()) continue;
    const auto at = x.find("path");  // null for one of a package that isn't installed
    const std::string id = x["id"], path = at != x.end() && at->is_string() ? at->get<std::string>() : "";
    const bool named = known.told() ? known.example(id)
                                    : x.value("source", "") == "examples" ||
                                          (!path.empty() && in_hub(shared, real_path(path).string()));
    if (!named) continue;
    json row = json::object();
    for (const char* key : {"id", "name", "app", "description", "source", "package", "version"})
      if (x.contains(key)) row[key] = x[key];
    out.push_back(std::move(row));
  }
  return out;
}

}  // namespace

json guest_result(const Shared& shared, const std::string& op, json result, const std::set<std::string>& loaded) {
  if (op == "examples") return guest_examples(shared, result);
  if (op == "icon") return guest_icon(std::move(result));
  if (op == "example_copy") return {{"path", result.value("path", "")}};  // the new folder, not where it came from
  if (op == "packages" || op == "library_parts") {
    json kept = json::array();
    GuestLibraries named(shared, loaded);
    for (const json& library : result.value("libraries", json::array()))
      if (named(library.value("name", ""))) kept.push_back(library);
    if (op == "library_parts") told_guests(kept);
    result["libraries"] = std::move(kept);
    return result;
  }
  if (op != "recent") return result;
  json kept = json::array();
  for (const json& entry : result.value("recent", json::array()))
    if (in_hub(shared, entry.value("path", ""))) kept.push_back(entry);
  return {{"version", result.value("version", 1)}, {"recent", kept}};
}

std::optional<json> guest_news(const Shared& shared, json message, const std::set<std::string>& loaded) {
  if (message.value("op", "") == "packages") {
    GuestLibraries named(shared, loaded);
    const std::string package = message["package"].is_object() ? message["package"].value("name", "") : "";
    bool any = false;
    for (const char* key : {"added", "removed"}) {
      json kept = json::array();
      for (const json& library : message.value(key, json::array()))
        if (named(library.value("name", ""), package)) kept.push_back(library);
      any = any || !kept.empty();
      message[key] = std::move(kept);
    }
    if (!any) return std::nullopt;
    if (!named.package(package)) message["package"] = nullptr;
    return message;
  }
  // The engine's news: why it failed, the folder it ran for and what the host added to it are the host's, and so is a
  // runtime that isn't Paperboat's or the hub's. This server's own is omc.
  const json event = message.value("event", json::object());
  const std::string runtime = event.value("runtime", "");
  if (const std::string name = event.value("event", ""); name == "packages.native_only" || name == "list.changed")
    return std::nullopt;
  if (!runtime.empty() && runtime.substr(0, runtime.find('@')) != "omc" &&
      !GuestList::ask(shared.root).runtime(runtime))
    return std::nullopt;
  json told = json::object();
  for (const char* key : {"event", "engine", "runtime", "backend", "emulated"})
    if (event.contains(key)) told[key] = event[key];
  message["event"] = std::move(told);
  return message;
}

// getModelInstance takes a modifier as text, which omc evaluates: a guest names the class alone.
bool reads_only(std::string_view expr) {
  static const std::set<std::string_view> reading = {"getAnnotationModifierValue",
                                                     "getAnnotationNamedModifiers",
                                                     "getClassComment",
                                                     "getClassNames",
                                                     "getClassRestriction",
                                                     "getComponentModifierNames",
                                                     "getComponentModifierValue",
                                                     "getComponents",
                                                     "getConnectionCount",
                                                     "getDerivedClassModifierValue",
                                                     "getDiagramAnnotation",
                                                     "getDocumentationAnnotation",
                                                     "getElementAnnotation",
                                                     "getErrorString",
                                                     "getIconAnnotation",
                                                     "getImportCount",
                                                     "getInheritedClasses",
                                                     "getModelInstance",
                                                     "getNthConnection",
                                                     "getNthConnectionAnnotation",
                                                     "getNthImport",
                                                     "getParameterNames",
                                                     "getParameterValue",
                                                     "getSimulationOptions",
                                                     "getSourceFile",
                                                     "getVersion",
                                                     "isConnector",
                                                     "isPartial",
                                                     "isReplaceable",
                                                     "list",
                                                     "uriToFilename"};
  const auto call = plain_call(expr);
  return call && reading.contains(call->function) && (call->function != "getModelInstance" || of_one_class(*call));
}

// A `true` the writer didn't take gets no `false`: the writer counts them, and one too many would let go another op's
// hold. Should it have heard after all, it lets go by itself after its own time.
Held::Held(const Shared& shared) : shared_(shared) {
  if (!took(tell_writer(shared_, {{"held", true}}))) throw say("articula.msg.hold-failed");
}

Held::~Held() {
  json said{{"held", false}};
  if (!moved_.empty()) said["moved"] = moved_;
  if (!by_.empty()) said["by"] = by_;
  if (!took(tell_writer(shared_, said))) std::cerr << "articula: the shared text stays held until the hold runs out\n";
}

void Held::moved(const std::vector<Moved>& moved, const std::string& by) {
  moved_ = moved_said(shared_.root, moved);
  if (std::ranges::any_of(moved, [](const Moved& m) { return !m.entry.empty(); })) by_ = by;
}

json moved_said(const fs::path& root, const std::vector<Moved>& moved) {
  const auto named = [&](const fs::path& file) {
    return file.empty() ? json() : json(file.lexically_normal().lexically_relative(root).generic_string());
  };
  json said = json::array();
  for (const Moved& m : moved) {
    json item = json::array({named(m.from), named(m.to)});
    if (!m.entry.empty()) item.push_back(m.entry);
    else if (item[0] == item[1]) continue;
    said.push_back(std::move(item));
  }
  return said;
}

}  // namespace articula
