#pragma once

#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <system_error>

#include <paperboat/files/files.hpp>

#include "articula/said.hpp"

namespace articula {

/** `articula.msg.cannot-write`: its reason, and the system's error when it was one (none: a file Articula won't write). */
struct Unwritten : Said {
  std::string why;
  std::error_code code;
  Unwritten(Said said, std::string why_, std::error_code code_)
      : Said(std::move(said)), why(std::move(why_)), code(code_) {}
};

// The one way the server writes a user's file (#412). The new bytes go into a temporary file beside it, every step
// checked (open, write, sync, close), and that file is renamed over it: a failure leaves the old file whole, removes
// the temporary one and throws `articula.msg.cannot-write` with the reason. A link is followed, so what it points to
// is replaced and the link stays. A file the user may not write is refused (the rename alone would replace it), and a
// file that was there keeps its mode. In a shared hub no link is followed, on the way to the file or in its place.
void write_file(const std::filesystem::path& file, std::string_view bytes);

// The same of a file that is named beneath the folder or hub, so through no link on any computer; the folders it is in are
// made. False when `how` stopped it (paperboat::files), and nothing has changed.
bool write_file(const paperboat::files::Beneath& file, std::string_view bytes,
                const paperboat::files::Beneath::Put& how);

// What paperboat::files threw, as the refusal to write `file`: called where it is caught.
[[noreturn]] void refuse_write(const std::filesystem::path& file);

// A file to read, the one way the server opens a user's: beneath its folder, in a shared hub beneath the hub and through no
// link (paperboat::files). A stream that isn't open when it can't be.
std::ifstream open_file(const std::filesystem::path& file);

// A file's bytes, all of them or none (throws `articula.msg.no-file`): what is written from it is never cut short.
std::string read_whole(const std::filesystem::path& file);

}  // namespace articula
