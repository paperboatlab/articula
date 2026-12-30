// The runs a server keeps (kept.hpp): the newest 20 of a model, on disk, read back as they were, until the folder closes.
#include "results_files.hpp"

#include <algorithm>
#include <functional>
#include <set>

#include "../src/kept.hpp"

#ifndef _WIN32
#include <unistd.h>
#endif

namespace {

// Paperboat's home for a test, and what Articula keeps there.
struct Home {
  fs::path at;
  std::optional<SetEnv> set;
  explicit Home(const std::string& name) : at(fs::temp_directory_path() / name) {
    fs::remove_all(at);
    fs::create_directories(at);
    set.emplace("PAPERBOAT_HOME", at.string());
  }
  ~Home() { fs::remove_all(at); }
  fs::path runs() const { return at / "cache" / "articula" / "runs"; }
  // the runs' results files, and their bytes together
  std::pair<std::size_t, std::uintmax_t> files() const {
    std::pair<std::size_t, std::uintmax_t> out{0, 0};
    std::error_code ec;
    for (fs::recursive_directory_iterator it(at / "cache" / "pbr" / "spool", ec), end; !ec && it != end;
         it.increment(ec)) {
      if (it->is_regular_file()) out.second += it->file_size();
      out.first += it->path().filename() == "manifest.toml";
    }
    return out;
  }
};

json a_run(double k, std::size_t rows = 3) {
  json t = json::array(), w = json::array();
  for (std::size_t i = 0; i < rows; ++i)
    t.push_back(0.1 * static_cast<double>(i)), w.push_back(k / (1.0 + static_cast<double>(i)));
  return {{"t", t}, {"series", {{"w", w}}}, {"names", {"w"}}, {"rebuilt", true}, {"over", json::object()}};
}

std::vector<int> numbers(const mo::Kept& kept, const std::string& model) {
  std::vector<int> out;
  const json listed = kept.list(model, {});
  for (const json& row : listed["runs"]) out.push_back(row["run"]);
  return out;
}

std::string refused(const std::function<void()>& run) {
  try {
    run();
  } catch (const mo::Said& e) {
    return e.id;
  }
  return "";
}

}  // namespace

TEST_CASE("a run is read back as it ended, whole or some of its curves", "[kept]") {
  const Home home("articula_kept_read");
  mo::Kept kept;
  by_library(kept);
  std::vector<std::string> told;
  kept.changed = [&](const std::string& model) { told.push_back(model); };
  // values a binary file could spoil, a curve twice, one that never changes, a value omc doesn't tell
  const json run{{"t", {0.0, 0.1, 1e300}},
                 {"series",
                  {{"w", {0.1, -0.0, 1.0 / 3.0}},
                   {"load.w", {0.1, -0.0, 1.0 / 3.0}},
                   {"J", {0.3, 0.3, 0.3}},
                   {"u", {nullptr, 2.0, nullptr}},
                   {"none", {nullptr, nullptr, nullptr}}}},
                 {"names", {"w", "load.w", "J", "u", "none"}},
                 {"rebuilt", true},
                 {"parameters", {{"J", {{"value", 0.3}, {"unit", "kg.m2"}}}}},
                 {"units", {{"load.w", "rad/s"}}},
                 {"over", {{"J", 0.3}}},
                 {"version", "7"},
                 {"messages", {{{"level", "warning"}, {"text", "two\nlines"}}}},
                 {"failure", {{"kind", "assert"}, {"time", 1.5}, {"text", "too fast"}, {"log", "…"}}}};
  const mo::Person ada{"a1", "Ada", 2}, bo{"b1", "Bo", 3};
  const json row = kept.add(kept.began(), {.model = "Drive", .who = ada, .stop = 2, .at = 1000, .ms = 20}, run);
  CHECK(row == json{{"run", 1},
                    {"at", 1000},
                    {"ms", 20},
                    {"start", 0.0},
                    {"stop", 2.0},
                    {"rows", 3},
                    {"over", {{"J", 0.3}}},
                    {"values", {{"J", 0.3}}},
                    {"version", "7"},
                    {"failure", {{"kind", "assert"}, {"time", 1.5}}},
                    {"who", {{"name", "Ada"}, {"color", 2}}},
                    {"mine", true},
                    {"writing", true}});
  kept.written();
  CHECK(told == std::vector<std::string>{"Drive", "Drive"});  // the run, and then its file
  CHECK(kept.list("Drive", bo)["runs"][0]["mine"] == false);
  CHECK(kept.list("Drive", bo)["next"] == 2);
  CHECK(kept.list("Drive", bo)["model"] == "Drive");
  CHECK(kept.list("Other", bo) == json{{"file", "Other"}, {"runs", json::array()}, {"next", 1}});
  CHECK(kept.lists(bo) == json::array({kept.list("Drive", bo)}));

  json whole = kept.result("Drive", 1, bo);
  CHECK(whole["kept"] == kept.list("Drive", bo)["runs"][0]);
  whole.erase("kept");
  json head = run;
  head["t"] = run["t"], head["series"] = json::object();  // no 3D view draws from it
  CHECK(whole == head);
  const json curves = kept.result("Drive", 1, bo, run["names"]);
  CHECK(curves["t"].dump() == run["t"].dump());  // to the last digit and the sign of 0
  CHECK(curves["series"].dump() == run["series"].dump());
  const json some = kept.result("Drive", 1, ada, {"load.w", "J", "gone"});
  CHECK(some == json{{"t", run["t"]}, {"series", {{"load.w", run["series"]["w"]}, {"J", run["series"]["J"]}}}});
  CHECK(kept.result("Drive", 1, ada, json::array(), 0, true) == json{{"t", run["t"]},
                                                                     {"series", json::object()},
                                                                     {"names", run["names"]},
                                                                     {"parameters", run["parameters"]},
                                                                     {"units", run["units"]}});
  CHECK(refused([&] { kept.result("Drive", 2, ada); }) == "articula.msg.run-gone");
  CHECK(refused([&] { kept.result("Other", 1, ada); }) == "articula.msg.run-gone");
  CHECK(home.files().first == 1);

  // one that stopped before its first row is there too
  const json none{{"t", json::array()}, {"series", json::object()}, {"names", json::array()}, {"rebuilt", true}};
  CHECK(kept.add(kept.began(), {.model = "Drive"}, none)["rows"] == 0);
  CHECK(kept.result("Drive", 2, {})["names"].empty());
}

TEST_CASE("the built model again, with nothing changed but a value omc didn't take, adds no run", "[kept]") {
  const Home home("articula_kept_again");
  mo::Kept kept;
  by_library(kept);
  const auto add = [&](const char* setup, double k, bool unchanged) -> int {
    json run = a_run(1);
    run["over"] = {{"k", k}};
    return kept.add(kept.began(), {.model = "Drive", .setup = setup, .unchanged = unchanged}, run)["run"];
  };
  CHECK(add("stop 1", 2, true) == 1);  // the first: like none
  CHECK(add("stop 1", 2, true) == 1);
  CHECK(add("stop 1", 3, true) == 2);  // another value was taken with it
  CHECK(add("stop 2", 3, true) == 3);
  CHECK(add("stop 2", 3, false) == 4);  // asked for as it was: a run of its own
  CHECK(numbers(kept, "Drive").size() == 4);
  kept.written();
  CHECK(home.files().first == 4);
}

TEST_CASE("of a run's values, those that a person set for it alone are said apart from the setup's", "[kept]") {
  const Home home("articula_kept_hand");
  mo::Kept kept;
  by_library(kept);
  json run = a_run(1);
  run["over"] = {{"J", 3.0}, {"d", 0.2}};
  run["parameters"] = {
      {"J", {{"value", 3}}}, {"d", {{"value", 0.2}}}, {"R", {{"value", 1}}}, {"gear.n", {{"value", 5}}}};
  run["unused"] = {{{"name", "x"}, {"value", 1}, {"why", "the model has no parameter of this name"}}};
  // by hand: `d`; `R` and a part's, which are what the model has anyway and so in no `over`; `x`, which it went without
  const json row = kept.add(kept.began(), {.model = "Drive", .hand = {"d", "R", "gear.n", "x"}}, run);
  CHECK(row["hand"] == json::array({"d", "R", "gear.n"}));
  CHECK(kept.list("Drive", {})["runs"][0]["hand"] == json::array({"d", "R", "gear.n"}));
  // the next run is given them, so the row says what they were
  CHECK(row["values"] == json{{"J", 3}, {"d", 0.2}, {"R", 1}, {"gear.n", 5}});
  CHECK_FALSE(kept.add(kept.began(), {.model = "Drive"}, run).contains("hand"));
}

TEST_CASE("a run's row says the values that the model's own parameters had in it", "[kept]") {
  const Home home("articula_kept_values");
  mo::Kept kept;
  by_library(kept);
  json run = a_run(1);
  // a part's parameters and an array's elements are not the model's own
  run["parameters"] = {{"J", {{"value", 2}, {"unit", "kg.m2"}}},
                       {"on", {{"value", true}}},
                       {"load.J", {{"value", 1}}},
                       {"p[1]", {{"value", 3}}}};
  CHECK(kept.add(kept.began(), {.model = "Drive"}, run)["values"] == json{{"J", 2}, {"on", true}});
}

TEST_CASE("the newest 20 runs of each model are kept, and a number is given once", "[kept]") {
  const Home home("articula_kept_newest");
  mo::Kept kept;
  by_library(kept);
  for (int i = 1; i <= 23; ++i) kept.add(kept.began(), {.model = "Drive"}, a_run(i));
  kept.add(kept.began(), {.model = "Tank"}, a_run(1));
  const auto left = numbers(kept, "Drive");
  CHECK(left.size() == 20);
  CHECK(left.front() == 4);
  CHECK(left.back() == 23);
  CHECK(numbers(kept, "Tank") == std::vector<int>{1});
  CHECK(kept.result("Drive", 23, {}, {"w"})["series"]["w"][0] == 23.0);
  CHECK(refused([&] { kept.result("Drive", 3, {}); }) == "articula.msg.run-gone");
  kept.written();
  CHECK(home.files().first == 21);
}

TEST_CASE("a small picture of a curve has its turns and its ends", "[kept]") {
  const Home home("articula_kept_picture");
  mo::Kept kept;
  by_library(kept);
  json t = json::array(), w = json::array();
  for (int i = 0; i < 10000; ++i) t.push_back(i), w.push_back(i == 7777 ? json(9) : i == 12 ? json() : json(i % 2));
  kept.add(kept.began(), {.model = "Drive"},
           {{"t", t}, {"series", {{"w", w}, {"k", json(std::vector<int>(10000, 5))}}}, {"names", {"w", "k"}}});
  const json some = kept.result("Drive", 1, {}, {"w", "k"}, 50);
  CHECK(some["t"].size() >= 100);
  CHECK(some["t"].size() <= 102);
  CHECK(some["t"].front() == 0.0);
  CHECK(some["t"].back() == 9999.0);
  CHECK(some["series"]["w"].size() == some["t"].size());
  CHECK(some["series"]["k"] == json(std::vector<int>(some["t"].size(), 5)));
  const auto top = std::ranges::find(some["series"]["w"], json(9.0));
  REQUIRE(top != some["series"]["w"].end());
  CHECK(some["t"][static_cast<std::size_t>(top - some["series"]["w"].begin())] == 7777.0);
  CHECK(kept.result("Drive", 1, {}, {"w"}, 5000)["t"].size() == 10000);  // no more than there are: every row
  CHECK(kept.result("Drive", 1, {}, {"w"}, -1)["t"].size() == 10000);
}

TEST_CASE("a deleted run can be brought back until it makes room for a new one", "[kept]") {
  const Home home("articula_kept_deleted");
  mo::Kept kept;
  by_library(kept);
  int told = 0;
  for (int i = 1; i <= 20; ++i) kept.add(kept.began(), {.model = "Drive", .setup = "s"}, a_run(i));
  kept.written();
  kept.changed = [&](const std::string&) { ++told; };
  kept.remove("Drive", {2, 20, 99});
  CHECK(told == 1);
  CHECK(numbers(kept, "Drive").size() == 18);
  CHECK(kept.list("Drive", {})["next"] == 21);
  CHECK(refused([&] { kept.result("Drive", 20, {}); }) == "articula.msg.run-gone");
  kept.remove("Drive", {20, 1}, true);
  CHECK(told == 2);
  CHECK(kept.result("Drive", 20, {}, {"w"})["series"]["w"][0] == 20.0);
  // a deleted one doesn't count among the twenty: a new one takes no other's place, and it can still come back
  kept.add(kept.began(), {.model = "Drive"}, a_run(21));
  CHECK(numbers(kept, "Drive").front() == 1);
  CHECK(numbers(kept, "Drive").size() == 20);
  kept.remove("Drive", {2}, true);
  CHECK(numbers(kept, "Drive").size() == 21);
  told = 0;
  kept.remove("Tank", {1});
  CHECK(told == 1);  // nothing went, and the list is as it was
  // the same again is a run of its own when the one before was deleted
  kept.remove("Drive", {21});
  json again = a_run(21);
  CHECK(kept.add(kept.began(), {.model = "Drive", .unchanged = true}, again)["run"] == 22);
}

TEST_CASE("a deleted run waits a minute for its Undo, then goes first; Undo of one that went says so", "[kept]") {
  const Home home("articula_kept_undo");
  const std::uintmax_t limit = bytes_of(a_run(1, 1000)) * 5 / 2;  // two runs, not three
  const auto two = [](mo::Kept& kept) {
    for (int i = 1; i <= 2; ++i) kept.add(kept.began(), {.model = "Drive"}, a_run(i, 1000)), kept.written();
  };
  {
    mo::Kept kept(limit);
    by_library(kept);
    two(kept);
    kept.remove("Drive", {2});
    kept.add(kept.began(), {.model = "Drive"}, a_run(3, 1000));  // the older one goes, not the one just deleted
    kept.remove("Drive", {2}, true);
    CHECK(numbers(kept, "Drive") == std::vector<int>{2, 3});
  }
  mo::Kept kept(limit, std::chrono::milliseconds(0));
  by_library(kept);
  two(kept);
  kept.remove("Drive", {2});
  kept.add(kept.began(), {.model = "Drive"}, a_run(3, 1000));
  CHECK(refused([&] { kept.remove("Drive", {2}, true); }) == "articula.msg.run-gone");
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 3});
}

TEST_CASE("no run goes for a file that all of them together don't make room for", "[kept]") {
  const Home home("articula_kept_no_room");
  std::uintmax_t room = 1 << 30;
  mo::Kept kept(mo::Kept::kBytes, std::chrono::minutes(1), [&](const fs::path&) { return std::optional(room); });
  by_library(kept);
  for (int i = 1; i <= 2; ++i) kept.add(kept.began(), {.model = "Tank"}, a_run(i, 1000)), kept.written();
  room = 0;
  kept.write = [](const std::string&, const mo::RunFile&, const mo::Values&,
                  const std::function<bool()>&) -> std::optional<fs::path> { throw std::runtime_error("disk full"); };
  CHECK(kept.add(kept.began(), {.model = "Drive"}, a_run(3, 10000))["run"] == 1);
  kept.written();
  CHECK(numbers(kept, "Tank") == std::vector<int>{1, 2});
  CHECK(kept.list("Drive", {})["runs"][0]["unwritten"] == "disk full");
}

TEST_CASE("a deleted run's file goes with the next run that is kept or deleted, once its minute is over", "[kept]") {
  const Home home("articula_kept_swept");
  mo::Kept kept(mo::Kept::kBytes, std::chrono::milliseconds(0));
  by_library(kept);
  for (int i = 1; i <= 3; ++i) kept.add(kept.began(), {.model = "Drive"}, a_run(i));
  kept.written();
  kept.remove("Drive", {1});
  CHECK(home.files().first == 3);  // its Undo is there
  kept.remove("Drive", {2});
  CHECK(home.files().first == 2);
  kept.add(kept.began(), {.model = "Drive"}, a_run(4));
  kept.written();
  CHECK(home.files().first == 2);  // 3 and 4
  CHECK(refused([&] { kept.remove("Drive", {2}, true); }) == "articula.msg.run-gone");
}

TEST_CASE("a run that was stopped or failed stands for no other", "[kept]") {
  const Home home("articula_kept_stopped");
  mo::Kept kept;
  by_library(kept);
  json stopped = a_run(1);
  stopped["failure"] = {{"kind", "stopped"}, {"time", 0.1}, {"text", "stopped"}};
  const auto again = [&](const json& run) {
    return kept.add(kept.began(), {.model = "Drive", .setup = "s", .unchanged = true}, run)["run"].get<int>();
  };
  CHECK(again(stopped) == 1);
  CHECK(again(a_run(1)) == 2);
  CHECK(again(a_run(1)) == 2);
  CHECK(again(stopped) == 3);
}

TEST_CASE("large runs make room for a new one, the oldest first, and the new one always stays", "[kept]") {
  const Home home("articula_kept_large");
  constexpr std::size_t rows = 1000;
  const std::uintmax_t limit = bytes_of(a_run(1, rows)) * 7 / 2;  // three runs, not four
  mo::Kept kept(limit);
  by_library(kept);
  std::vector<std::string> told;
  for (int i = 1; i <= 2; ++i) kept.add(kept.began(), {.model = "Tank"}, a_run(i, rows)), kept.written();
  kept.add(kept.began(), {.model = "Drive"}, a_run(3, rows));
  kept.written();
  CHECK(numbers(kept, "Tank") == std::vector<int>{1, 2});
  kept.changed = [&](const std::string& model) { told.push_back(model); };
  kept.add(kept.began(), {.model = "Drive"}, a_run(4, rows));
  kept.written();
  CHECK(numbers(kept, "Tank") == std::vector<int>{2});
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2});
  CHECK(std::set(told.begin(), told.end()) == std::set<std::string>{"Drive", "Tank"});  // the other model's list too
  CHECK(home.files().second <= limit);
  kept.add(kept.began(), {.model = "Drive"}, a_run(5, 10 * rows));
  kept.written();
  CHECK(numbers(kept, "Drive") == std::vector<int>{3});
  CHECK(numbers(kept, "Tank").empty());
  CHECK(home.files().first == 1);
}

TEST_CASE("the runs go as the folder closes, and one of the folder before is not kept in the next", "[kept]") {
  const Home home("articula_kept_folder");
  mo::Kept kept;
  by_library(kept);
  const mo::Kept::Began before = kept.began();
  kept.add(before, {.model = "Drive"}, a_run(1));
  kept.written();
  CHECK(home.files().first == 1);
  kept.clear();
  CHECK(home.files().first == 0);
  CHECK(fs::is_empty(home.runs()));
  CHECK(kept.lists({}).empty());
  CHECK(refused([&] { kept.result("Drive", 1, {}); }) == "articula.msg.run-gone");
  CHECK(kept.add(before, {.model = "Drive"}, a_run(2)).is_null());
  CHECK(kept.add(kept.began(), {.model = "Drive"}, a_run(3))["run"] == 1);
}

TEST_CASE("two files' models of one name each have their own runs, which follow their file", "[kept]") {
  const Home home("articula_kept_files");
  mo::Kept kept;
  by_library(kept);
  std::vector<std::string> told;
  kept.changed = [&](const std::string& of) { told.push_back(of); };
  const std::string one = "/lab/one/Tank.mo", two = "/lab/two/Tank.mo", three = "/lab/three/Vessel.mo";
  kept.add(kept.began(), {.model = "Tank", .file = one}, a_run(1));
  CHECK(kept.add(kept.began(), {.model = "Tank", .file = two}, a_run(2))["run"] == 1);
  CHECK(kept.result(one, 1, {}, {"w"})["series"]["w"][0] == 1.0);
  CHECK(kept.result(two, 1, {}, {"w"})["series"]["w"][0] == 2.0);
  CHECK(numbers(kept, "Tank").empty());

  // renamed or moved, twice while a run of it goes: that one comes after the others, in the file where it is by then
  const mo::Kept::Began before = kept.began();
  kept.moved(one, "/lab/three/Tank.mo", "Tank");
  kept.written();
  told.clear();
  kept.moved("/lab/three/Tank.mo", three, "Vessel");
  CHECK(told == std::vector<std::string>{three});
  CHECK(numbers(kept, one).empty());
  CHECK(kept.add(before, {.model = "Tank", .file = one}, a_run(3))["run"] == 2);
  CHECK(numbers(kept, three) == std::vector{1, 2});
  CHECK(kept.list(three, {})["model"] == "Vessel");
  // a new file in its place has none
  CHECK(kept.add(kept.began(), {.model = "Tank", .file = one}, a_run(4))["run"] == 1);
  // and what one had that was there before goes
  kept.moved(two, one, "Tank");
  CHECK(kept.result(one, 1, {}, {"w"})["series"]["w"][0] == 2.0);
  kept.written();
  CHECK(home.files().first == 3);

  // a large one makes room by the file too
  mo::Kept small(bytes_of(a_run(1, 1000)) * 7 / 2);
  by_library(small);
  for (int i = 1; i <= 3; ++i)
    small.add(small.began(), {.model = "Tank", .file = one}, a_run(i, 1000)), small.written();
  small.add(small.began(), {.model = "Tank", .file = two}, a_run(4, 1000));
  small.written();
  CHECK(numbers(small, one) == std::vector{2, 3});
  CHECK(numbers(small, two) == std::vector{1});
}

// Somebody empties Paperboat's cache while Articula is open: the runs' curves go with it (the next run was refused
// until Articula was started again).
TEST_CASE("a run is kept again after the runs' folder was deleted", "[kept]") {
  const Home home("articula_kept_emptied");
  mo::Kept kept(mo::Kept::kBytes, std::chrono::milliseconds(0));  // a run that went is swept at once
  by_library(kept);
  kept.add(kept.began(), {.model = "Drive", .at = 1}, a_run(1));
  kept.add(kept.began(), {.model = "Tank", .at = 1}, a_run(2));
  kept.written();
  fs::remove_all(home.at / "cache");
  CHECK(numbers(kept, "Drive").empty());  // nothing is listed that can't be opened
  CHECK(refused([&] { kept.result("Drive", 1, {}); }) == "articula.msg.run-gone");
  // the same setup again: the run before it, whose curves are gone, can't stand for it
  CHECK(kept.add(kept.began(), {.model = "Drive", .at = 2, .unchanged = true}, a_run(3))["run"] == 2);
  CHECK(numbers(kept, "Drive") == std::vector<int>{2});
  CHECK(numbers(kept, "Tank").empty());
  // nor does an Undo bring one back
  CHECK(refused([&] { kept.remove("Tank", {1}, true); }) == "articula.msg.run-gone");
  CHECK(numbers(kept, "Tank").empty());
  CHECK(kept.result("Drive", 2, {}, {"w"})["series"]["w"][0] == 3.0);
  CHECK(home.files().first == 1);
#ifndef _WIN32
  for (const auto& own : fs::directory_iterator(home.runs())) {  // made for the user alone, as the first time
    CHECK((own.status().permissions() & fs::perms::others_all) == fs::perms::none);
    CHECK((own.status().permissions() & fs::perms::group_all) == fs::perms::none);
  }
#endif
}

#ifndef _WIN32
TEST_CASE("what a killed server left goes with the next run, a running one's stays", "[kept]") {
  const Home home("articula_kept_left");
  char name[256] = {};
  REQUIRE(::gethostname(name, sizeof name - 1) == 0);
  const std::string computer = std::string(name) + "-";
  const pid_t ended = ::fork();
  if (ended == 0) ::_exit(0);
  ::waitpid(ended, nullptr, 0);
  const auto folder = [&](const std::string& of) { return home.runs() / of / "0"; };
  for (const std::string& of : {computer + std::to_string(ended), computer + std::to_string(::getppid()),
                                std::string("another-") + std::to_string(ended), computer + "notes"}) {
    fs::create_directories(folder(of));
    std::ofstream(folder(of) / "1.run") << "{}";
  }
  mo::Kept kept;
  by_library(kept);
  kept.add(kept.began(), {.model = "Drive"}, a_run(1));
  CHECK_FALSE(fs::exists(folder(computer + std::to_string(ended))));
  CHECK(fs::exists(folder(computer + std::to_string(::getppid()))));
  CHECK(fs::exists(folder("another-" + std::to_string(ended))));  // another computer's, on a home both have
  CHECK(fs::exists(folder(computer + "notes")));
  const auto own = home.runs() / (computer + std::to_string(::getpid()));
  CHECK((fs::status(own).permissions() & fs::perms::others_all) == fs::perms::none);
  CHECK((fs::status(own).permissions() & fs::perms::group_all) == fs::perms::none);
}
#endif

TEST_CASE("a long run is kept whole, capped at 10,001 rows for the page, and streamed as CSV", "[kept]") {
  const Home home("articula_kept_long");
  const fs::path csv_file = home.at / "raw.csv";
  constexpr std::size_t kRows = 25000;
  {
    std::ofstream out(csv_file, std::ios::binary | std::ios::trunc);
    out << "time,w,k\n";
    for (std::size_t i = 0; i < kRows; ++i) {
      out << i << ',';
      if (i == 2) out << "nan";
      else out << (static_cast<double>(i) * 0.5);
      out << ",7\n";
    }
  }
  mo::Kept kept;
  by_library(kept);
  std::ifstream in(csv_file, std::ios::binary);
  std::string header;
  std::getline(in, header);
  const mo::Values values = mo::read_values(in, 3, home.at / "raw.values");
  REQUIRE(values.rows == kRows);
  const json row = kept.add(kept.began(), {.model = "Conveyor"}, {{"names", {"w", "k"}}}, &values);
  CHECK(row["rows"] == kRows);

  CHECK(kept.result("Conveyor", 1, {})["kept"]["rows"] == kRows);
  const json capped = kept.result("Conveyor", 1, {}, {"w", "k"});
  CHECK(capped["rows"] == kRows);
  CHECK(capped["t"].size() == 10001);  // evenly spaced
  CHECK(capped["t"].front() == 0.0);
  CHECK(capped["t"][1] == 2.0);
  CHECK(capped["t"][5000] == 12499.0);
  CHECK(capped["t"].back() == static_cast<double>(kRows - 1));
  CHECK(capped["series"]["w"].size() == 10001);
  CHECK(capped["series"]["w"][1].is_null());  // a number the file lacks
  CHECK(capped["series"]["k"].size() == 10001);
  CHECK(capped["series"]["k"].front() == 7.0);

  const mo::Kept::Table all = kept.table("Conveyor", 1, [](const std::string&) { return true; });
  CHECK(all.names == std::vector<std::string>{"time", "w", "k"});
  CHECK(all.rows == kRows);
  std::ostringstream dumped;
  CHECK(mo::write_csv(dumped, all.names, all.next) == kRows);
  const std::string text = dumped.str();
  CHECK(static_cast<std::size_t>(std::ranges::count(text, '\n')) == kRows + 1);
  CHECK(text.starts_with("time,w,k\n0,0,7\n"));
  CHECK(text.find("\n2,,7\n") != std::string::npos);
  CHECK(text.ends_with(std::to_string(kRows - 1) + "," + std::to_string((kRows - 1) / 2) + ".5,7\n"));

  const mo::Kept::Table one = kept.table("Conveyor", 1, [](const std::string& name) { return name == "k"; });
  CHECK(one.names == std::vector<std::string>{"time", "k"});
  std::ostringstream alone;
  CHECK(mo::write_csv(alone, one.names, one.next) == kRows);
  CHECK(alone.str().starts_with("time,k\n0,7\n1,7\n"));
}

// Headed as the kit's Export CSV heads its columns, so that another app reads the units (articula#341).
TEST_CASE("a results CSV says each column's unit, as name (unit), and the time as t (s)", "[kept]") {
  const Home home("articula_kept_units");
  const fs::path root = home.at / "folder";
  fs::create_directories(root);
  mo::Omc omc;  // never started
  const ServerKeeps keeps;
  auto& kept = mo::server_state().kept;
  kept.add(kept.began(), {.model = "M"},
           {{"t", {0.0, 1.0}},
            {"series", {{"x", {1.0, 2.0}}, {"R.T[1,1]", {290.0, nullptr}}, {"u", {0.0, 0.0}}}},
            {"names", {"x", "R.T[1,1]", "u"}},
            {"units", {{"x", "m"}, {"R.T[1,1]", "K"}}}});
  mo::transfer_export(omc, {{"kind", "results"}, {"model", "M"}, {"run", 1}, {"out", "run.csv"}}, root, false);
  CHECK(read_text(root / "run.csv") == "t (s),x (m),\"R.T[1,1] (K)\",u\n0,1,290,0\n1,2,,0\n");
}

TEST_CASE("a CSV that is stopped ends between two blocks of its rows", "[kept]") {
  std::stop_source stop;
  std::size_t blocks = 0;
  const mo::Blocks four = [&](std::vector<std::vector<double>>& block) -> std::size_t {
    if (blocks == 4) return 0;
    block[0] = {1, 2, 3};
    if (++blocks == 2) stop.request_stop();
    return 3;
  };
  std::ostringstream dumped;
  CHECK(mo::write_csv(dumped, {"w"}, four, stop.get_token()) == 6);
  CHECK(blocks == 2);
  CHECK(dumped.str() == "w\n1\n2\n3\n1\n2\n3\n");
}

TEST_CASE("a page gets 10,001 rows of a longer run, also of one just past it", "[kept]") {
  CHECK(mo::page_rows(0).empty());
  CHECK(mo::page_rows(10001).empty());  // none named: all of them
  for (const std::size_t rows : {std::size_t{10002}, std::size_t{20002}, std::size_t{200002}, std::size_t{1000001}}) {
    CAPTURE(rows);
    const auto some = mo::page_rows(rows);
    CHECK(some.size() == 10001);
    CHECK(some.front() == 0);
    CHECK(some.back() == rows - 1);
    CHECK(std::ranges::adjacent_find(some, std::greater_equal{}) == some.end());  // each one once, in order
  }
}

TEST_CASE("read_values rejects malformed cells and handles CRLF line endings", "[kept]") {
  const Home home("articula_kept_malformed");
  std::istringstream csv("0,123abc,2.5\r\n1,,inf\r\n2,-3.5,nan\r\n3,4.25x,5\r\n");
  const mo::Values values = mo::read_values(csv, 3, home.at / "malformed.values");
  REQUIRE(values.rows == 4);
  const auto t = values.column(0);
  const auto a = values.column(1);
  const auto b = values.column(2);
  CHECK(t == std::vector<double>{0.0, 1.0, 2.0, 3.0});
  CHECK(std::isnan(a[0]));  // "123abc"
  CHECK(std::isnan(a[1]));  // empty
  CHECK(a[2] == -3.5);
  CHECK(std::isnan(a[3]));  // "4.25x"
  CHECK(b[0] == 2.5);       // trailing \r stripped
  CHECK(std::isnan(b[1]));  // "inf"
  CHECK(std::isnan(b[2]));  // "nan"
  CHECK(b[3] == 5.0);
}
