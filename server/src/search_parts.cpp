// The parts a search can place from outside the Standard Library: those of the installed libraries and of the open
// folder's own files, as their text says them (screen.hpp). omc reads none of them for a search: a library is read when a
// part of it is placed, and the icon of a class that omc hasn't read is drawn from its text too.
#include <algorithm>
#include <map>
#include <mutex>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "articula/import.hpp"
#include "articula/screen.hpp"
#include "articula/write.hpp"
#include "ops.hpp"

namespace articula {
namespace {

// What was last read of a library's folder or of the open one, with a word for the state its files were in.
struct Read {
  std::string state;
  std::vector<screen::Listed> classes;
};
// A class that was listed, for its icon and to load it: whose it is ("": the open folder's) and where it was read.
struct Known {
  screen::Listed cls;
  std::string library;
  fs::path root;
};

std::mutex mutex;  // of these three
std::map<fs::path, Read> reads;
std::map<std::string, Known> known;  // by full name; the folder's own stands before a library's
std::set<std::string> told;          // the libraries a guest's search was told of: only their icons are drawn for one

// The .mo files of `root` (a file: itself) by path, and in `state` what tells a change of one.
std::vector<fs::path> modelica_files(const fs::path& root, bool library, std::string& state) {
  std::vector<fs::path> files;
  std::error_code ec;
  if (fs::is_regular_file(root, ec)) files.push_back(root);
  std::size_t seen = 0;  // the caps only stop a link loop or a runaway folder, as the Files tree's
  for (fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, ec), end;
       !ec && it != end && ++seen < 100000; it.increment(ec)) {
    const std::string name = it->path().filename().string();
    std::error_code is;
    // a library's demos and guides have no parts, and nothing a part extends
    if (hidden_name(name) || it->is_symlink(is) || (library && (name == "Examples" || name == "UsersGuide"))) {
      it.disable_recursion_pending();
      continue;
    }
    if (it->path().extension() == ".mo" && it->is_regular_file(is)) files.push_back(it->path());
  }
  std::ranges::sort(files);
  for (const fs::path& file : files) {
    std::error_code is;
    state += file.string() + ' ' + std::to_string(fs::file_size(file, is)) + ' ' +
             // libc++ counts the time in 128 bits, which to_string has no overload for
             std::to_string(static_cast<long long>(fs::last_write_time(file, is).time_since_epoch().count())) + '\n';
  }
  return files;
}

// The classes that the files of `root` declare, read again only when one of them changed.
std::vector<screen::Listed> classes_of(const fs::path& root, const std::string& library) {
  std::string state;
  const std::vector<fs::path> files = modelica_files(root, !library.empty(), state);
  {
    std::lock_guard lock(mutex);
    if (const auto it = reads.find(root); it != reads.end() && it->second.state == state) return it->second.classes;
  }
  std::vector<screen::Listed> classes = screen::listed(files);
  std::lock_guard lock(mutex);
  std::erase_if(known, [&](const auto& one) { return one.second.root == root; });
  for (const screen::Listed& cls : classes)
    if (const auto it = known.find(cls.name); it == known.end() || library.empty() || !it->second.library.empty())
      known.insert_or_assign(cls.name, Known{cls, library, root});
  reads[root] = {std::move(state), classes};
  return classes;
}

std::set<std::string> loaded(Omc& omc) {
  std::set<std::string> out;
  for (const OmValue& name : parse_value(omc.call("getClassNames()")).items) out.insert(name.atom);
  return out;
}

// The icons that `name` draws, its bases' first: the Standard Library's as omc has them, others' as their text says.
void gather(Omc& omc, const std::string& name, std::set<std::string>& seen, std::vector<OmValue>& layers) {
  if (!seen.insert(name).second) return;
  if (name.starts_with("Modelica.")) {
    for (OmValue& layer : icon_layers(omc, name)) layers.push_back(std::move(layer));
    return;
  }
  Known one;
  {
    std::lock_guard lock(mutex);
    const auto it = known.find(name);
    if (it == known.end()) return;
    one = it->second;
  }
  for (const std::string& base : one.cls.bases) gather(omc, base, seen, layers);
  try {
    if (const std::optional<OmValue> own = text_icon(read_whole(one.cls.file), name)) layers.push_back(*own);
  } catch (const std::exception&) {  // gone since it was listed, or written in a way the reader doesn't take
  }
}

}  // namespace

std::optional<json> unread_icon(Omc& omc, const std::string& cls) {
  std::string library;
  {
    std::lock_guard lock(mutex);
    const auto it = known.find(cls);
    if (it == known.end()) return std::nullopt;
    library = it->second.library;
  }
  if (loaded(omc).contains(cls.substr(0, cls.find('.')))) return std::nullopt;
  std::set<std::string> seen;
  std::vector<OmValue> layers;
  gather(omc, cls, seen, layers);
  ImportNotice notice;
  json out{{"connectors", json::object()}, {"art", icon_art(layers)}};
  out["icon"] = quantise_icon(layers, {}, notice);
  out["notice"] = to_json(notice);
  if (!library.empty()) out["of"] = library;
  return out;
}

json guest_icon(json icon) {
  if (!icon.contains("of")) return icon;
  std::lock_guard lock(mutex);
  if (!told.contains(icon["of"].get<std::string>())) return json::object();
  icon.erase("of");
  return icon;
}

void told_guests(const json& libraries) {
  std::lock_guard lock(mutex);
  for (const json& library : libraries) told.insert(library.value("name", ""));
}

// {libraries: [{name, version, versions, parts: [[class, description]]}]}: of each installed library the version that
// omc holds, else the one `versions` names ({name: version}), else the newest, and those there are. `parts`: its classes
// in packages that are none, the `protected` ones left out, as the Library leaves them out.
json op_library_parts(Omc& omc, const json& in) {
  const json asked = in.value("versions", json::object());
  // by name and version, where the first folder on omc's path has it, as omc takes it
  std::map<std::string, std::map<std::string, fs::path>> installed;
  std::error_code ec;
  for (const fs::path& dir : omc.libraries())
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      std::error_code is;
      const fs::path at = entry.path();
      const bool folder = entry.is_directory(is);
      if (folder ? !fs::exists(at / "package.mo", is) : at.extension() != ".mo") continue;
      const std::string label = (folder ? at.filename() : at.stem()).string();
      const std::size_t space = label.find(' ');
      const std::string name = label.substr(0, space);
      if (!comes_with_omc(name)) installed[name].emplace(space == std::string::npos ? "" : label.substr(space + 1), at);
    }
  const std::set<std::string> read = installed.empty() ? std::set<std::string>() : loaded(omc);
  json libraries = json::array();
  for (const auto& [name, versions] : installed) {
    std::vector<std::string> all;
    for (const auto& [version, at] : versions) all.push_back(version);
    std::string version = newest_first(all).front();
    if (const auto it = asked.find(name); it != asked.end() && it->is_string() && versions.contains(*it))
      version = it->get<std::string>();
    fs::path root = versions.at(version);
    if (read.contains(name)) {
      const fs::path file = parse_value(omc.call("getSourceFile(" + name + ")")).atom;
      const fs::path holds = file.filename() == "package.mo" ? file.parent_path() : file;
      for (const auto& [other, at] : versions) {
        std::error_code is;
        if (fs::equivalent(at, holds, is)) version = other, root = at;
      }
    }
    json parts = json::array();
    for (const screen::Listed& cls : classes_of(root, name))
      if (cls.kind != "package" && !cls.top && cls.packaged && !cls.hidden && cls.name.starts_with(name + "."))
        parts.push_back({cls.name, cls.says});
    libraries.push_back({{"name", name}, {"version", version}, {"versions", all}, {"parts", std::move(parts)}});
  }
  return {{"libraries", std::move(libraries)}};
}

// {parts: [[class, description]], holds: {class: [class]}}: the classes of the open folder's files that are no packages,
// and of each the others among them that it extends or has a component of.
json op_folder_parts() {
  json parts = json::array(), holds = json::object();
  if (const fs::path root = workspace_root(); !root.empty()) {
    const std::vector<screen::Listed> classes = classes_of(root, "");
    std::set<std::string> ours;
    for (const screen::Listed& cls : classes)
      if (cls.kind != "package" && !cls.hidden && (cls.top || cls.packaged)) ours.insert(cls.name);
    for (const screen::Listed& cls : classes) {
      if (!ours.contains(cls.name)) continue;
      parts.push_back({cls.name, cls.says});
      json held = json::array();
      for (const auto* names : {&cls.bases, &cls.types})
        for (const std::string& name : *names)
          if (ours.contains(name)) held.push_back(name);
      if (!held.empty()) holds[cls.name] = std::move(held);
    }
  }
  return {{"parts", std::move(parts)}, {"holds", std::move(holds)}};
}

// The file of the folder's class `class` is read by omc, for a part of it that is placed.
json op_load_part(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  fs::path file;
  {
    std::lock_guard lock(mutex);
    if (const auto it = known.find(cls);
        it != known.end() && it->second.library.empty() && it->second.root == workspace_root())
      file = it->second.cls.file;
  }
  std::error_code ec;
  if (file.empty() || !fs::exists(file, ec)) throw say("articula.msg.no-file", {{"path", cls}});
  load_file(omc, file);
  return json::object();
}

}  // namespace articula
