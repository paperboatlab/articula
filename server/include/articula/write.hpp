#pragma once

#include <chrono>
#include <filesystem>
#include <fstream>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>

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

// As write_file, but only over the bytes `was` (none: where there is no file). False, and nothing is written, when
// another program or a guest of a shared hub wrote the file since they were read.
bool write_over(const std::filesystem::path& file, const std::optional<std::string>& was, std::string_view bytes);

// Holds a file for its one writer: what is read of it and written back within one hold takes nothing back that somebody
// else wrote. Every write above takes one, and so does the program that shares a hub, which writes what the guests type
// (held in @paperboatlab/collab/hold). While it lasts there is a file beside it, `.<name>.writing`, which only one can
// make and whose words only its maker knows. No list has that file: every tree of files, a hub's history and the guests'
// paths leave out names with a dot in front, and it is no model, nor code to be allowed (allow.cpp).
//
// Whoever wants a file that is held waits. A hold whose words stay the same for kLeft is taken away: its maker crashed.
// That time is counted by the one who waits, on its own clock and from when it first saw the hold, never by the age of
// the file: on a network drive that age is by another computer's clock, and one that is behind or ahead would take away
// a hold that was just made. So the wait after a crash is longer than it had to be, and nothing is lost. A maker that
// was only slow finds its hold gone before it changes the file, and changes nothing (check()).
//
// A thread may hold a file twice. Short: no call of omc in it; a step that may take longer than kLeft `keep`s its hold.
// Where the file beside it can't be made (a folder nobody may write in, a full disk) it throws
// `articula.msg.cannot-write` with the reason, at once.
//
// A results file (.pbr) has no hold: `.run.pbr.writing` is the folder its writer works in (Paperboat's
// docs/pbr/container.md), which is neither waited for nor taken away.
class FileHold {
 public:
  explicit FileHold(const std::filesystem::path& file);
  ~FileHold();
  FileHold(const FileHold&) = delete;
  FileHold& operator=(const FileHold&) = delete;

  // Whether nobody took it away: asked right before the file changes.
  [[nodiscard]] bool stands() const;
  // The same; throws `articula.msg.changed-on-disk` when somebody did.
  void check() const;
  // Says the hold anew all the while it lasts, so that whoever waits takes it for no crashed program's.
  void keep();

  static constexpr std::chrono::milliseconds kLeft{5000};

 private:
  std::filesystem::path file_;
  std::optional<paperboat::files::Beneath> mark_;  // none: a results file, or its folder isn't there
  std::string said_;                               // what the mark said when it was made
  std::jthread kept_;                              // the last member: it ends before what it reads goes
};

// Whether `file` is what a hold has beside a file: by its name and by its words, which could be no program.
bool is_hold(const std::filesystem::path& file);

// For a test: called when a write's bytes are on the disk, right before they take the file's place.
extern std::function<void(const std::filesystem::path& file)> about_to_replace;

// write_file of a file that is named beneath the folder or hub, so through no link on any computer; the folders it is in are
// made. False when `how` stopped it (paperboat::files), and nothing has changed.
bool write_file(const paperboat::files::Beneath& file, std::string_view bytes,
                const paperboat::files::Beneath::Put& how);

// write_file of a file that is named beneath the folder or hub, as above: through no link, under its hold, never over a
// read-only file, the folders it is in made.
void write_file(const paperboat::files::Beneath& file, std::string_view bytes);

// What paperboat::files threw, as the refusal to write `file`: called where it is caught.
[[noreturn]] void refuse_write(const std::filesystem::path& file);

// A file to read, the one way the server opens a user's: beneath its folder, in a shared hub beneath the hub and through no
// link (paperboat::files). A stream that isn't open when it can't be.
std::ifstream open_file(const std::filesystem::path& file);

// Whether no write bit at all is set: read-only, to the administrator too.
bool no_write_bit(const std::filesystem::file_status& status);

// A file's bytes, all of them or none (throws `articula.msg.no-file`): what is written from it is never cut short.
std::string read_whole(const std::filesystem::path& file);

}  // namespace articula
