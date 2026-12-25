// What a simulation's program says, read from its log while it is written.
#include "support.hpp"

#include "../src/ops.hpp"
#include "../src/run_log.hpp"

namespace {

const std::string success =
    "LOG_SUCCESS       | info    | The initialization finished successfully without homotopy method.\n";
const std::string chatters =
    "LOG_STDOUT        | info    | Chattering detected around time 25.1..25.2 (100 state events in a row). The "
    "zero-crossing was: T < 20.0\n";
const char* const chattering =
    "Chattering detected around time 25.1..25.2 (100 state events in a row). The zero-crossing was: T < 20.0";

}  // namespace

TEST_CASE("a run's log is read as messages", "[articula]") {
  const json said = articula::run_messages(success + chatters +
                                           "LOG_ASSERT        | warning | The level is low:\n"
                                           "|                 | |       | | h < 0.1 | hmin\n"
                                           "LOG_ASSERT        | error   | It ran dry\r\n"
                                           "printed by the model | 3 | of 4\n"
                                           "\n"
                                           "LOG_STATS         | info    | \n"
                                           "LOG_SUCCESS       | info    | The simulation finished successfully.\n"
                                           "|                 | |       | | in 3 steps\n");
  REQUIRE(said.size() == 4);
  CHECK(said[0] == json{{"level", "info"}, {"text", chattering}});
  CHECK(said[1] == json{{"level", "warning"}, {"text", "The level is low:\nh < 0.1 | hmin"}});
  CHECK(said[2] == json{{"level", "error"}, {"text", "It ran dry"}});
  CHECK(said[3] == json{{"level", "info"}, {"text", "printed by the model | 3 | of 4"}});
  CHECK(articula::run_messages("").empty());
}

TEST_CASE("a run's log is read while it is written, whole lines once each", "[articula]") {
  const fs::path file = fs::temp_directory_path() / ("articula-run-log-" + std::to_string(getpid()) + ".log");
  const auto write = [&](const std::string& text, std::ios::openmode how) { std::ofstream(file, how) << text; };
  write(success + "LOG_STDOUT        | info    | of the run before\n", std::ios::trunc);
  articula::RunLog log;
  CHECK(log.news().empty());  // no run yet
  log.starts(file);
  CHECK(log.news().empty());

  // the compiler's lines come first, in the same file
  write("make -f Heater.makefile\ncc -c Heater.c | tee\n", std::ios::trunc);
  CHECK(log.news().empty());
  write(success, std::ios::trunc);
  CHECK(log.news().empty());
  write(chatters.substr(0, 60), std::ios::app);
  CHECK(log.news().empty());  // not its end yet
  write(chatters.substr(60), std::ios::app);
  const json said = log.news();
  REQUIRE(said.size() == 1);
  CHECK(said[0]["text"] == chattering);
  CHECK(log.news().empty());

  // a flood of them: the newest, whole
  std::string flood;
  for (int i = 0; i < 20000; ++i) flood += "step " + std::to_string(i) + "\n";
  write(flood, std::ios::app);
  const json newest = log.news();
  REQUIRE(newest.size() > 100);
  CHECK(newest.size() < 20000);
  CHECK(newest.back()["text"] == "step 19999");
  CHECK(newest.front()["text"].get<std::string>().starts_with("step "));
  CHECK(log.news().empty());

  // the next run writes it anew
  log.starts(file);
  CHECK_FALSE(fs::exists(file));
  write(success + "LOG_STDOUT        | warning | again\n", std::ios::trunc);
  CHECK(log.news() == json::array({{{"level", "warning"}, {"text", "again"}}}));
  fs::remove(file);
}

TEST_CASE("a run stopped by a number fault says what omc said of it", "[articula]") {
  using articula::run_failure;
  // omc 1.27.1's own logs, shortened: none of them has an assert of the model's
  const json zero = run_failure(
      "Simulation execution failed for model: Zero\n"
      "LOG_ASSERT        | debug   | division by zero at time 0, (a=1) / (b=0), where divisor b expression is: 0.0\n"
      "LOG_ASSERT        | info    | simulation terminated by an assertion at initialization\n");
  CHECK(zero["text"] == "division by zero at time 0, (a=1) / (b=0), where divisor b expression is: 0.0");
  CHECK(zero["kind"] == "init");
  const json root = run_failure(
      "Simulation execution failed for model: Stiff\n"
      "LOG_SUCCESS       | info    | The initialization finished successfully without homotopy method.\n"
      "LOG_ASSERT        | debug   | Stiff.c:104: Invalid root: (-0.002)^(0.5)\n"
      "LOG_STDOUT        | info    | model terminate | Simulation terminated by an assert at time: 1.002\n");
  CHECK(root["text"] == "Invalid root: (-0.002)^(0.5)");
  CHECK(root["kind"] == "assert");
  CHECK(root["time"].get<double>() == Catch::Approx(1.002));
  const json loop = run_failure(
      "Simulation execution failed for model: Nls\n"
      "LOG_ASSERT        | debug   | Solving non-linear system 10 failed at time=0.372.\n"
      "|                 | |       | For more information please use -lv LOG_NLS.\n");
  CHECK(loop["text"] == "Solving non-linear system 10 failed at time=0.372.");
  CHECK(loop["time"].get<double>() == Catch::Approx(0.372));
  // a log that says nothing keeps its first line
  CHECK(run_failure("Simulation execution failed for model: X\n")["text"] ==
        "Simulation execution failed for model: X");
}
