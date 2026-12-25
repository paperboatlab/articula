// The Boards of the open folder or hub, each a text: `<board>.toml`, and beside it what its pinned cards keep,
// `<board>/<card>.json`. In a hub they are in .paperboat/articula/boards/, in a folder in .articula/boards/, and an example's,
// which is read-only, in Paperboat's cache. The page knows what a Board is (the kit's textBoards); here its files are kept, as
// the kit's BoardTexts asks of a server:
// - a Board and a card are named by one name, never a path, and nothing is read, written or removed through a link;
// - a change says which text it was made on, by its revision (`rev`, a hash; "" for none). When another is there now, nothing
//   is written, and the answer is that one, {conflict: {text, rev}}, null for none. So is a change to a Board that was
//   removed, unless the page makes a new one there (`fresh`);
// - a Board's file is held while it is written, renamed or removed (the hold of write.hpp, here paperboat::files'), so of
//   two servers on one folder the later one finds what the first did;
// - a text that can't be written (a read-only file, a full disk) is held here as the Board's, said, and tried again, but
//   only over the text it was made on: what was written meanwhile stands, and that is said.

#pragma once

#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <utility>

#include <nlohmann/json.hpp>
#include <paperboat/files/files.hpp>

namespace articula {

class Boards {
 public:
  struct Place {
    std::filesystem::path root;  // the open folder or hub
    std::string dir;             // the Boards' folder beneath it, with /
    bool scratch = false;        // an example's
    bool operator==(const Place&) const = default;
  };

  // What the pages are told, both with the Boards' lock held: a Board's file changed on disk, by another program or server;
  // a Board (its `name`) can't be written, for `why`, or is written after that ("").
  std::function<void()> changed;
  std::function<void(const std::string& board, const std::string& name, const std::string& why)> wrote;

  // The Boards of another folder from now on; none: no folder is open.
  void open(std::optional<Place> place);

  // {files: [{file, text, rev}], bad: [{file, error}], failing: [{file, error}], dir, scratch}
  nlohmann::json list();
  // {rev}, or the conflict
  nlohmann::json put(const std::string& board, const std::string& text, const std::string& rev, bool fresh);
  // {file, rev}, or the conflict: the text written, and its file and its cards' folder named `to`, or `to`-2, -3…
  nlohmann::json rename(const std::string& board, const std::string& to, const std::string& text,
                        const std::string& rev);
  void remove(const std::string& board);

  nlohmann::json pin(const std::string& board, const std::string& card) const;
  void keep_pin(const std::string& board, const std::string& card, const nlohmann::json& kept);
  void forget_pin(const std::string& board, const std::string& card);

  // Writes what waits, and tells of files that changed: called every second or so.
  void look();

 private:
  using Beneath = paperboat::files::Beneath;
  using Text = std::optional<std::string>;  // none: no such file
  using Stamp = std::pair<std::uintmax_t, std::filesystem::file_time_type>;
  struct Waiting {
    std::string text, why;
    Text disk;  // what the file held when the text couldn't take its place
  };

  const Place& place() const;
  Beneath folder() const;
  Beneath file_of(const std::string& board) const;
  Beneath card_of(const std::string& board, const std::string& card) const;
  Text now(const std::string& board, const Text& on_disk) const;
  void write_waiting();
  void written(const std::string& board, const std::string& text, const std::string& why, const Text& disk = {});
  bool moved_on(const std::string& board, const Text& disk);
  std::map<std::filesystem::path, Stamp> stamps() const;
  void saw(const Beneath& file);

  mutable std::mutex mutex_;
  std::optional<Place> place_;
  std::map<std::string, Waiting> waiting_;
  std::set<std::string> removed_;                // here, or renamed
  std::map<std::filesystem::path, Stamp> seen_;  // the files as they were when last looked at
};

}  // namespace articula
