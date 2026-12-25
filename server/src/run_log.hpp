#pragma once

// What a simulation's program says while it works, from the log OpenModelica has it write (`<model>.log`).

#include <filesystem>
#include <ios>
#include <mutex>
#include <string>

#include <nlohmann/json.hpp>

namespace articula {

// The messages in `log`, whole lines `STREAM | level | text`, continued as `| | | text`: {level: "error", "warning" or
// "info", text}. A line in no such form is one the model prints. That a phase went well (LOG_SUCCESS) is none.
nlohmann::json run_messages(const std::string& log);

// Read from any thread, while another has the run go.
class RunLog {
 public:
  // The run writes `file` from now on: what an earlier one left there goes.
  void starts(const std::filesystem::path& file);

  // The messages written since the last time this was asked, an array: of a flood of them the newest. OpenModelica has
  // the compiler write the same file first, which says nothing here.
  nlohmann::json news();

 private:
  std::mutex mutex_;
  std::filesystem::path file_;
  std::streamoff read_ = 0;
  bool program_ = false;  // the program has written its first line, before `read_`
};

}  // namespace articula
