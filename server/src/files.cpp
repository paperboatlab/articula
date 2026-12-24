// The workspace's files: the tree of classes, a class file made, renamed, moved or deleted with its package.order, the
// trash, read and save, the config file, a screenshot, data for an import.

#include "ops.hpp"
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

#include "articula/draw.hpp"
#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "articula/splice.hpp"
#include "articula/write.hpp"
#include "text.hpp"

namespace articula {

namespace {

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

// A package's package.order: the class names in the order it lists them (none when there is no file).
std::vector<std::string> package_order(const fs::path& dir) {
  std::vector<std::string> names;
  std::ifstream in(dir / "package.order");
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
// Files). In a hub the hub's `.paperboat/trash/`, shared with Malachite and Julix; in a folder `.articula/trash/`.
/** How long the trash keeps things, in ms (null: until emptied): 30 days in a folder, a hub's `keep` in a hub. */
/** A path in the workspace as the trash names it: relative to the root, with `/`. */
std::string in_root(const fs::path& abs) {
  return abs.lexically_relative(real_path(workspace_root())).generic_string();
}

/** A package's package.order, checked as any file is. */
fs::path order_of(const fs::path& dir) { return refuse_outside_workspace(dir / "package.order"); }

void write_order(const fs::path& order_file, const std::vector<std::string>& names) {
  std::string text;
  for (const auto& name : names) text += name + '\n';
  write_file(order_file, text);
}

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

}  // namespace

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
  Undo undo;
  write_file(file, text);
  undo.add([file] { fs::remove(file); });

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
    write_order(order_file, order);
  }
  undo.keep();

  return {{"file", file.string()}, {"model", within.empty() ? name : within + "." + name}};
}

namespace {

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
  if (std::find(lines.begin(), lines.end(), name) != lines.end()) return;
  lines.push_back(name);
  write_order(order_file, lines);
}

void order_remove(const fs::path& dir, const std::string& name) {
  const fs::path order_file = order_of(dir);
  if (!fs::exists(order_file)) return;
  std::ifstream in(order_file);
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
  write_order(order_file, lines);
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
  fs::create_directories(dir);
  Undo undo;
  undo.add([dir] { fs::remove_all(dir); });  // made here: it wasn't there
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
  if (fs::exists(target)) throw say("articula.msg.already-exists", {{"path", target.string()}});
  if (fs::exists(file.parent_path() / "package.mo")) order_of(file.parent_path());  // before anything is written
  const std::regex word("\\b" + name + "\\b");
  Undo undo;
  // the chosen class only: another one in the file would be defined twice (#421)
  write_file(target, std::regex_replace(only_class(read_whole(file), name), word, new_name));
  undo.add([target] { fs::remove(target); });
  if (fs::exists(file.parent_path() / "package.mo")) order_add(file.parent_path(), new_name);
  undo.keep();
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
  const std::string text = read_whole(file);
  // the new text into the file itself (refused when read-only, its mode kept), then the file takes the new name
  Undo undo;
  write_file(file, std::regex_replace(text, std::regex("\\b" + name + "\\b"), new_name));
  undo.add([file, text] { write_file(file, text); });
  fs::rename(file, target);
  undo.add([file, target] { fs::rename(target, file); });
  if (fs::exists(file.parent_path() / "package.mo")) order_rename(file.parent_path(), name, new_name);
  undo.keep();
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
  Undo undo;
  if (!name.empty() && fs::exists(file.parent_path() / "package.mo")) {
    // out of the list first: a list that can't be written leaves the class where it is
    const fs::path order_file = order_of(file.parent_path());
    if (fs::exists(order_file)) {
      const std::string listed = read_whole(order_file);
      order_remove(file.parent_path(), name);
      undo.add([order_file, listed] { write_file(order_file, listed); });
    }
  }
  json out = trash_here().put(in_root(file));  // to the trash: it can come back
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
  if ((mo_file || package) && identifier(name) && fs::exists(dir / "package.mo")) {
    Undo undo;
    undo.add([&bin, abs] { bin.put(in_root(abs)); });  // back to the trash: a restore is whole
    order_add(dir, name);
    undo.keep();
  }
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
  std::ifstream source(file);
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
  const std::string was = read_whole(file);
  std::string text = without_within(was);
  // Drop a blank line left at the very top by the within line.
  while (!text.empty() && text.front() == '\n') text.erase(0, 1);
  if (!within.empty()) text = "within " + within + ";\n\n" + text;
  // as a rename: into the file itself, then the file moves
  Undo undo;
  write_file(file, text);
  undo.add([file, was] { write_file(file, was); });
  fs::rename(file, target);
  undo.add([file, target] { fs::rename(target, file); });
  const std::string name = file.stem().string();
  if (fs::exists(file.parent_path() / "package.mo")) {
    const fs::path order_file = order_of(file.parent_path());
    if (fs::exists(order_file))
      undo.add([order_file, listed = read_whole(order_file)] { write_file(order_file, listed); });
    order_remove(file.parent_path(), name);
  }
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
    for (const std::string& cls : held)
      if (omc.call("setSourceFile(" + cls + ", " + quote(file) + ")") != "true") throw failed(omc.errors());
  };
  std::error_code ec;
  fs::remove(scratch, ec);
  Undo back;
  back.add([&] { fs::remove(scratch, ec); });
  back.add([&] { point(source); });
  point(scratch.string());
  // parseFile: a disk full under the scratch file leaves half a class, whatever save() said
  if (omc.call("save(" + top + ")") != "true" || omc.call("parseFile(" + quote(scratch.string()) + ")") == "{}")
    throw failed(omc.errors());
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

// The edits of the classes in `file` that nobody saved, made in the text it holds by now: another program, or a guest of
// a hub that is shared, wrote it since omc read it, and neither's work is lost (#517). False: they can't be made there,
// or what one changes was changed there, too.
bool saved_into(Omc& omc, const fs::path& file) {
  const Omc::Edits edits = omc.edits(file);
  std::error_code ec;
  for (int turn = 0; !edits.text.empty() && !edits.made.empty() && turn < 5 && fs::exists(file, ec); ++turn) {
    const std::string was = read_whole(file);
    std::string mine = edits.text, text = was;
    for (const auto& [cls, call] : edits.made) {
      auto here = text_with(mine, cls, json::array({call})), there = text_with(text, cls, json::array({call}));
      if (!here || !there || (*there != text && replaced(mine, *here) != replaced(text, *there))) return false;
      mine = std::move(*here), text = std::move(*there);
    }
    if (read_whole(file) != was) continue;  // written again meanwhile
    omc.saves(file, true, [&] { write_file(file, text); });
    omc.read_again();
    return true;
  }
  return false;
}

}  // namespace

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
  if (in_place && !content && !based && omc.changed_outside(of) && saved_into(omc, of))
    return {{"file", file}, {"others", true}};
  // a save nobody asked for, as a view or another file opens: never over what changed the file since omc read it
  if (in.value("unasked", false) && in_place && !content && omc.changed_outside(of))
    throw say("articula.msg.changed-outside", {{"path", file}});
  const auto says_other = [&] {
    std::error_code ec;
    return fs::exists(file, ec) && !(based && as_utf8(read_whole(file)) == in["base"].get<std::string>());
  };
  if (content) {
    // A file that says something else by now was written by another view or program, and writing over it would take
    // that back (#418).
    if (based && says_other()) throw say("articula.msg.changed-on-disk", {{"path", file}});
    if (save_as) fs::create_directories(fs::absolute(file).parent_path());
    omc.saves(of, false, [&] { write_file(file, in["content"].get<std::string>()); });
  } else if (!in_place) {
    // Save as: omc's save() only writes the class's own file, so the server writes the new one
    // (it may be outside the workspace omc sees: a hub's folder).
    const std::string listed = text_of(omc.call("list(" + model + ")"));
    if (listed.empty()) throw say("articula.msg.save-failed", {{"model", model}, {"omc", omc.errors()}});
    fs::create_directories(fs::absolute(file).parent_path());
    omc.saves(of, false, [&] { write_file(file, listed + "\n"); });
  } else {
    const std::string text = text_to_save(omc, model, source, in.value("calls", json()));
    std::error_code ec;
    const bool over = omc.changed_outside(of);
    // never over a change from outside before the person is asked (#420); deleted outside, there is nothing to write over
    if (over && says_other()) throw say("articula.msg.changed-on-disk", {{"path", file}});
    if (!fs::exists(file, ec)) fs::create_directories(fs::absolute(file).parent_path());  // deleted outside, folder too
    omc.saves(of, true, [&] { write_file(file, text); });
    if (over) omc.read_again();  // what was written over the change is what omc has read from here on
  }
  return {{"file", file}};
}

// The icon's layers in another order, and nothing else changed (#424): omc's set_icon writes the Icon anew from the
// drawing's few tokens and save() lays the class out again, which loses what the drawing doesn't say. So a save that
// only reorders moves the items of the file's own text. `was` is the drawing as `icon` gave it, `order[i]` which of
// those shapes now stands at i (back to front). {done: false} when the file's Icon can't be matched to `was`: the page
// then saves as for any other change.
json op_order_icon(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  if (!in.contains("was") || !in["was"].is_array() || !in.contains("order") || !in["order"].is_array() ||
      in["was"].size() != in["order"].size())
    throw say("articula.msg.bad-request", {{"why", "order_icon needs was and order, of one length"}});
  const json no{{"done", false}};
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  if (source.empty()) return no;
  refuse_in_example(source);
  std::error_code ec;
  refuse_outside_workspace(fs::is_symlink(source, ec) ? real_path(source) : fs::path(source));
  load_class_file(omc, source);  // omc's line numbers are of the file as it is now
  const OmValue info = parse_value(omc.call("getClassInformation(" + model + ")"));
  const std::string text = read_whole(source);
  if (info.size() < 11) return no;
  // where the class is: its first line to its last
  const auto line = [&](int number) {
    std::size_t at = 0;
    for (int n = 1; n < number && at != std::string::npos; ++n) at = text.find('\n', at), at += at != std::string::npos;
    return std::min(at, text.size());
  };
  const std::size_t begin = line(std::stoi(info[7].atom)), end = line(std::stoi(info[9].atom) + 1);
  if (begin >= end) return no;
  const std::string cls = text.substr(begin, end - begin);
  const std::string name = model.substr(model.rfind('.') + 1);
  const auto items = icon_graphics(cls, name);
  if (!items) return no;

  // the shape each item draws, as `icon` reads it; some draw none (a %name text) and keep their place
  OmValue anno = parse_value(class_graphics(omc, model, "Icon"));
  if (!anno.is_list || anno.size() < 9) return no;
  std::vector<std::size_t> drawn;
  json shapes = json::array();
  for (std::size_t i = 0; i < items->size(); ++i) {
    const Graphic::Range code = (*items)[i].code;
    OmValue one, list;
    one.atom = cls.substr(code.begin, code.end - code.begin);
    list.is_list = true;
    list.items = {one};
    anno.items[8] = list;
    ImportNotice notice;
    json shape;
    try {
      shape = quantise_icon({anno}, {}, notice).at("g");
    } catch (const OmcAnswerError&) {
      return no;  // an item written in a way the reader doesn't take
    }
    if (shape.size() != 1) continue;
    drawn.push_back(i);
    shapes.push_back(shape[0]);
  }

  // `was` ends with this class's shapes; the ones before are inherited, and stay where they are
  const json& was = in["was"];
  if (was.size() < shapes.size()) return no;
  const std::size_t inherited = was.size() - shapes.size();
  for (std::size_t j = 0; j < shapes.size(); ++j)
    if (was[inherited + j] != shapes[j]) return no;
  std::vector<std::size_t> from(items->size());
  for (std::size_t i = 0; i < from.size(); ++i) from[i] = i;
  std::set<std::size_t> taken;
  for (std::size_t n = 0; n < was.size(); ++n) {
    const json& index = in["order"][n];
    if (!index.is_number_unsigned()) return no;
    const std::size_t old = index.get<std::size_t>();
    if (old >= was.size() || !taken.insert(old).second || (n < inherited) != (old < inherited)) return no;
    if (n < inherited && old != n) return no;
    if (n >= inherited) from[drawn[n - inherited]] = drawn[old - inherited];
  }

  write_file(source, text.substr(0, begin) + reordered(cls, *items, from) + text.substr(end));
  load_class_file(omc, source);
  return {{"done", true}};
}

trash::Folder trash_here() {
  const Place p = current_place();
  if (p.root.empty()) throw say("articula.msg.no-folder-open");
  const fs::path root = real_path(p.root);
  return trash::Folder(root, p.kind == "hub" ? root / ".paperboat" / "trash" : root / ".articula" / "trash",
                       "Articula");
}

json trash_keep() {
  const Place p = current_place();
  if (p.kind != "hub") return 30LL * 86400000LL;
  std::ifstream in(p.root / ".paperboat" / "hub.toml");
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

// The app that wrote a results file (.pbr), which opens it: Paperboat reads the file, here and in no page. {} when the
// file doesn't say.
json op_results_app(const json& in) {
  const fs::path file = file_in_workspace(in.value("path", ""));
  const json said = paperboat_json("pbr inspect " + quoted_folder(file.string()), "pbr inspect");
  const json app = said.value("/head/origin/app"_json_pointer, json());
  return app.is_string() ? json{{"app", app}} : json::object();
}

// A file of the workspace as it is on disk, its first `most` bytes (GET /api/file, the preview of another app's file).
std::string workspace_file(const std::string& path, std::size_t most) {
  const fs::path file = file_in_workspace(path);
  std::error_code ec;
  const auto size = fs::file_size(file, ec);
  std::ifstream in(file, std::ios::binary);
  if (ec || !in) throw say("articula.msg.no-file", {{"path", file.string()}});
  std::string bytes(static_cast<std::size_t>(std::min<std::uintmax_t>(size, most)), '\0');
  in.read(bytes.data(), static_cast<std::streamsize>(bytes.size()));
  bytes.resize(static_cast<std::size_t>(in.gcount()));
  return bytes;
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
      if (!entry.is_directory(ec)) files.push_back("screenshots/" + entry.path().filename().string());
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
  fs::create_directories(dir);
  if (through_link()) throw say("articula.msg.bad-request", {{"why", "screenshots/ leads out of the folder: " + name}});
  write_file(file, bytes);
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

}  // namespace articula
