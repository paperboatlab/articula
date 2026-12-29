// A run as a results file (Paperboat's docs/pbr/results.md): a kept one in the pbr service's kept runs
// (pbr::ServiceWriter), a pinned one in the folder or hub (pins.hpp, pbr::ResultsWriter). The format is Paperboat's, and
// there is no code of it here.

#pragma once

#include <cstdint>
#include <filesystem>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>
#include <paperboat/pbr/client.hpp>
#include <paperboat/pbr/results.hpp>

#include "columns.hpp"

namespace articula {

// What a results file holds of a run beside its curves and what `simulate` answers of it.
struct RunFacts {
  nlohmann::json descriptions = nlohmann::json::object();  // of its variables and parameters, by name
  nlohmann::json initials = nlohmann::json::object();      // where the variables start that the model fixes, by name
  nlohmann::json discrete = nlohmann::json::array();       // the variables that change at events alone
  std::vector<std::pair<std::string, std::string>> components = {};  // what made it: name and version
  std::vector<std::pair<std::string, std::string>> sources = {};     // the model's own files: path in the folder, text
};

// A run as it goes into a results file, beside its curves.
struct RunFile {
  nlohmann::json head = nlohmann::json::object();  // what `simulate` answered but for the curves
  std::string model = {};
  std::int64_t at = 0, ms = 0;  // when it began, since 1970, and how long it took
  double start = 0, stop = 0;
  nlohmann::json setup = nlohmann::json::object();  // what it was asked with
  RunFacts facts = {};
};

// Articula's own part of a results file: what it knows of the run beside what the format says.
inline constexpr const char* kRunPart = "extensions/articula/run.json";

// The column of each of `names` in a results file's table: `t` for the time, which is the table's own.
std::vector<std::string> column_ids(const nlohmann::json& names);

// The manifest a results file of `run` begins with, which a writer of it is made with. Throws paperboat::pbr::Error for
// a run of more variables than one holds.
paperboat::pbr::Value results_manifest(const RunFile& run);

// All else of the file into `w`: `own` as kRunPart, the sources, the parameters, what omc said, and the curves. `values`:
// column 0 the time, column i that of head["names"][i - 1]. False when `cancelled`, which is asked between two blocks of
// rows; `w` is then left as it is.
bool fill_results(paperboat::pbr::RunWriter& w, const RunFile& run, const std::string& own, const Values& values,
                  const std::function<bool()>& cancelled);

// The bytes that a run of `rows` rows and `columns` columns takes as a file, about.
std::uintmax_t run_file_estimate(std::size_t rows, std::size_t columns);

// Writes a run to the kept runs of `spool`, by `group` (a model's runs), and returns its folder. `values` and `cancelled`
// are as fill_results takes them; when cancelled, nothing is left of it and there is no folder. Throws
// paperboat::pbr::Error, and what `start` throws.
std::optional<std::filesystem::path> write_run_file(const paperboat::pbr::Client& service, const std::string& spool,
                                                    const std::string& group, const RunFile& run, const Values& values,
                                                    const std::function<bool()>& cancelled);

// The time and the columns `ids` of a results file among the apps' kept runs, as the results service answers it, a block
// at a time: column 0 the time and column i that of ids[i - 1]. A `stop` that is asked for ends the answer, also while a
// block is waited for, and the blocks throw. Throws paperboat::pbr::Error.
Blocks read_run_blocks(const paperboat::pbr::Client& service, const std::filesystem::path& file,
                       const std::vector<std::string>& ids, const std::stop_token& stop = {});

}  // namespace articula
