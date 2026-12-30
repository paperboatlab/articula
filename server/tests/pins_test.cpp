// The pinned runs (pins.hpp): each a results file in the folder, there again as the folder opens another day, never
// written over, and never through a link; and those of the form before, a .toml beside the .pbr, made one file.
#include "results_files.hpp"

#include <paperboat/pbr/convert.hpp>

#include <iostream>

#include "../src/shape_files.hpp"
#include "../src/state.hpp"

#include <atomic>
#include <future>
#include <thread>
#ifdef __linux__
#include <sched.h>
#include <sys/mount.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
#include "articula/write.hpp"

#ifndef _WIN32
#include <unistd.h>

namespace {

mo::Values values_in(const json& run) {
  const auto t = run.find("t");
  return {t == run.end() ? 0 : t->size(), [&run](std::size_t col, std::size_t from, std::size_t count, double* to) {
            const json& v = col ? run.at("series").at(run.at("names")[col - 1].get<std::string>()) : run.at("t");
            for (std::size_t i = 0; i < count; ++i)
              to[i] = v[from + i].is_number() ? v[from + i].get<double>() : std::nan("");
          }};
}

namespace pbr = paperboat::pbr;

// Paperboat's home for a test, and a folder to open.
struct Lab {
  fs::path at = fs::temp_directory_path() / ("articula-pins-" + std::to_string(::getpid()));
  fs::path folder = at / "Furuta Lab", dir = folder / ".articula" / "runs";
  std::optional<SetEnv> home;
  Lab() {
    fs::remove_all(at);
    fs::create_directories(folder);
    home.emplace("PAPERBOAT_HOME", (at / "home").string());
  }
  ~Lab() { fs::remove_all(at); }
  mo::Pins pins() const { return {folder, dir}; }
  // the files under a folder, from there
  std::set<std::string> files(const fs::path& in) const {
    std::set<std::string> out;
    if (fs::exists(in))
      for (const auto& e : fs::recursive_directory_iterator(in))
        if (!e.is_directory()) out.insert(e.path().lexically_relative(in).generic_string());
    return out;
  }
};

json a_run(double k, std::size_t rows = 3) {
  json t = json::array(), w = json::array();
  for (std::size_t i = 0; i < rows; ++i)
    t.push_back(0.1 * static_cast<double>(i)), w.push_back(k / (1.0 + static_cast<double>(i)));
  return {{"t", t}, {"series", {{"time", t}, {"w", w}}}, {"names", {"time", "w"}}, {"over", {{"k", k}}}};
}

// A run as a page reads one that names every variable it has.
json read_all(mo::Kept& kept, const std::string& of, int run, const mo::Person& person = {}) {
  json out = kept.result(of, run, person);
  out["series"] = kept.result(of, run, person, out["names"])["series"];
  return out;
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

constexpr std::int64_t kNoon = 1798203600123;  // 2026-12-25 13:00:00.123 UTC

// A pin of `run` as a kept run's results file is pinned.
mo::Pins::Pin put(const mo::Pins& pins, const json& about, const json& run, const mo::Values& values,
                  const fs::path& scratch) {
  return pins.put(about, results_of({.head = run, .model = about.at("model").get<std::string>()}, values), scratch);
}

// What a results file says of the run it pins: the part that Articula put in it.
json run_part(const fs::path& file) {
  return json::parse(pbr::Container::open(file).read("extensions/articula/run.json"));
}

struct Text : pbr::Stream {
  std::string all;
  std::size_t at = 0;
  explicit Text(std::string t) : all(std::move(t)) {}
  std::size_t read(char* out, std::size_t n) override {
    const std::size_t count = std::min(n, all.size() - at);
    all.copy(out, count, at), at += count;
    return count;
  }
};

// A pinned run as it was written before it was one file: the .pbr that `paperboat pbr convert` makes of its CSV, and what
// Articula knew of it in a .toml beside it.
fs::path old_pin(const fs::path& dir, const std::string& stem, const std::string& csv, const std::string& toml) {
  fs::create_directories(dir);
  const fs::path file = dir / (stem + ".pbr");
  pbr::import_csv([&] { return std::make_unique<Text>(csv); }, file, {.title = "Drive, Run 1", .app = "paperboat"});
  std::ofstream(dir / (stem + ".toml")) << toml;
  return file;
}

const char* const kOldCsv = "t (s),load.w (rad/s),\"R.T[1,2]\"\n0,0.5,\n0.25,-0,3\n";
const char* const kOldToml =
    "model = \"Drive\"\nrun = 1\nat = 2026-12-25T13:00:00.123Z\nrows = 2\nstop = 0.25\n"
    "names = [\"load.w\", \"R.T[1,2]\"]\n[over]\nJ = 0.3\n[parameters.J]\nvalue = 0.3\nunit = \"kg.m2\"\n";

}  // namespace

TEST_CASE("a pinned run stays with the folder, and is there as it was when that opens again", "[kept][pins]") {
  const Lab lab;
  // values that words could spoil, names with a comma, brackets and quotes, a unit with brackets, a value omc doesn't tell
  const json t{0.0, 0.1, 1e300};
  json run{
      {"t", t},
      {"series",
       {{"time", t},
        {"load.w", {0.1, -0.0, 1.0 / 3.0}},
        {"R.T[1,2]", {nullptr, 2.0, nullptr}},
        {"'a \"(b)'.x", {1.0, 1.0, 1.0}},
        {"none", {nullptr, nullptr, nullptr}}}},
      {"names", {"time", "load.w", "R.T[1,2]", "'a \"(b)'.x", "none"}},
      {"units", {{"load.w", "rad/s"}, {"R.T[1,2]", "kg.m2/(s.rad)"}}},
      {"parameters", {{"J", {{"value", 0.3}, {"unit", "kg.m2"}}}, {"n", {{"value", 2}}}, {"on", {{"value", true}}}}},
      {"over", {{"J", 0.3}, {"load.on", false}}},
      {"version", "7"},
      {"messages", {{{"level", "warning"}, {"text", "two\nlines"}}}},
      {"failure", {{"kind", "assert"}, {"time", 1.5}, {"text", "too \"fast\""}, {"log", "…"}}}};
  const mo::Person ada{"a1", "Ada", 2};
  json row;
  {
    mo::Kept kept;
    by_library(kept);
    CHECK(refused([&] { kept.pin("Drive", 1, true); }) == "articula.msg.run-gone");
    kept.open(lab.pins(), lab.folder);
    std::vector<std::string> told;
    kept.add(kept.began(), {.model = "Drive", .who = ada, .start = 1, .stop = 2, .at = kNoon, .ms = 20, .hand = {"J"}},
             run);
    kept.written();
    kept.changed = [&](const std::string& model) { told.push_back(model); };
    kept.pin("Drive", 1, true);
    kept.pin("Drive", 1, true);  // it is already
    CHECK(told == std::vector<std::string>{"Drive"});
    row = kept.list("Drive", ada)["runs"][0];
    CHECK(row["pinned"] == true);
    CHECK(row["hand"] == json::array({"J"}));
    CHECK(row["values"] == json{{"J", 0.3}, {"n", 2}, {"on", true}});
    CHECK(lab.files(lab.folder) == std::set<std::string>{".articula/runs/Drive/run-1-2026-12-25-130000.pbr"});
    // a results file as any app reads one: its title, signals, parameters and what was said
    const auto file = pbr::Results::open(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr");
    CHECK(file.manifest().string_or("title") == "Drive, Run 1");
    REQUIRE(file.signal("load.w"));
    CHECK(file.signal("load.w")->string_or("unit") == "rad/s");
    CHECK(file.parameters().size() == 3);
    REQUIRE_FALSE(file.log().empty());
    CHECK(file.log().front().text == "two\nlines");
  }
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  // whose it was is a name alone; the person's id stays here. Its copy among the kept runs is made as it is read
  row["mine"] = false, row.erase("results");
  CHECK(kept.list("Drive", ada) == json{{"file", "Drive"}, {"model", "Drive"}, {"runs", {row}}, {"next", 2}});
  CHECK(run_part(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr").dump().find("a1") == std::string::npos);
  json whole = read_all(kept, "Drive", 1, ada);
  whole.erase("kept");
  CHECK(whole.dump() == run.dump());  // to the last digit and the sign of 0
  CHECK(kept.result("Drive", 1, ada, {"load.w"})["series"] == json{{"load.w", run["series"]["load.w"]}});
  // a CSV of it has its units above the columns (articula#341)
  CHECK(kept.table("Drive", 1, [](const std::string&) { return true; }).units ==
        std::vector<std::string>{"s", "rad/s", "kg.m2/(s.rad)", "", ""});
  CHECK(kept.add(kept.began(), {.model = "Drive"}, a_run(1))["run"] == 2);
  kept.written();

  // somebody empties Paperboat's cache: the pinned run is read from the folder again, the other one is not listed
  fs::remove_all(lab.at / "home" / "cache");
  CHECK(read_all(kept, "Drive", 1, ada)["series"] == run["series"]);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});

  // unpinned, the folder has nothing of it, and it is here until that closes, also when it is read only then
  kept.pin("Drive", 1, false);
  CHECK(lab.files(lab.folder).empty());
  CHECK_FALSE(kept.list("Drive", ada)["runs"][0].contains("pinned"));
  CHECK(read_all(kept, "Drive", 1, ada)["series"] == run["series"]);
  kept.open(lab.pins(), lab.folder);
  CHECK(kept.lists(ada).empty());
}

TEST_CASE("pinned runs never make room, and don't count among the newest 20", "[kept][pins]") {
  const Lab lab;
  constexpr std::size_t rows = 1000;  // 16 kB a run, or 24 with a curve more
  mo::Kept kept(100000);
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1, rows));
  kept.pin("Drive", 1, true);
  for (int i = 2; i <= 23; ++i) kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
  auto left = numbers(kept, "Drive");
  CHECK(left.size() == 21);
  CHECK(left[0] == 1);
  CHECK(left[1] == 4);
  // where runs are large its file here goes too, and the folder's is read when it is asked for
  for (int i = 0; i < 8; ++i) kept.add(kept.began(), {.model = "Tank", .at = kNoon}, a_run(i, rows));
  CHECK(numbers(kept, "Drive").front() == 1);
  const json back = read_all(kept, "Drive", 1);
  CHECK(back["series"]["w"][0] == 1.0);
  CHECK(back["over"] == json{{"k", 1.0}});
  // read once: here again from its file here
  fs::remove(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr");
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"].size() == rows);
}

TEST_CASE("a pin never takes the name or the number of another", "[kept][pins]") {
  const Lab lab;
  for (int day = 0; day < 3; ++day) {
    mo::Kept kept;
    by_library(kept);
    kept.open(lab.pins(), lab.folder);
    const int own = kept.add(kept.began(), {.model = "Drive", .at = kNoon + day}, a_run(day + 1))["run"];
    CHECK(own == day + 1);  // after those pinned
    kept.pin("Drive", own, true);
  }
  CHECK(lab.files(lab.dir).size() == 3);
  // as two computers can: the same number and the same second
  const json about{{"model", "Drive"}, {"run", 2}, {"at", kNoon + 1}, {"rows", 3}};
  const json run = a_run(9);
  const auto pin = put(lab.pins(), about, run, values_in(run), lab.at / "scratch.csv");
  CHECK(pin.file.filename() == "run-2-2026-12-25-130000-2.pbr");
  CHECK_FALSE(fs::exists(lab.at / "scratch.csv"));
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2, 3, 4});
  CHECK(kept.result("Drive", 2, {}, {"w"})["series"]["w"][0] == 2.0);
  CHECK(kept.result("Drive", 3, {}, {"w"})["series"]["w"][0] == 9.0);
  CHECK(kept.list("Drive", {})["next"] == 5);
}

TEST_CASE("a pinned run that is deleted leaves the folder, and Undo brings it back there", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);  // of another day
  kept.remove("Drive", {1});
  CHECK(numbers(kept, "Drive").empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1}, true);
  CHECK(kept.list("Drive", {})["runs"][0]["pinned"] == true);
  CHECK(lab.files(lab.dir).size() == 1);
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"][0] == 1.0);
  // one whose file is gone from the folder says so, and can be deleted all the same
  kept.open(lab.pins(), lab.folder);
  fs::remove(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr");
  CHECK(refused([&] { kept.result("Drive", 1, {}); }) == "articula.msg.pin-unread");
  CHECK(refused([&] { kept.pin("Drive", 1, false); }) == "articula.msg.pin-unread");
  CHECK(kept.remove("Drive", {1}) == std::vector<int>{1});  // nothing to bring back
  CHECK(numbers(kept, "Drive").empty());
  CHECK(lab.files(lab.folder).empty());
  CHECK(refused([&] { kept.remove("Drive", {1}, true); }) == "articula.msg.run-gone");
}

TEST_CASE("Delete takes a pinned run's file as it is, and Undo puts the same bytes back", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  const fs::path file = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
  pbr::patch_results(file, file, {.description = "as another app left it"}, {.app = "julix"});
  const std::string results = mo::read_whole(file);
  kept.open(lab.pins(), lab.folder);
  CHECK(kept.remove("Drive", {1}).empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1}, true);
  CHECK(mo::read_whole(file) == results);
  // what can't be copied isn't deleted
  fs::permissions(file, fs::perms::none);
  CHECK(refused([&] { kept.remove("Drive", {1}); }) == "articula.msg.cannot-write");
  fs::permissions(file, fs::perms::owner_all);
  CHECK(lab.files(lab.dir).size() == 1);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});
}

TEST_CASE("a run unpinned and pinned again is the file that it was", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run, nullptr,
           {.descriptions = {{"w", "speed"}}, .sources = {{"Drive.mo", "model Drive end Drive;\n"}}});
  kept.pin("Drive", 1, true);
  const fs::path file = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
  const std::string written = mo::read_whole(file);
  CHECK(pbr::Results::open(file).signal("w")->string_or("description") == "speed");
  kept.open(lab.pins(), lab.folder);  // of another day: nothing but the folder's file says what it holds
  kept.pin("Drive", 1, false);
  CHECK(lab.files(lab.folder).empty());
  kept.pin("Drive", 1, true);
  CHECK(mo::read_whole(file) == written);
}

TEST_CASE("looking at a pinned run costs no run that isn't pinned, and its copy makes room first", "[kept][pins]") {
  const Lab lab;
  constexpr std::size_t rows = 1000;
  std::uintmax_t room = 1 << 30;
  mo::Kept kept(mo::Kept::kBytes, std::chrono::minutes(1), [&](const fs::path&) { return std::optional(room); });
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1, rows));
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);  // of another day, and two of today
  for (int i = 2; i <= 3; ++i) kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i, rows)), kept.written();
  room = 0;  // a disk with nothing left: they are to take half of what they do
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"][0] == 1.0);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2, 3});

  // the newest pinned: its file here goes before an older run that nothing else has. The new one counts as its
  // estimate while it is written, and there is room for that and one more
  mo::Kept now(mo::run_file_estimate(rows, 2) + bytes_of(a_run(1, rows)) * 3 / 2);
  by_library(now);
  now.open(mo::Pins(lab.folder, lab.folder / "other"), lab.folder);
  for (int i = 1; i <= 2; ++i) now.add(now.began(), {.model = "Rig", .at = kNoon}, a_run(i, rows)), now.written();
  now.pin("Rig", 2, true);
  now.add(now.began(), {.model = "Rig", .at = kNoon}, a_run(3, rows));
  now.written();
  CHECK(numbers(now, "Rig") == std::vector<int>{1, 2, 3});
}

TEST_CASE("the page reads a pinned run of another day from among the app's kept runs", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["names"].push_back("$cse1"), run["series"]["$cse1"] = {1.0, 1.0, 1.0};  // omc's own: no file holds it
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  std::vector<std::string> told;
  kept.changed = [&](const std::string& of) { told.push_back(of); };
  CHECK_FALSE(kept.list("Drive", {})["runs"][0].contains("results"));  // its file's name is hidden from the service

  CHECK_FALSE(read_all(kept, "Drive", 1)["series"].contains("$cse1"));
  CHECK(told == std::vector<std::string>{"Drive"});
  const json results = kept.list("Drive", {})["runs"][0]["results"];
  CHECK(results["root"] == "spool:" + mo::run_spool());
  const fs::path file =
      lab.at / "home" / "cache" / "pbr" / "spool" / mo::run_spool() / results["path"].get<std::string>();
  const auto read = pbr::Results::open(file);
  REQUIRE(read.signals.size() == 1);
  CHECK(read.signal("w"));
  kept.clear();
  CHECK_FALSE(fs::exists(file));
}

TEST_CASE("a pinned run keeps what was said and what the 3D view draws", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["said"] = {{{"level", "info"}, {"text", "the arm is up"}}};
  run["shapes"] = {{{"ident", "arm"},
                    {"type", "box"},
                    {"r", {"w", 0.0, 1.5}},
                    {"color", {255.0, 0.0, 0.0}},
                    {"length", "w"},
                    {"extra", 0.0}}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  const json one = kept.result("Drive", 1, {});
  CHECK(one["said"] == run["said"]);
  CHECK(one["shapes"].dump() == run["shapes"].dump());
}

TEST_CASE("a failed run with a long log is pinned with the log's end", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  // more log than a .toml is read for
  std::string log;
  for (int i = 0; i < 9 << 20; ++i) log += "é";
  json failed = a_run(1);
  failed["failure"] = {{"kind", "assert"}, {"time", 0.1}, {"text", "too fast"}, {"log", log + "!"}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, failed);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  REQUIRE(numbers(kept, "Drive") == std::vector<int>{1});
  const std::string left = kept.result("Drive", 1, {})["failure"]["log"];
  CHECK(left.size() <= std::size_t{1} << 20);
  CHECK(left.size() > (std::size_t{1} << 20) - 3);
  CHECK(left.starts_with("é"));
  CHECK(left.ends_with("é!"));
}

TEST_CASE("a pinned run's names come back as they were", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  // a variable called t beside the time, a derivative, an element and a name that ends in brackets
  for (const char* name : {"t", "der(x)", "R[1,2]", "f(a)"})
    run["names"].push_back(name), run["series"][name] = {1.0, 2.0, 3.0};
  run["units"] = {{"R[1,2]", "kg.m2/s"}, {"f(a)", "rad"}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  const json back = read_all(kept, "Drive", 1);
  for (const char* key : {"names", "series", "units"}) CHECK(back[key].dump() == run[key].dump());
}

TEST_CASE("a pin that fails leaves nothing in the folder, and the run as it was", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  fs::create_directories(lab.dir / "Drive");
  fs::permissions(lab.dir / "Drive", fs::perms::owner_read | fs::perms::owner_exec);
  CHECK_THROWS_WITH(kept.pin("Drive", 1, true), Catch::Matchers::ContainsSubstring("can't be pinned"));
  fs::permissions(lab.dir / "Drive", fs::perms::owner_all);
  CHECK(lab.files(lab.folder).empty());
  const auto cache = lab.files(lab.at / "home");  // nor what was on its way
  CHECK(std::ranges::none_of(cache, [](const std::string& f) { return f.find(".pbr") != std::string::npos; }));
  CHECK_FALSE(kept.list("Drive", {})["runs"][0].contains("pinned"));
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"][0] == 1.0);
}

TEST_CASE("pinned runs are read and written through no link, and what is no run is left out", "[kept][pins]") {
  const Lab lab;
  const fs::path outside = lab.at / "outside";
  const json about{{"model", "Drive"}, {"run", 1}, {"at", kNoon}, {"rows", 3}};
  const auto put_one = [&] {
    const json run = a_run(1);
    put(lab.pins(), about, run, values_in(run), lab.at / "scratch.csv");
  };
  for (const fs::path& link : {lab.folder / ".articula", lab.dir, lab.dir / "Drive"}) {
    CAPTURE(link);
    fs::remove_all(lab.folder / ".articula");
    fs::remove_all(outside);
    put_one();
    fs::create_directories(link.parent_path());
    fs::rename(link, outside);  // what is there is a good pin, if one went through the link
    fs::create_directory_symlink(outside, link);
    const auto there = lab.files(outside);
    REQUIRE(there.size() == 1);
    CHECK(lab.pins().list().empty());
    CHECK(refused(put_one) == "articula.msg.not-pinned");
    const fs::path pbr = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
    CHECK(refused([&] { lab.pins().remove(pbr); }) == "articula.msg.cannot-write");
    CHECK(refused([&] { lab.pins().read(pbr, lab.at / "scratch"); }) == "articula.msg.pin-unread");
    CHECK(lab.files(outside) == there);
  }
  // nor a file that is a link, and what is no run
  fs::remove_all(lab.folder / ".articula");
  put_one();
  const fs::path own = lab.dir / "Drive", toml = own / "good.toml";
  const auto with = [&](const std::string& name, const std::string& says, bool pbr = true) {
    std::ofstream(own / (name + ".toml")) << says;
    if (pbr) std::ofstream(own / (name + ".pbr")) << "t (s)\n0\n";
  };
  const std::string good = "model = \"Drive\"\nrun = 7\nat = 2026-12-25T14:30:00.5+01:30\nrows = 1\n";
  with("bad-1", "model = ");
  with("bad-2", "model = \"\"\nrun = 1\nat = 5\nrows = 1\n");
  with("bad-3", "model = \"Drive\"\nrun = \"x\"\nat = 5\nrows = 1\n");
  with("bad-4", good + "over = 3\n");
  with("bad-5", good, false);
  with("bad-6", good + "ms = \"soon\"\n");
  with("good", good);
  fs::create_symlink(toml, own / "linked.toml");
  std::ofstream(own / "linked.pbr") << "t (s)\n0\n";
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 7});
  CHECK(kept.list("Drive", {})["runs"][1]["at"] == kNoon + 377);  // its zone read, to the millisecond
  CHECK(kept.lists({}).size() == 1);
}

TEST_CASE("a pinned run goes by its model's file, and follows it", "[kept][pins]") {
  const Lab lab;
  const auto file = [&](const char* name) { return (lab.folder / fs::path(name).make_preferred()).string(); };
  const std::string one = file("one/Tank.mo"), two = file("two/Tank.mo"), three = file("parts/Vessel.mo");
  for (const std::string& each : {one, two, three}) fs::create_directories(fs::path(each).parent_path());
  for (const std::string& each : {one, two}) std::ofstream(each) << "model Tank\nend Tank;\n";
  mo::Kept kept;
  by_library(kept);
  const auto again = [&] { kept.open(lab.pins(), lab.folder); };
  again();
  for (const std::string& each : {one, two}) {
    kept.add(kept.began(), {.model = "Tank", .file = each, .at = kNoon}, a_run(each == one ? 1 : 2));
    kept.pin(each, 1, true);
  }
  again();
  CHECK(kept.lists({}).size() == 2);
  CHECK(kept.result(one, 1, {}, {"w"})["series"]["w"][0] == 1.0);
  CHECK(kept.result(two, 1, {}, {"w"})["series"]["w"][0] == 2.0);

  // renamed and moved in Files: here at once, and in the folder for another day
  fs::rename(one, three);
  kept.moved(one, three, "Vessel");
  CHECK(numbers(kept, one).empty());
  kept.written();
  for (int day = 0; day < 2; ++day, again()) {
    CHECK(kept.list(three, {})["model"] == "Vessel");
    CHECK(kept.list(three, {})["runs"][0]["pinned"] == true);
    CHECK(kept.result(three, 1, {}, {"w"})["series"]["w"][0] == 1.0);
  }
  CHECK(lab.files(lab.dir).size() == 2);

  // to where a deleted file had one: the folder keeps both
  fs::rename(three, two);
  kept.moved(three, two, "Tank");
  kept.written();
  for (int day = 0; day < 2; ++day, again()) {
    CHECK(numbers(kept, two) == std::vector<int>{1, 2});
    CHECK(kept.lists({}).size() == 1);
  }

  // a file that isn't there now, or isn't of the folder: by the model's name
  fs::remove(two);
  again();
  CHECK(numbers(kept, "Tank") == std::vector<int>{1, 2});
  std::ofstream(lab.at / "Else.mo") << "model Else\nend Else;\n";
  for (const std::string& away : {std::string("../Else.mo"), (lab.at / "Else.mo").generic_string()}) {
    lab.pins().follow(lab.dir / "Tank" / "run-1-2026-12-25-130000.pbr", away, "Else", lab.at / "scratch");
    again();
    CHECK(numbers(kept, "Else") == std::vector<int>{1});
  }
}

TEST_CASE("a model's name is one folder's name, on every disk", "[kept][pins]") {
  CHECK(mo::folder_of("Furuta.Rig_2") == "Furuta.Rig_2");
  CHECK(mo::folder_of("Furuta.'a/../b'") == "Furuta.-27a-2F.-2E-2Fb-27");
  CHECK(mo::folder_of("..") == "-2E-2E");
  CHECK(mo::folder_of("../../x") == "-2E-2E-2F.-2E-2Fx");
  CHECK(mo::folder_of(".git") == "-2Egit");
  CHECK(mo::folder_of("Con") == "-43on");  // Windows keeps con, and con.x
  CHECK(mo::folder_of("Con.Rig") == "-43on.Rig");
  CHECK(mo::folder_of("Contact.Con") == "Contact.Con");
  CHECK(mo::folder_of("rig ") == "rig-20");
}

TEST_CASE("a folder made a hub keeps its pinned runs: they move as the hub opens, over nothing", "[kept][pins]") {
  Store store;
  const Lab lab;
  mo::Omc omc;
  const fs::path old = store.hub / ".articula" / "runs", now = store.hub / ".paperboat" / "articula" / "runs";
  const auto pinned = [&](const fs::path& dir, int run) {
    const json made = a_run(run);
    put(mo::Pins(store.hub, dir), {{"model", "Decay"}, {"run", run}, {"at", kNoon}, {"rows", 3}}, made, values_in(made),
        lab.at / "scratch");
  };
  pinned(old, 1), pinned(old, 2);  // while it was a folder
  pinned(now, 1);                  // and the hub has one of the first's name
  std::ofstream(old / "Decay" / "notes.txt") << "mine\n";
  const std::string one = "Decay/run-1-2026-12-25-130000", two = "Decay/run-2-2026-12-25-130000";
  const std::string results = mo::read_whole(old / (one + ".pbr"));
  {
    const SetEnv known("PAPERBOAT_BIN", (store.base / "paperboat").string());
    REQUIRE(json::parse(mo::handle(omc, json{{"op", "open_folder"}, {"path", store.hub.string()}}.dump()))["ok"] ==
            true);
  }
  CHECK(lab.files(now) == std::set<std::string>{one + ".pbr", one + "-2.pbr", two + ".pbr"});
  CHECK(mo::read_whole(now / (one + "-2.pbr")) == results);
  CHECK(lab.files(old) == std::set<std::string>{"Decay/notes.txt"});  // what is no run stays
  CHECK(mo::server_state().kept.list("Decay", {})["runs"].size() == 3);
}

TEST_CASE("a pinned run's meshes are named anew by the server that reads it", "[kept][pins][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  omc.call("getVersion()");  // started before the lab's Paperboat home stands in
  const Lab lab;
  fs::create_directories(lab.at / "Arm");
  std::ofstream(lab.at / "Arm" / "package.mo") << "package Arm end Arm;\n";
  std::ofstream(lab.at / "Arm" / "arm.stl") << "solid arm\nendsolid arm\n";
  std::ofstream(lab.at / "base.stl") << "solid base\nendsolid base\n";
  omc.call("loadFile(\"" + (lab.at / "Arm" / "package.mo").generic_string() + "\")");
  auto& named = mo::server_state().simulate.shape_files;  // the meshes that this server has given names to
  const ServerKeeps keeps;
  auto& kept = mo::server_state().kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["shapes"] = {{{"ident", "arm"}, {"type", "modelica://Arm/arm.stl"}, {"file", "0/arm.stl"}}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  // another day, when the server has named another mesh first
  kept.open(lab.pins(), lab.folder);
  named = {lab.at / "base.stl"};
  const json read = json::parse(mo::handle(omc, json{{"op", "run_result"}, {"file", "Drive"}, {"run", 1}}.dump()));
  REQUIRE(read["ok"] == true);
  CHECK(mo::shape_bytes(read["result"]["shapes"][0]["file"]) == "solid arm\nendsolid arm\n");
  named.clear();
  kept.clear();
}

TEST_CASE("a pinned run with meshes is read while omc is at another's work", "[kept][pins]") {
  const Lab lab;
  mo::Omc omc;
  const ServerKeeps keeps;
  auto& kept = mo::server_state().kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["shapes"] = {{{"ident", "arm"}, {"type", "modelica://Arm/arm.stl"}}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  std::promise<void> holds, done;
  std::jthread simulating([&] {
    const auto lock = omc.alone();
    holds.set_value();
    done.get_future().wait();
  });
  holds.get_future().wait();
  auto read = std::async(std::launch::async, [&] {
    return json::parse(mo::handle(omc, json{{"op", "run_result"}, {"file", "Drive"}, {"run", 1}}.dump()));
  });
  CHECK(read.wait_for(std::chrono::seconds(20)) == std::future_status::ready);
  done.set_value();
  const json r = read.get();
  REQUIRE(r["ok"] == true);
  CHECK_FALSE(r["result"]["shapes"][0].contains("file"));  // drawn as its box this once
  CHECK_FALSE(r["result"]["shapes"][0].contains("why"));
  kept.clear();
}

TEST_CASE("a mesh's path on this computer is not written into the folder: its shape comes back as a box",
          "[kept][pins]") {
  const Lab lab;
  mo::Omc omc;
  std::ofstream(lab.at / "arm.stl") << "solid arm\nendsolid arm\n";
  const ServerKeeps keeps;
  auto& kept = mo::server_state().kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["shapes"] = {
      {{"ident", "arm"}, {"type", "file://" + (lab.at / "arm.stl").generic_string()}, {"file", "0/arm.stl"}},
      {{"ident", "base"}, {"type", (lab.at / "base.dxf").generic_string()}, {"box", "it is a DXF"}}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  const std::string about = run_part(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr").dump();
  CHECK(about.find(lab.at.generic_string()) == std::string::npos);
  kept.open(lab.pins(), lab.folder);
  const json read = json::parse(mo::handle(omc, json{{"op", "run_result"}, {"file", "Drive"}, {"run", 1}}.dump()));
  REQUIRE(read["ok"] == true);
  const json& shapes = read["result"]["shapes"];
  CHECK(shapes[0]["type"] == "arm.stl");
  CHECK(shapes[1]["type"] == "base.dxf");
  for (const json& shape : shapes) {
    CHECK(shape.value("box", "") == "it was a file of the computer that pinned the run");
    CHECK_FALSE(shape.contains("file"));
    CHECK_FALSE(shape.contains("why"));
  }
  kept.clear();
}

TEST_CASE("an Undo that can't write keeps the runs, unpinned, with their numbers", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) {
    kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
    kept.pin("Drive", i, true);
  }
  kept.open(lab.pins(), lab.folder);                                   // of another day
  CHECK(kept.result("Drive", 2, {}, {"w"})["series"]["w"][0] == 2.0);  // one of them was looked at
  kept.remove("Drive", {1, 2});
  fs::permissions(lab.dir / "Drive", fs::perms::owner_read | fs::perms::owner_exec);
  CHECK(refused([&] { kept.remove("Drive", {1, 2}, true); }) == "articula.msg.not-pinned");
  fs::permissions(lab.dir / "Drive", fs::perms::owner_all);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2});
  const json listed = kept.list("Drive", {});
  for (const json& row : listed["runs"]) CHECK_FALSE(row.value("pinned", false));
  for (int i = 1; i <= 2; ++i) CHECK(kept.result("Drive", i, {}, {"w"})["series"]["w"][0] == static_cast<double>(i));
  CHECK(lab.files(lab.folder).empty());
  kept.pin("Drive", 1, true);  // and can be pinned again
  CHECK(lab.files(lab.dir).size() == 1);
}

TEST_CASE("what waited in the cache goes with it: no run is listed that can't be opened", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) {
    kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
    kept.pin("Drive", i, true);
  }
  kept.open(lab.pins(), lab.folder);  // of another day: no file here but what an Undo has
  kept.remove("Drive", {1});
  fs::permissions(lab.dir / "Drive", fs::perms::owner_read | fs::perms::owner_exec);
  CHECK(refused([&] { kept.remove("Drive", {1}, true); }) == "articula.msg.not-pinned");  // held in the cache
  fs::permissions(lab.dir / "Drive", fs::perms::owner_all);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2});
  kept.remove("Drive", {2});
  fs::remove_all(lab.at / "home" / "cache");  // somebody empties Paperboat's cache
  CHECK(numbers(kept, "Drive").empty());
  refused([&] { kept.remove("Drive", {2}, true); });  // nor does an Undo list what went
  CHECK(numbers(kept, "Drive").empty());
}

TEST_CASE("an Undo puts a pinned run back though its file's name can't be written into it", "[kept][pins]") {
  const Lab lab;
  std::ofstream(lab.folder / "Drive.mo") << "model Drive end Drive;\n";
  const std::string of = (lab.folder / "Drive.mo").string();
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, "file = \"Drive.mo\"\n" + std::string(kOldToml));
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder, false);  // of the form before, and left so
  CHECK(kept.result(of, 1, {}, {"load.w"})["series"]["load.w"][0] == 0.5);
  std::ofstream(fs::path(file).replace_extension(".toml")) << "not [ TOML any more\n";
  kept.remove(of, {1});
  kept.remove(of, {1}, true);
  REQUIRE(numbers(kept, of) == std::vector<int>{1});
  CHECK(kept.list(of, {})["runs"][0]["pinned"] == true);
}

TEST_CASE("a run pinned again stays pinned though its file's name can't be written into it", "[kept][pins]") {
  const Lab lab;
  std::ofstream(lab.folder / "Drive.mo") << "model Drive end Drive;\n";
  const std::string of = (lab.folder / "Drive.mo").string();
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, "file = \"Drive.mo\"\n" + std::string(kOldToml));
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder, false);
  CHECK(kept.result(of, 1, {}, {"load.w"})["series"]["load.w"][0] == 0.5);  // its numbers are here from now on
  std::ofstream(file) << "not a results file any more";
  kept.pin(of, 1, false);
  CHECK(lab.files(lab.dir).empty());
  kept.pin(of, 1, true);  // the old files go back, and writing the name into them fails
  CHECK(kept.list(of, {})["runs"][0]["pinned"] == true);
  CHECK(lab.files(lab.dir).size() == 2);  // the .pbr and its .toml, once
}

TEST_CASE("a pinned run whose results somebody removed is deleted with an Undo while its numbers are here",
          "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  fs::remove(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr");
  CHECK(kept.remove("Drive", {1}).empty());
  CHECK(numbers(kept, "Drive").empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1}, true);
  REQUIRE(numbers(kept, "Drive") == std::vector<int>{1});
  CHECK_FALSE(kept.list("Drive", {})["runs"][0].value("pinned", false));
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"][0] == 1.0);
}

#ifdef __linux__
TEST_CASE("a Delete that fails on the second file of a pinned run of the form before leaves it both", "[kept][pins]") {
  const Lab lab;
  const fs::path pbr = old_pin(lab.dir / "Drive", "run-1", kOldCsv, kOldToml);
  const std::string about = mo::read_whole(fs::path(pbr).replace_extension(".toml"));
  // a file that is a mount point can't be removed while its neighbour can: in a namespace of a child of our own
  const pid_t child = ::fork();
  if (child == 0) {
    const auto map = [](const char* file, const std::string& line) { std::ofstream(file) << line; };
    const std::string uid = std::to_string(::getuid()), gid = std::to_string(::getgid());
    if (::unshare(CLONE_NEWUSER | CLONE_NEWNS) != 0) ::_exit(77);
    map("/proc/self/setgroups", "deny");
    map("/proc/self/uid_map", uid + " " + uid + " 1");
    map("/proc/self/gid_map", gid + " " + gid + " 1");
    if (::mount(pbr.c_str(), pbr.c_str(), nullptr, MS_BIND, nullptr) != 0) ::_exit(77);
    try {
      lab.pins().remove(pbr);
    } catch (const std::exception&) {
      ::_exit(lab.files(lab.dir).size() == 2 && mo::read_whole(fs::path(pbr).replace_extension(".toml")) == about ? 0
                                                                                                                  : 1);
    }
    ::_exit(2);
  }
  int status = 0;
  REQUIRE(::waitpid(child, &status, 0) == child);
  if (WEXITSTATUS(status) == 77) SKIP("no user namespaces here");
  CHECK(WEXITSTATUS(status) == 0);
}
#endif

TEST_CASE("the copies of a deleted pin go after its Undo, or with the next run once its minute is over",
          "[kept][pins]") {
  const Lab lab;
  const auto copies = [&] {
    std::size_t n = 0;
    for (const std::string& file : lab.files(lab.at / "home")) n += file.find("del-") != std::string::npos;
    return n;
  };
  mo::Kept kept(mo::Kept::kBytes, std::chrono::milliseconds(0));
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  kept.remove("Drive", {1});
  CHECK(copies() == 1);
  kept.remove("Drive", {1}, true);
  CHECK(copies() == 0);
  kept.remove("Drive", {1});
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(2));
  CHECK(copies() == 0);
}

TEST_CASE("a signal that another app renamed is read by its new name", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["names"] = {"time", "t", "w"};
  run["series"]["t"] = {1.0, 2.0, 3.0};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  const fs::path file = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
  pbr::edit_results(file, file, {.ops = {pbr::SetSignal{.signal = "w", .name = "speed"}}}, {.app = "julix"});
  kept.open(lab.pins(), lab.folder);
  CHECK(kept.result("Drive", 1, {})["names"] == json{"time", "t", "speed"});
}

TEST_CASE("a .toml that a crash left behind the old place joins its results again", "[kept][pins]") {
  const Lab lab;
  const fs::path old = lab.folder / ".paperboat" / "articula" / "runs" / "Drive", there = lab.dir / "Drive";
  fs::create_directories(old), fs::create_directories(there);
  std::ofstream(old / "run-1.toml") << "about\n";
  std::ofstream(there / "run-1.pbr") << "results\n";
  lab.pins().take_in(lab.folder / ".paperboat" / "articula" / "runs");
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr", "Drive/run-1.toml"});
  CHECK_FALSE(fs::exists(old));
}

TEST_CASE("run_pin writes into the open folder's own place, and an example keeps none", "[kept][pins]") {
  Store store;
  const Lab lab;
  mo::Omc omc;
  const auto ask = [&](const json& in) { return json::parse(mo::handle(omc, in.dump())); };
  const ServerKeeps keeps;
  auto& kept = mo::server_state().kept;
  const auto pin = [&] {
    kept.add(kept.began(), {.model = "Decay", .at = kNoon}, a_run(1));
    return ask({{"op", "run_pin"}, {"file", "Decay"}, {"run", 1}, {"pinned", true}});
  };
  CHECK(pin()["msg"] == "articula.msg.no-folder-open");
  for (const auto& [root, dir] : {std::pair(lab.folder, ".articula/runs"), {store.hub, ".paperboat/articula/runs"}}) {
    {
      const SetEnv known("PAPERBOAT_BIN", (store.base / "paperboat").string());
      REQUIRE(ask({{"op", "open_folder"}, {"path", root.string()}})["ok"] == true);
    }
    CHECK(pin()["ok"] == true);
    CHECK(lab.files(root / dir).size() == 1);
    CHECK(ask({{"op", "runs"}})["result"][0]["runs"][0]["pinned"] == true);
    CHECK(ask({{"op", "run_pin"}, {"file", "Decay"}, {"run", 1}, {"pinned", false}})["ok"] == true);
    CHECK(lab.files(root / dir).empty());
  }
  {
    const SetEnv known("PAPERBOAT_BIN", (store.base / "paperboat").string());
    REQUIRE(ask({{"op", "open_folder"}, {"path", store.example.string()}})["ok"] == true);
  }
  CHECK(pin()["msg"] == "articula.msg.example-read-only");
  CHECK(lab.files(store.example).empty());
}

TEST_CASE("a pinned run is a results file that Paperboat reads", "[kept][pins][paperboat]") {
  const std::string real = real_paperboat();
  if (real.empty() || std::system(("'" + real + "' help pbr export > /dev/null 2>&1").c_str()) != 0)
    SKIP("no paperboat with pbr export");
  const Lab lab;
  json run = a_run(1.0 / 3.0);
  run["units"] = {{"w", "rad/s"}};
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  const fs::path file = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr", csv = lab.at / "out.csv";
  REQUIRE(std::system(
              ("'" + real + "' pbr export '" + file.string() + "' --as csv --out '" + csv.string() + "' > /dev/null")
                  .c_str()) == 0);
  CHECK(mo::read_whole(csv).starts_with("t (s),w (rad/s)\n0,0.333"));
}

TEST_CASE("pinned runs of the form before are made one file each as the folder opens, and read as they did",
          "[kept][pins]") {
  const Lab lab;
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, kOldToml);
  mo::Kept kept;
  by_library(kept);
  // every opening makes the page a copy of its own of the results file, under a name of its own
  const auto result = [&] {
    json out = read_all(kept, "Drive", 1);
    CHECK(out["kept"].erase("results") == 1);
    return out;
  };
  const auto list = [&] {
    json out = kept.list("Drive", {});
    for (json& run : out["runs"]) CHECK(run.erase("results") == 1);
    return out;
  };
  kept.open(lab.pins(), lab.folder, false);  // a folder that may not be written: as it was
  const json was = result(), listed = list();
  CHECK(was["names"] == json{"time", "load.w", "R.T[1,2]"});
  CHECK(was["units"] == json{{"load.w", "rad/s"}});
  CHECK(lab.files(lab.dir).size() == 2);
  for (int day = 0; day < 2; ++day) {
    kept.open(lab.pins(), lab.folder);
    kept.written();
    CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr"});
    CHECK(result() == was);
    CHECK(list() == listed);
  }
  // now with the parameters that the .toml alone had
  const auto results = pbr::Results::open(file);
  REQUIRE(results.parameters().size() == 1);
  CHECK(results.parameters()[0].name == "J");
  CHECK(run_part(file)["over"] == json{{"J", 0.3}});
}

TEST_CASE("a pinned run that another app wrote into keeps what that added as it is made one file", "[kept][pins]") {
  const Lab lab;
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, kOldToml);
  pbr::patch_results(file, file, {.title = "The good one", .description = "keep this"}, {.app = "julix"});
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder);
  kept.written();
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr"});
  const auto results = pbr::Results::open(file);
  CHECK(results.manifest().string_or("title") == "The good one");
  CHECK(results.manifest().string_or("description") == "keep this");
  CHECK(kept.result("Drive", 1, {}, {"load.w"})["series"]["load.w"][0] == 0.5);
}

TEST_CASE("a crash on the way to one file loses nothing, and the next opening finishes it", "[kept][pins]") {
  const Lab lab;
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, kOldToml);
  const std::string results = mo::read_whole(file), about = mo::read_whole(fs::path(file).replace_extension(".toml"));
  // stopped while the new one was on its way: the old pair is whole, and what was begun goes
  std::ofstream(lab.dir / "Drive" / ".run-1.pbr.123-4.new") << "half a file";
  mo::Kept kept;
  by_library(kept);
  kept.open(lab.pins(), lab.folder, false);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});
  kept.open(lab.pins(), lab.folder);
  kept.written();
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr"});
  // stopped between the new one's taking its place and the .toml's going: one run, which the new file says
  std::ofstream(fs::path(file).replace_extension(".toml")) << about;
  kept.open(lab.pins(), lab.folder);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});
  kept.written();
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr"});
  CHECK(kept.result("Drive", 1, {}, {"load.w"})["series"]["load.w"][0] == 0.5);
  // one that can't be made one file stays as it was
  std::ofstream(file, std::ios::binary | std::ios::trunc) << results.substr(0, results.size() / 2);
  std::ofstream(fs::path(file).replace_extension(".toml")) << about;
  kept.open(lab.pins(), lab.folder);
  kept.written();
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr", "Drive/run-1.toml"});
  CHECK(mo::read_whole(file) == results.substr(0, results.size() / 2));
}

namespace {

// Stops the first step that is about to put a file over `name`, at that point, until it is let go.
class Stopped {
 public:
  explicit Stopped(const std::string& name) {
    mo::about_to_replace = [state = state_, name](const fs::path& file) {
      if (file.filename() != name || state->times++) return;
      state->there.set_value();
      state->released.wait();
    };
  }
  ~Stopped() { go(); }
  void wait() { state_->there.get_future().wait(); }
  void go() {
    if (!std::exchange(state_->gone, true)) state_->on.set_value();
  }
  int times() const { return state_->times; }

 private:
  struct State {
    std::promise<void> there, on;
    std::shared_future<void> released = on.get_future().share();
    std::atomic<int> times = 0;
    bool gone = false;
  };
  std::shared_ptr<State> state_ = std::make_shared<State>();
};

struct Unhooked {
  ~Unhooked() { mo::about_to_replace = nullptr; }
};

}  // namespace

TEST_CASE("a pinned run is read while another is being made one file", "[kept][pins]") {
  const Lab lab;
  old_pin(lab.dir / "Drive", "run-1", kOldCsv, kOldToml);
  std::string next = kOldToml;
  next.replace(next.find("run = 1"), 7, "run = 2");
  old_pin(lab.dir / "Drive", "run-2", kOldCsv, next);
  const Unhooked after;
  mo::Kept kept;
  by_library(kept);
  std::future<double> read;
  Stopped first("run-1.pbr");
  kept.open(lab.pins(), lab.folder);  // the older one is made first
  first.wait();                       // written and read back, about to take the old one's place
  const auto w = [&](int run) {
    return kept.result("Drive", run, {}, {"load.w"})["series"]["load.w"][0].get<double>();
  };
  read = std::async(std::launch::async, [&] { return w(2) + w(1); });
  CHECK(read.wait_for(std::chrono::seconds(30)) == std::future_status::ready);
  first.go();
  CHECK(read.get() == 1.0);
  kept.written();
  CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr", "Drive/run-2.pbr"});
}

TEST_CASE("two servers on one hub take turns at a pinned run's file", "[kept][pins]") {
  const Lab lab;
  const fs::path file = old_pin(lab.dir / "Drive", "run-1", kOldCsv, "file = \"Drive.mo\"\n" + std::string(kOldToml));
  const mo::Pins one = lab.pins(), two = lab.pins();
  const Unhooked after;
  {
    std::future<bool> first, second;
    Stopped stopped("run-1.pbr");
    first = std::async(std::launch::async, [&] { return one.convert(file, lab.at / "one"); });
    stopped.wait();
    second = std::async(std::launch::async, [&] { return two.convert(file, lab.at / "two"); });
    // the second waits, for longer than a hold lasts that nobody keeps
    CHECK(second.wait_for(mo::FileHold::kLeft + std::chrono::seconds(2)) == std::future_status::timeout);
    stopped.go();
    CHECK(first.get());
    CHECK_FALSE(second.get());  // it looked again: nothing was left to do
    CHECK(stopped.times() == 1);
    CHECK(lab.files(lab.dir) == std::set<std::string>{"Drive/run-1.pbr"});
  }
  // a new name into it from both, one after the other; and a Delete that waits, so what it deletes doesn't come back
  const auto follow = [&](const mo::Pins& pins, const char* scratch) {
    return std::async(std::launch::async,
                      [&, scratch] { pins.follow(file, "parts/Drive.mo", "Drive", lab.at / scratch); });
  };
  {
    std::future<void> first, second;
    Stopped stopped("run-1.pbr");
    first = follow(one, "one");
    stopped.wait();
    second = follow(two, "two");
    CHECK(second.wait_for(std::chrono::milliseconds(300)) == std::future_status::timeout);
    stopped.go();
    first.get(), second.get();
    CHECK(stopped.times() == 1);
    const pbr::Value manifest = pbr::Container::open(file).manifest;
    CHECK(manifest.find("extensions")->find("articula")->string_or("file") == "parts/Drive.mo");
  }
  std::future<void> first, gone;
  Stopped stopped("run-1.pbr");
  first = std::async(std::launch::async, [&] { one.follow(file, "Drive.mo", "Drive", lab.at / "one"); });
  stopped.wait();
  gone = std::async(std::launch::async, [&] { two.remove(file); });
  CHECK(gone.wait_for(std::chrono::milliseconds(300)) == std::future_status::timeout);
  stopped.go();
  first.get(), gone.get();
  CHECK(lab.files(lab.dir).empty());
}

// The CSV of `rows` rows of `curves` curves after the time, made as it is read.
struct Wide : pbr::Stream {
  std::size_t rows, curves, next = 0, at = 0;
  std::string line = "t (s)";
  Wide(std::size_t r, std::size_t c) : rows(r), curves(c) {
    for (std::size_t i = 0; i < curves; ++i) line += ",plant.x" + std::to_string(i);
    line += '\n';
  }
  std::size_t read(char* out, std::size_t n) override {
    if (at == line.size()) {
      if (next == rows) return 0;
      const auto row = static_cast<double>(next++);
      line = pbr::format_double(row * 1e-6), at = 0;
      for (std::size_t i = 1; i <= curves; ++i)
        line += ',', line += pbr::format_double(std::sin(row * 1e-4 + static_cast<double>(i)));
      line += '\n';
    }
    const std::size_t count = std::min(n, line.size() - at);
    line.copy(out, count, at), at += count;
    return count;
  }
};

// Run alone: articula_tests "a long run is pinned, read back, followed and converted". A run whose CSV is over the 1 GiB
// that Paperboat's converter took (paperboat#1102), and what each step takes of this computer.
TEST_CASE("a long run is pinned, read back, followed and converted", "[.large]") {
  const Lab lab;
  constexpr std::size_t kRows = 1000000, kCurves = 100;
  json names = json::array();
  for (std::size_t i = 0; i < kCurves; ++i) names.push_back("plant.x" + std::to_string(i));
  const mo::Values values{kRows, [](std::size_t column, std::size_t from, std::size_t count, double* to) {
                            for (std::size_t i = 0; i < count; ++i) {
                              const auto row = static_cast<double>(from + i);
                              to[i] = column ? std::sin(row * 1e-4 + static_cast<double>(column)) : row * 1e-6;
                            }
                          }};
  // each step's time, and the most memory that the process held during it
  auto began = std::chrono::steady_clock::now();
  const auto step = [&](const std::string& what) {
    std::ifstream status("/proc/self/status");
    std::string peak;
    for (std::string line; std::getline(status, line);)
      if (line.starts_with("VmHWM:")) peak = line.substr(6);
    std::cerr << what << ": " << std::chrono::duration<double>(std::chrono::steady_clock::now() - began).count()
              << " s, peak " << peak << '\n';
    std::ofstream("/proc/self/clear_refs") << "5";  // the peak begins again
    began = std::chrono::steady_clock::now();
  };
  step("start");
  const auto pin = put(lab.pins(), {{"model", "Plant"}, {"run", 1}, {"at", kNoon}, {"rows", kRows}}, {{"names", names}},
                       values, lab.at / "scratch");
  step("pinned, " + std::to_string(fs::file_size(pin.file)) + " bytes");
  {
    const mo::Stored read = lab.pins().read(pin.file, lab.at / "read");
    step("read");
    REQUIRE(read.rows == kRows);
    CHECK(read.head["names"].size() == kCurves + 1);
  }
  lab.pins().follow(pin.file, "Plant.mo", "Plant", lab.at / "moved");
  step("followed to another file");
  // the largest pinned run of the form before: of a CSV under 1 GiB
  const fs::path old = lab.dir / "Old" / "run-1.pbr";
  fs::create_directories(old.parent_path());
  pbr::import_csv([&] { return std::make_unique<Wide>(500000, kCurves); }, old, {.title = "Old, Run 1"});
  std::ofstream(fs::path(old).replace_extension(".toml")) << "model = \"Old\"\nrun = 1\nat = 5\nrows = 500000\n";
  step("an old pin made, " + std::to_string(fs::file_size(old)) + " bytes");
  CHECK(lab.pins().convert(old, lab.at / "convert"));
  step("converted, " + std::to_string(fs::file_size(old)) + " bytes");
}
#endif
