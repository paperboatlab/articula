#include "boards.hpp"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <system_error>
#include <vector>

#include <toml++/toml.hpp>

#include "articula/allow.hpp"
#include "articula/said.hpp"
#include "articula/write.hpp"
#include "ops.hpp"
#include "state.hpp"

namespace articula {

namespace {

using What = files::Beneath::What;

constexpr std::string_view kEnd = ".toml";
constexpr std::uint64_t kMostText = std::uint64_t{4} << 20, kMostPin = std::uint64_t{64} << 20;

// What the kit's isBoardFile takes: one name, not hidden, with nothing in it that a file system reads as more than a name.
// Its length is the page's, in UTF-16.
bool is_name(const std::string& name) {
  std::size_t length = 0;
  for (const char ch : name) {
    const auto c = static_cast<unsigned char>(ch);
    if (c < 0x20 || c == 0x7f || std::strchr("/\\:*?\"<>|", ch)) return false;
    length += (c & 0xC0) == 0x80 ? 0 : c >= 0xF0 ? 2 : 1;
  }
  return length > 0 && length <= 120 && name.front() != '.' && name.back() != '.' && name.back() != ' ' &&
         as_utf8(name) == name;
}

// A card's id as one name, whatever it holds: JavaScript's encodeURIComponent.
std::string as_name(const std::string& id) {
  std::string out;
  for (const char ch : id) {
    const auto c = static_cast<unsigned char>(ch);
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
        (c && std::strchr("-_.!~*'()", ch))) {
      out += ch;
      continue;
    }
    char hex[4];
    std::snprintf(hex, sizeof hex, "%%%02X", c);
    out += hex;
  }
  return out;
}

std::string rev_of(const std::optional<std::string>& text) { return text ? allow::sha256(*text).substr(0, 16) : ""; }

json conflict(const std::optional<std::string>& now) {
  return {{"conflict", {{"text", now ? json(*now) : json()}, {"rev", now ? json(rev_of(now)) : json()}}}};
}

// A Board's name, for a note on its file.
std::string name_in(const std::string& text, const std::string& board) {
  try {
    return toml::parse(text)["name"].value_or(board);
  } catch (const toml::parse_error&) {
    return board;
  }
}

// Whether a file is the one it was: only to know when to read it again.
std::pair<std::uintmax_t, fs::file_time_type> stamp_of(const fs::path& file) {
  std::error_code ec;
  return {fs::file_size(file, ec), fs::last_write_time(file, ec)};
}

Said unread(const files::Beneath& file, const std::string& why) {
  return say("articula.msg.board-unread", {{"path", file.at().string()}, {"why", why}});
}

// A Board's file as it is; none when nothing is there. What is no plain file isn't read, nor written over.
std::optional<std::string> read(const files::Beneath& file) {
  const What what = file.what();
  if (what == What::nothing) return std::nullopt;
  if (what != What::file) throw unread(file, "it isn't a plain file");
  std::string text = file.whole(kMostText + 1);
  if (text.size() > kMostText) throw unread(file, "it is larger than 4 MB");
  return text;
}

std::vector<files::Beneath::Entry> entries_of(const files::Beneath& folder) {
  try {
    auto found = folder.list();
    std::error_code ec;
    // a folder that can't be read lists nothing either: its Boards aren't gone
    if (found.empty() && folder.what() == What::folder) fs::directory_iterator(folder.at(), ec);
    if (ec) throw unread(folder, ec.message());
    return found;
  } catch (const files::Refused&) {
    throw unread(folder, "a link is in its place or on the way to it");
  }
}

// `work` on `file`: what paperboat::files won't do is the refusal of that file.
template <typename Work>
auto on(const files::Beneath& file, Work&& work) {
  try {
    return work();
  } catch (const files::Refused&) {
    refuse_write(file.at());
  } catch (const fs::filesystem_error&) {
    refuse_write(file.at());
  }
}

}  // namespace

const Boards::Place& Boards::place() const {
  if (!place_) throw say("articula.msg.no-folder-open");
  return *place_;
}

files::Beneath Boards::folder() const { return Beneath::under(place().root, place().dir); }

files::Beneath Boards::file_of(const std::string& board) const {
  if (!is_name(board)) throw say("articula.msg.board-name", {{"file", board}});
  return folder().in(board + std::string(kEnd));
}

files::Beneath Boards::card_of(const std::string& board, const std::string& card) const {
  if (card.empty()) throw say("articula.msg.bad-request", {{"why", "a card's id"}});
  return file_of(board).beside(board).in(as_name(card) + ".json");
}

Boards::Text Boards::now(const std::string& board, const Text& on_disk) const {
  const auto held = waiting_.find(board);
  return held == waiting_.end() ? on_disk : Text(held->second.text);
}

std::map<fs::path, Boards::Stamp> Boards::stamps() const {
  std::map<fs::path, Stamp> out;
  try {
    const Beneath dir = folder();
    for (const auto& [name, what] : dir.list())
      if (what == What::file && name.ends_with(kEnd)) out[dir.at() / name] = stamp_of(dir.at() / name);
  } catch (const std::runtime_error&) {
    // the folder isn't there now
  }
  return out;
}

// What was done here to a Board's file is no news.
void Boards::saw(const Beneath& file) {
  if (file.what() == What::file) seen_[file.at()] = stamp_of(file.at());
  else seen_.erase(file.at());
}

// `text` is the Board's: on the disk (`why` is empty), or it waits, made on the file's text `disk`.
void Boards::written(const std::string& board, const std::string& text, const std::string& why, const Text& disk) {
  const auto held = waiting_.find(board);
  const bool news = why != (held == waiting_.end() ? "" : held->second.why);
  if (why.empty()) waiting_.erase(board), saw(file_of(board));
  else waiting_[board] = {text, why, disk};
  if (news && wrote) wrote(board, name_in(text, board), why);
}

// A text that waits is written only over the file it was made on. When that one has changed, what was written meanwhile
// stands, and it says so.
void Boards::write_waiting() {
  for (const auto& [board, held] : std::map(waiting_)) {
    try {
      const Beneath file = file_of(board);
      const auto as_it_was = [&] { return read(file) == held.disk; };
      if (read(file) == held.text ||
          (as_it_was() && write_file(file, held.text, {.only_new = !held.disk, .still = as_it_was, .hold = true}))) {
        written(board, held.text, "");
      } else {
        written(board, held.text, read(file) ? "it changed on disk" : "it was removed", held.disk);
      }
    } catch (const Unwritten& e) {
      written(board, held.text, e.why, held.disk);
    } catch (const std::exception&) {
      // the folder can't be reached: as it was
    }
  }
}

// Whether a text waits for a file that has changed since (`disk`: what is there now). It is given up then: the change at
// hand is answered with what is there, as one made on another text.
bool Boards::moved_on(const std::string& board, const Text& disk) {
  const auto held = waiting_.find(board);
  if (held == waiting_.end() || disk == held->second.disk || disk == held->second.text) return false;
  waiting_.erase(held);
  if (changed) changed();
  return true;
}

void Boards::open(std::optional<Place> place) {
  const std::lock_guard lock(mutex_);
  if (place == place_) return;
  if (place_) write_waiting();
  place_ = std::move(place);
  waiting_.clear();
  removed_.clear();
  seen_.clear();
  if (place_) seen_ = stamps();
}

void Boards::look() {
  const std::lock_guard lock(mutex_);
  if (!place_) return;
  write_waiting();
  auto there = stamps();
  if (there == seen_) return;
  seen_ = std::move(there);
  if (changed) changed();
}

json Boards::list() {
  const std::lock_guard lock(mutex_);
  const Beneath dir = folder();
  write_waiting();
  json all = json::array(), bad = json::array(), failing = json::array();
  std::set<std::string> there;
  const auto add = [&](const std::string& board, const std::string& text) {
    all.push_back({{"file", board}, {"text", text}, {"rev", rev_of(text)}});
  };
  for (const auto& [name, what] : entries_of(dir)) {
    if (!name.ends_with(kEnd) || (what != What::file && what != What::link)) continue;
    const std::string board = name.substr(0, name.size() - kEnd.size());
    std::string why = what == What::link ? "it is a link" : is_name(board) ? "" : "the file's name can't be a Board's";
    if (why.empty()) {
      try {
        const Text text = now(board, read(dir.in(name)));
        if (text && as_utf8(*text) != *text) why = "it isn't UTF-8 text";
        else if (text) add(board, *text), there.insert(board);
      } catch (const std::runtime_error&) {
        why = "it can't be read";
      }
    }
    if (!why.empty()) bad.push_back({{"file", board}, {"error", why}});
  }
  for (const auto& [board, held] : waiting_) {
    if (!there.contains(board)) add(board, held.text);
    failing.push_back({{"file", board}, {"error", held.why}});
  }
  return {{"files", std::move(all)},
          {"bad", std::move(bad)},
          {"failing", std::move(failing)},
          {"dir", dir.at().string()},
          {"scratch", place().scratch}};
}

json Boards::put(const std::string& board, const std::string& text, const std::string& rev, bool fresh) {
  const std::lock_guard lock(mutex_);
  const Beneath file = file_of(board);
  if (text.size() > kMostText) throw say("articula.msg.bad-request", {{"why", "a Board of at most 4 MB"}});
  return on(file, [&]() -> json {
    const Text disk = read(file);
    if (moved_on(board, disk)) return conflict(disk);
    const Text was = now(board, disk);
    if (rev_of(was) != rev || (!was && !fresh && removed_.contains(board))) return conflict(was);
    try {
      // another server on this folder (the hub's own, beside a shared one) may write it meanwhile: the file is held from
      // the look at it to the write, as by every writer
      if (disk != text &&
          !write_file(file, text, {.only_new = !disk, .still = [&] { return read(file) == disk; }, .hold = true}))
        return conflict(read(file));
      written(board, text, "");
    } catch (const Unwritten& e) {
      written(board, text, e.why, disk);
    }
    removed_.erase(board);
    return {{"rev", rev_of(text)}};
  });
}

json Boards::rename(const std::string& board, const std::string& to, const std::string& text, const std::string& rev) {
  const std::lock_guard lock(mutex_);
  const Beneath file = file_of(board);
  file_of(to);
  if (text.size() > kMostText) throw say("articula.msg.bad-request", {{"why", "a Board of at most 4 MB"}});
  return on(file, [&]() -> json {
    const Text disk = read(file);
    if (moved_on(board, disk)) return conflict(disk);
    const Text was = now(board, disk);
    if (!was || rev_of(was) != rev) return conflict(was);
    // held until it has its new name, so that no other server writes it back under the old one
    const files::Hold held(file);
    // its text first, in the file it has: a read-only one is refused, and keeps its name
    if (!write_file(file, text, {.only_new = !disk, .still = [&] { return read(file) == disk; }, .hold = true}))
      return conflict(read(file));
    written(board, text, "");
    std::string next = to;
    for (int n = 2; next != board && (waiting_.contains(next) || !file.rename_new(file_of(next))); ++n)
      next = to + "-" + std::to_string(n);
    if (next != board) {
      removed_.insert(board);
      removed_.erase(next);
      saw(file);
      saw(file_of(next));
      if (const Beneath cards = file.beside(board); cards.what() == What::folder) cards.rename_new(file.beside(next));
    }
    return {{"file", next}, {"rev", rev_of(text)}};
  });
}

void Boards::remove(const std::string& board) {
  const std::lock_guard lock(mutex_);
  const Beneath file = file_of(board);
  on(file, [&] {
    const bool there = file.what() == What::file;
    if (!there && !waiting_.contains(board)) throw say("articula.msg.board-unknown", {{"file", board}});
    std::optional<files::Hold> held;  // not between another server's look at the file and its write
    if (there) held.emplace(file);
    if (there && !(held->stands() && file.remove()))
      throw say("articula.msg.cannot-write", {{"path", file.at().string()}, {"why", "it can't be removed"}});
    waiting_.erase(board);
    removed_.insert(board);
    saw(file);
    if (there) file.beside(board).remove();  // a link in its place goes, and not what it leads to
  });
}

json Boards::pin(const std::string& board, const std::string& card) const {
  const std::lock_guard lock(mutex_);
  const Beneath file = card_of(board, card);
  const auto none = [&] { return say("articula.msg.board-pin-unknown", {{"card", card}}); };
  std::string text;
  try {
    if (file.what() != What::file) throw none();
    text = file.whole(kMostPin);
  } catch (const files::Error&) {
    throw none();
  }
  json kept = json::parse(text, nullptr, false);
  if (kept.is_discarded()) throw say("articula.msg.board-pin-invalid", {{"why", "it isn't JSON"}});
  return kept;
}

void Boards::keep_pin(const std::string& board, const std::string& card, const json& kept) {
  const std::lock_guard lock(mutex_);
  const std::string text = kept.dump();
  if (text.size() > kMostPin) throw say("articula.msg.bad-request", {{"why", "a pinned card of at most 64 MB"}});
  write_file(card_of(board, card), text, {});
}

void Boards::forget_pin(const std::string& board, const std::string& card) {
  const std::lock_guard lock(mutex_);
  const Beneath file = card_of(board, card);
  if (!on(file, [&] { return file.remove(); }))
    throw say("articula.msg.cannot-write", {{"path", file.at().string()}, {"why", "it can't be removed"}});
}

// ── The ops ──

namespace {

std::string word(const json& in, const char* key) {
  const auto it = in.find(key);
  if (it == in.end() || !it->is_string()) throw say("articula.msg.bad-request", {{"why", std::string("a ") + key}});
  return it->get<std::string>();
}

// The revision a change was made on: null for no Board there.
std::string rev_in(const json& in) { return in.value("rev", json()).is_null() ? "" : word(in, "rev"); }

// The other pages read the Boards again.
json told(const Session& session, json out) {
  if (session.tell && !out.contains("conflict")) session.tell(wire({{"op", "boards"}}));
  return out;
}

}  // namespace

json op_boards() { return server_state().boards.list(); }

json op_board_put(const json& in, const Session& session) {
  return told(session, server_state().boards.put(word(in, "board"), word(in, "text"), rev_in(in),
                                                 in.value("fresh", json()) == true));
}

json op_board_rename(const json& in, const Session& session) {
  return told(session, server_state().boards.rename(word(in, "board"), word(in, "to"), word(in, "text"), rev_in(in)));
}

json op_board_remove(const json& in, const Session& session) {
  server_state().boards.remove(word(in, "board"));
  return told(session, json::object());
}

json op_board_pin(const json& in) { return {{"pin", server_state().boards.pin(word(in, "board"), word(in, "card"))}}; }

json op_board_keep_pin(const json& in, const Session& session) {
  if (!in.value("pin", json()).is_object()) throw say("articula.msg.bad-request", {{"why", "a pin"}});
  server_state().boards.keep_pin(word(in, "board"), word(in, "card"), in["pin"]);
  return told(session, json::object());
}

json op_board_forget_pin(const json& in) {
  server_state().boards.forget_pin(word(in, "board"), word(in, "card"));
  return json::object();
}

}  // namespace articula
