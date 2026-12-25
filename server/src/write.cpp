#include "articula/write.hpp"

#include <atomic>
#include <cerrno>
#include <cstdio>
#include <fstream>
#include <map>
#include <mutex>
#include <random>
#include <string>
#include <system_error>
#include <thread>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <process.h>
#include <sys/stat.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#include "articula/said.hpp"

namespace articula {

namespace fs = std::filesystem;

namespace {

[[noreturn]] void refuse(const fs::path& file, const std::string& why, std::error_code code = {}) {
  throw Unwritten(say("articula.msg.cannot-write", {{"path", file.string()}, {"why", why}}), code);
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

// Of this server and no other, and new each time.
std::string own_name() {
  static std::atomic<unsigned> serial{0};
  static const unsigned seed = std::random_device{}();
  return std::to_string(seed) + "-" + std::to_string(serial++);
}

// A name of its own beside the target, short whatever the target's is; a dot file, so the tree never lists it.
fs::path beside(const fs::path& target) { return target.parent_path() / (".saving-" + own_name()); }

// What a save says when it can't make a file beside `file`.
[[noreturn]] void refuse_beside(const fs::path& file, int why) {
#ifndef _WIN32
  // the file may be writable, but a save makes a file beside it (#439)
  const fs::path dir = file.parent_path().empty() ? fs::path(".") : file.parent_path();
  if ((why == EACCES || why == EPERM) && ::access(dir.c_str(), W_OK) != 0)
    refuse(file, "its folder is read-only", {why, std::generic_category()});
#endif
  refuse(file, why);
}

// Makes `mark` with `said` in it, where there is none: 0, else errno. One without its words (a full disk) doesn't stay.
int make_mark(const fs::path& mark, const std::string& said) {
#ifdef _WIN32
  const int fd = _wopen(mark.c_str(), _O_WRONLY | _O_CREAT | _O_EXCL | _O_BINARY, _S_IREAD | _S_IWRITE);
  if (fd < 0) return errno;
  const bool whole = _write(fd, said.data(), static_cast<unsigned>(said.size())) == static_cast<int>(said.size());
  int why = whole ? 0 : errno ? errno : ENOSPC;
  if (_close(fd) != 0 && !why) why = errno;
#else
  const int fd = ::open(mark.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
  if (fd < 0) return errno;
  errno = 0;
  const bool whole = ::write(fd, said.data(), said.size()) == static_cast<ssize_t>(said.size());
  int why = whole ? 0 : errno ? errno : ENOSPC;
  if (::close(fd) != 0 && !why) why = errno;
#endif
  std::error_code ec;
  if (why) fs::remove(mark, ec);
  return why;
}

std::string said_in(const fs::path& mark) {
  std::ifstream in(mark, std::ios::binary);
  std::string said(100, '\0');  // more than any mark says
  in.read(said.data(), static_cast<std::streamsize>(said.size()));
  said.resize(static_cast<std::size_t>(in.gcount()));
  return said;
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
    if (mark.by == std::this_thread::get_id() && (mark.at == at || said == is)) return ++mark.holds, said;
  return {};
}

}  // namespace

std::function<void(const fs::path&)> about_to_replace;

FileHold::FileHold(const fs::path& file) : file_(link_end(file)) {
  std::error_code ec;
  const fs::path dir = fs::weakly_canonical(file_.parent_path().empty() ? fs::path(".") : file_.parent_path(), ec);
  if (ec) refuse(file_, ec);
  const fs::path mark = dir / mark_name(file_);
  mark_ = mark;
  if (said_ = held_again(mark, {}); !said_.empty()) return;
  const std::string mine = own_name();
  std::string theirs;
  for (auto since = std::chrono::steady_clock::now();; std::this_thread::sleep_for(std::chrono::milliseconds(1))) {
    const int why = make_mark(mark, mine);
    if (why == 0) break;
    if (why == ENOENT) {  // no folder, so no file: what is about to be done says so
      mark_.clear();
      return;
    }
    if (why != EEXIST) refuse_beside(file_, why);
    std::string is = said_in(mark);
    if (said_ = held_again(mark, is); !said_.empty()) return;
    const auto now = std::chrono::steady_clock::now();
    if (is != theirs) theirs = std::move(is), since = now;
    else if (now - since > kLeft && !fs::remove(mark, ec) && ec) refuse(file_, ec);
  }
  const std::lock_guard lock(marks_mutex);
  marks[mine] = {.by = std::this_thread::get_id(), .at = mark};
  said_ = mine;
}

FileHold::~FileHold() {
  if (mark_.empty()) return;
  {
    const std::lock_guard lock(marks_mutex);
    const auto it = marks.find(said_);
    if (it == marks.end() || --it->second.holds > 0) return;
    marks.erase(it);
  }
  std::error_code ec;
  if (stands()) fs::remove(mark_, ec);  // not one that somebody else made since
}

bool FileHold::stands() const { return mark_.empty() || said_in(mark_) == said_; }

void FileHold::check() const {
  if (!stands()) throw say("articula.msg.changed-on-disk", {{"path", file_.string()}});
}

bool is_hold(const fs::path& file) {
  const std::string name = file.filename().string();
  if (!name.starts_with('.') || !name.ends_with(".writing")) return false;
  const std::string said = said_in(file);  // nothing: it is gone by now
  return said.size() < 100 && said.find_first_not_of("0123456789abcdef-") == std::string::npos;
}

std::string read_whole(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  std::string text;
  for (char some[65536]; in && (in.read(some, sizeof some), in.gcount() > 0);)
    text.append(some, static_cast<std::size_t>(in.gcount()));
  if (!in.eof() || in.bad()) throw say("articula.msg.no-file", {{"path", file.string()}});
  return text;
}

namespace {

// write_file, only while `still` says so of the file it is about to replace.
bool put(const fs::path& file, std::string_view bytes, const std::function<bool(const fs::path&)>& still) {
  const fs::path target = link_end(file);
  const fs::path tmp = beside(target);
  std::error_code ec;
  const fs::file_status was = fs::status(target, ec);
  const bool there = fs::exists(was);
  if (there && !fs::is_regular_file(was)) refuse(file, "it isn't a regular file");
  // no write bit at all is read-only, to the administrator too
  constexpr fs::perms writes = fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write;
  if (there && (was.permissions() & writes) == fs::perms::none) refuse(file, "the file is read-only");

#ifdef _WIN32
  std::FILE* out = _wfopen(tmp.c_str(), L"wb");
  if (!out) refuse(file, errno);
  int error = 0;
  if (std::fwrite(bytes.data(), 1, bytes.size(), out) != bytes.size() || std::fflush(out) != 0 ||
      _commit(_fileno(out)) != 0)
    error = errno ? errno : EIO;
  if (std::fclose(out) != 0 && !error) error = errno ? errno : EIO;
  if (error) {
    fs::remove(tmp, ec);
    refuse(file, error);
  }
#else
  struct stat old{};
  if (there) {
    // another user's file, or one a read-only disk holds: the folder alone would let the rename through
    if (::access(target.c_str(), W_OK) != 0) refuse(file, errno);
    if (::stat(target.c_str(), &old) != 0) refuse(file, errno);
  }
  const int fd = ::open(tmp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
  if (fd < 0) refuse_beside(file, errno);
  int error = 0;
  if (there) {
    // its group stays where it may (a shared folder's); then its mode, which the umask doesn't touch
    [[maybe_unused]] const int grouped = ::fchown(fd, static_cast<uid_t>(-1), old.st_gid);
    if (::fchmod(fd, old.st_mode & 07777) != 0) error = errno;
  }
  for (std::string_view left = bytes; !error && !left.empty();) {
    const ssize_t n = ::write(fd, left.data(), left.size());
    if (n > 0) left.remove_prefix(static_cast<std::size_t>(n));
    else if (n == 0) error = ENOSPC;
    else if (errno != EINTR) error = errno;
  }
  // a filesystem with no sync says so (EINVAL, ENOTSUP): there is nothing to wait for
  if (!error && ::fsync(fd) != 0 && errno != EINVAL && errno != ENOTSUP) error = errno;
  if (::close(fd) != 0 && !error) error = errno;
  if (error) {
    ::unlink(tmp.c_str());
    refuse(file, error);
  }
#endif

  if (about_to_replace) about_to_replace(target);
  const auto leave = [&] { fs::remove(tmp, ec); };
  try {
    const FileHold held(target);
    if (still && !(still(target) && held.stands())) return leave(), false;
    held.check();  // the last thing before the file changes
    fs::rename(tmp, target);
  } catch (const fs::filesystem_error& e) {
    leave();
    refuse(file, e.code());
  } catch (...) {
    leave();
    throw;
  }
#ifndef _WIN32
  // the rename itself, on the disk too; the new text is in place whatever this says
  const fs::path dir = target.parent_path().empty() ? fs::path(".") : target.parent_path();
  if (const int at = ::open(dir.c_str(), O_RDONLY | O_CLOEXEC); at >= 0) {
    ::fsync(at);
    ::close(at);
  }
#endif
  return true;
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

}  // namespace articula
