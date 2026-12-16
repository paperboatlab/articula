// The trash every Paperboat app writes (paperboat-ui#205, the hub's Undo history note): the kit's trash-server.js in
// C++, the same format and the same rules. A trashed file or folder sits at `<trash>/<id>/<path>` with `trashed.json`
// `{ path, kind, time, actor }` beside it; when `<path>` starts with `trashed.json` it sits at `<trash>/<id>/_/<path>`
// and `trashed.json` says `stored`. In a hub the trash is the hub's `.malachite/trash/` whichever app trashed the
// file; in a plain folder Articula's own `.articula/trash/`.
// The trash never goes through a link: with one as the trash folder or on the way to it, nothing is read, moved or
// written there; an entry that is a link isn't listed. Delete and Restore stay out of `.git`, however Windows or macOS
// spell it.
#pragma once

#include <chrono>
#include <filesystem>
#include <optional>
#include <stdexcept>
#include <string>

#include <nlohmann/json.hpp>

namespace articula::trash {

/** Why a step can't run, and nothing changed: `taken` (something is in the way), `missing` (it isn't there now),
 *  `trash-gone` (not in the trash any more) or `refused` (outside the folder, inside the trash, a bad entry). */
struct Refused : std::runtime_error {
  std::string reason;
  Refused(const std::string& why, std::string r) : std::runtime_error(why), reason(std::move(r)) {}
};

/** A name and its extension, a double one kept whole ("archive" and ".tar.gz"). */
std::pair<std::string, std::string> split_ext(const std::string& path);

class Folder {
 public:
  /** `root`: the folder the paths are in (a hub's root in a hub); `dir`: the trash; `actor`: who trashes ("Articula"). */
  Folder(std::filesystem::path root, std::filesystem::path dir, std::string actor);

  /** To the trash: `rel` is a path in the root. Returns `{ id, path, kind }`. */
  nlohmann::json put(const std::string& rel,
                     std::chrono::system_clock::time_point now = std::chrono::system_clock::now());
  /** What is in the trash, newest first: `[{ id, path, kind, time, actor }]`. An entry from before trashed.json is
   *  read from its folders. */
  nlohmann::json list() const;
  /** Back where it was, or to `to`; beside something new that took its name as "name (restored)". Missing folders
   *  are made again. Only the item moves: `trashed.json` and the folders left empty go after it, anything else in the
   *  entry stays. Returns `{ path, kind }`. */
  nlohmann::json restore(const std::string& id, const std::optional<std::string>& to = std::nullopt);
  /** Gone for good: one entry, or (none) the whole trash. */
  void purge(const std::optional<std::string>& id = std::nullopt);
  /** Clears what was trashed longer than `keep` ago. Returns how many went. */
  int clear(std::chrono::milliseconds keep,
            std::chrono::system_clock::time_point now = std::chrono::system_clock::now());

  const std::filesystem::path& root() const { return root_; }
  const std::filesystem::path& dir() const { return dir_; }
  /** `rel` inside the root and outside the trash, or a refusal (never above it, never out through a symlink). */
  std::filesystem::path inside(const std::string& rel) const;

 private:
  std::filesystem::path root_, dir_;
  std::string actor_;
  std::filesystem::path entry(const std::string& id) const;
};

}  // namespace articula::trash
