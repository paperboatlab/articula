// What a guest of a shared hub may do (shared.hpp): a row for every op of the server, the files a guest may name and
// write, the omc expressions that only read, and the writer of the live text held around what writes.

#include "shared.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <mutex>
#include <set>

#include <ixwebsocket/IXHttpClient.h>

#include "articula/omc.hpp"
#include "articula/trash.hpp"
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

// Throws when `at` (a path in_hub gave) is in the hub's packages or in a hub inside the hub.
void refuse_hosts_place(const Shared& shared, const fs::path& at) {
  const std::vector<std::string> packages = own_packages(shared.root);
  fs::path down = shared.root;
  std::string under;
  for (const fs::path& part : at.lexically_relative(shared.root)) {
    if (part == ".") continue;
    down /= part;
    under += (under.empty() ? "" : "/") + lower(part.generic_string());
    if (std::find(packages.begin(), packages.end(), under) != packages.end() ||
        fs::exists(down / ".paperboat" / "hub.toml"))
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

bool runs(const Shared& shared, const json&) {
  if (!shared.run) throw say("articula.msg.needs-run");
  return false;
}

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

// Track 5's op: it writes nothing.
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

bool example_copy_rule(const Shared& shared, const json& in) {
  written(shared, in.value("to", ""));
  return true;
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
         {"about", "build_fresh", "cancel", "code", "config", "diagram", "examples", "get_messages", "icon",
          "parse_text", "recent", "settings", "trash_delete", "trash_empty", "trash_list", "tree", "uses", "workspace"})
      rows.emplace(op, reads);
    // a check, which omc screens (guard.hpp)
    for (const char* op : {"check_model", "instantiate_model"}) rows.emplace(op, reads);
    for (const char* op : {"export", "simulate"}) rows.emplace(op, runs);
    for (const char* op : {"add_graphic", "order_icon", "save", "set_icon"}) rows.emplace(op, use_draw);
    for (const char* op : {"allow_code",  // the host's word, and the host of a shared run is a guest too
                           "app_open",
                           "apps",
                           "close_workspace",
                           "connect",
                           "example_open",
                           "hub_files",
                           "hubs",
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
                           "recent_forget",
                           "sessions",
                           "settings_write"})
      rows.emplace(op, host);
    return rows;
  }();
  return table;
}

// ── The hold ──

// {"held": …} to the share's writer: whether it took it.
bool tell_writer(const Shared& shared, const json& said) {
  ix::HttpClient client;
  const auto args = client.createRequest();
  args->extraHeaders[kSharedHeader] = shared.token;
  args->extraHeaders["Content-Type"] = "application/json";
  args->connectTimeout = 5;
  args->transferTimeout = 5;
  args->followRedirects = false;  // the token goes nowhere else
  const auto answer = client.post(shared.hold_url, said.dump(), args);
  return answer && answer->errorCode == ix::HttpErrorCode::Ok && answer->statusCode / 100 == 2;
}

}  // namespace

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
  return Shared{token, env("ARTICULA_SHARED_RUN") == "1", env("ARTICULA_HOLD_URL"), real_path(root), homes};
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
  json kept;
  if (has_text) kept = std::exchange((*result)["text"], nullptr);
  if (has_head) kept = std::exchange((*result)["head"], nullptr);
  show(shared, message);
  if (has_text) message["result"]["text"] = std::move(kept);
  if (has_head) {
    json head = json::object();
    for (const auto& [file, text] : kept.items()) head[shown(shared, file)] = text;
    message["result"]["head"] = std::move(head);
  }
  return message;
}

bool shared_server() { return server_state().shared.has_value(); }

bool guests_may_not_run() {
  const auto& shared = server_state().shared;  // the environment no longer says once the server runs
  return shared && !shared->run;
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
  return row == rules().end() ? host(shared, request) : row->second(shared, request);
}

std::vector<std::string> guest_rows() {
  std::vector<std::string> out;
  for (const auto& [op, rule] : rules()) out.push_back(op);
  return out;
}

void guest_http(const Shared& shared, std::string_view method, std::string_view path, const std::string& name) {
  if (path == "/api/screenshot" && method == "GET") return;
  if (path == "/api/screenshot" && method == "POST") return refuse_hosts_place(shared, shared.root / "screenshots");
  if (path == "/api/file" && method == "GET") return void(hub_path(shared, name, true));
  if ((method != "GET" && method != "HEAD") || path.starts_with("/api/")) throw say("articula.msg.host-only");
}

json guest_result(const Shared& shared, const std::string& op, json result) {
  if (op != "recent") return result;
  json kept = json::array();
  for (const json& entry : result.value("recent", json::array()))
    if (in_hub(shared, entry.value("path", ""))) kept.push_back(entry);
  return {{"version", result.value("version", 1)}, {"recent", kept}};
}

// getModelInstance takes a modifier as text, which omc evaluates: a guest names the class alone.
bool reads_only(std::string_view expr) {
  static const std::set<std::string_view> reading = {"getAnnotationModifierValue",
                                                     "getAnnotationNamedModifiers",
                                                     "getClassComment",
                                                     "getClassNames",
                                                     "getClassRestriction",
                                                     "getComponentAnnotations",
                                                     "getComponentModifierNames",
                                                     "getComponentModifierValue",
                                                     "getComponents",
                                                     "getConnectionCount",
                                                     "getDerivedClassModifierValue",
                                                     "getDiagramAnnotation",
                                                     "getDocumentationAnnotation",
                                                     "getErrorString",
                                                     "getIconAnnotation",
                                                     "getImportCount",
                                                     "getInheritedClasses",
                                                     "getModelInstance",
                                                     "getNthComponentCondition",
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
                                                     "list",
                                                     "uriToFilename"};
  const auto call = plain_call(expr);
  return call && reading.contains(call->function) && (call->function != "getModelInstance" || of_one_class(*call));
}

std::optional<Loaded::File> Loaded::read(const fs::path& file) {
  std::error_code ec;
  const auto time = fs::last_write_time(file, ec);
  if (ec) return std::nullopt;
  std::ifstream in(file, std::ios::binary);
  if (!in) return std::nullopt;
  const std::string bytes{std::istreambuf_iterator<char>(in), {}};
  return File{time, bytes.size(), std::hash<std::string>{}(bytes)};
}

void Loaded::reading(const fs::path& file) {
  const fs::path at = file.lexically_normal(), rel = at.lexically_relative(root_);
  if (rel.empty() || *rel.begin() == "..") return;  // an installed library's: not the hub's to change
  std::vector<fs::path> files{at};
  std::error_code ec;
  if (at.filename() == "package.mo")
    for (fs::recursive_directory_iterator it(at.parent_path(), ec), end; it != end; it.increment(ec))
      if (it->path().filename().string().starts_with('.')) it.disable_recursion_pending();
      else if (it->path().extension() == ".mo" && it->path() != at) files.push_back(it->path());
  const std::lock_guard lock(mutex_);
  for (const fs::path& f : files)
    if (const auto is = read(f)) files_[f] = *is;
}

void Loaded::refresh(Omc& omc) {
  const std::lock_guard one(refreshing_);
  std::vector<fs::path> changed;
  {
    const std::lock_guard lock(mutex_);
    for (auto& [file, was] : files_) {
      std::error_code ec;
      const auto time = fs::last_write_time(file, ec);
      const auto size = ec ? 0 : fs::file_size(file, ec);
      if (ec || (time == was.time && size == was.size)) continue;
      const auto is = read(file);
      if (!is) continue;
      if (is->bytes != was.bytes) changed.push_back(file);
      was = *is;
    }
  }
  // a package before what is in it: loading it reads its folder again
  std::ranges::stable_sort(changed, {}, [](const fs::path& p) { return std::distance(p.begin(), p.end()); });
  if (changed.empty()) return;
  try {
    for (const fs::path& file : changed) omc.call("loadFile(" + quote(file.string()) + ")");
    // what omc said of a half-typed file is nobody's to read: not the Console's, not the next check's
    omc.call("getErrorString()");
  } catch (const std::exception& e) {
    std::cerr << "articula: the hub's changed files were not all loaded again: " << e.what() << '\n';
  }
}

// A `true` the writer didn't take gets no `false`: the writer counts them, and one too many would let go another op's
// hold. Should it have heard after all, it lets go by itself after its own time.
Held::Held(const Shared& shared) : shared_(shared) {
  if (!tell_writer(shared_, {{"held", true}})) throw say("articula.msg.hold-failed");
}

Held::~Held() {
  json said{{"held", false}};
  if (!moved_.empty()) said["moved"] = moved_;
  if (!tell_writer(shared_, said)) std::cerr << "articula: the shared text stays held until the hold runs out\n";
}

void Held::moved(const fs::path& from, const fs::path& to) {
  const auto named = [&](const fs::path& file) {
    return file.lexically_normal().lexically_relative(shared_.root).generic_string();
  };
  if (named(from) != named(to)) moved_.push_back(json::array({named(from), named(to)}));
}

}  // namespace articula
