// The pinned runs (pins.hpp): in the folder as a results file and what Articula knows of the run, there again as the
// folder opens another day, never written over, and never through a link.
#include "support.hpp"

#include "../src/shape_files.hpp"
#include "../src/state.hpp"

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

// Paperboat's home for a test, a folder to open, and a paperboat whose results files are the CSV itself.
struct Lab {
  fs::path at = fs::temp_directory_path() / ("articula-pins-" + std::to_string(::getpid()));
  fs::path folder = at / "Furuta Lab", dir = folder / ".articula" / "runs";
  std::optional<SetEnv> home, cli;
  Lab() {
    fs::remove_all(at);
    fs::create_directories(folder);
    says("cp \"$3\" \"$5\"; echo \"$7\" > '" + (at / "title").string() + "'", "cp \"$3\" \"$7\"");
    home.emplace("PAPERBOAT_HOME", (at / "home").string());
    cli.emplace("PAPERBOAT_BIN", (at / "paperboat").string());
  }
  ~Lab() { fs::remove_all(at); }
  // what `pbr convert <csv> --out <pbr> --title <words>` and `pbr export <pbr> --as csv --out <csv>` do; like the real
  // one it writes nowhere below .paperboat
  void says(const std::string& convert, const std::string& back) const {
    std::ofstream(at / "paperboat") << "#!/bin/sh\ncase \"$2 $5\" in \"convert \"*/.paperboat/*)\n"
                                    << "  echo '{\"error\": \"it is in .paperboat/\"}'; exit 1 ;;\nesac\n"
                                    << "case \"$2\" in\nconvert) " << convert << " ;;\nexport) " << back
                                    << " ;;\nesac && echo '{}'\n";
    fs::permissions(at / "paperboat", fs::perms::owner_all);
  }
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
    CHECK(refused([&] { kept.pin("Drive", 1, true); }) == "articula.msg.run-gone");
    kept.open(lab.pins(), lab.folder);
    std::vector<std::string> told;
    kept.add(kept.began(), {.model = "Drive", .who = ada, .start = 1, .stop = 2, .at = kNoon, .ms = 20, .hand = {"J"}},
             run);
    kept.changed = [&](const std::string& model) { told.push_back(model); };
    kept.pin("Drive", 1, true);
    kept.pin("Drive", 1, true);  // it is already
    CHECK(told == std::vector<std::string>{"Drive"});
    row = kept.list("Drive", ada)["runs"][0];
    CHECK(row["pinned"] == true);
    CHECK(row["hand"] == json::array({"J"}));
    CHECK(row["values"] == json{{"J", 0.3}, {"n", 2}, {"on", true}});
    CHECK(lab.files(lab.folder) == std::set<std::string>{".articula/runs/Drive/run-1-2026-12-25-130000.pbr",
                                                         ".articula/runs/Drive/run-1-2026-12-25-130000.toml"});
    CHECK(mo::read_whole(lab.at / "title") == "Drive, Run 1\n");
    CHECK(mo::read_whole(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr") ==
          "t (s),load.w (rad/s),\"R.T[1,2] (kg.m2/(s.rad))\",\"'a \"\"(b)'.x\",none\n"
          "0,0.1,,1,\n0.1,-0,2,1,\n1e+300,0.3333333333333333,,1,\n");
  }
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  // whose it was is a name alone; the person's id stays here
  row["mine"] = false;
  CHECK(kept.list("Drive", ada) == json{{"file", "Drive"}, {"model", "Drive"}, {"runs", {row}}, {"next", 2}});
  CHECK(mo::read_whole(lab.dir / "Drive" / "run-1-2026-12-25-130000.toml").find("a1") == std::string::npos);
  json whole = kept.result("Drive", 1, ada);
  whole.erase("kept");
  CHECK(whole.dump() == run.dump());  // to the last digit and the sign of 0
  CHECK(kept.result("Drive", 1, ada, {"load.w"})["series"] == json{{"load.w", run["series"]["load.w"]}});
  CHECK(kept.add(kept.began(), {.model = "Drive"}, a_run(1))["run"] == 2);

  // somebody empties Paperboat's cache: the pinned run is read from the folder again, the other one is not listed
  fs::remove_all(lab.at / "home" / "cache");
  CHECK(kept.result("Drive", 1, ada)["series"] == run["series"]);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});

  // unpinned, the folder has nothing of it, and it is here until that closes, also when it is read only then
  kept.pin("Drive", 1, false);
  CHECK(lab.files(lab.folder).empty());
  CHECK_FALSE(kept.list("Drive", ada)["runs"][0].contains("pinned"));
  CHECK(kept.result("Drive", 1, ada)["series"] == run["series"]);
  kept.open(lab.pins(), lab.folder);
  CHECK(kept.lists(ada).empty());
}

TEST_CASE("pinned runs never make room, and don't count among the newest 20", "[kept][pins]") {
  const Lab lab;
  constexpr std::size_t rows = 1000;  // 16 kB a run, or 24 with a curve more
  mo::Kept kept(100000);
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
  lab.says("false", "echo x >> '" + (lab.at / "reads").string() + "'; cp \"$3\" \"$7\"");
  const json back = kept.result("Drive", 1, {});
  CHECK(back["series"]["w"][0] == 1.0);
  CHECK(back["over"] == json{{"k", 1.0}});
  CHECK(kept.result("Drive", 1, {}, {"w"})["series"]["w"].size() == rows);
  CHECK(mo::read_whole(lab.at / "reads") == "x\n");  // once
}

TEST_CASE("a pin never takes the name or the number of another", "[kept][pins]") {
  const Lab lab;
  for (int day = 0; day < 3; ++day) {
    mo::Kept kept;
    kept.open(lab.pins(), lab.folder);
    const int own = kept.add(kept.began(), {.model = "Drive", .at = kNoon + day}, a_run(day + 1))["run"];
    CHECK(own == day + 1);  // after those pinned
    kept.pin("Drive", own, true);
  }
  CHECK(lab.files(lab.dir).size() == 6);
  // as two computers can: the same number and the same second
  const json about{{"model", "Drive"}, {"run", 2}, {"at", kNoon + 1}, {"rows", 3}};
  const json run = a_run(9);
  const auto pin = lab.pins().put(about, run, values_in(run), lab.at / "scratch.csv");
  CHECK(pin.file.filename() == "run-2-2026-12-25-130000-2.pbr");
  CHECK_FALSE(fs::exists(lab.at / "scratch.csv"));
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2, 3, 4});
  CHECK(kept.result("Drive", 2, {})["series"]["w"][0] == 2.0);
  CHECK(kept.result("Drive", 3, {})["series"]["w"][0] == 9.0);
  CHECK(kept.list("Drive", {})["next"] == 5);
}

TEST_CASE("a run too large for a results file is refused with its size as the reason", "[kept][pins]") {
  const Lab lab;
  const json run = a_run(1);
  const auto pin = [&] {
    try {
      lab.pins().put({{"model", "Drive"}, {"run", 1}, {"at", kNoon}, {"rows", 3}}, run, values_in(run),
                     lab.at / "scratch.csv");
    } catch (const std::exception& e) {
      return std::string(e.what());
    }
    return std::string();
  };
  // Paperboat takes a CSV of 1 GiB at most, and of a longer one says nothing: this one is a hole, not on the disk
  lab.says("dd if=/dev/null of=\"$3\" bs=1 seek=1300000000 2>/dev/null; exit 141", "true");
  CHECK(pin() == "the run can't be pinned: its results are 1.3 GB, and Paperboat takes at most 1 GB");
  // a shorter one that fails says what it did before
  lab.says("exit 141", "true");
  CHECK(pin() == "the run can't be pinned: paperboat pbr convert failed; is paperboat on PATH or PAPERBOAT_BIN set?");
  CHECK(lab.files(lab.folder).empty());
}

TEST_CASE("a pinned run that is deleted leaves the folder, and Undo brings it back there", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);  // of another day
  kept.remove("Drive", {1});
  CHECK(numbers(kept, "Drive").empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1}, true);
  CHECK(kept.list("Drive", {})["runs"][0]["pinned"] == true);
  CHECK(lab.files(lab.dir).size() == 2);
  CHECK(kept.result("Drive", 1, {})["series"]["w"][0] == 1.0);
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

TEST_CASE("Delete takes a pinned run's two files as they are, and Undo puts the same bytes back", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  const fs::path pbr = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr",
                 toml = fs::path(pbr).replace_extension(".toml");
  std::ofstream(pbr, std::ios::binary | std::ios::app) << "# as another app left it\n";
  const std::string results = mo::read_whole(pbr), about = mo::read_whole(toml);
  lab.says("false", "false");  // Paperboat can't read it just now
  kept.open(lab.pins(), lab.folder);
  CHECK(kept.remove("Drive", {1}).empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1}, true);
  REQUIRE(lab.files(lab.dir).size() == 2);
  CHECK(mo::read_whole(pbr) == results);
  CHECK(mo::read_whole(toml) == about);
  // what can't be copied isn't deleted
  fs::permissions(pbr, fs::perms::none);
  CHECK(refused([&] { kept.remove("Drive", {1}); }) == "articula.msg.cannot-write");
  fs::permissions(pbr, fs::perms::owner_all);
  CHECK(lab.files(lab.dir).size() == 2);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1});
}

TEST_CASE("looking at a pinned run costs no run that isn't pinned, and its copy makes room first", "[kept][pins]") {
  const Lab lab;
  constexpr std::size_t rows = 1000;  // 24 kB a run: the time twice and a curve
  mo::Kept kept(60000);               // two of them, not three
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1, rows));
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);  // of another day, and two of today
  for (int i = 2; i <= 3; ++i) kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i, rows));
  CHECK(kept.result("Drive", 1, {})["series"]["w"][0] == 1.0);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2, 3});

  // the newest pinned: its file here goes before an older run that nothing else has
  mo::Kept now(60000);
  now.open(mo::Pins(lab.folder, lab.folder / "other"), lab.folder);
  for (int i = 1; i <= 2; ++i) now.add(now.began(), {.model = "Rig", .at = kNoon}, a_run(i, rows));
  now.pin("Rig", 2, true);
  now.add(now.began(), {.model = "Rig", .at = kNoon}, a_run(3, rows));
  CHECK(numbers(now, "Rig") == std::vector<int>{1, 2, 3});
}

TEST_CASE("a pinned run keeps what was said and what the 3D view draws", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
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

TEST_CASE("a pinned run's names come back as they were, and one with brackets has no unit", "[kept][pins]") {
  const Lab lab;
  // as Paperboat 0.16 does: a variable `t` comes back as `t_2`, beside its time
  lab.says("cp \"$3\" \"$5\"", "sed '1s/,t,/,t_2,/' \"$3\" > \"$7\"");
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  for (const char* name : {"t", "der(x)"}) run["names"].push_back(name), run["series"][name] = {1.0, 2.0, 3.0};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  const std::string csv = mo::read_whole(lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr");
  CHECK(csv.substr(0, csv.find('\n')) == "t (s),w,t,der(x) ()");
  kept.open(lab.pins(), lab.folder);
  const json back = kept.result("Drive", 1, {});
  CHECK(back["names"] == run["names"]);
  CHECK(back["series"]["t"] == run["series"]["t"]);
  CHECK(back["series"]["der(x)"] == run["series"]["der(x)"]);
  CHECK_FALSE(back.contains("units"));
}

TEST_CASE("a pin that fails leaves nothing in the folder, and the run as it was", "[kept][pins]") {
  const Lab lab;
  lab.says("cp \"$3\" \"$5\"; echo '{\"error\": \"the disk is full\"}'; exit 1", "false");
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  CHECK_THROWS_WITH(kept.pin("Drive", 1, true), Catch::Matchers::ContainsSubstring("can't be pinned") &&
                                                    Catch::Matchers::ContainsSubstring("the disk is full"));
  CHECK(lab.files(lab.folder).empty());
  const auto cache = lab.files(lab.at / "home");  // nor what was on its way
  CHECK(std::ranges::none_of(cache, [](const std::string& f) { return f.ends_with(".pbr") || f.ends_with(".csv"); }));
  CHECK_FALSE(kept.list("Drive", {})["runs"][0].contains("pinned"));
  CHECK(kept.result("Drive", 1, {})["series"]["w"][0] == 1.0);
}

TEST_CASE("pinned runs are read and written through no link, and what is no run is left out", "[kept][pins]") {
  const Lab lab;
  const fs::path outside = lab.at / "outside";
  const json about{{"model", "Drive"}, {"run", 1}, {"at", kNoon}, {"rows", 3}};
  const auto put = [&] {
    const json run = a_run(1);
    lab.pins().put(about, run, values_in(run), lab.at / "scratch.csv");
  };
  for (const fs::path& link : {lab.folder / ".articula", lab.dir, lab.dir / "Drive"}) {
    CAPTURE(link);
    fs::remove_all(lab.folder / ".articula");
    fs::remove_all(outside);
    put();
    fs::create_directories(link.parent_path());
    fs::rename(link, outside);  // what is there is a good pin, if one went through the link
    fs::create_directory_symlink(outside, link);
    const auto there = lab.files(outside);
    REQUIRE(there.size() == 2);
    CHECK(lab.pins().list().empty());
    CHECK(refused(put) == "articula.msg.not-pinned");
    const fs::path pbr = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
    CHECK(refused([&] { lab.pins().remove(pbr); }) == "articula.msg.cannot-write");
    CHECK(refused([&] { lab.pins().read(pbr, lab.at / "scratch.csv"); }) == "articula.msg.pin-unread");
    CHECK(lab.files(outside) == there);
  }
  // nor a file that is a link, and what is no run
  fs::remove_all(lab.folder / ".articula");
  put();
  const fs::path own = lab.dir / "Drive", toml = own / "run-1-2026-12-25-130000.toml";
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
  fs::create_symlink(toml, own / "linked.toml");
  std::ofstream(own / "linked.pbr") << "t (s)\n0\n";
  with("good", good);
  mo::Kept kept;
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
  const auto again = [&] { kept.open(lab.pins(), lab.folder); };
  again();
  for (const std::string& each : {one, two}) {
    kept.add(kept.began(), {.model = "Tank", .file = each, .at = kNoon}, a_run(each == one ? 1 : 2));
    kept.pin(each, 1, true);
  }
  again();
  CHECK(kept.lists({}).size() == 2);
  CHECK(kept.result(one, 1, {})["series"]["w"][0] == 1.0);
  CHECK(kept.result(two, 1, {})["series"]["w"][0] == 2.0);

  // renamed and moved in Files: here at once, and in the folder for another day
  fs::rename(one, three);
  kept.moved(one, three, "Vessel");
  CHECK(numbers(kept, one).empty());
  for (int day = 0; day < 2; ++day, again()) {
    CHECK(kept.list(three, {})["model"] == "Vessel");
    CHECK(kept.list(three, {})["runs"][0]["pinned"] == true);
    CHECK(kept.result(three, 1, {})["series"]["w"][0] == 1.0);
  }
  CHECK(lab.files(lab.dir).size() == 4);

  // to where a deleted file had one: the folder keeps both
  fs::rename(three, two);
  kept.moved(three, two, "Tank");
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
    lab.pins().follow(lab.dir / "Tank" / "run-1-2026-12-25-130000.pbr", away, "Else");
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
    mo::Pins(store.hub, dir)
        .put({{"model", "Decay"}, {"run", run}, {"at", kNoon}, {"rows", 3}}, made, values_in(made),
             lab.at / "scratch.csv");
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
  CHECK(lab.files(now) == std::set<std::string>{one + ".pbr", one + ".toml", one + "-2.pbr", one + "-2.toml",
                                                two + ".pbr", two + ".toml"});
  CHECK(mo::read_whole(now / (one + "-2.pbr")) == results);
  CHECK(lab.files(old) == std::set<std::string>{"Decay/notes.txt"});  // what is no run stays
  CHECK(mo::server_state().kept.list("Decay", {})["runs"].size() == 3);
}

TEST_CASE("a pinned run's meshes are named anew by the server that reads it", "[kept][pins]") {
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
  auto& kept = mo::server_state().kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["shapes"] = {
      {{"ident", "arm"}, {"type", "file://" + (lab.at / "arm.stl").generic_string()}, {"file", "0/arm.stl"}},
      {{"ident", "base"}, {"type", (lab.at / "base.dxf").generic_string()}, {"box", "it is a DXF"}}};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  const std::string about = mo::read_whole(lab.dir / "Drive" / "run-1-2026-12-25-130000.toml");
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
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) {
    kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
    kept.pin("Drive", i, true);
  }
  kept.open(lab.pins(), lab.folder);                            // of another day
  CHECK(kept.result("Drive", 2, {})["series"]["w"][0] == 2.0);  // one of them was looked at
  kept.remove("Drive", {1, 2});
  fs::permissions(lab.dir / "Drive", fs::perms::owner_read | fs::perms::owner_exec);
  CHECK(refused([&] { kept.remove("Drive", {1, 2}, true); }) == "articula.msg.not-pinned");
  fs::permissions(lab.dir / "Drive", fs::perms::owner_all);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2});
  const json listed = kept.list("Drive", {});
  for (const json& row : listed["runs"]) CHECK_FALSE(row.value("pinned", false));
  for (int i = 1; i <= 2; ++i) CHECK(kept.result("Drive", i, {})["series"]["w"][0] == static_cast<double>(i));
  CHECK(lab.files(lab.folder).empty());
  kept.pin("Drive", 1, true);  // and can be pinned again
  CHECK(lab.files(lab.dir).size() == 2);
}

TEST_CASE("what waited in the cache goes with it: no run is listed that can't be opened", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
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
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .file = of, .at = kNoon}, a_run(1));
  kept.pin(of, 1, true);
  std::ofstream(lab.dir / "Drive" / "run-1-2026-12-25-130000.toml") << "not [ TOML any more\n";
  kept.remove(of, {1});
  kept.remove(of, {1}, true);
  REQUIRE(numbers(kept, of) == std::vector<int>{1});
  CHECK(kept.list(of, {})["runs"][0]["pinned"] == true);
}

TEST_CASE("a pinned run whose results somebody removed is deleted with an Undo while its numbers are here",
          "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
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
  CHECK(kept.result("Drive", 1, {})["series"]["w"][0] == 1.0);
}

TEST_CASE("a pinned run without its .toml is deleted with the others, and Undo puts back what was there",
          "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  for (int i = 1; i <= 2; ++i) {
    kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(i));
    kept.pin("Drive", i, true);
  }
  fs::remove(lab.dir / "Drive" / "run-1-2026-12-25-130000.toml");
  CHECK(kept.remove("Drive", {1, 2}).empty());
  CHECK(lab.files(lab.folder).empty());
  kept.remove("Drive", {1, 2}, true);
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2});
  CHECK(lab.files(lab.dir).size() == 3);
}

#ifdef __linux__
TEST_CASE("a Delete that fails on the second file of a pinned run leaves it both", "[kept][pins]") {
  const Lab lab;
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  const fs::path pbr = lab.dir / "Drive" / "run-1-2026-12-25-130000.pbr";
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
  kept.open(lab.pins(), lab.folder);
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(1));
  kept.pin("Drive", 1, true);
  kept.remove("Drive", {1});
  CHECK(copies() == 2);
  kept.remove("Drive", {1}, true);
  CHECK(copies() == 0);
  kept.remove("Drive", {1});
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, a_run(2));
  CHECK(copies() == 0);
}

TEST_CASE("a column that another app renamed keeps its name", "[kept][pins]") {
  const Lab lab;
  lab.says("cp \"$3\" \"$5\"", "sed '1s/,t,/,t_2,/;1s/,w$/,speed/' \"$3\" > \"$7\"");
  mo::Kept kept;
  kept.open(lab.pins(), lab.folder);
  json run = a_run(1);
  run["names"] = {"time", "t", "w"};
  run["series"]["t"] = {1.0, 2.0, 3.0};
  kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
  kept.pin("Drive", 1, true);
  kept.open(lab.pins(), lab.folder);
  const json back = kept.result("Drive", 1, {});
  CHECK(back["names"] == json{"time", "t", "speed"});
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
    CHECK(lab.files(root / dir).size() == 2);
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

TEST_CASE("a pinned run is a results file that Paperboat reads, in a folder and in a hub", "[kept][pins]") {
  const std::string real = real_paperboat();
  if (real.empty() || std::system(("'" + real + "' help pbr convert > /dev/null 2>&1").c_str()) != 0)
    SKIP("no paperboat with pbr convert");
  const Lab lab;
  const SetEnv cli("PAPERBOAT_BIN", real);
  json run = a_run(1.0 / 3.0);
  // at an event a moment has two rows
  run["t"][2] = run["t"][1], run["series"]["time"] = run["t"];
  run["names"].push_back("load.R[1,2]");
  run["series"]["load.R[1,2]"] = {nullptr, -0.0, 1e-300};
  // a variable called t, a derivative without a unit, and a name that ends in brackets and has one
  for (const char* name : {"t", "der(load.phi)", "f(a)"})
    run["names"].push_back(name), run["series"][name] = {1.0, 2.0, 3.0};
  run["units"] = {{"load.R[1,2]", "kg.m2/s"}, {"f(a)", "rad"}};
  const fs::path hub = lab.folder / ".paperboat";
  fs::create_directories(hub);
  std::ofstream(hub / "hub.toml") << "name = \"Furuta Lab\"\n";
  for (const fs::path& dir : {lab.dir, hub / "articula" / "runs"}) {
    CAPTURE(dir);
    const mo::Pins pins(lab.folder, dir);
    mo::Kept kept;
    kept.open(pins, lab.folder);
    kept.add(kept.began(), {.model = "Drive", .at = kNoon}, run);
    kept.pin("Drive", 1, true);
    CHECK(lab.files(dir).size() == 2);
    kept.open(pins, lab.folder);
    json back = kept.result("Drive", 1, {});
    for (const char* key : {"t", "series", "names", "units", "over"}) CHECK(back[key].dump() == run[key].dump());
  }
}
#endif
