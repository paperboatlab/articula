#include "articula/write.hpp"

#include <cerrno>
#include <stdexcept>
#include <string>
#include <system_error>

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

// `folder`: the one it is in, as paperboat::files says it.
[[noreturn]] void refuse_thrown(const fs::path& file, const fs::path& folder) {
  try {
    throw;
  } catch (const files::Refused&) {
    refuse(file, "a link is in its place or on the way to it");
  } catch (const fs::filesystem_error& e) {
    // the file may be writable, but a save makes a file beside it (#439)
    const bool denied = e.code() == std::errc::permission_denied || e.code() == std::errc::operation_not_permitted;
    if (denied && e.path1() == folder) refuse(file, "its folder is read-only");
    refuse(file, e.code());
  }
}

}  // namespace

void refuse_write(const fs::path& file) { refuse_thrown(file, file.parent_path()); }

std::ifstream open_file(const fs::path& file) {
  try {
    return files::Beneath::to_read(file).read();
  } catch (const std::runtime_error&) {
    std::ifstream none;
    none.setstate(std::ios::failbit);  // as one that could not open its file: one never opened counts as good
    return none;
  }
}

std::string read_whole(const fs::path& file) {
  std::ifstream in = open_file(file);
  std::string text;
  for (char some[65536]; in && (in.read(some, sizeof some), in.gcount() > 0);)
    text.append(some, static_cast<std::size_t>(in.gcount()));
  if (!in.eof() || in.bad()) throw say("articula.msg.no-file", {{"path", file.string()}});
  return text;
}

void write_file(const fs::path& file, std::string_view bytes) {
  const auto& shared = server_state().shared;
  const fs::path target = shared && at_or_inside(file, shared->root) ? file : link_end(file);
  std::error_code ec;
  const fs::file_status was = fs::status(target, ec);
  if (fs::exists(was) && !fs::is_regular_file(was)) refuse(file, "it isn't a regular file");
  // no write bit at all is read-only, to the administrator too
  constexpr fs::perms writes = fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write;
  if (fs::exists(was) && (was.permissions() & writes) == fs::perms::none) refuse(file, "the file is read-only");
  fs::path folder;
  try {
    const files::Beneath at = files::Beneath::to_write(target);
    folder = at.at().parent_path();
    at.put(bytes);
  } catch (const files::Refused&) {
    refuse_thrown(file, folder);
  } catch (const fs::filesystem_error&) {
    refuse_thrown(file, folder);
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
