// The workspace's files: the tree of classes, a class file made, renamed, moved or deleted with its package.order, the
// trash, read and save, the config file, a screenshot, data for an import.

#include "ops.hpp"
#include "shared.hpp"
#include "state.hpp"

#include <cerrno>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <deque>
#include <fstream>
#include <list>
#include <optional>
#include <system_error>

#include "common.hpp"
#include "articula/draw.hpp"
#include "articula/splice.hpp"
#include "articula/uses.hpp"
#include "articula/write.hpp"

namespace articula {

namespace {

// The kind a .mo declares, for the rail's glyph: skip comments, `within` and a leading
// partial/expandable/operator/pure, then take the class keyword.
std::string class_kind(const fs::path& file) {
  std::ifstream in = open_file(file);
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
        word == "package" || word == "type")
      return word;
    return "class";
  }
  return "class";
}

// A package's package.order: the class names in the order it lists them (none when there is no file).
std::vector<std::string> package_order(const fs::path& dir) {
  std::vector<std::string> names;
  std::ifstream in = open_file(dir / "package.order");
  for (std::string line; std::getline(in, line);) {
    const std::size_t first = line.find_first_not_of(" \t\r");
    if (first != std::string::npos) names.push_back(line.substr(first, line.find_last_not_of(" \t\r") - first + 1));
  }
  return names;
}

}  // namespace

bool hidden_name(const std::string& name) {
  return name.starts_with(".") || name == "node_modules" || name.ends_with(".tmp");
}

// The workspace's tree, for the Files rail: every package (a folder with a package.mo) down to its
// classes, and the .mo files beside them. `others`: the other folders and files of the top folder and of each package,
// and all of each such folder (a .mo there too): read-only rows that show here or open in their app. They come below
// the classes of the folder that holds them: before the entry `at`.
json tree_of(const fs::path& root) {
  json entries = json::array(), others = json::array();
  // Deep libraries list whole; the caps only stop a link loop or a runaway folder. A package the walk
  // stops in is marked "cut", so its open row says it is not all here (the root: the tree's "cut").
  constexpr int max_depth = 64;
  constexpr std::size_t max_entries = 20000;
  bool root_cut = false;
  // the other folders (all of each) and files of `dir`, folders first, each by name; `top` for a folder of classes,
  // which are in `entries`
  std::function<void(const fs::path&, int, bool)> rest = [&](const fs::path& dir, int depth, bool top) {
    std::vector<fs::path> dirs, files;
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      const std::string name = entry.path().filename().string();
      if (hidden_name(name) || entry.is_symlink(ec)) continue;
      if (entry.is_directory(ec)) {
        if (!top || !fs::exists(entry.path() / "package.mo", ec)) dirs.push_back(entry.path());
      } else if (entry.is_regular_file(ec) &&
                 (!top || (entry.path().extension() != ".mo" && name != "package.order"))) {
        files.push_back(entry.path());
      }
    }
    std::sort(dirs.begin(), dirs.end());
    std::sort(files.begin(), files.end());
    const auto add = [&](const fs::path& path, const char* kind) {
      others.push_back({{"name", path.filename().string()},
                        {"path", path.string()},
                        {"kind", kind},
                        {"depth", depth},
                        {"at", entries.size()}});
    };
    for (const fs::path& d : dirs) {
      if (entries.size() + others.size() >= max_entries) return void(root_cut = true);
      add(d, "folder");
      if (depth < max_depth) rest(d, depth + 1, false);
    }
    for (const fs::path& f : files) {
      if (entries.size() + others.size() >= max_entries) return void(root_cut = true);
      add(f, "file");
    }
  };
  std::function<void(const fs::path&, int, std::ptrdiff_t)> walk = [&](const fs::path& dir, int depth,
                                                                       std::ptrdiff_t self) {
    const auto cut = [&] {
      if (self < 0) root_cut = true;
      else entries[static_cast<std::size_t>(self)]["cut"] = true;
    };
    if (depth > max_depth) return cut();
    std::vector<fs::path> children;
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec))
      children.push_back(entry.path());
    std::sort(children.begin(), children.end());
    // a package's classes follow its package.order; what it doesn't list comes after, by name
    if (const auto order = package_order(dir); !order.empty()) {
      const auto rank = [&](const fs::path& p) {
        const std::string name = p.extension() == ".mo" ? p.stem().string() : p.filename().string();
        return std::find(order.begin(), order.end(), name) - order.begin();
      };
      std::stable_sort(children.begin(), children.end(),
                       [&](const fs::path& a, const fs::path& b) { return rank(a) < rank(b); });
    }
    for (const fs::path& path : children) {
      const std::string name = path.filename().string();
      if (hidden_name(name)) continue;
      if (entries.size() >= max_entries) return cut();
      if (fs::is_directory(path, ec)) {
        if (!fs::exists(path / "package.mo", ec)) continue;  // only packages make the tree; a plain one is in `others`
        entries.push_back({{"name", name}, {"path", path.string()}, {"kind", "package"}, {"depth", depth}});
        walk(path, depth + 1, static_cast<std::ptrdiff_t>(entries.size()) - 1);
      } else if (path.extension() == ".mo" && name != "package.mo") {
        entries.push_back({{"name", path.stem().string()},
                           {"path", path.string()},
                           {"kind", "class"},
                           {"classKind", class_kind(path)},
                           {"depth", depth}});
      }
    }
    rest(dir, depth, true);
  };
  walk(root, 0, -1);
  // the .mo files in plain folders (no package.mo, so not in the tree): a hub keeps its models so (pedal/ToneFilter.mo),
  // and the page points to them when the tree is empty
  json loose = json::array();
  std::error_code ec;
  for (auto it = fs::recursive_directory_iterator(root, fs::directory_options::skip_permission_denied, ec);
       it != fs::recursive_directory_iterator() && loose.size() < 20; it.increment(ec)) {
    const fs::path& path = it->path();
    const std::string name = path.filename().string();
    if (it->is_directory(ec)) {
      if (hidden_name(name) || fs::exists(path / "package.mo", ec) || it.depth() > 3) it.disable_recursion_pending();
    } else if (it.depth() > 0 && path.extension() == ".mo" && name != "package.mo") {
      loose.push_back(path.lexically_relative(root).generic_string());
    }
  }
  std::sort(loose.begin(), loose.end());
  json tree = {{"root", root.string()}, {"entries", entries}, {"others", others}, {"loose", loose}};
  if (root_cut) tree["cut"] = true;
  return tree;
}

namespace {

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

// `real`, a path of the workspace with its symlinks resolved, under the folder as it was opened. The tree, the tabs and
// Git's marks name every file that way, so a folder reached through a link is never answered with where it leads.
fs::path as_opened(const fs::path& real) {
  const fs::path root = workspace_root(), rel = real.lexically_relative(real_path(root));
  return rel == "." ? root : root / rel;
}

// The one check every op that writes, moves or deletes a file goes through: the path, its symlinks resolved, is in the
// workspace (not out of it by `..`, an absolute path or a symlinked folder), it isn't a symlink itself (a write would go
// through it; the folder that was opened may be one), and it holds no NUL. Returns the resolved path under the folder as
// it was opened (as_opened), the one to use. `root_ok`: the workspace root itself (a parent folder) passes; a file or a
// package never is the root.
fs::path refuse_outside_workspace(const fs::path& path, bool root_ok = false) {
  const fs::path root = workspace_root();
  if (root.empty()) throw say("articula.msg.into-workspace");
  if (path.empty() || path.native().find('\0') != fs::path::string_type::npos) throw say("articula.msg.bad-path");
  std::error_code ec;
  const fs::path real = real_path(path), base = real_path(root);
  if ((fs::is_symlink(path, ec) && real != base) || !at_or_inside(real, base) || (!root_ok && real == base))
    throw say("articula.msg.outside-workspace", {{"path", fs::absolute(path).string()}, {"root", root.string()}});
  return as_opened(real);
}

// A file or a folder of the workspace, by the path refuse_outside_workspace gave, to make, move or remove: beneath its
// folder, in a shared hub beneath the hub and through no link.
files::Beneath at(const fs::path& path) { return files::Beneath::to_write(path); }

// ── The trash (paperboat-ui#205): Delete… moves a class or a package there, and it comes back (Restore, Ctrl Z in
// Files). In a hub the hub's `.paperboat/trash/`, shared with Malachite and Julix; in a folder `.articula/trash/`.
/** A path in the workspace as the trash names it: relative to the root, with `/`. */
std::string in_root(const fs::path& abs) {
  return real_path(abs).lexically_relative(real_path(workspace_root())).generic_string();
}

/** A package's package.order, checked as any file is. */
fs::path order_of(const fs::path& dir) { return refuse_outside_workspace(dir / "package.order"); }

void write_order(const fs::path& order_file, const std::vector<std::string>& names) {
  std::string text;
  for (const auto& name : names) text += name + '\n';
  write_file(order_file, text);
}

// A file or folder of the workspace to the trash, held as by any writer meanwhile: what is written into it by now goes
// with it, and nothing puts it back.
json to_trash(const fs::path& abs) {
  const std::string path = in_root(abs);
  std::optional<FileHold> held;
  try {
    held.emplace(abs);
  } catch (const Unwritten& e) {  // said as the trash says what it can't move
    const bool denied = e.code == std::errc::permission_denied || e.code == std::errc::operation_not_permitted;
    throw say("articula.msg.not-trashed", {{"path", path}, {"why", denied ? "permission is denied" : e.why}});
  }
  json out = trash_here().put(path);
  out.erase("changed");  // for an undo that says what it expects, which this page's doesn't
  return out;
}

// The place a trash entry goes back to, held as by any writer: one that found no file there, and is about to make one,
// would write over what came back.
fs::path hold_return(const trash::Folder& bin, const std::string& id, std::optional<FileHold>& held) {
  fs::path back;  // where it was
  for (const json& entry : bin.list()) {
    if (entry["id"] != id) continue;
    const std::string path = entry["path"];
    const fs::path to = bin.inside(path);
    if (to == bin.root()) continue;  // nothing is beside the folder itself to hold it by
    try {
      at(to).what();  // a link on the way, where none is followed: refused as the trash does, not as a file not written
    } catch (const files::Refused& e) {
      throw trash::Refused(path + ": " + e.what(), "refused");
    }
    held.emplace(to);
    back = to;
  }
  return back;
}

// The files one step writes or moves, held for all of it: in one order, so that no two steps wait for each other.
class FileHolds {
 public:
  explicit FileHolds(std::vector<fs::path> files) {
    std::ranges::sort(files);
    const auto twice = std::ranges::unique(files);
    files.erase(twice.begin(), twice.end());
    for (const fs::path& file : files) held_.emplace_back(file);
  }
  FileHolds(const fs::path& a, const fs::path& b) : FileHolds(std::vector<fs::path>{a, b}) {}
  void check() const {
    for (const FileHold& one : held_) one.check();
  }

 private:
  std::list<FileHold> held_;
};

// An op that writes more than once takes back what it did when a later step fails.
class Undo {
 public:
  Undo() = default;
  Undo(const Undo&) = delete;
  Undo& operator=(const Undo&) = delete;
  ~Undo() {
    for (auto step = steps_.rbegin(); step != steps_.rend(); ++step) try {
        (*step)();
      } catch (const std::exception& e) {
        std::cerr << "articula: undo: " << e.what() << "\n";
      }
  }
  void add(std::function<void()> step) { steps_.push_back(std::move(step)); }
  void keep() { steps_.clear(); }

 private:
  std::vector<std::function<void()>> steps_;
};

// Whether `content` is a class `name` written on one line (`type name = Real(…);`), which no `end` closes.
bool one_line_class(std::string_view content, std::string_view name) {
  const std::optional<Lexed> read = lex(content);
  if (!read) return false;
  const std::vector<Token>& code = read->code;
  std::size_t i = 0;
  while (i < code.size() && class_prefix(code[i].text)) ++i;
  const std::size_t opened = i;
  while (i < code.size() && opens_a_class(code[i].text)) ++i;  // `operator record` is two
  return i > opened && i + 1 < code.size() && code[i].text == name && code[i + 1].text == "=";
}

}  // namespace

json op_create_class(const json& in) {
  const std::string name = in.value("name", "");
  const std::string kind = in.value("kind", "model");
  const std::string within = in.value("within", "");
  const std::string base = in.value("base", "");
  const std::string target = in.value("file", "");
  if (!identifier(name)) throw say("articula.msg.class-name");
  // Extend… on a library class (gap 08): its own comment, and the base taken over alone (no placeholder equations), by
  // a class of the base's kind. `short`: `kind name = base`, all that Modelica takes of some (the page knows which).
  const bool bare = in.value("bare", false) && !base.empty(), alias = bare && in.value("short", false);
  const bool copy = in.contains("content") && in["content"].is_string();
  static const std::set<std::string> sheet = {"model", "block", "connector", "record", "function"};
  static const std::set<std::string> extended = {
      "model", "block",    "connector",     "expandable connector", "record", "operator record",
      "type",  "function", "pure function", "impure function",      "class",  "package"};
  if (!copy && !(bare ? extended : sheet).contains(kind))
    throw say("articula.msg.bad-request", {{"why", "kind is model, block, connector, record or function"}});
  if (!qualified_name(within)) throw say("articula.msg.not-package-name", {{"name", within}});
  if (!base.empty() && !qualified_name(base)) throw say("articula.msg.not-base-class", {{"name", base}});
  if (target.empty()) throw say("articula.msg.bad-request", {{"why", "create_class needs a file"}});
  std::string comment = in.value("comment", "A new " + kind + ".");
  std::erase_if(comment, [](char c) { return c == '"' || c == '\\' || c == '\n' || c == '\r'; });
  const fs::path file = refuse_outside_workspace(fs::absolute(target));
  refuse_in_example(file);
  const FileHold held(file);
  if (fs::exists(file)) throw say("articula.msg.already-exists", {{"path", file.string()}});
  if (!fs::is_directory(file.parent_path()))
    throw say("articula.msg.no-folder", {{"path", file.parent_path().string()}});
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written

  std::string text;
  if (!within.empty()) text += "within " + within + ";\n\n";
  if (copy) {
    // Duplicate… on a library class (gap 08): its own text, renamed, its names made full by the page
    const std::string content = in["content"];
    if (content.find("end " + name + ";") == std::string::npos && !one_line_class(content, name))
      throw say("articula.msg.class-text-end", {{"name", name}});
    text += content + (content.ends_with("\n") ? "" : "\n");
  } else if (alias) {
    text += kind + " " + name + " = " + base + "\n  \"" + comment + "\";\n";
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
  Undo undo;
  write_file(file, text);
  undo.add([file] { at(file).remove(); });

  // package.order, when the file landed in a package: keep what is there and add the name.
  const fs::path dir = file.parent_path();
  if (fs::exists(dir / "package.mo")) {
    const fs::path order_file = order_of(dir);
    const FileHold listed(order_file);
    std::vector<std::string> order;
    if (fs::exists(order_file)) {
      std::ifstream order_in = open_file(order_file);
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
    write_order(order_file, order);
  }
  undo.keep();

  return {{"file", file.string()}, {"model", within.empty() ? name : within + "." + name}};
}

namespace {

// The name in a package's package.order, added or removed without touching the rest.
void order_add(const fs::path& dir, const std::string& name) {
  const fs::path order_file = order_of(dir);
  const FileHold held(order_file);
  std::vector<std::string> lines;
  if (fs::exists(order_file)) {
    std::ifstream in = open_file(order_file);
    for (std::string line; std::getline(in, line);) {
      const std::size_t first = line.find_first_not_of(" \t\r");
      if (first != std::string::npos) lines.push_back(line.substr(first, line.find_last_not_of(" \t\r") - first + 1));
    }
  }
  if (std::find(lines.begin(), lines.end(), name) != lines.end()) return;
  lines.push_back(name);
  write_order(order_file, lines);
}

void order_remove(const fs::path& dir, const std::string& name) {
  const fs::path order_file = order_of(dir);
  const FileHold held(order_file);
  if (!fs::exists(order_file)) return;
  std::ifstream in = open_file(order_file);
  std::vector<std::string> lines;
  bool found = false;
  for (std::string line; std::getline(in, line);) {
    const std::size_t first = line.find_first_not_of(" \t\r");
    if (first == std::string::npos) continue;
    const std::string one = line.substr(first, line.find_last_not_of(" \t\r") - first + 1);
    if (one != name) lines.push_back(one);
    else found = true;
  }
  in.close();  // Windows renames over no open file
  if (found) write_order(order_file, lines);
}

// `name` out of a package's package.order, and back into its place when a later step fails: over the list as it is
// without the name only, never over what somebody else wrote there meanwhile.
void order_without(const fs::path& dir, const std::string& name, Undo& undo) {
  const fs::path order_file = order_of(dir);
  const FileHold held(order_file);
  if (!fs::exists(order_file)) return;
  const std::string listed = read_whole(order_file);
  order_remove(dir, name);
  undo.add([order_file, listed, left = read_whole(order_file)] { write_over(order_file, left, listed); });
}

// Put `to` where `from` stands in a package.order (append it when `from` is not listed). Every other byte stays.
void order_rename(const fs::path& dir, const std::string& from, const std::string& to) {
  const fs::path order_file = order_of(dir);
  const FileHold held(order_file);
  std::string text = fs::exists(order_file) ? read_whole(order_file) : std::string();
  bool found = false;
  for (std::size_t line = 0; line < text.size();) {
    const std::size_t first = text.find_first_not_of(" \t\r", line);
    if (first == std::string::npos) break;
    const std::size_t after = std::min(text.find_first_of(" \t\r\n", first), text.size());
    if (std::string_view(text).substr(first, after - first) == from) {
      text.replace(first, from.size(), to);
      found = true;
    }
    const std::size_t end = text.find('\n', first);
    line = end == std::string::npos ? text.size() : end + 1;
  }
  if (!found) text += (text.empty() || text.back() == '\n' ? "" : "\n") + to + "\n";
  write_file(order_file, text);
}

}  // namespace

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
  if (!at(dir).make_folder()) throw say("articula.msg.already-exists", {{"path", dir.string()}});
  Undo undo;
  undo.add([dir] { at(dir).remove(); });  // made here: it wasn't there
  write_file(dir / "package.mo", (within.empty() ? "" : "within " + within + ";\n\n") + "package " + name +
                                     "\n  \"A new package.\"\nend " + name + ";\n");
  write_file(dir / "package.order", "");
  undo.keep();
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
  const FileHold held(target);
  if (fs::exists(target)) throw say("articula.msg.already-exists", {{"path", target.string()}});
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written
  const std::regex word("\\b" + name + "\\b");
  Undo undo;
  // the chosen class only: another one in the file would be defined twice (#421)
  write_file(target, std::regex_replace(only_class(read_whole(file), name), word, new_name));
  undo.add([target] { at(target).remove(); });
  if (fs::exists(file.parent_path() / "package.mo")) order_add(file.parent_path(), new_name);
  undo.keep();
  return {{"file", target.string()}, {"model", within.empty() ? new_name : within + "." + new_name}};
}

namespace {

// Every .mo file of the open folder or hub, for what uses a class of it (uses.hpp): not those of hidden folders (the
// trash, the recovery copies), nor those reached through a link.
std::vector<uses::Source> model_sources() {
  constexpr std::size_t most = 20000;  // .mo files: a rename that leaves some out would break what uses them
  std::vector<uses::Source> out;
  std::error_code ec;
  std::size_t seen = 0;
  for (auto it = fs::recursive_directory_iterator(workspace_root(), fs::directory_options::skip_permission_denied, ec);
       !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
    const fs::path& path = it->path();
    std::error_code none;
    if (hidden_name(path.filename().string())) {
      if (it->is_directory(none)) it.disable_recursion_pending();
      continue;
    }
    if (path.extension() != ".mo" || !fs::is_regular_file(it->symlink_status(none))) continue;
    if (++seen > most) throw say("articula.msg.rename-too-many");
    const fs::path package = package_of(path);
    try {
      out.push_back(
          {path, package.empty() ? path.parent_path() : package.parent_path().parent_path(), read_whole(path)});
    } catch (const Said&) {  // gone meanwhile, or not to be read
    }
  }
  std::ranges::sort(out, {}, &uses::Source::file);
  return out;
}

// A file as the rename's words name it, as Files lists it: the class's name, a package's its folder's.
std::string listed_name(const fs::path& file) {
  return file.filename() == "package.mo" ? file.parent_path().filename().string() : file.stem().string();
}

// Whether omc can't read the file's text.
bool mistaken(Omc& omc, const uses::Source& source) {
  try {
    const std::string found =
        omc.call("parseString(" + quote(as_utf8(source.text)) + ", " + quote(source.file.string()) + ")");
    if (!parse_value(found).items.empty()) return false;
    omc.call("getErrorString()");  // the rename says it, the Console needn't
    return true;
  } catch (const OmcError&) {  // no OpenModelica: nothing is known of mistakes
    return false;
  }
}

// Why a rename leaves `source` as it is, "" when it changes it.
std::string unchangeable(Omc& omc, const uses::Source& source) {
  if (example_at(source.file)) return "example";
  std::error_code ec;
  if (no_write_bit(fs::status(source.file, ec)) || no_write_bit(fs::status(source.file.parent_path(), ec)))
    return "read-only";
  if (const auto& shared = server_state().shared; shared && only_the_hosts(*shared, source.file)) return "read-only";
  return mistaken(omc, source) ? "mistake" : "";
}

// Where the class `name` of the file `file` is used, and what a rename to `new_name` makes of each of those files.
struct Renaming {
  std::vector<uses::Source> files;
  std::size_t target = 0;
  uses::Found found;
  std::vector<std::size_t> others;  // the other files that use it, those read badly that say its name among them
};

// `leave`: the files (from the root) that the rename was told to leave as they are.
Renaming renaming(Omc& omc, const fs::path& file, const std::string& name, const std::string& new_name,
                  const std::set<std::string>& leave = {}) {
  Renaming out;
  out.files = model_sources();
  const auto at = std::ranges::find(out.files, file, &uses::Source::file);
  if (at == out.files.end()) throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  out.target = static_cast<std::size_t>(at - out.files.begin());
  std::set<std::size_t> left;
  for (std::size_t f = 0; !leave.empty() && f < out.files.size(); ++f)
    if (leave.contains(in_root(out.files[f].file))) left.insert(f);
  std::optional<std::vector<fs::path>> libraries;
  out.found = uses::rename(
      out.files, out.target, name, new_name,
      [&] {
        if (!libraries) try {
            libraries = omc.libraries();
          } catch (const OmcError&) {  // no OpenModelica: no library's names are known
            libraries.emplace();
          }
        return *libraries;
      },
      left);
  std::set<std::size_t> others;
  for (const auto& [f, text] : out.found.texts) others.insert(f);
  const std::regex word("\\b" + name + "\\b");
  for (const std::size_t f : out.found.unread)
    if (std::regex_search(out.files[f].text, word)) others.insert(f);
  others.erase(out.target);
  out.others.assign(others.begin(), others.end());
  std::ranges::sort(out.others, {}, [&](std::size_t f) { return listed_name(out.files[f].file); });
  return out;
}

}  // namespace

// What a rename of the class would change, for the question that asks for the new name: {uses: [{file, name, kind,
// classKind}], left: [{file, name, kind, classKind, why}]}, `left` the files it can't change (why: "read-only",
// "mistake", "example"). `file` from the root.
json op_class_uses(Omc& omc, const json& in) {
  const std::string name = in.value("name", "");
  if (!identifier(name)) throw say("articula.msg.names-identifiers");
  const fs::path file = refuse_outside_workspace(fs::absolute(in.value("file", "")));
  const Renaming r = renaming(omc, file, name, name);
  json used = json::array(), left = json::array();
  for (const std::size_t f : r.others) {
    const fs::path& used_in = r.files[f].file;
    json one{{"file", in_root(used_in)}, {"name", listed_name(used_in)}, {"kind", "class"}};
    // as the tree has it: a package's folder, or a file with the kind of its class
    if (used_in.filename() == "package.mo") one["kind"] = "package";
    else one["classKind"] = class_kind(used_in);
    const std::string why = unchangeable(omc, r.files[f]);
    if (why.empty()) used.push_back(std::move(one));
    else one["why"] = why, left.push_back(std::move(one));
  }
  return {{"uses", used}, {"left", left}};
}

// Rename a class: the file (Name.mo), its line in package.order (keeping its place), and its name wherever Modelica's
// lookup finds it, in this file and in every other of the open folder or hub (uses.hpp). All in one step: every file is
// held and changed, or none is. A file that uses it and can't be changed stops the rename, unless `leave` names it (from
// the root): the question said so. A rename that goes through can be turned round by the rename back, which gives every
// file its text again (uses.hpp). {file, model, also: [names], changed: [files]}.
json op_rename_class(Omc& omc, const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string name = in.value("name", "");
  const std::string new_name = in.value("newName", "");
  const std::string within = in.value("within", "");
  // nor is a keyword, a predefined type or `time` a name for a class. A function's (`hold`) is one, where no file says it
  static const std::set<std::string_view> predefined = {
      "AssertionLevel", "Boolean", "Clock", "ExternalObject", "Integer", "Real", "StateSelect", "String", "time"};
  if (!identifier(name) || !identifier(new_name) || keyword(new_name) || predefined.contains(new_name))
    throw say("articula.msg.names-identifiers");
  // by the file's name: what the trash put beside a newcomer, "Tank (restored).mo", may take its class's name
  if (new_name == fs::path(file_name).stem().string()) throw say("articula.msg.rename-same-name");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "rename_class needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  refuse_in_example(file);
  const fs::path target = refuse_outside_workspace(file.parent_path() / (new_name + ".mo"));
  if (!fs::is_regular_file(file) || file.extension() != ".mo")
    throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  if (fs::exists(target)) throw trash::Refused(target.filename().string() + " is there now", "taken");

  const std::set<std::string> leave = in.value("leave", std::set<std::string>());
  const Renaming r = renaming(omc, file, name, new_name, leave);
  if (r.found.unread.contains(r.target))
    throw say("articula.msg.rename-left", {{"file", listed_name(file)}, {"why", "it has a mistake in it"}});
  if (!r.found.taken.empty())
    throw say("articula.msg.rename-taken",
              {{"name", new_name}, {"file", listed_name(r.files[*r.found.taken.begin()].file)}});
  std::vector<std::size_t> changed;  // the other files that get a new text
  for (const std::size_t f : r.others) {
    const std::string why = unchangeable(omc, r.files[f]);
    if (why.empty()) {
      if (r.found.texts.contains(f)) changed.push_back(f);
    } else if (!leave.contains(in_root(r.files[f].file))) {
      throw say("articula.msg.rename-left", {{"file", listed_name(r.files[f].file)},
                                             {"why", why == "read-only" ? "the file is read-only"
                                                     : why == "example" ? "it stands in an example"
                                                                        : "it has a mistake in it"}});
    }
  }

  std::vector<fs::path> all{file, target};
  for (const std::size_t f : changed) all.push_back(r.files[f].file);
  const FileHolds held(all);
  if (!fs::is_regular_file(file)) throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  if (fs::exists(target)) throw trash::Refused(target.filename().string() + " is there now", "taken");
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written
  const bool loaded = std::ranges::any_of(omc.read_files(), [&](const fs::path& one) {
    std::error_code ec;
    return fs::equivalent(one, file, ec);
  });
  Undo undo;
  // each new text over the one it was made from: a file that somebody wrote since stops all of it
  const auto write = [&](std::size_t f, const std::string& text) {
    const fs::path& one = r.files[f].file;
    const std::string& was = r.files[f].text;
    if (!write_over(one, was, text)) throw say("articula.msg.changed-on-disk", {{"path", one.string()}});
    undo.add([one, was] { write_file(one, was); });
  };
  for (const std::size_t f : changed) write(f, r.found.texts.at(f));
  // the new text into the file itself (refused when read-only, its mode kept), then the file takes the new name
  const auto text = r.found.texts.find(r.target);
  write(r.target, text == r.found.texts.end() ? r.files[r.target].text : text->second);
  held.check();
  if (!at(file).rename_new(at(target))) throw trash::Refused(in_root(target) + " is there now", "taken");
  undo.add([file, target] { at(target).rename(at(file)); });
  if (fs::exists(file.parent_path() / "package.mo")) {
    // a restored file isn't listed: the line with its class's name is the newcomer's
    if (file.stem() == name) order_rename(file.parent_path(), name, new_name);
    else order_add(file.parent_path(), new_name);
  }
  undo.keep();
  omc.read_again();  // what it had read of these files is what they say now
  // the class under its new name, which the models that use it now name
  if (loaded) try {
      load_class_file(omc, target);
    } catch (const OmcError&) {  // what omc can't read is said when it is shown
      omc.call("getErrorString()");
    }

  json also = json::array(), written = json::array();
  std::map<std::string, int> named;
  for (const std::size_t f : changed) ++named[listed_name(r.files[f].file)];
  for (const std::size_t f : changed) {
    const fs::path& one = r.files[f].file;
    // two of one name are told apart by their folders
    const std::string shown =
        named[listed_name(one)] > 1
            ? in_root(one.filename() == "package.mo" ? one.parent_path() : fs::path(one).replace_extension())
            : listed_name(one);
    also.push_back(shown);
    written.push_back(one.string());
  }
  return {{"file", target.string()},
          {"model", within.empty() ? new_name : within + "." + new_name},
          {"also", also},
          {"changed", written}};
}

json op_delete_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string name = in.value("name", "");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "delete_class needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  if (file.extension() != ".mo") throw say("articula.msg.delete-mo-only");
  refuse_in_example(file);
  if (!fs::exists(file)) throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  Undo undo;
  if (!name.empty() && fs::exists(file.parent_path() / "package.mo")) {
    // out of the list first: a list that can't be written leaves the class where it is
    order_without(file.parent_path(), name, undo);
  }
  json out = to_trash(file);  // it can come back
  undo.keep();
  out["file"] = file.string();
  return out;
}

// Delete a package folder and everything under it. `root` is the workspace the UI shows, so a
// stray path (or the root itself) cannot take the whole workspace with it.
json op_delete_package(const json& in) {
  const std::string dir_name = in.value("dir", "");
  if (dir_name.empty()) throw say("articula.msg.bad-request", {{"why", "delete_package needs a folder"}});
  // the workspace the server has open, not one the page names (`root` is no longer read)
  const fs::path root = workspace_root();
  if (real_path(fs::absolute(dir_name)) == real_path(root)) throw say("articula.msg.delete-root");
  const fs::path dir = refuse_outside_workspace(fs::absolute(dir_name));
  refuse_in_example(dir);
  if (!fs::is_directory(dir) || !fs::is_regular_file(dir / "package.mo"))
    throw say("articula.msg.not-modelica-package", {{"path", dir.string()}});
  if (!at_or_inside(dir, root))
    throw say("articula.msg.outside-folder", {{"path", dir.string()}, {"root", root.string()}});
  json out = to_trash(dir);  // with everything in it: it can come back
  out["dir"] = dir.string();
  return out;
}

// What is in the trash, newest first, and how long it keeps things (ms; null: until emptied).
json op_trash_list() {
  const Place p = current_place();
  const auto keep = p.kind == "hub" ? trash::kept_in_hub(p.root) : trash::kept_in_folder;
  return {{"list", trash_here().list()}, {"keep", keep ? json(keep->count()) : json(nullptr)}};
}

// Back where it was (beside a newcomer as "name (restored)"), and into its package's package.order again.
// `entry`: the trash entry's id (never `id`, the message's own: articula#236).
json op_trash_restore(const json& in) {
  const std::string id = in.value("entry", "");
  refuse_in_example(workspace_root());
  trash::Folder bin = trash_here();
  json out;
  fs::path from;  // where it was: it may come back beside what took that name since
  {
    std::optional<FileHold> held;
    from = hold_return(bin, id, held);
    out = bin.restore(id);
  }
  out.erase("expect");  // as `changed` in to_trash; and a guest learns nothing of where a link leads
  const fs::path abs = as_opened(real_path(bin.root() / fs::path(out["path"].get<std::string>())));
  const fs::path dir = abs.parent_path();
  const bool mo_file = abs.extension() == ".mo" && abs.stem() != "package";
  const bool package = fs::is_regular_file(abs / "package.mo");
  // a name beside a newcomer ("Tank (restored).mo") isn't a class name: it stays out of package.order till renamed
  const std::string name = mo_file ? abs.stem().string() : abs.filename().string();
  if ((mo_file || package) && identifier(name) && fs::exists(dir / "package.mo")) {
    Undo undo;
    undo.add([abs] { to_trash(abs); });  // back to the trash: a restore is whole
    order_add(dir, name);
    undo.keep();
  }
  out["file"] = abs.string();
  out["from"] = as_opened(from).string();
  return out;
}

namespace {

// What left the trash for good, by its entries' ids.
json went(const json& gone) {
  json ids = json::array();
  for (const json& entry : gone) ids.push_back(entry["id"]);
  return {{"went", std::move(ids)}};
}

}  // namespace

json op_trash_delete(const json& in) {
  refuse_in_example(workspace_root());
  return went(trash_here().purge(in.value("entry", "")));
}

json op_trash_empty() {
  refuse_in_example(workspace_root());
  return went(trash_here().purge());
}

namespace {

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

}  // namespace

json op_config() {
  const fs::path file = config_file();
  std::ifstream source(file);
  if (!source) return {{"path", config_path()}, {"text", nullptr}};
  return {{"path", config_path()},
          {"text", std::string((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>())}};
}

namespace {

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
  std::vector<fs::path> nos = {paperboat_home(), server_state().install};
  for (const auto& dir : libraries_dirs(omc)) nos.emplace_back(dir);
  for (const fs::path& no : nos)
    if (!no.empty() && at_or_inside(real, real_path(no)))
      throw say("articula.msg.not-users", {{"path", real.string()}, {"place", no.string()}});
  return real;
}

}  // namespace

json op_read_file(Omc& omc, const json& in) {
  const std::string file_name = in.value("file", "");
  if (file_name.empty()) throw say("articula.msg.bad-request", {{"why", "read_file needs a file"}});
  if (fs::path(file_name).extension() != ".mo") throw say("articula.msg.read-mo-only");
  const fs::path file = readable(omc, fs::absolute(file_name));
  std::ifstream source = open_file(file);
  if (!source) throw say("articula.msg.no-file", {{"path", file.string()}});
  return {{"text", as_utf8(std::string((std::istreambuf_iterator<char>(source)), std::istreambuf_iterator<char>()))}};
}

namespace {

// A file's text without a `within …;` it starts with, and the white space after that. By hand: libstdc++'s regex calls
// itself for each character, and a long file with no `;` ended the server.
std::string without_within(const std::string& text) {
  const auto space = [&](std::size_t i) {
    return i < text.size() && std::isspace(static_cast<unsigned char>(text[i]));
  };
  std::size_t at = 0;
  while (space(at)) ++at;
  if (text.compare(at, 6, "within") != 0 || !(space(at + 6) || text.compare(at + 6, 1, ";") == 0)) return text;
  std::size_t end = text.find(';', at + 6);
  if (end == std::string::npos) return text;
  for (++end; space(end);) ++end;
  return text.substr(end);
}

}  // namespace

// Move a class file into another package, rewriting its `within` and both package.order files.
json op_move_class(const json& in) {
  const std::string file_name = in.value("file", "");
  const std::string target_dir_name = in.value("targetDir", "");
  const std::string within = in.value("within", "");
  if (file_name.empty() || target_dir_name.empty())
    throw say("articula.msg.bad-request", {{"why", "move_class needs a file and a target folder"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(file_name));
  const fs::path target_dir = refuse_outside_workspace(fs::absolute(target_dir_name), true);
  if (!fs::is_directory(target_dir))
    throw trash::Refused(target_dir.filename().string() + " isn't there now", "missing");
  const fs::path target = refuse_outside_workspace(target_dir / file.filename());
  const FileHolds held(file, target);
  if (file.extension() != ".mo" || !fs::is_regular_file(file))
    throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  refuse_in_example(file);
  refuse_in_example(target);
  if (target == file)
    return {{"file", file.string()},
            {"model", within.empty() ? file.stem().string() : within + "." + file.stem().string()}};
  if (fs::exists(target)) throw trash::Refused(in_root(target) + " is there now", "taken");
  for (const fs::path& d : {file.parent_path(), target_dir})  // both package.order files, before anything is written
    if (fs::exists(d / "package.mo")) order_of(d);
  const std::string was = read_whole(file);
  std::string text = without_within(was);
  // Drop a blank line left at the very top by the within line.
  while (!text.empty() && text.front() == '\n') text.erase(0, 1);
  if (!within.empty()) text = "within " + within + ";\n\n" + text;
  // as a rename: into the file itself, then the file moves
  Undo undo;
  write_file(file, text);
  undo.add([file, was] { write_file(file, was); });
  held.check();
  if (!at(file).rename_new(at(target))) throw trash::Refused(in_root(target) + " is there now", "taken");
  undo.add([file, target] { at(target).rename(at(file)); });
  const std::string name = file.stem().string();
  if (fs::exists(file.parent_path() / "package.mo")) order_without(file.parent_path(), name, undo);
  if (fs::exists(target_dir / "package.mo")) order_add(target_dir, name);
  undo.keep();
  return {{"file", target.string()}, {"model", within.empty() ? name : within + "." + name}};
}

namespace {

// What a save writes into the model's file: omc's save() of its class, without letting it write there (#412): it writes
// over a read-only file, and empties one before it finds the disk full. Every class in the file points at a scratch file
// for the one save, and back.
std::string saved_text(Omc& omc, const std::string& model, const std::string& top, const std::string& source) {
  const auto failed = [&](const std::string& why) {
    return say("articula.msg.save-failed", {{"model", model}, {"omc", why}});
  };
  const auto in_source = [&](const std::string& cls) {
    return text_of(omc.call("getSourceFile(" + cls + ")")) == source;
  };
  // `top` and the classes inside it that the file holds (a package.mo's others have files of their own)
  const bool package = fs::path(source).filename() == "package.mo";
  std::vector<std::string> held = {top};
  for (std::size_t i = 0; i < held.size(); ++i) {
    const OmValue inside = parse_value(omc.call("getClassNames(" + held[i] + ", qualified=true)"));
    for (std::size_t n = 0; n < inside.size(); ++n)
      if (!package || in_source(inside[n].atom)) held.push_back(inside[n].atom);
  }

  static std::atomic<unsigned> serial{0};
  const fs::path scratch = fs::path(omc.workdir()) / ("save-" + std::to_string(serial++) + ".mo");
  const auto point = [&](const std::string& file) {
    for (const std::string& cls : held) {
      const auto turn = omc.alone();  // a refusal's reason is read by a second call
      if (omc.call("setSourceFile(" + cls + ", " + quote(file) + ")") != "true") throw failed(omc.errors());
    }
  };
  std::error_code ec;
  fs::remove(scratch, ec);
  Undo back;
  back.add([&] { fs::remove(scratch, ec); });
  back.add([&] { point(source); });
  point(scratch.string());
  {
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    // parseFile: a disk full under the scratch file leaves half a class, whatever save() said
    if (omc.call("save(" + top + ")") != "true" || omc.call("parseFile(" + quote(scratch.string()) + ")") == "{}")
      throw failed(omc.errors());
  }
  // save() writes the one class over the whole file, so only its text goes into the file that is there (#414)
  std::error_code gone;
  const std::string saved = read_whole(scratch);
  return fs::exists(source, gone) ? with_class(read_whole(source), saved, top, source) : saved;
}

// What a save writes into the model's file: its own text with the page's edits `calls` in it, where that says all that
// omc holds of the file, else omc's. omc lays a class out anew, and a moved part needn't change more than its Placement
// (#533).
std::string text_to_save(Omc& omc, const std::string& model, const std::string& source, const json& calls) {
  // the outermost class written in that file
  std::string top = model;
  for (std::size_t dot; (dot = top.rfind('.')) != std::string::npos &&
                        text_of(omc.call("getSourceFile(" + top.substr(0, dot) + ")")) == source;)
    top.resize(dot);
  const std::optional<std::string> own = file_with(source, model, calls);
  // omc reads that text, and lists the class as it did before, comments and all. Before saved_text, whose calls put the
  // public parts of a class with a class in it together (#545).
  const bool package = fs::path(source).filename() == "package.mo";
  if (own && !package && hold(omc, top, text_of(omc.call("list(" + top + ")")), own)) return *own;
  const std::string saved = saved_text(omc, model, top, source);
  if (!own || !package) return saved;
  // a package.mo read alone would take the package's other files out of omc: its diff of the two is the first as it is
  const std::string plain = as_read(*own);  // no CR in it
  const std::string diff = text_of(omc.call("diffModelicaFileListings(" + quote(plain) + ", " + quote(as_read(saved)) +
                                            ", OpenModelica.Scripting.DiffFormat.plain)"));
  return diff == plain ? *own : saved;
}

// What an edit took out of `was` and what it put there: whole words, and all of the {…} they stand in.
std::pair<std::string_view, std::string_view> replaced(std::string_view was, std::string_view now) {
  const std::size_t least = std::min(was.size(), now.size());
  std::size_t end = 0, start = 0;  // how much is the same after it, and before it
  while (end < least && was[was.size() - 1 - end] == now[now.size() - 1 - end]) ++end;
  while (start < least - end && was[start] == now[start]) ++start;
  const auto out = [&](std::string_view text) { return text.substr(start, text.size() - start - end); };
  const auto word = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '.'; };
  const auto starts = [&](std::string_view text) { return !text.empty() && word(text.front()); };
  const auto ends = [&](std::string_view text) { return !text.empty() && word(text.back()); };
  if (starts(out(was)) || starts(out(now)))
    while (start > 0 && word(was[start - 1])) --start;
  if (ends(out(was)) || ends(out(now)))
    while (end > 0 && word(was[was.size() - end])) --end;
  // the braces around it, however many, up to the argument or the statement it is in
  int left = 0, right = 0;
  for (std::size_t at = start; at > 0 && !std::strchr("();=\"", was[at - 1]); --at) {
    if (was[at - 1] == '}') ++left;
    if (was[at - 1] == '{' && --left < 0) start = at - 1, left = 0;
  }
  for (std::size_t at = end; at > 0 && !std::strchr("();=\"", was[was.size() - at]); --at) {
    if (was[was.size() - at] == '{') ++right;
    if (was[was.size() - at] == '}' && --right < 0) end = at - 1, right = 0;
  }
  return {out(was), out(now)};
}

// What a save wrote over what: the Text view's Ctrl Z takes this change back, and nothing that the file had by then.
json wrote(const std::string& was, const std::string& now) { return {{"was", as_utf8(was)}, {"now", as_utf8(now)}}; }

// The edits of the classes in `file` that nobody saved, made in the text it holds by now: another program, or a guest of
// a hub that is shared, wrote it since omc read it, and neither's work is lost (#517). It answers what it wrote over
// what; null: they can't be made there, or what one changes was changed there, too.
json saved_into(Omc& omc, const fs::path& file) {
  const Omc::Edits edits = omc.edits(file);
  std::error_code ec;
  for (int turn = 0; !edits.text.empty() && !edits.made.empty() && turn < 5 && fs::exists(file, ec); ++turn) {
    const std::string was = read_whole(file);
    std::string mine = edits.text, text = was;
    for (const auto& [cls, call] : edits.made) {
      auto here = text_with(mine, cls, json::array({call})), there = text_with(text, cls, json::array({call}));
      if (!here || !there || (*there != text && replaced(mine, *here) != replaced(text, *there))) return nullptr;
      mine = std::move(*here), text = std::move(*there);
    }
    if (!omc.saves(file, true, [&] { return write_over(file, was, text); })) continue;  // written again meanwhile
    omc.read_again();
    return wrote(was, text);
  }
  return nullptr;
}

}  // namespace

// The class `model` as its file has it by now, which another window, another program or a guest of the hub wrote (#615):
// omc reads the file again. {state}: "read"; "same", when omc has it already; "kept", when it can't: the file is half
// typed, or a window has unsaved edits of it, which its next save joins (saved_into); "gone", the file (`from`) or the
// class in it. `messages`: what omc says of a text it can't read, as parse_text has them.
json op_catch_up(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const fs::path file = in.value("from", "");
  const auto is = [](const char* state) { return json{{"state", state}, {"messages", json::array()}}; };
  std::error_code ec;
  // before omc is asked: it holds no class of a file that somebody removed here (#639)
  if (!fs::is_regular_file(file, ec)) return is("gone");
  refuse_other_file(omc, in);
  const std::string text = as_read(as_utf8(read_whole(file)));
  const auto unread = [&](bool whole) {
    const auto turn = omc.alone();  // what omc says of the text is read by a second call
    omc.errors();
    const std::string found = omc.call("parseString(" + quote(text) + ", " + quote(file.string()) + ")");
    json out = is(whole || parse_value(found).items.empty() ? "kept" : "gone");
    out["messages"] = messages_json(omc.messages());
    return out;
  };
  try {
    alone(text, model);
  } catch (const Said&) {  // omc says whether it can't be read, or is a text without the class
    return unread(false);
  }
  if (!omc.changed_outside(file)) return is("same");
  // edits that were all undone are none to keep
  const Omc::Edits edits = omc.edits(file);
  std::optional<std::string> now = edits.text;
  for (const auto& [cls, call] : edits.made)
    if (now) now = text_with(*now, cls, json::array({call}));
  if (!edits.made.empty() && now == edits.text) omc.took_back(file);
  omc.read_again();
  // written again while omc read it: what it read is new all the same
  return omc.edits(file).text == edits.text && omc.changed_outside(file) ? unread(true) : is("read");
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
  const bool save_as = in.value("save_as", false);  // of the Text view's typed text, into another file (#436)
  const bool in_place = !source.empty() && real_path(fs::absolute(file)) == real_path(fs::absolute(source));
  // A content save and a save in place stay in the workspace; only Save as may leave it (save_as_target). A link is
  // written through to what it points to (write_file), which is what has to be in the workspace.
  if ((content && !save_as) || in_place) {
    std::error_code ec;
    const fs::path path = fs::absolute(file);
    refuse_outside_workspace(fs::is_symlink(path, ec) ? real_path(path) : path);
  } else save_as_target(omc, fs::absolute(file));
  // the file whose class this save writes, where it has one: what omc holds unsaved of it is written
  const fs::path of = source.empty() ? file : source;
  // `base`: the file's text the new one was made from, or that a person was asked about and chose to write over
  const bool based = in.contains("base") && in["base"].is_string();
  if (in_place && !content && !based && omc.changed_outside(of))
    if (json into = saved_into(omc, of); !into.is_null())
      return {{"file", file}, {"others", true}, {"wrote", std::move(into)}};
  // a save nobody asked for, as a view or another file opens: never over what changed the file since omc read it
  if (in.value("unasked", false) && in_place && !content && omc.changed_outside(of))
    throw say("articula.msg.changed-outside", {{"path", file}});
  std::error_code ec;
  const bool there = fs::exists(file, ec);
  // somebody removed, renamed or moved it since: written again once the person was asked, who then names no text (#639)
  const bool again = in.contains("base") && in["base"].is_null();
  if (!there && !again && (in_place || (content && !save_as))) throw say("articula.msg.file-removed", {{"path", file}});
  json out{{"file", file}};
  if (!there) out["made"] = true;
  if (content) {
    // A file that says something else by now was written by another view or program, and writing over it would take
    // that back (#418).
    std::optional<std::string> was;
    if (based && there) was = read_whole(file);
    if (was && as_utf8(*was) != in["base"].get<std::string>())
      throw say("articula.msg.changed-on-disk", {{"path", file}});
    if (!there) fs::create_directories(fs::absolute(file).parent_path());
    const auto text = in["content"].get<std::string>();
    if (!omc.saves(of, false, [&] { return based ? write_over(file, was, text) : (write_file(file, text), true); }))
      throw say("articula.msg.changed-on-disk", {{"path", file}});
  } else if (!in_place) {
    // Save as: omc's save() only writes the class's own file, so the server writes the new one
    // (it may be outside the workspace omc sees: a hub's folder).
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    const std::string listed = text_of(omc.call("list(" + model + ")"));
    if (listed.empty()) throw say("articula.msg.save-failed", {{"model", model}, {"omc", omc.errors()}});
    fs::create_directories(fs::absolute(file).parent_path());
    omc.saves(of, false, [&] { return write_file(file, listed + "\n"), true; });
  } else {
    if (!there) fs::create_directories(fs::absolute(file).parent_path());
    for (int turn = 0;; ++turn) {
      std::string text = text_to_save(omc, model, source, in.value("calls", json()));
      std::optional<std::string> was;
      if (there) was = read_whole(file);
      const bool over = omc.changed_outside(of);
      const bool asked = !was || (based && as_utf8(*was) == in["base"].get<std::string>());
      // somebody else wrote it, maybe while omc laid out the text: it goes into what the file says by now, as above
      if ((over && !asked) || !omc.saves(of, true, [&] { return write_over(file, was, text); })) {
        if (json into = based ? json() : saved_into(omc, of); !into.is_null())
          return {{"file", file}, {"others", true}, {"wrote", std::move(into)}};
        // never over a change from outside before the person is asked (#420)
        if (over || turn == 5) throw say("articula.msg.changed-on-disk", {{"path", file}});
        continue;
      }
      if (over) omc.read_again();  // what was written over the change is what omc has read from here on
      out["wrote"] = wrote(was.value_or(""), text);
      out["was"] = kept_text(was.value_or(""));
      out["now"] = kept_text(std::move(text));
      break;
    }
  }
  return out;
}

namespace {

// What prepare_save worked out, for save_prepared to write while omc reads the model again (#597): the last few, by
// their token, whichever window asked.
struct Prepared {
  std::string token{};
  fs::path file{}, of{};  // what is written, and the file as omc names it
  std::string was{}, text{};
  std::size_t made = 0;  // the edits omc had taken of it by then
};
std::mutex prepared_mutex;
std::deque<Prepared> prepared;

Prepared prepared_by(const json& in) {
  const std::string token = in.value("token", "");
  const std::lock_guard lock(prepared_mutex);
  const auto one = std::ranges::find(prepared, token, &Prepared::token);
  if (one == prepared.end()) throw say("articula.msg.changed-on-disk", {{"path", "the file"}});
  return *one;
}

void stay_in_workspace(const fs::path& file) {
  std::error_code ec;
  refuse_outside_workspace(fs::is_symlink(file, ec) ? real_path(file) : fs::absolute(file));
}

}  // namespace

void clear_prepared() {
  const std::lock_guard lock(prepared_mutex);
  prepared.clear();
}

// What a save of the class's own file in place would write now, worked out and kept, not written: {token} for
// save_prepared, {} where only the save itself can say. The page asks after an edit, before it reads the model again,
// which takes omc seconds on a big one, so that a save asked for meanwhile needn't wait for that (#597).
json op_prepare_save(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  if (source.empty()) return json::object();
  const fs::path file = source;
  refuse_in_example(file);
  stay_in_workspace(file);
  std::error_code ec;
  if (!fs::is_regular_file(file, ec) || omc.changed_outside(file)) return json::object();
  // code of the folder that was allowed stays so only through a save that omc sees (allow.hpp)
  if (const auto before = omc.may_carry(); before && before->allowed) return json::object();
  Prepared next{.file = file, .of = file, .made = omc.edits(file).made.size()};
  next.text = text_to_save(omc, model, source, in.value("calls", json()));
  next.was = read_whole(file);
  if (omc.changed_outside(file)) return json::object();  // written while omc worked
  static std::atomic<unsigned long long> count{0};
  next.token = std::to_string(++count);
  const std::lock_guard lock(prepared_mutex);
  prepared.push_back(std::move(next));
  if (prepared.size() > 8) prepared.pop_front();
  return {{"token", prepared.back().token}};
}

// Writes what prepare_save kept, over the text it was made from. The disk alone, so it is answered while omc works.
json op_save_prepared(const json& in) {
  const Prepared p = prepared_by(in);
  refuse_in_example(p.file);
  stay_in_workspace(p.file);
  if (!write_over(p.file, p.was, p.text)) throw say("articula.msg.changed-on-disk", {{"path", p.file.string()}});
  return {{"file", p.file.string()},
          {"wrote", wrote(p.was, p.text)},
          {"was", kept_text(p.was)},
          {"now", kept_text(p.text)}};
}

// omc is told that the file holds what save_prepared wrote of its classes.
json op_saved_prepared(Omc& omc, const json& in) {
  const Prepared p = prepared_by(in);
  omc.wrote_prepared(p.of, p.was, p.text, p.made);
  return json::object();
}

trash::Folder trash_here() {
  const Place p = current_place();
  if (p.root.empty()) throw say("articula.msg.no-folder-open");
  const fs::path root = real_path(p.root);
  return trash::Folder(root, p.kind == "hub" ? root / ".paperboat" / "trash" : root / ".articula" / "trash",
                       "Articula");
}

namespace {

// Screenshot and annotate's Save: <name>.webp, .png or .scene.toml (the kit's names: letters, digits, _ . -), bytes
// of that kind and at most kShotMax, into screenshots/ in the open folder or hub; never into an example, never through
// a link that leads out of it or stands in the file's place. Written whole (write_file).
constexpr std::size_t kShotMax = std::size_t{32} << 20;  // a 4K window as PNG is well under it

// A file of the workspace the page names: only inside the open folder or hub, never through a link.
fs::path file_in_workspace(const std::string& path) {
  const fs::path root = workspace_root();
  if (root.empty()) throw say("articula.msg.no-folder-open");
  fs::path file = refuse_outside_workspace(fs::path(path).is_absolute() ? fs::path(path) : root / path);
  std::error_code ec;
  if (!fs::is_regular_file(file, ec)) throw say("articula.msg.no-file", {{"path", file.string()}});
  return file;
}

}  // namespace

// A file of the workspace as it is on disk, its first `most` bytes (GET /api/file, the preview of another app's file).
std::string workspace_file(const std::string& path, std::size_t most) {
  const fs::path file = file_in_workspace(path);
  try {
    return files::Beneath::to_read(file).whole(most);
  } catch (const std::runtime_error&) {
    throw say("articula.msg.no-file", {{"path", file.string()}});
  }
}

// What screenshots/ holds, for the name the next Save offers and its question before it replaces one (the page's own
// list has only .mo files).
json op_screenshots() {
  const Place p = current_place();
  json files = json::array();
  const fs::path dir = p.root / "screenshots";
  std::error_code ec;
  if (!p.kind.empty() && at_or_inside(real_path(dir), real_path(p.root)))
    for (const auto& entry : fs::directory_iterator(dir, ec))
      if (const std::string name = entry.path().filename().string(); !hidden_name(name) && !entry.is_directory(ec))
        files.push_back("screenshots/" + name);
  return {{"files", files}};
}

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
  at(file).make_parents();
  if (through_link()) throw say("articula.msg.bad-request", {{"why", "screenshots/ leads out of the folder: " + name}});
  write_file(file, bytes);
  return {{"path", "screenshots/" + name}};
}

namespace {

constexpr std::uint64_t kDropMax = std::uint64_t{2} << 30;  // a video from a lab camera, not a disk image
// a half left by a window that closed midway goes with the next drop into its folder, an hour on
constexpr auto kHalfKept = std::chrono::hours(1);
constexpr std::string_view kHalf = ".pb-drop-", kPart = ".part";

// Whether a drop may take or leave the name `rel`: no way up or aside, no control character, and nothing of Git's (its
// hooks and settings run on this computer) or of what Paperboat and Articula keep, in any case.
bool drop_name(const std::string& rel) {
  if (rel.empty()) return false;
  for (std::size_t from = 0; from <= rel.size();) {
    const std::size_t to = std::min(rel.find('/', from), rel.size());
    std::string part = rel.substr(from, to - from);
    if (part.empty() || part == "." || part == "..") return false;
    for (char& c : part) {
      const auto byte = static_cast<unsigned char>(c);
      if (byte < 0x20 || byte == 0x7f || c == '\\') return false;
      c = static_cast<char>(std::tolower(byte));
    }
    if (part == ".git" || part == ".paperboat" || part == ".articula") return false;
    from = to + 1;
  }
  return true;
}

std::optional<std::uint64_t> number(const std::string& text) {
  std::uint64_t value = 0;
  const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), value);
  return error == std::errc() && !text.empty() && end == text.data() + text.size() ? std::optional(value)
                                                                                   : std::nullopt;
}

bool upload_id(const std::string& id) {
  return id.size() >= 8 && id.size() <= 64 && std::all_of(id.begin(), id.end(), [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || c == '-';
         });
}

// The halves in `folder`, where `file` is, that nobody writes any more.
void sweep(const files::Beneath& file, const fs::path& folder) {
  std::error_code ec;
  const auto old = fs::file_time_type::clock::now() - kHalfKept;
  for (const auto& entry : fs::directory_iterator(folder, ec)) {
    const std::string name = entry.path().filename().string();
    if (!name.starts_with(kHalf) || !name.ends_with(kPart)) continue;
    std::error_code gone;
    if (const auto at = entry.last_write_time(gone); !gone && at < old) file.beside(name).remove();
  }
}

}  // namespace

json op_drop(const Drop& drop, const std::string& bytes) {
  const Place p = current_place();
  if (p.kind.empty()) throw say("articula.msg.no-folder-open");
  const std::string& rel = drop.path;
  if (!drop_name(rel)) throw say("articula.msg.drop-name", {{"name", rel}});
  if (p.example)
    throw say("articula.msg.example-read-only",
              {{"name", p.example->name.empty() ? p.root.filename().string() : p.example->name}});
  const fs::path file = refuse_outside_workspace(p.root / rel);
  // and by the names of the place itself: a link in the folder may lead into what a drop never touches
  const std::string place = in_root(file);
  if (!drop_name(place)) throw say("articula.msg.drop-name", {{"name", rel}});
  refuse_in_example(file);
  const auto exists = [&] { return say("articula.msg.drop-exists", {{"name", rel}}); };
  const auto unwritten = [&](const std::error_code& why) {
    return say("articula.msg.cannot-write", {{"path", rel}, {"why", why.message()}});
  };
  try {
    // beneath the folder and through no link: what is written is the place whose names were just read
    const files::Beneath to = files::Beneath::under(real_path(workspace_root()), place);
    if (drop.folder) {
      if (to.what() != files::Beneath::What::nothing || !to.make_folder()) throw exists();
      return {{"path", rel}};
    }
    if (!upload_id(drop.id)) throw say("articula.msg.bad-request", {{"why", "an upload's id"}});
    // the parts go into a hidden file beside the one it becomes: this server holds a request whole in memory
    const files::Beneath half = to.beside(std::string(kHalf) + drop.id + std::string(kPart));
    if (drop.stop) {
      half.remove();
      return json::object();
    }
    const auto begin = number(drop.at), size = number(drop.size);
    if (!begin || !size) throw say("articula.msg.bad-request", {{"why", "at and size"}});
    if (*size > kDropMax) throw say("articula.msg.drop-too-large");
    if (*begin > *size || bytes.size() > *size - *begin)
      throw say("articula.msg.bad-request", {{"why", "more than the file's size"}});
    if (to.what() != files::Beneath::What::nothing) {
      if (*begin) half.remove();
      throw exists();
    }
    if (*begin == 0) {
      to.make_parents();
      sweep(to, file.parent_path());
    } else if (half.what() != files::Beneath::What::file || half.bytes() != *begin) {
      half.remove();
      throw say("articula.msg.drop-broken", {{"name", rel}});
    }
    errno = 0;
    std::ofstream out = half.write(*begin > 0);
    out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    out.close();
    if (!out) {
      const std::error_code why(errno, std::generic_category());
      half.remove();
      throw unwritten(why);
    }
    if (*begin + bytes.size() < *size) return json::object();
    // whole, and only now under its name: never over one that came meanwhile
    if (!half.rename_new(to)) {
      half.remove();
      throw exists();
    }
    return {{"path", rel}};
  } catch (const files::Refused&) {
    throw say("articula.msg.outside-workspace", {{"path", rel}, {"root", p.root.string()}});
  } catch (const fs::filesystem_error& e) {
    throw unwritten(e.code());
  }
}

json op_added() { return {{"made", true}}; }

json op_delete_file(const json& in) {
  const std::string given = in.value("file", "");
  if (given.empty()) throw say("articula.msg.bad-request", {{"why", "delete_file needs a file"}});
  const fs::path file = refuse_outside_workspace(fs::absolute(given));
  if (const std::string rel = in_root(file); !drop_name(rel)) throw say("articula.msg.drop-name", {{"name", rel}});
  refuse_in_example(file);
  if (!fs::exists(file)) throw trash::Refused(file.filename().string() + " isn't there now", "missing");
  json out = to_trash(file);  // it can come back
  out["file"] = file.string();
  return out;
}

// A data file in the workspace, for an import to read (a CSV's columns, a TOML's values): whole, or refused.
json op_read_data(const json& in) {
  constexpr std::uintmax_t most = 16u << 20;
  const Place p = current_place();
  const fs::path file = (p.root / in.value("file", "")).lexically_normal();
  if (p.kind.empty() || !inside(file, p.root)) throw say("articula.msg.read-in-workspace");
  static const std::set<std::string> ok{".csv", ".txt", ".toml", ".json", ".jl"};
  if (!ok.contains(file.extension().string()))
    throw say("articula.msg.bad-request", {{"why", "read_data reads .csv, .txt, .toml, .json or .jl"}});
  std::error_code ec;
  if (const auto size = fs::file_size(file, ec); !ec && size > most) {
    char mb[32];
    std::snprintf(mb, sizeof mb, "%.1f", std::ceil(static_cast<double>(size) / (1 << 20) * 10) / 10);
    throw say("articula.msg.file-too-large", {{"name", file.filename().string()}, {"size", mb}});
  }
  return {{"text", read_whole(file)}};
}

}  // namespace articula
