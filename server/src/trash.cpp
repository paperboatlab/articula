// The trash every Paperboat app writes: see articula/trash.hpp. Each rule here is one of the kit's trash-server.js.
#include "articula/trash.hpp"
#include "articula/write.hpp"
#include "ops.hpp"

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <random>
#include <regex>
#include <sstream>
#include <vector>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace articula::trash {
namespace {

/** `p` is `dir` or inside it. */
bool under(const fs::path& p, const fs::path& dir) {
  const fs::path rel = p.lexically_normal().lexically_relative(dir.lexically_normal());
  return !rel.empty() && *rel.begin() != "..";
}

/** Something is at `p` (a broken symlink too: it is there, and in the way). */
bool present(const fs::path& p) {
  std::error_code ec;
  return fs::exists(fs::symlink_status(p, ec));
}

/** Where a write at `abs` lands: the real path of its deepest existing parent, with the rest after it (the last part
 *  isn't followed: a symlink there is moved as the link). */
fs::path landing(const fs::path& abs) {
  std::vector<fs::path> rest{abs.filename()};
  for (fs::path dir = abs.parent_path();;) {
    std::error_code ec;
    fs::path r = fs::canonical(dir, ec);
    if (!ec) {
      for (auto it = rest.rbegin(); it != rest.rend(); ++it) r /= *it;
      return r;
    }
    const fs::path up = dir.parent_path();
    if (up == dir) return abs;
    rest.push_back(dir.filename());
    dir = up;
  }
}

/** A folder's real path, or where it would land while it doesn't exist. */
fs::path real(const fs::path& dir) {
  std::error_code ec;
  const fs::path r = fs::canonical(dir, ec);
  return ec ? landing(dir) : r;
}

/** A real folder is at `p`: not a link to one (nor a junction on Windows). */
bool folder(const fs::path& p) {
  std::error_code ec;
  return fs::symlink_status(p, ec).type() == fs::file_type::directory;
}

/** Why `to` can't be gone to from `from` (itself the user's own way in, not looked at): the first name on the way, `to`'s
 *  too, that is there and isn't a real folder. Empty when the way is plain, as far as it exists. */
std::string blocked(const fs::path& from, const fs::path& to) {
  const bool within = under(to, from);
  fs::path at = within ? from : to.parent_path();
  for (const auto& part : within ? to.lexically_relative(from) : to.filename()) {
    at /= part;
    std::error_code ec;
    const fs::file_type type = fs::symlink_status(at, ec).type();
    if (type == fs::file_type::not_found) break;
    if (type == fs::file_type::directory) continue;
    const std::string name = at.lexically_relative(within ? from : to.parent_path()).generic_string();
    if (type == fs::file_type::none) return name + " can't be read: " + ec.message();
    return name + (type == fs::file_type::regular ? " isn't a folder" : " is a link");
  }
  return "";
}

/** A name as a disk of Windows or macOS may read it: either case; Windows drops a `:stream` and trailing dots and
 *  spaces; macOS's HFS+ passes over code points that print as nothing (U+200C–F, U+202A–E, U+206A–F, U+FEFF). */
std::string as_read(const std::string& name) {
  std::string out;
  for (std::size_t i = 0; i < name.size();) {
    const auto at = [&](std::size_t k) { return i + k < name.size() ? static_cast<unsigned char>(name[i + k]) : 0; };
    const bool unseen =
        (at(0) == 0xEF && at(1) == 0xBB && at(2) == 0xBF) ||
        (at(0) == 0xE2 && at(1) == 0x80 && ((at(2) >= 0x8C && at(2) <= 0x8F) || (at(2) >= 0xAA && at(2) <= 0xAE))) ||
        (at(0) == 0xE2 && at(1) == 0x81 && at(2) >= 0xAA && at(2) <= 0xAF);
    if (unseen) {
      i += 3;
      continue;
    }
    out += static_cast<char>(std::tolower(at(0)));
    i++;
  }
  if (const auto colon = out.find(':'); colon != std::string::npos) out.erase(colon);
  while (!out.empty() && (out.back() == '.' || out.back() == ' ')) out.pop_back();
  return out;
}

/** A part of `path` is Git's own folder, in any spelling `as_read` takes for `.git`, or its short name on Windows.
 *  Either slash parts a path. */
bool in_git(const std::string& path) {
  std::size_t from = 0;
  for (std::size_t i = 0; i <= path.size(); ++i) {
    if (i < path.size() && path[i] != '/' && path[i] != '\\') continue;
    const std::string part = as_read(path.substr(from, i - from));
    from = i + 1;
    if (part == ".git" || part == "git~1") return true;
  }
  return false;
}

bool id_ok(const std::string& id) {
  static const std::regex word(R"(^[\w-]+$)");
  return !id.empty() && std::regex_match(id, word);
}

std::string iso(std::chrono::system_clock::time_point t) {
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(t.time_since_epoch()).count();
  const std::time_t secs = static_cast<std::time_t>(ms / 1000);
  std::tm tm{};
#ifdef _WIN32
  gmtime_s(&tm, &secs);
#else
  gmtime_r(&secs, &tm);
#endif
  char buf[32];
  std::strftime(buf, sizeof buf, "%Y-%m-%dT%H:%M:%S", &tm);
  char out[40];
  std::snprintf(out, sizeof out, "%s.%03dZ", buf, static_cast<int>(ms % 1000));
  return out;
}

std::string generic(const fs::path& p) { return p.generic_string(); }

/** Delete and Restore stay out of Git's own folder: at `abs` (`rel` as asked), in its plain form and where it lands
 *  (a link on the way can lead into it). */
void stay_out_of_git(const std::string& rel, const fs::path& root, const fs::path& abs) {
  for (const fs::path& way : {abs.lexically_relative(root), landing(abs).lexically_relative(real(root))})
    if (in_git(generic(way))) throw Refused(rel + " is in Git's own folder (.git)", "refused");
}

/** Why a step on disk failed, in plain words: the kit's (paperboat-ui#455), else the system's own. */
std::string why_of(const std::exception& e) {
  std::error_code code;
  if (const auto* f = dynamic_cast<const fs::filesystem_error*>(&e)) code = f->code();
  else if (const auto* u = dynamic_cast<const Unwritten*>(&e)) code = u->code;
  if (!code) return e.what();
  if (code == std::errc::no_space_on_device) return "the disk is full";
#ifdef EDQUOT
  if (code == std::error_code(EDQUOT, std::generic_category())) return "the disk quota is used up";
#endif
  if (code == std::errc::read_only_file_system) return "the disk is read-only";
  if (code == std::errc::permission_denied || code == std::errc::operation_not_permitted) return "permission is denied";
  if (code == std::errc::device_or_resource_busy) return "it is in use";
  return code.message();
}

std::optional<json> meta_of(const fs::path& at) {
  std::error_code ec;
  if (fs::symlink_status(at / "trashed.json", ec).type() != fs::file_type::regular) return std::nullopt;
  std::ifstream in(at / "trashed.json");
  if (!in) return std::nullopt;
  try {
    json m = json::parse(in);
    if (m.is_object()) return m;
  } catch (const std::exception&) {}
  return std::nullopt;
}

}  // namespace

std::pair<std::string, std::string> split_ext(const std::string& p) {
  static const std::regex dbl(R"(\.tar\.(gz|bz2|xz|zst)$)", std::regex::icase);
  const std::string base = fs::path(p).filename().string();
  std::smatch m;
  std::string ext;
  if (std::regex_search(base, m, dbl) && m.position(0) > 0) ext = m.str(0);
  else ext = fs::path(base).extension().string();
  return {p.substr(0, p.size() - ext.size()), ext};
}

Folder::Folder(fs::path root, fs::path dir, std::string actor)
    : root_(fs::absolute(std::move(root)).lexically_normal()),
      dir_(fs::absolute(std::move(dir)).lexically_normal()),
      actor_(std::move(actor)) {}

fs::path Folder::inside(const std::string& rel) const {
  if (rel.empty() || rel.find('\0') != std::string::npos || fs::path(rel).is_absolute())
    throw Refused(rel + " is outside the folder", "refused");
  const fs::path abs = (root_ / fs::path(rel)).lexically_normal();
  if (!under(abs, root_) || !under(landing(abs), real(root_))) throw Refused(rel + " is outside the folder", "refused");
  if (under(landing(abs), real(dir_))) throw Refused(rel + " is inside the trash", "refused");
  return abs;
}

fs::path Folder::entry(const std::string& id) const { return id_ok(id) ? dir_ / id : fs::path(); }

json Folder::put(const std::string& rel, std::chrono::system_clock::time_point now) {
  const fs::path abs = inside(rel);
  if (abs == root_) throw Refused("the folder itself can't go to the trash", "refused");
  stay_out_of_git(rel, root_, abs);
  if (under(real(dir_), landing(abs))) throw Refused(rel + " holds the trash", "refused");
  const std::string p = generic(abs.lexically_relative(root_));
  const FileHold held = [&] {  // what is written into it by now goes with it, and nothing puts it back
    try {
      return FileHold(abs);
    } catch (const Unwritten& e) {
      throw say("articula.msg.not-trashed", {{"path", p}, {"why", why_of(e)}});
    }
  }();
  if (!present(abs)) throw Refused(rel + " isn't there now", "missing");
  if (const std::string why = blocked(root_, dir_); !why.empty())
    throw say("articula.msg.not-trashed", {{"path", p}, {"why", why}});
  // a path that starts with trashed.json, in any case, would meet the entry's own (a link there would be written
  // through): it sits one folder down, and trashed.json says so
  const bool collides = as_read(generic(*fs::path(p).begin())) == "trashed.json";
  const std::string stored = collides ? "_/" + p : p;
  // the time, and a random part: an id is never used twice, so an undo step's id can't reach a later entry
  static std::mt19937 rng{std::random_device{}()};
  std::string id;
  do {
    std::string t = iso(now);
    std::replace(t.begin(), t.end(), ':', '-');
    std::replace(t.begin(), t.end(), '.', '-');
    char hex[8];
    std::snprintf(hex, sizeof hex, "%06x", static_cast<unsigned>(rng() & 0xffffff));
    id = t + "-" + hex;
  } while (present(dir_ / id));
  const fs::path dest = dir_ / id / fs::path(stored);
  std::error_code ec;
  const std::string kind = fs::is_directory(fs::symlink_status(abs, ec)) ? "folder" : "file";
  // moved beneath the folders the two are in: in a shared hub beneath the hub, and through no link
  std::optional<files::Beneath> here, there;
  bool moved = false;
  try {
    here = files::Beneath::to_write(abs);
    there = files::Beneath::to_write(dest);
    there->make_parents();
    held.check();
    here->rename(*there);
    moved = true;
    json m{{"path", p}, {"kind", kind}, {"time", iso(now)}, {"actor", actor_}};
    if (collides) m["stored"] = stored;
    write_file(dir_ / id / "trashed.json", m.dump() + "\n");
  } catch (const std::exception& e) {
    // back where it was, and no entry: one with no word of its place could not be restored
    bool back = !moved;
    try {
      if (moved) back = there->rename_new(*here);
    } catch (const std::runtime_error&) {}
    if (back) fs::remove_all(dir_ / id, ec);  // it can't go back: the entry keeps it, listed by the path it holds
    throw say("articula.msg.not-trashed", {{"path", p}, {"why", why_of(e)}});
  }
  return {{"id", id}, {"path", p}, {"kind", kind}};
}

json Folder::list() const {
  json out = json::array();
  std::error_code ec;
  if (!blocked(root_, dir_).empty() || !folder(dir_)) return out;
  for (const auto& e : fs::directory_iterator(dir_, ec)) {
    const std::string id = e.path().filename().string();
    if (!id_ok(id) || !folder(e.path())) continue;
    if (const auto m = meta_of(e.path()); m && (*m)["path"].is_string()) {
      // a field that isn't a string (a hand-edited entry, another app's bad one) reads as missing: the list still reads
      const auto text = [&](const char* k, const char* none) {
        const auto it = m->find(k);
        return it != m->end() && it->is_string() ? it->get<std::string>() : std::string(none);
      };
      out.push_back({{"id", id},
                     {"path", (*m)["path"]},
                     {"kind", text("kind", "file") == "folder" ? "folder" : "file"},
                     {"time", text("time", "")},
                     {"actor", text("actor", "")}});
      continue;
    }
    // an older entry (Julix's `<time>/<path>`): the path is the one thing it holds, down its single folders
    fs::path rel;
    auto names = [&](const fs::path& d) {
      std::vector<fs::path> n;
      for (const auto& x : fs::directory_iterator(e.path() / d, ec)) n.push_back(x.path().filename());
      return n;
    };
    auto here = names(rel);
    while (here.size() == 1 && folder(e.path() / rel / here[0])) {
      rel /= here[0];
      here = names(rel);
    }
    const fs::path one = here.size() == 1 ? rel / here[0] : rel;
    if (one.empty()) continue;
    const auto when =
        std::chrono::system_clock::now() + std::chrono::duration_cast<std::chrono::system_clock::duration>(
                                               fs::last_write_time(e.path(), ec) - fs::file_time_type::clock::now());
    out.push_back({{"id", id},
                   {"path", generic(one)},
                   {"kind", folder(e.path() / one) ? "folder" : "file"},
                   {"time", iso(when)},
                   {"actor", ""}});
  }
  std::sort(out.begin(), out.end(),
            [](const json& a, const json& b) { return a["time"].get<std::string>() > b["time"].get<std::string>(); });
  return out;
}

json Folder::restore(const std::string& id, const std::optional<std::string>& to) {
  const fs::path at = entry(id);
  json t;
  if (!at.empty())
    for (const auto& x : list())
      if (x["id"] == id) t = x;
  if (t.is_null()) throw Refused("it isn't in the trash any more", "trash-gone");
  const std::string path = t["path"];
  // where the entry says it is: inside the entry, never its own trashed.json (a bad or hand-edited entry)
  const auto m = meta_of(at);
  const std::string stored =
      m && (*m).contains("stored") && (*m)["stored"].is_string() ? (*m)["stored"].get<std::string>() : path;
  const fs::path item = (at / fs::path(stored)).lexically_normal();
  if (fs::path(path).is_absolute() || fs::path(stored).is_absolute() || item == at.lexically_normal() ||
      !under(item, at) || (m && item == (at / "trashed.json").lexically_normal()) || !under(landing(item), real(at)))
    throw Refused(path + ": its trash entry names a path outside it", "refused");
  if (!blocked(at, item.parent_path()).empty())
    throw Refused(path + ": its trash entry goes through a link", "refused");
  if (!present(item)) throw Refused(path + " isn't in the trash any more", "trash-gone");
  std::string dest = to.value_or(path);
  stay_out_of_git(dest, root_, inside(dest));
  const auto [stem, ext] = split_ext(dest);
  try {
    const auto from = files::Beneath::to_write(item);
    for (int n = 1;; dest = stem + " (restored" + (n > 1 ? " " + std::to_string(n) : "") + ")" + ext, ++n) {
      const fs::path abs = inside(dest);
      if (present(abs)) continue;
      const auto place = files::Beneath::to_write(abs);
      place.make_parents();
      const FileHold held(abs);
      if (present(abs)) continue;  // made meanwhile
      held.check();
      if (from.rename_new(place)) break;
    }
  } catch (const files::Refused& e) {
    throw Refused(path + ": " + e.what(), "refused");
  }
  std::error_code ec;
  fs::remove(at / "trashed.json", ec);
  for (fs::path d = item.parent_path(); under(d, at); d = d.parent_path())  // the folders left empty, the entry's too
    if (!fs::is_empty(d, ec) || ec || !fs::remove(d, ec)) break;
  return {{"path", generic(fs::path(dest).lexically_normal())}, {"kind", t["kind"]}};
}

void Folder::purge(const std::optional<std::string>& id) {
  const json all = list();
  bool found = false;
  for (const auto& t : all) {
    if (id && t["id"] != *id) continue;
    found = true;
    fs::remove_all(dir_ / t["id"].get<std::string>());
  }
  if (id && !found) throw Refused("it isn't in the trash any more", "trash-gone");
}

int Folder::clear(std::chrono::milliseconds keep, std::chrono::system_clock::time_point now) {
  const std::string cutoff = iso(now - keep);  // the same ISO form: older sorts first
  int n = 0;
  for (const auto& t : list()) {
    const std::string time = t["time"];
    if (time.empty() || time >= cutoff) continue;
    fs::remove_all(dir_ / t["id"].get<std::string>());
    n++;
  }
  return n;
}

}  // namespace articula::trash
