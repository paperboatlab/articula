// A kept run's results file (run_file.hpp, articula#341): what it holds, when it is written, and when it goes. The
// results service is the real one, $PBR_SERVICE (scripts/build-pbr-service.sh).
#include "support.hpp"

#ifndef _WIN32

#include <array>
#include <future>
#include <iostream>

#include <catch2/matchers/catch_matchers_string.hpp>
#include <paperboat/pbr/results.hpp>

#include "../src/state.hpp"
#include "articula/posix.hpp"
#include "results_files.hpp"

namespace {

namespace pbr = paperboat::pbr;
using Catch::Matchers::ContainsSubstring;
using std::chrono::milliseconds;

constexpr const char* kSpool = "articula-test";

// Paperboat's home for a test, where the runs and the service's kept runs are.
struct Home {
  fs::path at;
  std::optional<SetEnv> set;
  explicit Home(const std::string& name) : at(fs::temp_directory_path() / (name + "-" + std::to_string(::getpid()))) {
    fs::remove_all(at);
    fs::create_directories(at);
    set.emplace("PAPERBOAT_HOME", at.string());
  }
  ~Home() { fs::remove_all(at); }
  fs::path spool() const { return at / "cache" / "pbr" / "spool" / kSpool; }
  // the folders under `spool()` that are a results file, or one being written
  std::vector<fs::path> results(bool writing = false) const {
    std::vector<fs::path> out;
    std::error_code ec;
    for (fs::recursive_directory_iterator it(spool(), ec), end; !ec && it != end; it.increment(ec))
      if (it->is_directory() && fs::exists(it->path() / "manifest.toml") &&
          it->path().filename().string().ends_with(".writing") == writing)
        out.push_back(it->path());
    return out;
  }
};

// What the server sets (server.cpp), with a service of the test's own.
mo::Kept::Write to_service(const fs::path& runtime) {
  return [runtime](const std::string& group, const mo::RunFile& run, const mo::Values& values,
                   const std::function<bool()>& cancelled) {
    const pbr::Client service(runtime / "pbr.sock");
    return mo::write_run_file(service, kSpool, group, run, values, cancelled);
  };
}

// And how it reads them.
mo::Kept::Read from_service(const fs::path& runtime) {
  return [runtime](const fs::path& file, const std::vector<std::string>& ids, const std::stop_token& stop) {
    const pbr::Client service(runtime / "pbr.sock");
    return mo::read_run_blocks(service, file, ids, stop);
  };
}

json a_run(std::size_t rows = 3, double k = 2) {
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

json add(mo::Kept& kept, const json& result, mo::RunFacts facts = {}, const std::string& setup = {}) {
  return kept.add(kept.began(), {.model = "Drive", .stop = 2, .at = 1798416000000, .ms = 1500, .setup = setup}, result,
                  nullptr, std::move(facts));
}

// A write that waits until it is let through or given up, and then makes a folder of `bytes` as a results file.
struct Held {
  fs::path at;
  std::uintmax_t bytes = 1000;
  std::atomic<bool> open = false;
  std::atomic<int> began = 0, gave_up = 0;
  mo::Kept::Write write() {
    return [this](const std::string&, const mo::RunFile&, const mo::Values&,
                  const std::function<bool()>& cancelled) -> std::optional<fs::path> {
      const int n = ++began;
      while (!open) {
        if (cancelled()) return ++gave_up, std::nullopt;
        std::this_thread::sleep_for(milliseconds(5));
      }
      const fs::path folder = at / "group" / "model" / std::to_string(n);
      fs::create_directories(folder);
      std::ofstream(folder / "data") << std::string(bytes, 'x');
      return folder;
    };
  }
};

void until(const std::function<bool()>& there) {
  for (int i = 0; i < 1000 && !there(); ++i) std::this_thread::sleep_for(milliseconds(5));
  REQUIRE(there());
}

}  // namespace

TEST_CASE("a kept run has a results file with what made it and what it gave", "[run-file]") {
  const Home home("articula-run-file");
  const Service service(home.at / "run");
  mo::Kept kept(mo::Kept::kBytes, milliseconds(0));
  kept.write = to_service(home.at / "run");

  const json run{{"t", {0.0, 0.5, 2.0}},
                 {"series",
                  {{"w", {0.0, nullptr, 4.0}},
                   {"x[1]", {1.0, 2.0, 3.0}},
                   {"$DER.w", {7.0, 7.5, 8.0}},  // omc's own: no page is told of it, and no file holds it
                   {"t", {5.0, 5.0, 5.0}},
                   {"gear", {1, 1, 2}}}},
                 {"names", {"w", "x[1]", "$DER.w", "t", "gear"}},
                 {"units", {{"w", "rad/s"}, {"$DER.w", "rad/s2"}}},
                 {"parameters", {{"J", {{"value", 0.3}, {"unit", "kg.m2"}}}}},
                 {"over", {{"J", 0.3}}},
                 {"rebuilt", true},
                 {"version", "7"},
                 {"messages", {{{"level", "warning"}, {"text", "careful"}}}},
                 {"said", {{{"text", "stored 500 rows"}}}}};
  mo::RunFacts facts;
  facts.descriptions = {{"w", "speed"}, {"J", "inertia"}};
  facts.discrete = {"gear"};
  facts.initials = {{"w", 0.0}};
  facts.components = {{"OpenModelica", "1.25.4"}, {"Modelica", "4.1.0"}};
  facts.sources = {{"Drive.mo", "model Drive end Drive;\n"}};
  const json row =
      add(kept, run, facts, R"({"model":"Drive","method":"dassl","tolerance":1e-6,"numberOfIntervals":500,"stop":2})");
  kept.written();

  const std::vector<fs::path> made = home.results();
  REQUIRE(made.size() == 1);
  CHECK(home.results(true).empty());
  const pbr::Results read = pbr::Results::open(made[0]);
  const pbr::Value& results = read.manifest().at("results");
  CHECK(results.at("model").as_string() == "Drive");
  CHECK(results.at("run").at("status").as_string() == "finished");
  CHECK(results.at("run").at("started").as_string() == "2026-12-28T00:00:00Z");
  CHECK(results.at("run").at("finished").as_string() == "2026-12-28T00:00:01Z");
  CHECK(results.at("run").at("stop").as_double() == 2);
  CHECK(results.at("solver").at("name").as_string() == "dassl");
  CHECK(results.at("solver").at("rtol").as_double() == 1e-6);
  CHECK(results.at("solver").at("numberOfIntervals").as_int() == 500);
  REQUIRE(results.at("solver").at("overridden").size() == 1);
  CHECK(results.at("solver").at("overridden").items()[0].as_string() == "J");
  CHECK(read.manifest().at("origin").at("app").as_string() == "articula");
  const auto& components = read.manifest().at("component").items();
  REQUIRE(components.size() == 2);
  CHECK(components[0].at("kind").as_string() == "runtime");
  CHECK(components[1].at("kind").as_string() == "library");
  CHECK(components[1].at("version").as_string() == "4.1.0");

  // each variable under its own name, with what the model says of it; an id holds no bracket, and `t` is the time's
  REQUIRE(read.signals.size() == 4);
  const pbr::Value* x = read.signal("x(1)");
  REQUIRE(x);
  CHECK(x->string_or("name") == "x[1]");
  CHECK(x->string_or("path") == "x[1]");
  REQUIRE(read.signal("t_2"));
  CHECK(read.signal("t_2")->string_or("name") == "t");
  REQUIRE(read.signal("w"));
  CHECK(read.signal("w")->string_or("unit") == "rad/s");
  CHECK(read.signal("w")->string_or("description") == "speed");
  REQUIRE(read.signal("gear"));
  CHECK(read.signal("gear")->string_or("interpolation") == "hold");
  const auto columns = read.columns("main");
  REQUIRE(columns.size() == 5);
  CHECK(columns[0].values == std::vector<pbr::Datum>{0.0, 0.5, 2.0});
  CHECK(columns[1].values == std::vector<pbr::Datum>{0.0, std::monostate{}, 4.0});  // no number: a gap
  CHECK(columns[4].values == std::vector<pbr::Datum>{1.0, 1.0, 2.0});

  const auto parameters = read.parameters();
  REQUIRE(parameters.size() == 2);
  CHECK(parameters[0].kind == "parameter");
  CHECK(parameters[0].name == "J");
  CHECK(parameters[0].unit == "kg.m2");
  CHECK(parameters[0].description == "inertia");
  CHECK(parameters[1].kind == "initial");
  CHECK(parameters[1].unit == "rad/s");
  const auto log = read.log();
  REQUIRE(log.size() == 2);
  CHECK(log[0].level == "warning");
  CHECK(log[0].text == "careful");
  CHECK(log[1].source == "simulation");
  REQUIRE(read.primary_source());
  CHECK(read.container.read("sources/Drive.mo") == "model Drive end Drive;\n");
  const json head = json::parse(read.container.read("extensions/articula/run.json"));
  CHECK(head.at("over") == run.at("over"));
  CHECK(head.at("version") == "7");
  CHECK_FALSE(head.contains("series"));

  // the card says what it said without one, and where the file is; a deleted run keeps its file while Undo can bring
  // it back
  json listed = kept.list("Drive", {})["runs"][0];
  CHECK(listed.erase("results") == 1);
  json before = row;
  CHECK(before.erase("writing") == 1);
  CHECK(before == listed);
  mo::Kept slow;  // the minute of Undo, as the server's
  slow.write = to_service(home.at / "run");
  add(slow, a_run());
  slow.written();
  REQUIRE(home.results().size() == 2);
  slow.remove("Drive", {1});
  CHECK(home.results().size() == 2);
  slow.remove("Drive", {1}, true);
  CHECK(numbers(slow, "Drive") == std::vector<int>{1});
  slow.clear();
  CHECK(home.results().size() == 1);
  // gone for good, it takes the file with it
  kept.remove("Drive", {1});
  kept.remove("Drive", {});
  CHECK(home.results().empty());
}

TEST_CASE("a model of very many variables gets its file, without their descriptions", "[run-file]") {
  const Home home("articula-run-file-wide");
  const Service service(home.at / "run");
  const pbr::Client client(home.at / "run" / "pbr.sock");
  mo::RunFile run;
  run.model = "Wide";
  json names = json::array();
  for (int i = 0; i < 6000; ++i) {
    names.push_back("plant.stage_" + std::to_string(i) + ".T");
    run.facts.descriptions[names.back().get<std::string>()] = std::string(3000, 'd');
  }
  run.head = {{"names", names}};
  const mo::Values values{2, [](std::size_t, std::size_t from, std::size_t count, double* to) {
                            for (std::size_t i = 0; i < count; ++i) to[i] = static_cast<double>(from + i);
                          }};
  const auto made = mo::write_run_file(client, kSpool, "Wide", run, values, [] { return false; });
  REQUIRE(made);
  const pbr::Results read = pbr::Results::open(*made);
  CHECK(read.signals.size() == 6000);
  CHECK_FALSE(read.signals.front()->contains("description"));
  // more than a manifest lists (16 MiB): no file, and nothing left of the try
  for (int i = 6000; i < 300000; ++i) names.push_back("plant.stage_" + std::to_string(i) + ".T");
  run.head = {{"names", names}};
  CHECK_THROWS_WITH(mo::write_run_file(client, kSpool, "Wider", run, values, [] { return false; }),
                    ContainsSubstring("more than a results file holds"));
  CHECK(home.results().size() == 1);
  CHECK(home.results(true).empty());
}

TEST_CASE("a results file that is given up leaves nothing", "[run-file]") {
  const Home home("articula-run-file-given-up");
  const Service service(home.at / "run");
  const pbr::Client client(home.at / "run" / "pbr.sock");
  mo::RunFile run;
  run.model = "Drive";
  run.head = {{"names", {"w"}}};
  const mo::Values values{3, [](std::size_t, std::size_t from, std::size_t count, double* to) {
                            for (std::size_t i = 0; i < count; ++i) to[i] = static_cast<double>(from + i);
                          }};
  CHECK_FALSE(mo::write_run_file(client, kSpool, "Drive", run, values, [] { return true; }));
  CHECK(home.results().empty());
  CHECK(home.results(true).empty());
}

TEST_CASE("a kept run's row says where the page reads its results file, once it is written", "[run-file]") {
  const Home home("articula-run-file-row");
  const Service service(home.at / "run");
  mo::Kept kept;
  kept.write = to_service(home.at / "run");
  std::vector<std::string> told;  // by one thread after the other: `written` is after the last
  kept.changed = [&](const std::string& of) { told.push_back(of); };
  CHECK_FALSE(add(kept, a_run()).contains("results"));
  kept.written();
  CHECK(told == std::vector<std::string>{"Drive", "Drive"});  // the run, and then its file
  const json row = kept.list("Drive", {})["runs"][0];
  REQUIRE(row.contains("results"));
  CHECK(row["results"]["root"] == std::string("spool:") + kSpool);
  CHECK(fs::exists(home.spool() / row["results"]["path"].get<std::string>() / "manifest.toml"));
}

TEST_CASE("the server reads a run's file through the service: the time and the columns it asks for", "[run-file]") {
  const Home home("articula-run-file-read");
  const Service service(home.at / "run");
  mo::Kept kept;
  kept.write = to_service(home.at / "run");
  kept.read = from_service(home.at / "run");
  // a matrix's element has a comma in its id, and a quoted name can have what a query is written with
  const json run{{"t", {0.0, 0.5, 2.0}},
                 {"series",
                  {{"w", {0.0, nullptr, 4.0}},
                   {"R.T[1,2]", {1.0, 2.0, 3.0}},
                   {"'50%2C, a&b=c'", {7.0, 8.0, 9.0}},
                   {"t", {5.0, 5.0, 6.0}}}},
                 {"names", {"w", "R.T[1,2]", "'50%2C, a&b=c'", "t"}},
                 {"rebuilt", true},
                 {"over", json::object()}};
  add(kept, run);
  kept.written();
  const json all = kept.result("Drive", 1, {}, run["names"]);
  CHECK(all["t"] == run["t"]);
  CHECK(all["series"] == run["series"]);
  const json one = kept.result("Drive", 1, {}, {"R.T[1,2]"});
  CHECK(one["series"] == json{{"R.T[1,2]", run["series"]["R.T[1,2]"]}});
  const json none = kept.result("Drive", 1, {});  // no 3D view draws from it
  CHECK(none["t"] == run["t"]);
  CHECK(none["series"] == json::object());
  // and for a CSV, as they come: a column for each name, the time first
  const mo::Kept::Table table = kept.table("Drive", 1, [](const std::string&) { return true; });
  CHECK(table.names == std::vector<std::string>{"time", "w", "R.T[1,2]", "'50%2C, a&b=c'", "t"});
  std::ostringstream csv;
  CHECK(mo::write_csv(csv, table.names, table.next) == 3);
  CHECK(csv.str() == "time,w,\"R.T[1,2]\",\"'50%2C, a&b=c'\",t\n0,0,1,7,5\n0.5,,2,8,5\n2,4,3,9,6\n");
}

TEST_CASE("a stop ends the reading of a run's file through the service", "[run-file]") {
  const Home home("articula-run-file-stopped");
  const Service service(home.at / "run");
  mo::Kept kept;
  kept.write = to_service(home.at / "run");
  kept.read = from_service(home.at / "run");
  add(kept, a_run(300'000));  // several of the service's frames
  kept.written();
  std::stop_source stop;
  const mo::Kept::Table table = kept.table("Drive", 1, [](const std::string&) { return true; }, stop.get_token());
  std::vector<std::vector<double>> block(table.names.size());
  REQUIRE(table.next(block) > 0);
  stop.request_stop();
  CHECK_THROWS_AS(
      [&] {
        while (table.next(block)) {}
      }(),
      pbr::Error);
}

TEST_CASE("a run whose results file is being written is waited for, or said to be, and closing does not wait",
          "[run-file]") {
  const Home home("articula-run-file-meanwhile");
  mo::Kept kept;
  by_library(kept);
  std::atomic<bool> open = false;
  std::atomic<int> began = 0, gave_up = 0;
  kept.write = [&, write = kept.write](const std::string& group, const mo::RunFile& run, const mo::Values& values,
                                       const std::function<bool()>& cancelled) -> std::optional<fs::path> {
    ++began;
    while (!open) {
      if (cancelled()) return ++gave_up, std::nullopt;
      std::this_thread::sleep_for(milliseconds(5));
    }
    return write(group, run, values, cancelled);
  };
  add(kept, a_run(5, 1));
  add(kept, a_run(5, 2));
  until([&] { return began == 1; });
  const json rows = kept.list("Drive", {})["runs"];
  REQUIRE(rows.size() == 2);
  CHECK(rows[0]["writing"] == true);
  CHECK(rows[1]["writing"] == true);
  CHECK_THROWS_WITH(kept.result("Drive", 1, {}, nullptr, 0, false, false), ContainsSubstring("still being read"));
  const auto read = [&kept](int n) {
    return std::async(std::launch::async, [&kept, n] { return kept.result("Drive", n, {}, {"w"}); });
  };
  auto second = read(2);
  CHECK(second.wait_for(milliseconds(50)) == std::future_status::timeout);
  open = true;
  CHECK(second.get()["series"]["w"] == a_run(5, 2)["series"]["w"]);
  kept.written();
  CHECK_FALSE(kept.list("Drive", {})["runs"][0].contains("writing"));

  open = false;
  add(kept, a_run(5, 3));
  add(kept, a_run(5, 4));
  until([&] { return began == 3; });
  auto third = read(3);
  CHECK(third.wait_for(milliseconds(50)) == std::future_status::timeout);
  kept.clear();
  CHECK_THROWS_WITH(third.get(), ContainsSubstring("results are gone"));
  kept.written();
  CHECK(gave_up == 1);
  CHECK(began == 3);  // the one that waited is not begun
}

TEST_CASE("the server ends while requests wait for a results file: they are let go, and no more is written",
          "[run-file]") {
  const Home home("articula-run-file-ends");
  mo::Kept kept;
  by_library(kept);
  std::atomic<int> began = 0;
  kept.write = [&](const std::string&, const mo::RunFile&, const mo::Values&,
                   const std::function<bool()>& cancelled) -> std::optional<fs::path> {
    ++began;
    while (!cancelled()) std::this_thread::sleep_for(milliseconds(5));
    return std::nullopt;
  };
  add(kept, a_run(5, 1));
  add(kept, a_run(5, 2));
  until([&] { return began == 1; });
  // a card that is kept, an export and a pin, all of the run behind the one being written
  auto card = std::async(std::launch::async, [&kept] { kept.result("Drive", 2, {}, {"w"}); });
  auto exported =
      std::async(std::launch::async, [&kept] { kept.table("Drive", 2, [](const std::string&) { return true; }); });
  auto pinned = std::async(std::launch::async, [&kept] { kept.pin("Drive", 2, true); });
  const std::array waiting{&card, &exported, &pinned};
  for (auto* one : waiting) CHECK(one->wait_for(milliseconds(50)) == std::future_status::timeout);
  kept.end();
  for (auto* one : waiting) {
    const bool let_go = one->wait_for(std::chrono::seconds(10)) == std::future_status::ready;
    CHECK(let_go);
    if (!let_go) kept.clear();  // a failure, not a hang
    CHECK_THROWS_WITH(one->get(), ContainsSubstring("results are gone"));
  }
  kept.written();
  CHECK(began == 1);  // the one behind is not begun
}

TEST_CASE("a run that goes while its results file is written has none", "[run-file]") {
  const Home home("articula-run-file-gone");
  Held held{.at = home.at / "made"};
  mo::Kept kept(mo::Kept::kBytes, milliseconds(0));
  kept.write = held.write();
  add(kept, a_run());
  until([&] { return held.began == 1; });
  kept.remove("Drive", {1});
  kept.remove("Drive", {});
  kept.written();
  CHECK(held.gave_up == 1);
  CHECK(numbers(kept, "Drive").empty());
  CHECK_FALSE(fs::exists(held.at));
}

TEST_CASE("the limit of the kept runs counts their results files too", "[run-file]") {
  const Home home("articula-run-file-limit");
  Held held{.at = home.at / "made", .bytes = 40000};
  held.open = true;
  mo::Kept kept(100000);  // a results file of 40 kB: two of them
  kept.write = held.write();
  for (int k = 1; k <= 3; ++k) add(kept, a_run(1000, k)), kept.written();
  CHECK(numbers(kept, "Drive") == std::vector<int>{2, 3});
  CHECK_FALSE(fs::exists(held.at / "group" / "model" / "1"));
  CHECK(fs::exists(held.at / "group" / "model" / "3" / "data"));
}

TEST_CASE("a run whose results file can't be written keeps its card with why, and counts nothing", "[run-file]") {
  const Home home("articula-run-file-failed");
  mo::Kept kept(100000);  // three runs of 36 kB with one file on its way, not with all three still counted
  kept.write = [](const std::string&, const mo::RunFile&, const mo::Values&,
                  const std::function<bool()>&) -> std::optional<fs::path> { throw std::runtime_error("no service"); };
  std::ostringstream log;
  std::streambuf* const was = std::cerr.rdbuf(log.rdbuf());
  for (int k = 1; k <= 3; ++k) add(kept, a_run(1000, k)), kept.written();
  std::cerr.rdbuf(was);
  CHECK(log.str() == "articula: no results file for a run of Drive: no service\n");  // once, not at every run
  CHECK(numbers(kept, "Drive") == std::vector<int>{1, 2, 3});
  const json row = kept.list("Drive", {})["runs"][0];
  CHECK(row["unwritten"] == "no service");
  CHECK_FALSE(row.contains("writing"));
  CHECK_THROWS_WITH(kept.result("Drive", 1, {}), ContainsSubstring("no service"));
}

TEST_CASE("what a killed server left in the service's kept runs goes with the next one", "[run-file]") {
  const Home home("articula-run-file-left");
  const std::string mine = mo::run_spool();
  const std::string prefix = mine.substr(0, mine.rfind('-') + 1);
  const fs::path spools = home.spool().parent_path();
  const fs::path dead = spools / (prefix + "999999999") / "group" / ".Drive.writing";
  const fs::path alive = spools / mine / "group", other = spools / "articula-another-computer-999999999" / "group";
  for (const fs::path& folder : {dead, alive, other}) fs::create_directories(folder);
  mo::Kept kept;
  add(kept, a_run());
  CHECK_FALSE(fs::exists(spools / (prefix + "999999999")));
  CHECK(fs::exists(alive));
  CHECK(fs::exists(other));
}

TEST_CASE("a share keeps its runs where paperboat removes them when it ends", "[run-file]") {
  const Home home("articula-run-file-share");
  const SetEnv share("PAPERBOAT_SHARE_HOME", "/somewhere/shares/Furuta lab/");
  CHECK(mo::run_spool() != "articula-furuta-lab");  // the desktop has none
  mo::server_state().shared = mo::Shared{"token", true, "", home.at};
  CHECK(mo::run_spool() == "articula-furuta-lab");
  mo::server_state().shared.reset();
}

// Run by hand, with TMPDIR on a disk (it writes a few GB): articula_tests "[large]".
TEST_CASE("the results file of a run of a million rows and a hundred variables", "[.large]") {
  const Home home("articula-run-file-large");
  const Service service(home.at / "run");
  constexpr std::size_t kRows = 1000000, kVariables = 100;
  json names = json::array();
  for (std::size_t i = 0; i < kVariables; ++i) names.push_back("v" + std::to_string(i));
  const mo::Values values{kRows, [](std::size_t column, std::size_t from, std::size_t count, double* to) {
                            for (std::size_t i = 0; i < count; ++i)
                              to[i] = column
                                          ? std::sin(static_cast<double>(column) * 1e-4 * static_cast<double>(from + i))
                                          : 1e-4 * static_cast<double>(from + i);
                          }};
  mo::Kept kept;
  kept.write = to_service(home.at / "run");
  kept.read = from_service(home.at / "run");
  const json result{{"names", names}, {"rebuilt", true}, {"over", json::object()}};
  const auto took = [](auto since) {
    return std::chrono::duration<double>(std::chrono::steady_clock::now() - since).count();
  };
  auto since = std::chrono::steady_clock::now();
  kept.add(kept.began(), {.model = "Large"}, result, &values);
  const double answered = took(since);
  since = std::chrono::steady_clock::now();
  kept.written();
  const double written = took(since);
  const auto made = home.results();
  REQUIRE(made.size() == 1);
  std::uintmax_t file = 0;
  for (const auto& e : fs::recursive_directory_iterator(made[0]))
    if (e.is_regular_file()) file += e.file_size();
  since = std::chrono::steady_clock::now();
  CHECK(kept.result("Large", 1, {}, {"v1"}, 54)["series"].contains("v1"));
  const double picture = took(since);
  since = std::chrono::steady_clock::now();
  CHECK(kept.result("Large", 1, {}, {"v1", "v2", "v3"})["series"].size() == 3);
  const double three = took(since);
  std::ifstream status("/proc/self/status");
  std::string peak, line;
  while (std::getline(status, line))
    if (line.starts_with("VmHWM:")) peak = line;
  WARN("answered " << answered << " s, results file " << written << " s after, " << file / 1000000 << " MB; a card "
                   << picture << " s, three curves " << three << " s; " << peak);
  CHECK(pbr::Results::open(made[0]).signals.size() == kVariables);

  // closing while the next one is written
  kept.add(kept.began(), {.model = "Large"}, result, &values);
  std::this_thread::sleep_for(std::chrono::seconds(10));
  since = std::chrono::steady_clock::now();
  kept.clear();
  kept.written();
  WARN("closing 10 s into the next one took " << took(since) << " s");
  CHECK(home.results().empty());
  CHECK(home.results(true).empty());
}

// A save of the Text view while a run holds omc is written at once, and the run keeps the text it was made from (#1064).
TEST_CASE("text saved while a run goes is in its file at once, and none of the run's", "[run-file][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-run-saved-" + std::to_string(::getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Busy.mo";
  // a run of some seconds: the function is called at each step
  const std::string before = R"(model Busy
  function busy
    input Real t;
    output Real y;
  protected
    Real s = 0;
  algorithm
    for i in 1:3000000 loop
      s := s + sin(i * t);
    end for;
    y := s * 1e-7;
  end busy;
  Real x(start = 0, fixed = true);
equation
  der(x) = busy(time) - x;
end Busy;
)";
  std::ofstream(file) << before;
  const auto text = [&] {
    std::ifstream in(file);
    return std::string(std::istreambuf_iterator<char>(in), {});
  };
  std::vector<mo::RunFile> written;
  std::mutex mutex;
  mo::server_state().kept.write = [&](const std::string&, const mo::RunFile& run, const mo::Values&,
                                      const std::function<bool()>&) -> std::optional<fs::path> {
    const std::lock_guard lock(mutex);
    written.push_back(run);
    return std::nullopt;
  };
  {
    mo::Omc omc(mo::Omc::Options{.project = dir});
    std::promise<void> began;
    std::atomic<bool> told = false;
    // the run's own progress: it has read the model by then, and holds omc
    const mo::Session session{[&](const std::string& push) {
                                const bool goes = push.find("\"compiling\"") != std::string::npos ||
                                                  push.find("\"simulating\"") != std::string::npos;
                                if (goes && !told.exchange(true)) began.set_value();
                              },
                              file};
    REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
    REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
    const auto save = [&](const std::string& content, const std::string& base) {
      return op(omc, {{"id", 3}, {"op", "save_typed"}, {"file", file.string()}, {"content", content}, {"base", base}});
    };
    // with nothing holding omc, `save` writes it: nothing is written here
    CHECK(save(before + "// idle\n", before)["result"]["written"] == false);
    CHECK(text() == before);

    std::atomic<bool> over = false;
    json sim;
    std::jthread run([&] {
      sim = op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Busy"}, {"stop", 200.0}, {"intervals", 20}}, session);
      over = true;
    });
    REQUIRE(began.get_future().wait_for(std::chrono::minutes(5)) == std::future_status::ready);
    // another window opens the file meanwhile, which waits for omc: it keeps no save waiting
    std::jthread second([&] { op(omc, {{"id", 5}, {"op", "open"}, {"file", file.string()}}); });
    std::this_thread::sleep_for(std::chrono::milliseconds(500));
    const std::string typed = before + "// typed during the run\n";
    const json saved = save(typed, before);
    CHECK_FALSE(over);  // answered while the run still goes
    CHECK(saved["result"]["written"] == true);
    CHECK(text() == typed);
    // over another text than the file's: said, and not written
    CHECK(save(before + "// other\n", before)["msg"] == "articula.msg.changed-on-disk");
    CHECK(text() == typed);
    run.join();
    INFO(sim.dump().substr(0, 2000));
    REQUIRE(sim["ok"] == true);
  }
  mo::server_state().kept.written();
  mo::server_state().kept.write = nullptr;
  mo::server_state().kept.clear();
  mo::server_state().workspace.place = {};
  REQUIRE(written.size() == 1);
  REQUIRE(written[0].facts.sources.size() == 1);
  CHECK(written[0].facts.sources[0].second == before);  // the model as it was when the run began
  fs::remove_all(dir);
}

TEST_CASE("a run of omc says what its results file holds beside", "[run-file][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-run-facts-" + std::to_string(::getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Tank.mo";
  std::ofstream(file) << R"(model Tank
  parameter Real k = 2 "gain";
  Real x(start = 1, fixed = true) "level";
  discrete Integer n(start = 0, fixed = true) "count";
equation
  der(x) = -k * x;
  when sample(0, 0.1) then
    n = pre(n) + 1;
  end when;
end Tank;
)";
  std::vector<mo::RunFile> written;
  std::mutex mutex;
  mo::server_state().kept.write = [&](const std::string&, const mo::RunFile& run, const mo::Values&,
                                      const std::function<bool()>&) -> std::optional<fs::path> {
    const std::lock_guard lock(mutex);
    written.push_back(run);
    return std::nullopt;
  };
  {
    mo::Omc omc(in_tmp());
    const mo::Session session{[](const std::string&) {}, file};
    REQUIRE(op(omc, {{"id", 3}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
    REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
    const json sim = op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Tank"}, {"stop", 1.0}}, session);
    INFO(sim.dump().substr(0, 2000));
    REQUIRE(sim["ok"] == true);
  }
  mo::server_state().kept.written();
  mo::server_state().kept.write = nullptr;
  mo::server_state().kept.clear();
  mo::server_state().workspace.place = {};
  REQUIRE(written.size() == 1);
  const mo::RunFacts& facts = written[0].facts;
  CHECK(facts.descriptions.value("x", "") == "level");
  CHECK(facts.descriptions.value("k", "") == "gain");
  CHECK(std::ranges::find(facts.discrete, json("n")) != facts.discrete.end());
  CHECK(facts.initials.value("x", 0.0) == 1);
  REQUIRE(facts.components.size() >= 1);
  CHECK(facts.components[0].first == "OpenModelica");
  CHECK_FALSE(facts.components[0].second.empty());
  REQUIRE(facts.sources.size() == 1);
  CHECK(facts.sources[0].first == "Tank.mo");
  CHECK(facts.sources[0].second.starts_with("model Tank"));
  CHECK(written[0].model == "Tank");
  CHECK(written[0].setup.value("stop", 0.0) == 1);
  fs::remove_all(dir);
}

#endif
