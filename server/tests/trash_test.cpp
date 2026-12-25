// The trash every Paperboat app shares: Delete, restore, and what it never does.
#include "support.hpp"

#include "articula/said.hpp"
#include "articula/trash.hpp"

#ifndef _WIN32
#include <sys/resource.h>
#include <unistd.h>

#include <csignal>
#include <ctime>
#endif

TEST_CASE("Delete moves a class or a package to the trash, the format every app writes; restore puts it back (#213)",
          "[server][trash]") {
  mo::Omc omc;  // never started: the trash ops only touch the disk
  const auto dir = fs::temp_directory_path() / "articula_trash_test";
  fs::remove_all(dir);
  fs::create_directories(dir / "P");
  std::ofstream(dir / "P" / "package.mo") << "package P\nend P;\n";
  std::ofstream(dir / "P" / "package.order") << "A\nB\n";
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A\nend A;\n";
  std::ofstream(dir / "P" / "B.mo") << "within P;\nmodel B\nend B;\n";
  const auto call = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  const auto read = [](const fs::path& f) {
    std::ifstream in(f);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  REQUIRE(call({{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);

  // Delete… of a class: to .articula/trash/<id>/P/A.mo with trashed.json beside it, out of package.order
  const json gone = call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}});
  REQUIRE(gone["ok"] == true);
  const std::string id = gone["result"]["id"];
  CHECK(gone["result"]["path"] == "P/A.mo");
  CHECK_FALSE(fs::exists(dir / "P" / "A.mo"));
  CHECK(read(dir / ".articula" / "trash" / id / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  const json meta = json::parse(read(dir / ".articula" / "trash" / id / "trashed.json"));
  CHECK(meta["path"] == "P/A.mo");
  CHECK(meta["kind"] == "file");
  CHECK(meta["actor"] == "Articula");
  CHECK(read(dir / "P" / "package.order") == "B\n");
  const json listed = call({{"op", "trash_list"}})["result"];
  REQUIRE(listed["list"].size() == 1);
  CHECK(listed["list"][0]["id"] == id);
  CHECK(listed["keep"] == 30LL * 86400000LL);

  // restore: back where it was, into package.order again; the entry leaves. The entry is `entry`: the reply carries
  // the message's own id, which the page matches it by (articula#236)
  const json back = call({{"id", 41}, {"op", "trash_restore"}, {"entry", id}});
  REQUIRE(back["ok"] == true);
  CHECK(back["id"] == 41);
  CHECK(back["result"]["path"] == "P/A.mo");
  CHECK(read(dir / "P" / "A.mo") == "within P;\nmodel A\nend A;\n");
  CHECK(read(dir / "P" / "package.order") == "B\nA\n");
  CHECK_FALSE(fs::exists(dir / ".articula" / "trash" / id));
  // the same id again: not in the trash any more, with its reason
  const json twice = call({{"op", "trash_restore"}, {"entry", id}});
  CHECK(twice["ok"] == false);
  CHECK(twice["reason"] == "trash-gone");

  // beside a newcomer that took its name: "A (restored).mo", which isn't a class name, so not in package.order
  const std::string again =
      call({{"op", "delete_class"}, {"file", (dir / "P" / "A.mo").string()}, {"name", "A"}})["result"]["id"];
  std::ofstream(dir / "P" / "A.mo") << "within P;\nmodel A \"new\"\nend A;\n";
  CHECK(call({{"op", "trash_restore"}, {"entry", again}})["result"]["path"] == "P/A (restored).mo");
  CHECK(read(dir / "P" / "A.mo") == "within P;\nmodel A \"new\"\nend A;\n");
  CHECK(read(dir / "P" / "package.order") == "B\n");
  // the restored one is renamed by its class's name, A: the list's line A stays the newcomer's
  std::ofstream(dir / "P" / "package.order") << "B\nA\n";
  const json renamed = call({{"op", "rename_class"},
                             {"file", (dir / "P" / "A (restored).mo").string()},
                             {"name", "A"},
                             {"newName", "C"},
                             {"within", "P"}});
  REQUIRE(renamed["ok"] == true);
  CHECK(read(dir / "P" / "C.mo") == "within P;\nmodel C\nend C;\n");
  CHECK(read(dir / "P" / "package.order") == "B\nA\nC\n");

  // a rename the disk no longer allows: something is in the way, and the reason says so
  const json taken = call({{"op", "rename_class"},
                           {"file", (dir / "P" / "B.mo").string()},
                           {"name", "B"},
                           {"newName", "A"},
                           {"within", "P"}});
  CHECK(taken["ok"] == false);
  CHECK(taken["reason"] == "taken");

  // a package goes whole, and comes back whole
  const json pkg = call({{"op", "delete_package"}, {"dir", (dir / "P").string()}});
  REQUIRE(pkg["ok"] == true);
  CHECK(pkg["result"]["kind"] == "folder");
  CHECK_FALSE(fs::exists(dir / "P"));
  REQUIRE(call({{"op", "trash_restore"}, {"entry", pkg["result"]["id"]}})["ok"] == true);
  CHECK(fs::exists(dir / "P" / "package.mo"));
  CHECK(fs::exists(dir / "P" / "B.mo"));

  // an entry whose trashed.json names a path out of it (hand-edited, or another app's bad one): refused, nothing moves
  fs::create_directories(dir / ".articula" / "trash" / "bad-1");
  std::ofstream(dir / ".articula" / "trash" / "bad-1" / "trashed.json")
      << R"({"path":"../../../P/B.mo","kind":"file","time":"2026-12-06T00:00:00.000Z"})";
  const json bad = call({{"op", "trash_restore"}, {"entry", "bad-1"}});
  CHECK(bad["ok"] == false);
  CHECK(bad["reason"] == "refused");
  CHECK(fs::exists(dir / "P" / "B.mo"));
  CHECK(call({{"op", "trash_restore"}, {"entry", "../../etc"}})["reason"] == "trash-gone");

  // Delete forever and Empty trash
  call({{"op", "delete_class"}, {"file", (dir / "P" / "B.mo").string()}, {"name", "B"}});
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 2);  // B, and the bad entry
  const json purged = call({{"id", 42}, {"op", "trash_delete"}, {"entry", "bad-1"}});
  REQUIRE(purged["ok"] == true);
  CHECK(purged["id"] == 42);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].size() == 1);
  REQUIRE(call({{"op", "trash_empty"}})["ok"] == true);
  CHECK(call({{"op", "trash_list"}})["result"]["list"].empty());
  call({{"op", "close_workspace"}});
  fs::remove_all(dir);
}

TEST_CASE("the trash keeps a user's trashed.json whole, never follows a symlink out, and keeps .tar.gz whole",
          "[trash]") {
  namespace trash = articula::trash;
  const auto root = fs::temp_directory_path() / "articula_trash_rules";
  fs::remove_all(root);
  fs::create_directories(root);
  const auto read = [](const fs::path& f) {
    std::ifstream in(f);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  trash::Folder bin(root, root / ".articula" / "trash", "Articula");
  // a file named trashed.json at the root sits one folder down, and trashed.json says `stored`
  std::ofstream(root / "trashed.json") << R"({"mine":true})";
  const json put = bin.put("trashed.json");
  const fs::path at = root / ".articula" / "trash" / put["id"].get<std::string>();
  CHECK(json::parse(read(at / "trashed.json"))["stored"] == "_/trashed.json");
  CHECK(bin.restore(put["id"])["path"] == "trashed.json");
  CHECK(read(root / "trashed.json") == R"({"mine":true})");
  // never the trash itself, never above the root
  CHECK_THROWS_AS(bin.put(".articula/trash"), trash::Refused);
  CHECK_THROWS_AS(bin.put("../x"), trash::Refused);
  CHECK_THROWS_AS(bin.put("gone.mo"), trash::Refused);
#ifndef _WIN32
  // a symlink that leads out of the folder: nothing outside is trashed
  const auto outside = fs::temp_directory_path() / "articula_trash_outside";
  fs::create_directories(outside);
  std::ofstream(outside / "secret.mo") << "x";
  fs::create_directory_symlink(outside, root / "link");
  CHECK_THROWS_AS(bin.put("link/secret.mo"), trash::Refused);
  CHECK(fs::exists(outside / "secret.mo"));
  fs::remove_all(outside);
#endif
  CHECK(trash::split_ext("a/archive.tar.gz") == std::pair<std::string, std::string>{"a/archive", ".tar.gz"});
  CHECK(trash::split_ext("Tank.mo") == std::pair<std::string, std::string>{"Tank", ".mo"});
  // what is older than it keeps leaves
  std::ofstream(root / "old.mo") << "x";
  bin.put("old.mo", std::chrono::system_clock::now() - std::chrono::hours(24 * 40));
  CHECK(bin.clear(std::chrono::hours(24 * 30)) == 1);
  CHECK(bin.list().empty());
  // a hand-edited entry whose kind or actor isn't a string: the list still reads, and the entry restores
  std::ofstream(root / "odd.mo") << "x";
  const json odd = bin.put("odd.mo");
  std::ofstream(root / ".articula" / "trash" / odd["id"].get<std::string>() / "trashed.json")
      << R"({"path":"odd.mo","kind":3,"time":"2026-12-06T00:00:00.000Z","actor":null})";
  REQUIRE(bin.list().size() == 1);
  CHECK(bin.list()[0]["kind"] == "file");
  CHECK(bin.restore(odd["id"])["path"] == "odd.mo");
  fs::remove_all(root);
}

TEST_CASE(
    "a case-insensitive disk: the trash in another case is still the trash, so nothing goes into it and emptying "
    "it loses nothing",
    "[trash]") {
  // paperboat-ui#386's hole, kept shut here: the checks compare real paths, and fs::canonical gives each name in the
  // disk's case (realpath), so `.ARTICULA/trash` is the trash on macOS's disk too
  namespace trash = articula::trash;
  const auto root = fs::temp_directory_path() / "articula_trash_case";
  fs::remove_all(root);
  fs::create_directories(root);
  std::ofstream(root / "case.mo") << "";
  if (!fs::exists(root / "CASE.mo")) {
    fs::remove_all(root);
    SKIP("the disk here tells A.mo from a.mo (it runs on macOS's)");
  }
  const auto read = [](const fs::path& f) {
    std::ifstream in(f);
    return std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  };
  trash::Folder bin(root, root / ".articula" / "trash", "Articula");
  std::ofstream(root / "a.mo") << "a";
  std::ofstream(root / "c.mo") << "c";
  const std::string a = bin.put("a.mo")["id"], c = bin.put("c.mo")["id"];
  // a restore into another entry, named in another case: it would sit in that entry and go when the trash is emptied
  CHECK_THROWS_AS(bin.restore(c, ".ARTICULA/trash/" + a + "/c.mo"), trash::Refused);
  CHECK_THROWS_AS(bin.restore(c, ".articula/TRASH/" + a + "/c.mo"), trash::Refused);
  CHECK_THROWS_AS(bin.restore(c, ".Articula/Trash/c.mo"), trash::Refused);
  CHECK_THROWS_AS(bin.put(".ARTICULA/trash"), trash::Refused);
  CHECK_THROWS_AS(bin.put(".ARTICULA/trash/" + a + "/a.mo"), trash::Refused);
  CHECK_THROWS_AS(bin.inside(".ARTICULA/trash/x.mo"), trash::Refused);
  CHECK(bin.restore(c)["path"] == "c.mo");
  bin.purge();
  CHECK(read(root / "c.mo") == "c");
  // a newcomer in another case is still a newcomer: the restored file goes beside it, neither is overwritten
  const std::string again = bin.put("c.mo")["id"];
  std::ofstream(root / "C.mo") << "new";
  CHECK(bin.restore(again)["path"] == "c (restored).mo");
  CHECK(read(root / "C.mo") == "new");
  CHECK(read(root / "c (restored).mo") == "c");
  fs::remove_all(root);
}

#ifndef _WIN32
TEST_CASE("a Delete that fails leaves the file and no entry, and says why by the file's name (#415)",
          "[server][trash]") {
  const auto dir = fs::temp_directory_path() / "articula_trash_fails";
  fs::remove_all(dir);
  fs::create_directories(dir / "P");
  std::ofstream(dir / "a.csv") << "1,2\n";
  std::ofstream(dir / "P" / "b.csv") << "3,4\n";
  articula::trash::Folder bin(dir, dir / ".trash", "Articula");
  const auto said = [&](const std::string& rel) -> std::string {
    try {
      bin.put(rel);
    } catch (const articula::Said& e) {
      CHECK(e.id == "articula.msg.not-trashed");
      return e.what();
    }
    return "it went";
  };
  const auto entries = [&] {
    return fs::exists(dir / ".trash") ? std::distance(fs::directory_iterator(dir / ".trash"), fs::directory_iterator())
                                      : 0;
  };

  // the move itself fails: the entry's folder, made just before, goes with it. An administrator moves it regardless
  if (::geteuid() != 0) {
    fs::permissions(dir / "P", fs::perms::owner_write, fs::perm_options::remove);
    CHECK(said("P/b.csv") == "P/b.csv couldn't go to the trash: permission is denied");
    fs::permissions(dir / "P", fs::perms::owner_write, fs::perm_options::add);
    CHECK(fs::exists(dir / "P" / "b.csv"));
    CHECK(entries() == 0);
  }

  // trashed.json can't be written (no room left for a byte of it): the file is back, and the words name it, not that
  struct sigaction ignore{}, was{};
  ignore.sa_handler = SIG_IGN;
  REQUIRE(::sigaction(SIGXFSZ, &ignore, &was) == 0);
  rlimit full{}, before{};
  REQUIRE(::getrlimit(RLIMIT_FSIZE, &before) == 0);
  full = before;
  full.rlim_cur = 0;
  REQUIRE(::setrlimit(RLIMIT_FSIZE, &full) == 0);
  const std::string words = said("a.csv");
  ::setrlimit(RLIMIT_FSIZE, &before);
  ::sigaction(SIGXFSZ, &was, nullptr);
  CHECK(words == "a.csv couldn't go to the trash: " + std::generic_category().message(EFBIG));
  CHECK(fs::file_size(dir / "a.csv") == 4);
  CHECK(entries() == 0);
  CHECK(bin.list().empty());
  fs::remove_all(dir);
}
#endif

#ifndef _WIN32
namespace {

/** Everything under `dir`: each path with its file's text, a link with where it points. */
std::map<std::string, std::string> all_of(const fs::path& dir) {
  std::map<std::string, std::string> out;
  for (const auto& e : fs::recursive_directory_iterator(dir)) {
    const std::string at = e.path().lexically_relative(dir).generic_string();
    out[at] = e.is_symlink()     ? "-> " + fs::read_symlink(e.path()).string()
              : e.is_directory() ? "/"
                                 : read_text(e.path());
  }
  return out;
}

/** The time as trashed.json writes it. */
std::string iso_now() {
  const std::time_t secs = std::time(nullptr);
  std::tm tm{};
  gmtime_r(&secs, &tm);
  char text[32];
  std::strftime(text, sizeof text, "%Y-%m-%dT%H:%M:%S.000Z", &tm);
  return text;
}

/** A trash entry written by hand: `trashed.json` saying `path`, at `time` (long ago unless said), and `stored` (the
 *  same path) holding "kept". */
void entry_at(const fs::path& at, const std::string& path, const std::string& stored = "",
              const std::string& time = "2000-01-01T00:00:00.000Z") {
  const fs::path item = at / (stored.empty() ? path : stored);
  fs::create_directories(item.parent_path());
  std::ofstream(item) << "kept";
  json m{{"path", path}, {"kind", "file"}, {"time", time}, {"actor", "Julix"}};
  if (!stored.empty()) m["stored"] = stored;
  std::ofstream(at / "trashed.json") << m.dump();
}

/** A workspace and a folder outside it, both fresh. */
std::pair<fs::path, fs::path> two_folders(const std::string& name) {
  const auto dir = fs::temp_directory_path() / name;
  fs::remove_all(dir);
  fs::create_directories(dir / "work");
  fs::create_directories(dir / "outside");
  return {dir / "work", dir / "outside"};
}

/** Why a step was refused: its words, or "it went". */
template <class Step>
std::string refused(Step&& step) {
  try {
    step();
  } catch (const std::exception& e) {
    return e.what();
  }
  return "it went";
}

}  // namespace

TEST_CASE("the trash never goes through a link to its folder, or to a folder on the way", "[server][trash]") {
  // the trash itself is the link, then the folder above it
  for (const std::string linked : {".articula/trash", ".articula"}) {
    INFO(linked);
    const auto [work, outside] = two_folders("articula_trash_linked");
    const fs::path there = linked == ".articula" ? outside / "trash" : outside;
    entry_at(there / "old-1", "x.csv");
    fs::create_directories((work / linked).parent_path());
    fs::create_directory_symlink(outside, work / linked);
    std::ofstream(work / "a.csv") << "1,2\n";
    const auto before = all_of(outside);
    articula::trash::Folder bin(work, work / ".articula" / "trash", "Articula");

    CHECK(refused([&] { bin.put("a.csv"); }) == "a.csv couldn't go to the trash: " + linked + " is a link");
    CHECK(bin.list().empty());
    CHECK(bin.clear(std::chrono::milliseconds(0)) == 0);  // runs by itself, as a folder opens
    CHECK(refused([&] { bin.restore("old-1"); }) == "it isn't in the trash any more");
    CHECK(refused([&] { bin.purge("old-1"); }) == "it isn't in the trash any more");
    bin.purge();
    CHECK(read_text(work / "a.csv") == "1,2\n");
    CHECK_FALSE(fs::exists(work / "x.csv"));
    CHECK(all_of(outside) == before);
  }
}

TEST_CASE("an entry that is a link is not listed, restored, cleared or purged", "[server][trash]") {
  const auto [work, outside] = two_folders("articula_trash_linked_entry");
  const fs::path trash = work / ".articula" / "trash";
  fs::create_directories(trash);
  entry_at(outside / "one", "x.csv");
  fs::create_directory_symlink(outside / "one", trash / "linked");
  // and an entry of its own whose stored path goes through a link
  fs::create_directories(outside / "two");
  std::ofstream(outside / "two" / "y.csv") << "outside";
  entry_at(trash / "through", "y.csv", "z/y.csv");
  fs::remove_all(trash / "through" / "z");
  fs::create_directory_symlink(outside / "two", trash / "through" / "z");
  const auto before = all_of(outside);
  articula::trash::Folder bin(work, trash, "Articula");

  for (const auto& t : bin.list()) CHECK(t["id"] != "linked");
  CHECK(refused([&] { bin.restore("linked"); }) == "it isn't in the trash any more");
  CHECK(refused([&] { bin.restore("through"); }) != "it went");
  CHECK(refused([&] { bin.purge("linked"); }) == "it isn't in the trash any more");
  bin.clear(std::chrono::milliseconds(0));
  bin.purge();
  CHECK(fs::is_symlink(trash / "linked"));
  CHECK_FALSE(fs::exists(work / "x.csv"));
  CHECK_FALSE(fs::exists(work / "y.csv"));
  CHECK(all_of(outside) == before);
}

TEST_CASE("Delete and Restore stay out of .git, in any spelling and through a link", "[server][trash]") {
  const auto [work, outside] = two_folders("articula_trash_git");
  const fs::path trash = work / ".articula" / "trash";
  fs::create_directories(work / ".git");
  std::ofstream(work / ".git" / "config") << "theirs";
  fs::create_directory_symlink(work / ".git", work / "aside");
  fs::create_directory_symlink(outside, work / "out");
  articula::trash::Folder bin(work, trash, "Articula");
  for (const std::string path : {".git", ".git/config", ".GIT/config", ".git./config", "git~1/config",
                                 ".g\xe2\x80\x8cit/config", "a/../.git/config", "a\\.git\\config", "aside/config"}) {
    INFO(path);
    CHECK(refused([&] { bin.put(path); }) == path + " is in Git's own folder (.git)");
  }
  CHECK(read_text(work / ".git" / "config") == "theirs");
  CHECK(bin.list().empty());
  int n = 0;
  for (const std::string path :
       {".git/config", ".GIT/config", ".Git/hooks/pre-commit", ".git./config", ".git /config", "git~1/config",
        ".git::$INDEX_ALLOCATION/config", ".g\xe2\x80\x8cit/config", "\xef\xbb\xbf.git/config", "a/../.git/config",
        "a\\.git\\config", "sub/.git/config", "aside/new", "out/x.csv"}) {
    INFO(path);
    const std::string id = "e" + std::to_string(n++);
    entry_at(trash / id, path, "kept.txt");
    const auto before = all_of(work);
    CHECK(refused([&] { bin.restore(id); }) != "it went");
    CHECK(all_of(work) == before);
  }
  CHECK(fs::is_empty(outside));
  // names that only start like it are the user's own
  for (const std::string path : {".gitignore", ".github/ci.yml", "git/config", "a.git/b"}) {
    INFO(path);
    const std::string id = "f" + std::to_string(n++);
    entry_at(trash / id, path, "kept.txt");
    CHECK(refused([&] { bin.restore(id); }) == "it went");
    CHECK(read_text(work / path) == "kept");
  }
}

TEST_CASE("a file in the apps' own folders goes to the trash and comes back", "[server][trash]") {
  const auto [work, outside] = two_folders("articula_trash_own");
  articula::trash::Folder bin(work, work / ".articula" / "trash", "Articula");
  for (const std::string path : {".articula/notes", ".paperboat/views/plot.toml"}) {
    INFO(path);
    fs::create_directories((work / path).parent_path());
    std::ofstream(work / path) << "mine";
    const std::string id = bin.put(path)["id"];
    CHECK_FALSE(fs::exists(work / path));
    CHECK(bin.restore(id)["path"] == path);
    CHECK(read_text(work / path) == "mine");
  }
  CHECK(bin.list().empty());
}

TEST_CASE("removing a trash entry never follows a link inside it", "[server][trash]") {
  const auto [work, outside] = two_folders("articula_trash_inside");
  const fs::path trash = work / ".articula" / "trash";
  std::ofstream(outside / "keep.csv") << "outside";
  const auto before = all_of(outside);
  articula::trash::Folder bin(work, trash, "Articula");
  for (const std::string id : {"one", "two", "three"}) {
    entry_at(trash / id, "d/x.csv");
    fs::create_directory_symlink(outside, trash / id / "d" / "folder");
    fs::create_symlink(outside / "keep.csv", trash / id / "d" / "file");
  }
  bin.purge("one");
  CHECK(bin.clear(std::chrono::milliseconds(0)) == 2);
  CHECK_FALSE(fs::exists(trash / "two"));
  CHECK(all_of(outside) == before);
}

TEST_CASE("a trashed link named like the entry's own trashed.json is never written through", "[server][trash]") {
  const auto [work, outside] = two_folders("articula_trash_named");
  const fs::path trash = work / ".articula" / "trash";
  std::ofstream(outside / "keep.json") << "outside";
  fs::create_symlink(outside / "keep.json", work / "Trashed.json");  // macOS's disk reads it as trashed.json
  const auto before = all_of(outside);
  articula::trash::Folder bin(work, trash, "Articula");
  const json gone = bin.put("Trashed.json");
  const std::string id = gone["id"];
  CHECK(json::parse(read_text(trash / id / "trashed.json"))["stored"] == "_/Trashed.json");
  CHECK(all_of(outside) == before);
}

TEST_CASE("a hub uses .paperboat/trash and .paperboat/hub.toml, with no .malachite fallback", "[server][trash]") {
  const Store store;
  mo::Omc omc;
  fs::create_directories(store.hub / ".paperboat");
  std::ofstream(store.hub / ".paperboat" / "hub.toml") << "name = \"tank-lab\"\nkeep = \"90d\"\n";
  fs::create_directories(store.hub / ".malachite");
  std::ofstream(store.hub / ".malachite" / "hub.toml") << "name = \"legacy\"\nkeep = \"1y\"\n";
  std::ofstream(store.hub / "Tank.mo") << "model Tank\nend Tank;\n";
  // opening the hub sweeps what its own trash kept longer than `keep`, and only that: an entry of the year 2000 in
  // each folder, and a young one in `.paperboat/`; the old folder is never swept, and stays as it was
  entry_at(store.hub / ".malachite" / "trash" / "old-1", "Old.mo");
  entry_at(store.hub / ".paperboat" / "trash" / "old-2", "Old.mo");
  entry_at(store.hub / ".paperboat" / "trash" / "young-1", "Young.mo", "", iso_now());
  const auto theirs = [&] { return all_of(store.hub / ".malachite"); };
  const auto before = theirs();

  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  CHECK_FALSE(fs::exists(store.hub / ".paperboat" / "trash" / "old-2"));
  CHECK(fs::exists(store.hub / ".paperboat" / "trash" / "young-1" / "Young.mo"));
  CHECK(theirs() == before);

  const json gone = op(omc, {{"op", "delete_class"}, {"file", (store.hub / "Tank.mo").string()}, {"name", "Tank"}});
  REQUIRE(gone["ok"] == true);
  const std::string id = gone["result"]["id"];
  CHECK(fs::exists(store.hub / ".paperboat" / "trash" / id / "Tank.mo"));
  CHECK(theirs() == before);

  const json listed = op(omc, {{"op", "trash_list"}})["result"];
  REQUIRE(listed["list"].size() == 2);
  std::set<std::string> ids;
  for (const json& e : listed["list"]) ids.insert(e["id"].get<std::string>());
  CHECK(ids == std::set<std::string>{id, "young-1"});
  CHECK(listed["keep"] == 90LL * 86400000LL);

  REQUIRE(op(omc, {{"op", "trash_restore"}, {"entry", id}})["ok"] == true);
  CHECK(fs::exists(store.hub / "Tank.mo"));
  CHECK_FALSE(fs::exists(store.hub / ".paperboat" / "trash" / id));
  CHECK(theirs() == before);
  op(omc, {{"op", "close_workspace"}});
}

// 21 December 2026 (owner): no compatibility for `.malachite/`. What an earlier Malachite left there is never read,
// written, listed or cleared by this build, and so never lost.
TEST_CASE("a folder with only .malachite/ keeps it as it was: read by nothing, changed by nothing", "[server][trash]") {
  const Store store;
  mo::Omc omc;
  const auto leave = [](const fs::path& root) {
    fs::create_directories(root / ".malachite" / "views");
    std::ofstream(root / ".malachite" / "hub.toml") << "id = \"h_legacy\"\nname = \"legacy\"\nkeep = \"1y\"\n";
    std::ofstream(root / ".malachite" / "views" / "plot.toml") << "kind = \"plot\"\n";
    entry_at(root / ".malachite" / "trash" / "old-1", "Old.mo");  // a year 2000 entry: a sweep would take it
    std::ofstream(root / "Tank.mo") << "model Tank\nend Tank;\n";
  };
  const auto theirs = [](const fs::path& root) { return all_of(root / ".malachite"); };
  const auto trash_and_back = [&](const fs::path& root) {
    const json gone = op(omc, {{"op", "delete_class"}, {"file", (root / "Tank.mo").string()}, {"name", "Tank"}});
    REQUIRE(gone["ok"] == true);
    const std::string id = gone["result"]["id"];
    REQUIRE(op(omc, {{"op", "trash_restore"}, {"entry", id}})["ok"] == true);
    CHECK(fs::exists(root / "Tank.mo"));
    return id;
  };

  // not a hub to paperboat: a folder like any other, its own `.articula/trash/` and 30 days
  const fs::path folder = store.base / "plain";
  leave(folder);
  const auto folder_before = theirs(folder);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", folder.string()}})["result"]["kind"] == "folder");
  CHECK(op(omc, {{"op", "trash_list"}})["result"]["list"].empty());
  CHECK(op(omc, {{"op", "trash_list"}})["result"]["keep"] == 30LL * 86400000LL);
  trash_and_back(folder);
  CHECK(fs::exists(folder / ".articula"));
  CHECK_FALSE(fs::exists(folder / ".paperboat"));
  CHECK(theirs(folder) == folder_before);

  // still listed as a hub (a paperboat from before the rename): its own `.paperboat/trash/`, `keep` as when there is
  // no hub.toml in it, which is for ever; the old folder is never the trash, so what is in it is not swept
  leave(store.hub);
  const auto hub_before = theirs(store.hub);
  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  CHECK(op(omc, {{"op", "trash_list"}})["result"]["list"].empty());
  CHECK(op(omc, {{"op", "trash_list"}})["result"]["keep"].is_null());
  const std::string id = trash_and_back(store.hub);
  CHECK_FALSE(fs::exists(store.hub / ".paperboat" / "trash" / id));
  CHECK_FALSE(fs::exists(store.hub / ".paperboat" / "hub.toml"));
  CHECK_FALSE(fs::exists(store.hub / ".articula"));
  CHECK(theirs(store.hub) == hub_before);
  op(omc, {{"op", "close_workspace"}});
}
#endif
