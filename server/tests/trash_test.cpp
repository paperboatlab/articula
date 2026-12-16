// The trash every Paperboat app shares: Delete, restore, and what it never does.
#include "support.hpp"

#include "articula/said.hpp"
#include "articula/trash.hpp"

#ifndef _WIN32
#include <sys/resource.h>
#include <unistd.h>

#include <csignal>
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
