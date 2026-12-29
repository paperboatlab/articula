#include "articula/write.hpp"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <condition_variable>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <stdexcept>
#include <string>
#include <system_error>
#include <thread>

#include "articula/said.hpp"
#include "ops.hpp"
#include "state.hpp"

namespace articula {

namespace fs = std::filesystem;

namespace {

[[noreturn]] void refuse(const fs::path& file, const std::string& why, std::error_code code = {}) {
  throw Unwritten(say("articula.msg.cannot-write", {{"path", file.string()}, {"why", why}}), why, code);
}

[[noreturn]] void refuse(const fs::path& file, std::error_code code) { refuse(file, code.message(), code); }

[[noreturn]] void refuse(const fs::path& file, int error) {
  refuse(file, std::error_code(error, std::generic_category()));
}

// Where a write to `file` lands: the end of its chain of links (a link to a file not there yet included).
fs::path link_end(const fs::path& file) {
  fs::path at = file;
  for (int hops = 0; hops < 40; ++hops) {
    std::error_code ec;
    if (!fs::is_symlink(fs::symlink_status(at, ec))) return at;
    const fs::path to = fs::read_symlink(at, ec);
    if (ec) refuse(file, ec);
    at = to.is_absolute() ? to : at.parent_path() / to;  // never normalised: the system walks `..` through links
  }
  refuse(file, ELOOP);
}

// Where a write to `file` lands: in a shared hub there and nowhere else, as no link in it is followed.
fs::path lands(const fs::path& file) {
  const auto& shared = server_state().shared;
  return shared && at_or_inside(file, shared->root) ? file : link_end(file);
}

// What paperboat::files threw, said of `file`: called where it is caught.
[[noreturn]] void refuse_thrown(const fs::path& file) {
  try {
    throw;
  } catch (const files::Refused&) {
    refuse(file, "a link is in its place or on the way to it");
  } catch (const fs::filesystem_error& e) {
    // the file may be writable, but a save makes a file beside it (#439): then the error has the folder's path
    const bool denied = e.code() == std::errc::permission_denied || e.code() == std::errc::operation_not_permitted;
    std::error_code ec;
    refuse(file, denied && fs::is_directory(e.path1(), ec) ? "its folder is read-only" : e.code().message(), e.code());
  }
}

// `step`, which makes a file beneath the folder of `file`; what stops it is said of `file`.
template <typename Step>
auto beneath(const fs::path& file, Step step) {
  try {
    return step();
  } catch (const files::Refused&) {
    refuse_thrown(file);
  } catch (const fs::filesystem_error&) {
    refuse_thrown(file);
  }
}

// A hold's words: of this server and no other, and new each time.
std::string own_words() {
  static std::atomic<unsigned> serial{0};
  static const unsigned seed = std::random_device{}();
  return std::to_string(seed) + "-" + std::to_string(serial++);
}

std::string said_in(const files::Beneath& mark) {
  try {
    return mark.whole(100);  // more than any mark says
  } catch (const std::runtime_error&) {
    return {};  // gone by now, or it is no file
  }
}

// Whether `words` are those of the hold that was made saying `said`: as it was made, or said anew since (keep).
bool is_of(const std::string& words, const std::string& said) {
  return words == said || words.starts_with(said + "-f");
}

// The mark beside `target`; of a name too long to be put between a dot and its ending, the end.
std::string mark_name(const fs::path& target) {
  std::string name = target.filename().string();
  if (name.size() > 200) {
    std::size_t cut = name.size() - 200;
    while ((static_cast<unsigned char>(name[cut]) & 0xC0U) == 0x80U) ++cut;  // not within a letter
    name.erase(0, cut);
  }
  return "." + name + ".writing";
}

// The marks this server made, by what they say: whose thread each is, where it is, and how often it holds the file.
struct Mark {
  std::thread::id by;
  fs::path at;
  int holds = 1;
};
std::mutex marks_mutex;
std::map<std::string, Mark> marks;

// The words of the mark that this thread made at `at`, or (another name for it on a Mac's disk) that says `is`, held
// once more; nothing when it made none. One that was taken away since is still its own: it stands no more.
std::string held_again(const fs::path& at, const std::string& is) {
  const std::lock_guard lock(marks_mutex);
  for (auto& [said, mark] : marks)
    if (mark.by == std::this_thread::get_id() && (mark.at == at || is_of(is, said))) return ++mark.holds, said;
  return {};
}

}  // namespace

void refuse_write(const fs::path& file) { refuse_thrown(file); }

std::function<void(const fs::path&)> about_to_replace;

FileHold::FileHold(const fs::path& file) : file_(lands(file)) {
  if (file_.extension() == ".pbr") return;  // the name of its hold is its writer's folder
  const std::string mine = own_words();
  beneath(file_, [&] {
    const files::Beneath of = files::Beneath::to_write(file_), mark = of.beside(mark_name(of.at()));
    mark_ = mark;
    if (said_ = held_again(mark.at(), {}); !said_.empty()) return;
    std::string theirs;
    const auto began = std::chrono::steady_clock::now();
    // the longer the wait, the less often it looks: a hold that is kept may last minutes
    const auto pause = [&] {
      using std::chrono::milliseconds;
      const auto waited = std::chrono::duration_cast<milliseconds>(std::chrono::steady_clock::now() - began);
      std::this_thread::sleep_for(std::clamp(waited / 100, milliseconds(1), milliseconds(50)));
    };
    for (auto since = began;; pause()) {
      try {
        if (mark.put(mine, {.only_new = true})) break;
      } catch (const fs::filesystem_error& e) {
        if (e.code() != std::errc::no_such_file_or_directory) throw;
        mark_.reset();  // no folder, so no file: what is about to be done says so
        return;
      }
      std::string is = said_in(mark);
      if (said_ = held_again(mark.at(), is); !said_.empty()) return;
      const auto now = std::chrono::steady_clock::now();
      if (is != theirs) theirs = std::move(is), since = now;
      else if (now - since > kLeft &&
               !((mark.what() == files::Beneath::What::file || mark.what() == files::Beneath::What::nothing) &&
                 mark.remove()))
        refuse(file_, mark.at().filename().string() + " is in the way, beside it");
    }
    const std::lock_guard lock(marks_mutex);
    marks[mine] = {.by = std::this_thread::get_id(), .at = mark.at()};
    said_ = mine;
  });
}

FileHold::~FileHold() {
  kept_ = {};  // ended before the mark goes, or it would be there again
  if (!mark_) return;
  {
    const std::lock_guard lock(marks_mutex);
    const auto it = marks.find(said_);
    if (it == marks.end() || --it->second.holds > 0) return;
    marks.erase(it);
  }
  // Where the folder changes places with a link right now, its file isn't to be reached: then again, for a moment. One
  // that stayed behind would keep whoever comes next waiting as long as a crashed one's.
  const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(200);
  for (int gone = 0; gone < 3 && std::chrono::steady_clock::now() < until;) {
    const std::string is = said_in(*mark_);
    if (!is.empty() && !is_of(is, said_)) return;  // one that somebody else made since
    try {
      if (!is.empty() && mark_->remove()) return;
      if (is.empty() && mark_->what() == files::Beneath::What::nothing) ++gone;  // somebody took it away
    } catch (const std::runtime_error&) {}                                       // a link is on the way
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

bool FileHold::stands() const { return !mark_ || is_of(said_in(*mark_), said_); }

void FileHold::keep() {
  if (!mark_ || kept_.joinable()) return;
  kept_ = std::jthread([this](const std::stop_token& stop) {
    std::mutex idle;
    std::condition_variable_any over;
    std::unique_lock lock(idle);
    for (unsigned n = 0;; ++n) {
      over.wait_for(lock, stop, kLeft / 5, [] { return false; });
      // taken away since (this program stood still past kLeft): check() says so to the step
      if (stop.stop_requested() || !stands()) return;
      try {
        mark_->put(said_ + "-f" + std::to_string(n));
      } catch (const std::runtime_error&) {}  // the next time
    }
  });
}

void FileHold::check() const {
  if (!stands()) throw say("articula.msg.changed-on-disk", {{"path", file_.string()}});
}

bool is_hold(const fs::path& file) {
  const std::string name = file.filename().string();
  if (!name.starts_with('.') || !name.ends_with(".writing")) return false;
  std::string said;
  try {
    said = files::Beneath::to_read(file).whole(100);
  } catch (const std::runtime_error&) {}  // it is gone by now
  return said.size() < 100 && said.find_first_not_of("0123456789abcdef-") == std::string::npos;
}

std::ifstream open_file(const fs::path& file) {
  try {
    return files::Beneath::to_read(file).read();
  } catch (const std::runtime_error&) {
    std::ifstream none;
    none.setstate(std::ios::failbit);  // as one that could not open its file: one never opened counts as good
    return none;
  }
}

bool no_write_bit(const fs::file_status& status) {
  constexpr fs::perms writes = fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write;
  return fs::exists(status) && (status.permissions() & writes) == fs::perms::none;
}

std::string read_whole(const fs::path& file) {
  std::ifstream in = open_file(file);
  std::string text;
  for (char some[65536]; in && (in.read(some, sizeof some), in.gcount() > 0);)
    text.append(some, static_cast<std::size_t>(in.gcount()));
  if (!in.eof() || in.bad()) throw say("articula.msg.no-file", {{"path", file.string()}});
  return text;
}

namespace {

// write_file, only while `still` says so of the file it is about to replace.
bool put(const fs::path& file, std::string_view bytes, const std::function<bool(const fs::path&)>& still) {
  const fs::path target = lands(file);
  std::error_code ec;
  const fs::file_status was = fs::status(target, ec);
  if (fs::exists(was) && !fs::is_regular_file(was)) refuse(file, "it isn't a regular file");
  if (no_write_bit(was)) refuse(file, "the file is read-only");
  std::optional<FileHold> held;  // from right before the bytes take the file's place, until they have
  const auto ready = [&] {
    if (about_to_replace) about_to_replace(target);
    held.emplace(target);
    if (still && !(still(target) && held->stands())) return false;
    held->check();  // the last thing before the file changes
    return true;
  };
  return beneath(file, [&] { return files::Beneath::to_write(target).put(bytes, {.still = ready}); });
}

}  // namespace

void write_file(const fs::path& file, std::string_view bytes) { put(file, bytes, nullptr); }

bool write_over(const fs::path& file, const std::optional<std::string>& was, std::string_view bytes) {
  return put(file, bytes, [&](const fs::path& target) {
    std::error_code ec;
    try {
      return fs::exists(fs::symlink_status(target, ec)) ? was && read_whole(target) == *was : !was;
    } catch (const Said&) {  // gone meanwhile
      return false;
    }
  });
}

void write_file(const files::Beneath& file, std::string_view bytes) {
  try {
    std::error_code ec;
    if (file.what() == files::Beneath::What::file && no_write_bit(fs::symlink_status(file.at(), ec)))
      refuse(file.at(), "the file is read-only");
    file.make_parents();
    const files::Hold held(file);
    if (!write_file(file, bytes, {.hold = true}))
      throw say("articula.msg.changed-on-disk", {{"path", file.at().string()}});
  } catch (const files::Refused&) {
    refuse_write(file.at());
  } catch (const fs::filesystem_error&) {
    refuse_write(file.at());
  }
}

bool write_file(const files::Beneath& file, std::string_view bytes, const files::Beneath::Put& how) {
  try {
    file.make_parents();
    return file.put(bytes, how);
  } catch (const files::Refused&) {
    refuse_write(file.at());
  } catch (const fs::filesystem_error&) {
    refuse_write(file.at());
  }
}

}  // namespace articula
