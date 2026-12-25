// The Boards' files: what the page asks of them is kept beneath the folder, each change on the text it was made on, and
// what a name, a link, a read-only file or another program does to that. The refusals are those of the kit's Boards
// (paperboat-ui, test/boardsServer.test.ts) and of Julix's, which keeps its own with them.
#include "support.hpp"

#include <unistd.h>

#include "../src/boards.hpp"
#include "../src/state.hpp"
#include "articula/write.hpp"

namespace {

using Listed = std::map<std::string, std::string>;

const std::string kDamping = "name = \"Compare damping\"\ncolumns = 6\n";

struct Folder {
  fs::path base = fs::canonical(fs::temp_directory_path()) / ("articula-boards-test-" + std::to_string(::getpid()));
  fs::path root = base / "lab", dir = root / ".articula" / "boards", outside = base / "outside";
  mo::Boards boards;
  int changes = 0;
  std::vector<std::vector<std::string>> said;  // board, name, why

  Folder() {
    fs::remove_all(base);
    fs::create_directories(root);
    fs::create_directories(outside);
    boards.changed = [this] { ++changes; };
    boards.wrote = [this](const std::string& board, const std::string& name, const std::string& why) {
      said.push_back({board, name, why});
    };
    boards.open(mo::Boards::Place{root, ".articula/boards"});
  }
  ~Folder() {
    std::error_code ec;
    for (const fs::path& p : {root, dir}) fs::permissions(p, fs::perms::owner_all, ec);
    fs::remove_all(base, ec);
  }

  std::string text(const std::string& name) const { return read_text(dir / name); }
  // A Board there, as the page makes one; its revision.
  std::string make(const std::string& board, const std::string& text = kDamping) {
    const json made = boards.put(board, text, "", true);
    REQUIRE(made.contains("rev"));
    return made["rev"];
  }
  Listed listed() {
    Listed out;
    const json all = boards.list();
    for (const json& f : all["files"]) out[f["file"]] = f["text"];
    return out;
  }
};

// Every entry under `dir`, with what it holds.
Listed tree(const fs::path& dir) {
  Listed out;
  for (const auto& e : fs::recursive_directory_iterator(dir)) {
    const std::string at = e.path().lexically_relative(dir).generic_string();
    out[at] = e.is_symlink()     ? "-> " + fs::read_symlink(e.path()).string()
              : e.is_directory() ? "/"
                                 : read_text(e.path());
  }
  return out;
}

// The id of what `asked` is refused with, and its words; "" when it isn't.
template <typename Asked>
std::pair<std::string, std::string> refusal(Asked&& asked) {
  try {
    asked();
  } catch (const mo::Said& e) {
    return {e.id.substr(std::string("articula.msg.").size()), e.what()};
  }
  return {};
}

bool root_user() { return ::geteuid() == 0; }  // who writes anywhere

const json kPin = {{"run", 3}, {"names", {"load.w"}}, {"rows", {{0, 0.5}, {1, nullptr}}}};

}  // namespace

TEST_CASE("a Board is a file of its folder, listed with its revision; nothing there is no Board", "[boards]") {
  Folder f;
  const json none = f.boards.list();
  CHECK(none == json{{"files", json::array()},
                     {"bad", json::array()},
                     {"failing", json::array()},
                     {"dir", f.dir.string()},
                     {"scratch", false}});
  CHECK_FALSE(fs::exists(f.dir));

  const std::string rev = f.make("compare-damping");
  CHECK(rev.size() == 16);
  CHECK(tree(f.dir) == Listed{{"compare-damping.toml", kDamping}});  // and nothing beside it
  CHECK(f.boards.list()["files"] == json::array({{{"file", "compare-damping"}, {"text", kDamping}, {"rev", rev}}}));

  // names with spaces and accents, one of them made by hand
  f.make("Café déjà vu", "name = \"Café déjà vu\"\n");
  std::ofstream(f.dir / "My board é.toml") << "name = \"Mon tableau\"\n";
  CHECK(f.listed().size() == 3);
  CHECK(f.listed()["My board é"] == "name = \"Mon tableau\"\n");
  f.boards.remove("My board é");
  f.boards.remove("Café déjà vu");
  CHECK(tree(f.dir) == Listed{{"compare-damping.toml", kDamping}});
}

TEST_CASE("a name that isn't one name is refused before the disk is touched", "[boards]") {
  Folder f;
  const std::string rev = f.make("kept");
  const Listed before = tree(f.base);
  for (const std::string bad : {"",   ".",   "..", "../x", "../../lab/x", "a/b", "/x", "a\\b", ".hidden", "x.",
                                "x ", "a:b", "a*", "a?",   "a\"",         "a<",  "a>", "a|",   "a\nb",    "a\x7f"}) {
    INFO(bad);
    const auto refused = [&](auto&& asked) { CHECK(refusal(asked).first == "board-name"); };
    refused([&] { f.boards.put(bad, kDamping, "", true); });
    refused([&] { f.boards.rename(bad, "y", kDamping, rev); });
    refused([&] { f.boards.rename("kept", bad, kDamping, rev); });
    refused([&] { f.boards.remove(bad); });
    refused([&] { f.boards.pin(bad, "c1"); });
    refused([&] { f.boards.keep_pin(bad, "c1", kPin); });
    refused([&] { f.boards.forget_pin(bad, "c1"); });
  }
  CHECK(refusal([&] { f.boards.put(std::string(121, 'a'), kDamping, "", true); }).first == "board-name");
  CHECK(refusal([&] { f.boards.put(std::string("a\0b", 3), kDamping, "", true); }).first == "board-name");
  CHECK(tree(f.base) == before);
  f.make(std::string(120, 'a'));
  std::string wide;  // a file system has 255 bytes for it, the page 120 letters
  for (int i = 0; i < 80; ++i) wide += "é";
  f.make(wide);
  CHECK(f.listed().size() == 3);
}

TEST_CASE("a change is refused when another text is there than the one it was made on", "[boards]") {
  Folder f;
  const std::string first = f.make("b");
  // a new Board where one is
  CHECK(f.boards.put("b", "name = \"Mine\"\n", "", true) == json{{"conflict", {{"text", kDamping}, {"rev", first}}}});
  // two pages on one revision: the second gets the first's text, and makes its change on that
  const std::string mine = "name = \"B\"\ncolumns = 3\n";
  const std::string second = f.boards.put("b", mine, first, false)["rev"];
  CHECK(second != first);
  CHECK(f.boards.put("b", kDamping, first, false) == json{{"conflict", {{"text", mine}, {"rev", second}}}});
  CHECK(f.boards.rename("b", "c", kDamping, first) == json{{"conflict", {{"text", mine}, {"rev", second}}}});
  CHECK(tree(f.dir) == Listed{{"b.toml", mine}});
  CHECK(f.boards.put("b", kDamping, second, false) == json{{"rev", first}});  // the text's own

  // edited by hand
  std::ofstream(f.dir / "b.toml") << mine;
  CHECK(f.boards.put("b", kDamping, first, false)["conflict"]["text"] == mine);
  CHECK(f.text("b.toml") == mine);
}

TEST_CASE("two servers that write one Board at the same moment: each change stays, or its server is told", "[boards]") {
  Folder f;
  mo::Boards other;  // another server on the same folder
  other.open(mo::Boards::Place{f.root, ".articula/boards"});
  const std::string first = f.make("b", "");
  // fifty lines of its own, each put on the text it knows; a conflict answers with the one that is there
  const auto add = [&](mo::Boards& server, const std::string& who) {
    std::string text, rev = first;
    for (int i = 0; i < 50; ++i) {
      const std::string line = who + std::to_string(i) + " = 1\n";
      for (;;) {
        const json said = server.put("b", text + line, rev, false);
        if (said.contains("rev")) {
          text += line;
          rev = said["rev"];
          break;
        }
        text = said["conflict"]["text"];
        rev = said["conflict"]["rev"];
      }
    }
  };
  std::future<void> theirs = std::async(std::launch::async, add, std::ref(other), "theirs_");
  add(f.boards, "ours_");
  theirs.get();
  const std::string text = "\n" + f.text("b.toml");
  for (const std::string who : {"ours_", "theirs_"})
    for (int i = 0; i < 50; ++i) {
      INFO(who << i);
      CHECK(text.find("\n" + who + std::to_string(i) + " = 1\n") != std::string::npos);
    }
}

TEST_CASE("a Board that another server holds is neither written, renamed nor removed until it is let go", "[boards]") {
  Folder f;
  const std::string theirs = "name = \"Theirs\"\n", mine = "name = \"Mine\"\n";
  // `asked` while the other server is between its look at the file and its write: what `asked` is answered
  const auto beside = [&](const std::function<json()>& asked) {
    std::future<json> its;
    {
      const mo::FileHold held(f.dir / "b.toml");
      its = std::async(std::launch::async, asked);
      CHECK(its.wait_for(std::chrono::milliseconds(300)) == std::future_status::timeout);
      std::ofstream(f.dir / "b.toml") << theirs;
    }
    return its.get();
  };
  std::string rev = f.make("b");
  CHECK(beside([&] { return f.boards.put("b", mine, rev, false); })["conflict"]["text"] == theirs);
  CHECK(tree(f.dir) == Listed{{"b.toml", theirs}});
  rev = f.boards.put("b", kDamping, f.boards.list()["files"][0]["rev"], false)["rev"];
  CHECK(beside([&] { return f.boards.rename("b", "c", mine, rev); })["conflict"]["text"] == theirs);
  CHECK(tree(f.dir) == Listed{{"b.toml", theirs}});
  CHECK(beside([&] { return f.boards.remove("b"), json(); }).is_null());
  CHECK(tree(f.dir).empty());
}

TEST_CASE("a Board removed stays removed, unless the page makes a new one", "[boards]") {
  Folder f;
  const json gone{{"conflict", {{"text", nullptr}, {"rev", nullptr}}}};
  const std::string rev = f.make("b");
  f.boards.keep_pin("b", "c1", kPin);
  f.boards.remove("b");
  CHECK(tree(f.dir).empty());
  CHECK(refusal([&] { f.boards.remove("b"); }) ==
        std::pair<std::string, std::string>{"board-unknown", "No Board called b"});
  // a page that missed it: its change on the Board it read, and as one made on none
  CHECK(f.boards.put("b", kDamping, rev, false) == gone);
  CHECK(f.boards.put("b", kDamping, "", false) == gone);
  CHECK(f.boards.rename("b", "c", kDamping, rev) == gone);
  CHECK(tree(f.dir).empty());
  // New board, or Undo of the removal
  CHECK(f.boards.put("b", kDamping, "", true) == json{{"rev", rev}});
  CHECK(f.boards.put("b", "name = \"B\"\n", rev, false).contains("rev"));
  // one never there is new without it
  CHECK(f.boards.put("n", kDamping, "", false).contains("rev"));
  // renamed: gone from its old name as a removed one is
  CHECK(f.boards.rename("n", "other", kDamping, rev) == json{{"file", "other"}, {"rev", rev}});
  CHECK(f.boards.put("n", kDamping, "", false) == gone);
  // removed by hand
  fs::remove(f.dir / "other.toml");
  CHECK(f.boards.put("other", "name = \"B\"\n", rev, false) == gone);
}

TEST_CASE("a rename takes the file and what its cards keep; a name that is taken gets a number", "[boards]") {
  Folder f;
  const std::string rev = f.make("compare-damping");
  f.boards.keep_pin("compare-damping", "c3", kPin);
  const std::string text = "name = \"Compare the damping\"\n";
  const json renamed = f.boards.rename("compare-damping", "compare-the-damping", text, rev);
  CHECK(renamed["file"] == "compare-the-damping");
  CHECK(tree(f.dir) == Listed{{"compare-the-damping", "/"},
                              {"compare-the-damping/c3.json", kPin.dump()},
                              {"compare-the-damping.toml", text}});
  CHECK(f.boards.pin("compare-the-damping", "c3") == kPin);
  CHECK(refusal([&] { f.boards.pin("compare-damping", "c3"); }).first == "board-pin-unknown");

  // another one to that name: beside it, and there it stays when it is asked again
  CHECK(f.boards.rename("other", "x", text, "").contains("conflict"));
  const std::string other = f.make("other");
  const json beside = f.boards.rename("other", "compare-the-damping", text, other);
  CHECK(beside["file"] == "compare-the-damping-2");
  CHECK(f.boards.rename("compare-the-damping-2", "compare-the-damping", kDamping, beside["rev"])["file"] ==
        "compare-the-damping-2");
  CHECK(f.boards.rename("compare-the-damping", "compare-the-damping", kDamping, renamed["rev"])["file"] ==
        "compare-the-damping");
  CHECK(f.listed() == Listed{{"compare-the-damping", kDamping}, {"compare-the-damping-2", kDamping}});
}

TEST_CASE("what a pinned card keeps is a file of its own, whatever the card's id holds", "[boards]") {
  Folder f;
  f.make("p");
  f.boards.keep_pin("p", "../../escape", kPin);
  f.boards.keep_pin("p", "a b/ç", {{"run", 2}});
  const Listed there = tree(f.dir);
  CHECK(there.contains("p/..%2F..%2Fescape.json"));
  CHECK(there.contains("p/a%20b%2F%C3%A7.json"));
  CHECK(tree(f.root).size() == there.size() + 2);  // .articula, boards: nothing anywhere else
  CHECK(f.boards.pin("p", "../../escape") == kPin);
  CHECK(f.boards.pin("p", "a b/ç") == json{{"run", 2}});
  CHECK(f.boards.list()["bad"].empty());
  CHECK(refusal([&] { f.boards.pin("p", ""); }).first == "bad-request");

  f.boards.forget_pin("p", "a b/ç");
  f.boards.forget_pin("p", "never");
  CHECK(refusal([&] { f.boards.pin("p", "a b/ç"); }).first == "board-pin-unknown");
  // a file that isn't a copy: said, and left as it is
  std::ofstream(f.dir / "p" / "c9.json") << "{ not json";
  CHECK(refusal([&] { f.boards.pin("p", "c9"); }).first == "board-pin-invalid");
  CHECK(f.text("p/c9.json") == "{ not json");
}

TEST_CASE("a file that is no Board's is said, and left as it is", "[boards]") {
  Folder f;
  f.make("good");
  std::ofstream(f.dir / ".hidden.toml") << "name = \"x\"\n";
  std::ofstream(f.dir / "latin.toml") << "name = \"\xe9\"\n";
  std::ofstream(f.dir / "notes.txt") << "not a board";
  fs::create_directory(f.dir / "folder.toml");
  std::ofstream(f.dir / "large.toml") << std::string((4 << 20) + 1, ' ');
  // what isn't TOML is the page's to say: it gets the text, and a new Board of that name is refused with it
  std::ofstream(f.dir / "broken.toml") << "name = \n";
  const Listed before = tree(f.dir);
  const json all = f.boards.list();
  CHECK(f.listed() == Listed{{"broken", "name = \n"}, {"good", kDamping}});
  std::map<std::string, std::string> bad;
  for (const json& b : all["bad"]) bad[b["file"]] = b["error"];
  CHECK(bad == Listed{{".hidden", "the file's name can't be a Board's"},
                      {"large", "it can't be read"},
                      {"latin", "it isn't UTF-8 text"}});
  CHECK(f.boards.put("broken", kDamping, "", true)["conflict"]["text"] == "name = \n");
  for (const char* no : {"folder", "large"})
    CHECK(refusal([&] { f.boards.put(no, kDamping, "", true); }).first == "board-unread");
  CHECK(refusal([&] { f.boards.remove("folder"); }).first == "board-unknown");
  CHECK(refusal([&] { f.boards.put("new", std::string((4 << 20) + 1, ' '), "", true); }).first == "bad-request");
  CHECK(tree(f.dir) == before);
}

TEST_CASE("a read-only Board is neither written nor renamed", "[boards]") {
  if (root_user()) SKIP("root writes anywhere");
  Folder f;
  const std::string rev = f.make("compare"), text = "name = \"Other\"\n";
  fs::permissions(f.dir / "compare.toml", fs::perms::owner_read);
  const auto id = refusal([&] { f.boards.rename("compare", "other", text, rev); }).first;
  CHECK(id == "cannot-write");
  CHECK(refusal([&] { f.boards.rename("compare", "other", kDamping, rev); }).first == "cannot-write");
  CHECK(tree(f.dir) == Listed{{"compare.toml", kDamping}});
  // a change is taken, said and kept, and the file is as it was
  const std::string next = f.boards.put("compare", text, rev, false)["rev"];
  CHECK(f.boards.list()["failing"].size() == 1);
  CHECK(f.listed() == Listed{{"compare", text}});
  CHECK(tree(f.dir) == Listed{{"compare.toml", kDamping}});
  CHECK(refusal([&] { f.boards.rename("compare", "other", kDamping, next); }).first == "cannot-write");
  fs::permissions(f.dir / "compare.toml", fs::perms::owner_read | fs::perms::owner_write);
  CHECK(f.boards.list()["failing"].empty());
  CHECK(f.text("compare.toml") == text);
}

TEST_CASE("a Board that can't be written is said once, kept, and written once it can be", "[boards]") {
  if (root_user()) SKIP("root writes anywhere");
  Folder f;
  const std::string rev = f.make("b", "name = \"B\"\n");
  fs::permissions(f.dir, fs::perms::owner_read | fs::perms::owner_exec);
  const std::string second = f.boards.put("b", "name = \"B\"\ncolumns = 2\n", rev, false)["rev"];
  CHECK(f.said == std::vector<std::vector<std::string>>{{"b", "B", "its folder is read-only"}});
  // it is the Board now, for every page: a change on the one before is refused, and one on it taken
  CHECK(f.boards.put("b", kDamping, rev, false)["conflict"]["rev"] == second);
  const std::string third = f.boards.put("b", "name = \"B\"\ncolumns = 3\n", second, false)["rev"];
  f.boards.put("new", kDamping, "", true);
  f.boards.look();
  CHECK(f.said.size() == 2);  // the new one's, and the same again isn't news
  const json all = f.boards.list();
  CHECK(all["failing"] == json::array({{{"file", "b"}, {"error", "its folder is read-only"}},
                                       {{"file", "new"}, {"error", "its folder is read-only"}}}));
  CHECK(f.listed() == Listed{{"b", "name = \"B\"\ncolumns = 3\n"}, {"new", kDamping}});
  CHECK(tree(f.dir) == Listed{{"b.toml", "name = \"B\"\n"}});
  // what isn't kept so is refused
  CHECK(refusal([&] { f.boards.rename("b", "c", kDamping, third); }).first == "cannot-write");
  CHECK(refusal([&] { f.boards.remove("b"); }).first == "cannot-write");
  CHECK(refusal([&] { f.boards.keep_pin("b", "c1", kPin); }).first == "cannot-write");
  // one never written is only forgotten
  f.boards.remove("new");

  f.said.clear();
  fs::permissions(f.dir, fs::perms::owner_all);
  f.boards.look();
  CHECK(tree(f.dir) == Listed{{"b.toml", "name = \"B\"\ncolumns = 3\n"}});
  CHECK(f.said == std::vector<std::vector<std::string>>{{"b", "B", ""}});
  CHECK(f.changes == 0);
}

TEST_CASE("a write that is tried again leaves what was written meanwhile, and says so", "[boards]") {
  if (root_user()) SKIP("root writes anywhere");
  const std::string before = "name = \"B\"\n", mine = "name = \"B\"\ncolumns = 2\n",
                    theirs = "name = \"B\"\ncolumns = 9\n";
  for (const bool removed : {false, true}) {
    INFO((removed ? "removed meanwhile" : "arranged meanwhile"));
    Folder f;
    const std::string rev = f.make("b", before);
    fs::permissions(f.dir, fs::perms::owner_read | fs::perms::owner_exec);  // nothing can be put in place
    const std::string held = f.boards.put("b", mine, rev, false)["rev"];
    if (!removed) std::ofstream(f.dir / "b.toml") << theirs;  // in place, by another program
    fs::permissions(f.dir, fs::perms::owner_all);
    if (removed) fs::remove(f.dir / "b.toml");
    const Listed there = tree(f.dir);
    f.said.clear();
    f.boards.look();
    f.boards.look();
    CHECK(tree(f.dir) == there);
    const std::string why = removed ? "it was removed" : "it changed on disk";
    CHECK(f.said == std::vector<std::vector<std::string>>{{"b", "B", why}});
    // what waits is still the Board here, and said unsaved
    CHECK(f.listed() == Listed{{"b", mine}});
    CHECK(f.boards.list()["failing"] == json::array({{{"file", "b"}, {"error", why}}}));
    // the next change is answered with what is there, as one made on another text is, and made on that
    const json said = f.boards.put("b", mine + "rows = 1\n", held, false);
    CHECK(said["conflict"]["text"] == (removed ? json() : json(theirs)));
    CHECK(tree(f.dir) == there);
    CHECK(f.boards.list()["failing"].empty());
    CHECK(f.listed() == (removed ? Listed{} : Listed{{"b", theirs}}));
  }
}

TEST_CASE("a folder of Boards that can't be read is said, not shown empty", "[boards]") {
  if (root_user()) SKIP("root reads anywhere");
  Folder f;
  f.make("kept");
  fs::permissions(f.dir, fs::perms::none);
  CHECK(refusal([&] { f.boards.list(); }) ==
        std::pair<std::string, std::string>{"board-unread", "Can't read " + f.dir.string() + ": Permission denied"});
  fs::permissions(f.dir, fs::perms::owner_all);
  CHECK(f.listed().size() == 1);
}

TEST_CASE("nothing is read or written through a link, wherever it is on the way", "[boards]") {
  for (const std::string rel : {".articula", ".articula/boards"})
    for (const bool from_the_start : {true, false}) {
      INFO(rel << (from_the_start ? " from the start" : " while the folder is open"));
      Folder f;
      const std::string rev = f.make("kept");
      f.boards.keep_pin("kept", "c1", kPin);
      const fs::path there = f.outside / "moved";
      fs::rename(f.root / rel, there);
      fs::create_directory_symlink(there, f.root / rel);
      if (from_the_start) f.boards.open(std::nullopt), f.boards.open(mo::Boards::Place{f.root, ".articula/boards"});
      const Listed before = tree(f.outside);
      const auto refused = [&](auto&& asked) { CHECK(refusal(asked).first == "cannot-write"); };
      CHECK(refusal([&] { f.boards.list(); }).first == "board-unread");
      refused([&] { f.boards.put("kept", "name = \"X\"\n", rev, false); });
      refused([&] { f.boards.put("new", kDamping, "", true); });
      refused([&] { f.boards.rename("kept", "other", kDamping, rev); });
      refused([&] { f.boards.remove("kept"); });
      refused([&] { f.boards.keep_pin("kept", "c2", kPin); });
      refused([&] { f.boards.forget_pin("kept", "c1"); });
      CHECK(refusal([&] { f.boards.pin("kept", "c1"); }).first == "board-pin-unknown");
      f.boards.look();
      CHECK(tree(f.outside) == before);
      // back in its place
      fs::remove(f.root / rel);
      fs::rename(there, f.root / rel);
      f.changes = 0;
      f.boards.look();
      CHECK(f.changes == 1);
      CHECK(f.listed() == Listed{{"kept", kDamping}});
      CHECK(f.boards.pin("kept", "c1") == kPin);
    }
}

TEST_CASE("a Board or a card's copy that is a link is none", "[boards]") {
  Folder f;
  const std::string rev = f.make("kept");
  f.boards.keep_pin("kept", "c1", kPin);
  std::ofstream(f.outside / "secret.toml") << "name = \"Secret\"\n";
  std::ofstream(f.outside / "c2.json") << kPin.dump();
  fs::create_symlink(f.outside / "secret.toml", f.dir / "out.toml");
  fs::create_symlink(f.outside / "nothing.toml", f.dir / "nowhere.toml");
  fs::create_symlink(f.outside / "c2.json", f.dir / "kept" / "c2.json");
  const Listed before = tree(f.outside);
  CHECK(f.listed() == Listed{{"kept", kDamping}});
  CHECK(f.boards.list()["bad"].size() == 2);
  for (const char* no : {"out", "nowhere"}) {
    CHECK(refusal([&] { f.boards.put(no, kDamping, "", true); }).first == "board-unread");
    CHECK(refusal([&] { f.boards.rename(no, "x", kDamping, rev); }).first == "board-unread");
    CHECK(refusal([&] { f.boards.remove(no); }).first == "board-unknown");
  }
  CHECK(f.boards.rename("kept", "out", kDamping, rev)["file"] == "out-2");  // the name is taken
  CHECK(refusal([&] { f.boards.pin("out-2", "c2"); }).first == "board-pin-unknown");
  CHECK(refusal([&] { f.boards.keep_pin("out-2", "c2", {{"run", 1}}); }).first == "cannot-write");
  f.boards.forget_pin("out-2", "c2");  // the link, and not what it leads to
  CHECK(tree(f.outside) == before);

  // the folder of a Board's cards is one: the Board renamed and removed takes the link along, never what is beyond it
  fs::rename(f.dir / "out-2", f.outside / "cards");
  fs::create_directory_symlink(f.outside / "cards", f.dir / "out-2");
  const Listed with_cards = tree(f.outside);
  CHECK(refusal([&] { f.boards.pin("out-2", "c1"); }).first == "board-pin-unknown");
  CHECK(refusal([&] { f.boards.keep_pin("out-2", "c3", kPin); }).first == "cannot-write");
  CHECK(refusal([&] { f.boards.forget_pin("out-2", "c1"); }).first == "cannot-write");
  CHECK(f.boards.rename("out-2", "again", kDamping, rev)["file"] == "again");
  f.boards.remove("again");
  CHECK(tree(f.outside) == with_cards);
}

TEST_CASE("a Board's folder that changes places with another while it is read and written", "[boards]") {
  Folder f;
  f.make("kept");
  f.boards.keep_pin("kept", "c1", kPin);
  fs::create_directories(f.outside / "kept");
  std::ofstream(f.outside / "kept.toml") << "name = \"elsewhere\"\n";
  std::ofstream(f.outside / "kept" / "c1.json") << "{\"run\": \"elsewhere\"}";
  fs::create_directory_symlink(f.outside, f.root / "away");
  using paperboat::files::Beneath;
  const auto here = Beneath::under(f.root, ".articula/boards"), away = Beneath::under(f.root, "away");
  if (!here.exchange(away) || !here.exchange(away)) SKIP("this disk swaps no names");
  const Listed before = tree(f.outside);
  std::atomic<bool> over = false;
  std::thread places([&] {
    while (!over) (void)(here.exchange(away) && here.exchange(away));  // at rest where it began
  });
  int read = 0, refused = 0;
  std::string foreign, text = kDamping;
  const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(20);
  for (int i = 0; i < 600 && foreign.empty() && std::chrono::steady_clock::now() < until; ++i) {
    const auto ask = [&](auto&& asked) {
      try {
        const json said = asked();
        ++read;
        if (said.dump().find("elsewhere") != std::string::npos) foreign = said.dump();
        return said;
      } catch (const std::runtime_error&) {
        ++refused;
        return json();
      }
    };
    ask([&] { return f.boards.list(); });
    ask([&] { return f.boards.pin("kept", "c1"); });
    ask([&] { return f.boards.keep_pin("kept", "c2", kPin), json(); });
    ask([&] { return f.boards.put("made-" + std::to_string(i % 9), text + std::string(1, '\n'), "", true); });
    ask([&] { return f.boards.remove("made-" + std::to_string(i % 9)), json(); });
  }
  over = true;
  places.join();
  CHECK(foreign.empty());
  CHECK(read > 0);
  CHECK(refused > 0);
  CHECK(tree(f.outside) == before);
}

TEST_CASE("a Board's file that another program changes is told of, and what is done here isn't", "[boards]") {
  Folder f;
  const auto news = [&] { return f.boards.look(), std::exchange(f.changes, 0); };
  CHECK(news() == 0);
  const std::string rev = f.make("first");
  f.boards.keep_pin("first", "c1", kPin);
  CHECK(news() == 0);
  std::ofstream(f.dir / "hand.toml") << "name = \"By hand\"\n";
  CHECK(news() == 1);
  CHECK(news() == 0);
  std::ofstream(f.dir / "hand.toml") << "name = \"By hand, again\"\n";
  CHECK(news() == 1);
  // one of theirs at the same time as one of ours
  fs::remove(f.dir / "hand.toml");
  f.boards.rename("first", "second", kDamping, rev);
  CHECK(news() == 1);
  f.boards.remove("second");
  std::ofstream(f.dir / "notes.txt") << "x";
  CHECK(news() == 0);
  // the whole folder goes, and comes again
  f.make("third");
  fs::remove_all(f.root / ".articula");
  CHECK(news() == 1);
  fs::create_directories(f.dir);
  std::ofstream(f.dir / "again.toml") << kDamping;
  CHECK(news() == 1);
  CHECK(f.listed() == Listed{{"again", kDamping}});
}

TEST_CASE("the Boards are the open folder's or hub's, an example's in a scratch folder, and the trash leaves them",
          "[boards][server]") {
  Store s;
  mo::Omc omc;  // never started
  const auto ask = [&](const json& in) { return op(omc, in); };
  const auto dir = [&] { return ask({{"op", "boards"}})["result"]["dir"].get<std::string>(); };
  CHECK(ask({{"op", "boards"}})["msg"] == "articula.msg.no-folder-open");

  const fs::path folder = s.base / "lab";
  fs::create_directories(folder);
  std::ofstream(folder / "A.mo") << "model A\nend A;\n";
  REQUIRE(ask({{"op", "open_folder"}, {"path", folder.string()}})["ok"] == true);
  CHECK(dir() == (fs::canonical(folder) / ".articula/boards").string());
  std::vector<json> told;
  const mo::Session session{.tell = [&](const std::string& text) { told.push_back(json::parse(text)); }};
  const json made =
      op(omc, {{"op", "board_put"}, {"board", "b"}, {"text", kDamping}, {"rev", nullptr}, {"fresh", true}}, session);
  REQUIRE(made["ok"] == true);
  CHECK(told == std::vector<json>{{{"op", "boards"}}});  // the other pages
  CHECK(op(omc, {{"op", "board_put"}, {"board", "b"}, {"text", ""}, {"rev", nullptr}}, session)["result"].contains(
      "conflict"));
  CHECK(told.size() == 1);
  CHECK(ask({{"op", "board_put"}, {"board", "b"}, {"rev", made["result"]["rev"]}})["msg"] ==
        "articula.msg.bad-request");  // no text
  CHECK(ask({{"op", "board_keep_pin"}, {"board", "b"}, {"card", "c1"}, {"pin", kPin}})["ok"] == true);
  CHECK(ask({{"op", "board_keep_pin"}, {"board", "b"}, {"card", "c1"}})["msg"] == "articula.msg.bad-request");
  CHECK(ask({{"op", "board_pin"}, {"board", "b"}, {"card", "c1"}})["result"]["pin"] == kPin);
  const Listed boards = tree(folder / ".articula" / "boards");
  CHECK(boards.size() == 3);
  REQUIRE(ask({{"op", "delete_class"}, {"file", (folder / "A.mo").string()}, {"name", "A"}})["ok"] == true);
  REQUIRE(ask({{"op", "trash_empty"}})["ok"] == true);
  CHECK(tree(folder / ".articula" / "boards") == boards);
  // a page of the folder that was open
  CHECK(ask({{"op", "boards"}, {"workspace", "/elsewhere"}})["msg"] == "articula.msg.other-hub");

  REQUIRE(ask({{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  CHECK(dir() == (fs::canonical(s.hub) / ".paperboat/articula/boards").string());
  CHECK(ask({{"op", "boards"}})["result"]["files"].empty());

  const Listed example = tree(s.example);
  REQUIRE(ask({{"op", "open_folder"}, {"path", s.example.string()}})["ok"] == true);
  REQUIRE(ask({{"op", "board_put"}, {"board", "demo"}, {"text", kDamping}, {"fresh", true}})["ok"] == true);
  const json scratch = ask({{"op", "boards"}})["result"];
  CHECK(scratch["scratch"] == true);
  CHECK(scratch["files"].size() == 1);
  CHECK(scratch["dir"].get<std::string>().starts_with((s.home / "cache/articula/boards/").string()));
  CHECK(tree(s.example) == example);
  REQUIRE(ask({{"op", "close_workspace"}})["ok"] == true);
}
