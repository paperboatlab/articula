#include "articula/write.hpp"

#include <atomic>
#include <cerrno>
#include <cstdio>
#include <fstream>
#include <random>
#include <string>
#include <system_error>

#ifdef _WIN32
#include <io.h>
#include <process.h>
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

// A name of its own beside the target, short whatever the target's is; a dot file, so the tree never lists it.
fs::path beside(const fs::path& target) {
  static std::atomic<unsigned> serial{0};
  static const unsigned seed = std::random_device{}();
  return target.parent_path() / (".saving-" + std::to_string(seed) + "-" + std::to_string(serial++));
}

}  // namespace

std::string read_whole(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  std::string text;
  for (char some[65536]; in && (in.read(some, sizeof some), in.gcount() > 0);)
    text.append(some, static_cast<std::size_t>(in.gcount()));
  if (!in.eof() || in.bad()) throw say("articula.msg.no-file", {{"path", file.string()}});
  return text;
}

void write_file(const fs::path& file, std::string_view bytes) {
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
  if (fd < 0) {
    const int why = errno;
    // the file may be writable, but a save makes a file beside it (#439)
    const fs::path dir = target.parent_path().empty() ? fs::path(".") : target.parent_path();
    if ((why == EACCES || why == EPERM) && ::access(dir.c_str(), W_OK) != 0) refuse(file, "its folder is read-only");
    refuse(file, why);
  }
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

  fs::rename(tmp, target, ec);
  if (ec) {
    const std::error_code why = ec;
    fs::remove(tmp, ec);
    refuse(file, why);
  }
#ifndef _WIN32
  // the rename itself, on the disk too; the new text is in place whatever this says
  const fs::path dir = target.parent_path().empty() ? fs::path(".") : target.parent_path();
  if (const int at = ::open(dir.c_str(), O_RDONLY | O_CLOEXEC); at >= 0) {
    ::fsync(at);
    ::close(at);
  }
#endif
}

}  // namespace articula
