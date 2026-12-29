// Finds a class that a model names in another file of the open folder: omc looks for one only among what is loaded.

#include <algorithm>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <vector>

#include "articula/allow.hpp"
#include "articula/omc.hpp"
#include "articula/screen.hpp"
#include "articula/write.hpp"
#include "ops.hpp"
#include "text.hpp"

namespace articula {

namespace {

// What `file` declares and names, read again only when it holds something else.
std::shared_ptr<const screen::Tops> tops_of(const fs::path& file) {
  static std::mutex mutex;
  static std::map<fs::path, std::pair<std::string, std::shared_ptr<const screen::Tops>>> known;
  try {
    std::string held = allow::digest(file);
    const std::lock_guard lock(mutex);
    auto& [was, tops] = known[file];
    if (!tops || was != held)
      tops = std::make_shared<const screen::Tops>(screen::tops(as_utf8(read_whole(file)))), was = std::move(held);
    return tops;
  } catch (const std::exception&) {  // gone, or not readable
    return std::make_shared<const screen::Tops>();
  }
}

// The files of `root` that may declare a class at the top, those nearest to it first: each .mo, and of a package that is
// a folder its package.mo, as the rest of it is loaded with that.
std::vector<fs::path> top_files(const fs::path& root) {
  constexpr std::size_t most = 20000;  // as Files stops, in a folder that is somebody's whole disk
  const fs::path real = real_path(root);
  const auto leads_out = [&](const fs::path& at) { return !at_or_inside(real_path(at), real); };
  std::vector<fs::path> out;
  std::set<fs::path> walked;  // a link may lead back
  std::size_t seen = 0;
  for (std::deque<fs::path> left{root}; !left.empty(); left.pop_front()) {
    if (!walked.insert(real_path(left.front())).second) continue;
    std::vector<fs::path> files, dirs;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(left.front(), fs::directory_options::skip_permission_denied, ec)) {
      if (++seen > most) return out;
      if (hidden_name(e.path().filename().string()) || (e.is_symlink(ec) && leads_out(e.path()))) continue;
      if (!e.is_directory(ec) && e.path().extension() == ".mo") files.push_back(e.path());
      else if (fs::exists(e.path() / "package.mo", ec)) files.push_back(e.path() / "package.mo");
      else if (e.is_directory(ec)) dirs.push_back(e.path());
    }
    std::ranges::sort(files), std::ranges::sort(dirs);
    out.insert(out.end(), files.begin(), files.end());
    left.insert(left.end(), dirs.begin(), dirs.end());
  }
  return out;
}

// The folder where a class beside the one in `file` is: the one that holds its package, when it is in one.
fs::path place_of(const fs::path& file) {
  const fs::path package = package_of(file);
  return package.empty() ? file.parent_path() : package.parent_path().parent_path();
}

// The file that `named`, a class that a file in `place` names, is in.
fs::path file_of(const std::string& named, const fs::path& place, const std::vector<fs::path>& declaring) {
  std::vector<fs::path> beside;
  std::ranges::copy_if(declaring, std::back_inserter(beside), [&](const fs::path& f) { return place_of(f) == place; });
  for (const fs::path& f : beside)
    if (f.stem() == named || (f.filename() == "package.mo" && f.parent_path().filename() == named)) return f;
  const auto& found = beside.empty() ? declaring : beside;
  return found.size() == 1 ? found.front() : fs::path();
}

// Refuses where omc can't read `file` as it is now: a guest of a share, or another program, is half way through it.
void refuse_unreadable(Omc& omc, const fs::path& file) {
  const std::string text = as_read(as_utf8(read_whole(file)));
  omc.errors();  // what was said before is no answer to this
  if (!parse_value(omc.call("parseString(" + quote(text) + ", " + quote(file.string()) + ")")).items.empty()) return;
  std::string why;
  for (const OmcMessage& m : omc.messages())
    if (m.level == "error") {
      why = m.line ? "line " + std::to_string(m.line) + ": " + m.text : m.text;
      break;
    }
  throw say("articula.msg.run-unreadable", {{"file", file.filename().string()}, {"why", why}});
}

// Loads what came into the packages omc has read, since it read them: another program wrote it, or a guest of the hub.
// The names in the other files don't tell that it is missing, as they begin with a package that is there.
void load_newcomers(Omc& omc, const std::function<bool(const fs::path&)>& within) {
  const std::vector<fs::path> read = omc.read_files();
  const std::set<fs::path> known(read.begin(), read.end());
  for (const fs::path& top : read) {
    if (top != package_of(top) || !within(top)) continue;
    for (const auto& [file, _] : allow::read_by(top)) {
      if (file.extension() != ".mo" || known.contains(file) || !within(file)) continue;
      const fs::path package = file.parent_path() / "package.mo";
      if (!known.contains(package)) {  // a package of its own: omc reads one only with all that is around it
        omc.read_package_again(top);
        break;
      }
      // into its package, whose other classes stay as they are. One that says another class than its name does (a copy
      // that somebody keeps), or one that omc has from elsewhere, would take that one's place.
      const auto says = parse_value(omc.call("parseFile(" + quote(file.string()) + ")")).items;
      const std::string cls = says.size() == 1 ? says.front().atom : "";
      const std::size_t dot = cls.rfind('.');
      if (dot != std::string::npos && file.stem() == cls.substr(dot + 1) &&
          class_is_from(omc, cls.substr(0, dot), package) && text_of(omc.call("getSourceFile(" + cls + ")")).empty())
        omc.call("loadFile(" + quote(file.string()) + ")");
      omc.call("getErrorString()");  // its own faults aren't those of the model that is asked about
    }
  }
}

}  // namespace

std::vector<fs::path> load_named(Omc& omc, const fs::path& in, const std::string& also) {
  const fs::path root = omc.project();
  std::vector<fs::path> made;
  if (root.empty()) return made;
  const auto alone = omc.alone();
  const fs::path real = real_path(root);
  const auto within = [&](const fs::path& file) { return at_or_inside(real_path(file), real); };
  load_newcomers(omc, within);
  std::map<std::string, std::vector<fs::path>> declaring;
  for (const fs::path& file : top_files(root))
    for (const std::string& cls : tops_of(file)->declared) declaring[cls].push_back(file);
  std::set<std::string> held;  // asked for only when a class may be missing
  std::set<std::pair<std::string, fs::path>> asked;
  const std::vector<fs::path> read = omc.read_files();
  for (std::deque<fs::path> left(read.begin(), read.end()); !left.empty(); left.pop_front()) {
    const fs::path& from = left.front();
    if (!within(from)) continue;  // a library's
    std::set<std::string> names = tops_of(from)->named;
    if (!also.empty() && real_path(from) == real_path(in)) names.insert(also);
    for (const std::string& cls : names) {
      const auto found = declaring.find(cls);
      if (found == declaring.end() || !asked.emplace(cls, place_of(from)).second) continue;
      if (held.empty())
        for (const auto& c : parse_value(omc.call("getClassNames()")).items) held.insert(c.atom);
      if (held.contains(cls)) continue;
      const fs::path file = file_of(cls, place_of(from), found->second);
      if (file.empty()) continue;
      const allow::Contents reads = allow::read_by(file);  // a package's folder, links in it too
      if (!std::ranges::all_of(reads, [&](const auto& one) { return within(one.first); })) continue;
      if (omc.call("loadFile(" + quote(file.string()) + ")") != "true") {
        omc.call("getErrorString()");  // its own faults aren't those of the model that names it
        continue;
      }
      held.insert(tops_of(file)->declared.begin(), tops_of(file)->declared.end());
      made.push_back(file);
      for (const auto& [one, digest] : reads)
        if (one.extension() == ".mo") left.push_back(one);
    }
  }
  return made;
}

void refuse_unread(Omc& omc, const std::string& model) {
  std::set<fs::path> stale;
  for (const fs::path& file : omc.stale_files()) stale.insert(real_path(file));
  if (stale.empty()) return;  // as it usually is: each file is as omc read it
  const auto alone = omc.alone();
  const fs::path root = real_path(omc.project());
  std::set<std::string> held;
  for (const auto& c : parse_value(omc.call("getClassNames()")).items) held.insert(c.atom);
  // What the run reads: the model's own file or package, and each one whose class a file among those names. A file
  // beside them that nothing names holds up no run.
  std::set<std::string> asked{model.substr(0, model.find('.'))};
  for (std::deque<std::string> left{*asked.begin()}; !left.empty(); left.pop_front()) {
    if (!held.contains(left.front())) continue;
    const fs::path source = text_of(omc.call("getSourceFile(" + left.front() + ")"));
    if (source.empty() || !at_or_inside(real_path(source), root)) continue;  // a library's
    for (const auto& [file, _] : allow::read_by(source)) {
      if (file.extension() != ".mo") continue;
      if (stale.contains(real_path(file))) refuse_unreadable(omc, file);
      for (const std::string& named : tops_of(file)->named)
        if (asked.insert(named).second) left.push_back(named);
    }
  }
}

}  // namespace articula
