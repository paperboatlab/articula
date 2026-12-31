// Kept runs' results files without the results service, for a test of what keeps and pins runs: written by the library
// into the app's kept runs, as the server writes them by the service (run_file.hpp), and read back with it.
#pragma once
#include "support.hpp"

#include <paperboat/pbr/results.hpp>

#include "../src/kept.hpp"
#include "../src/ops.hpp"
#include "../src/state.hpp"

// The results file of a run, as a folder of its own.
inline fs::path results_of(const mo::RunFile& run, const mo::Values& values) {
  static std::atomic<int> made{0};
  const fs::path folder = mo::paperboat_home() / "cache" / "pbr" / "spool" / "articula-test" / std::to_string(++made);
  fs::create_directories(folder.parent_path());
  paperboat::pbr::ResultsWriter writer(folder, mo::results_manifest(run));
  mo::fill_results(writer, run, run.head.dump(-1, ' ', false, json::error_handler_t::replace), values,
                   [] { return false; });
  writer.close(paperboat::pbr::Form::folder);
  return folder;
}

// The bytes of the results file that `run`, as `simulate` answers one, is kept in: a limit is told by them.
inline std::uintmax_t bytes_of(const json& run) {
  json head = run;
  head.erase("t"), head.erase("series");  // the table has them
  const mo::Values values{
      run.at("t").size(), [&run](std::size_t column, std::size_t from, std::size_t count, double* to) {
        const json& v = column ? run.at("series").at(run.at("names")[column - 1].get<std::string>()) : run.at("t");
        for (std::size_t i = 0; i < count; ++i) to[i] = v[from + i].get<double>();
      }};
  const fs::path made = results_of({.head = head, .model = "Drive"}, values);
  std::uintmax_t out = 0;
  for (const auto& e : fs::recursive_directory_iterator(made))
    if (e.is_regular_file()) out += e.file_size();
  fs::remove_all(made);
  return out;
}

// `kept` writes and reads its runs' results files so.
inline void by_library(mo::Kept& kept) {
  kept.write = [](const std::string&, const mo::RunFile& run, const mo::Values& values, const std::function<bool()>&) {
    return std::optional(results_of(run, values));
  };
  kept.read = [](const fs::path& file, const std::vector<std::string>& ids, const std::stop_token&) {
    // held by the blocks, which are read after this has returned
    struct From {
      explicit From(const fs::path& file) : results(paperboat::pbr::Results::open(file)), table(results.rows("main")) {}
      const paperboat::pbr::Results results;
      decltype(results.rows("main")) table;
      std::vector<std::size_t> at{0};  // the time first
      std::vector<paperboat::pbr::Datum> row;
    };
    const auto from = std::make_shared<From>(file);
    for (const std::string& id : ids) {
      const auto it = std::ranges::find(from->table.ids(), id);
      REQUIRE(it != from->table.ids().end());
      from->at.push_back(static_cast<std::size_t>(it - from->table.ids().begin()));
    }
    return mo::Blocks([from](std::vector<std::vector<double>>& block) {
      for (auto& column : block) column.clear();
      std::size_t n = 0;
      for (; n < 4096 && from->table.next(from->row); ++n)
        for (std::size_t c = 0; c < block.size(); ++c) {
          const auto* v = std::get_if<double>(&from->row[from->at[c]]);
          block[c].push_back(v ? *v : std::nan(""));
        }
      return n;
    });
  };
}

// The server's own kept runs written and read so, for as long as this lives.
struct ServerKeeps {
  ServerKeeps() {
    mo::server_state().kept.clear();
    by_library(mo::server_state().kept);
  }
  ~ServerKeeps() {
    mo::server_state().kept.clear();
    mo::server_state().kept.written();  // what it was writing goes into the test's home, which goes next
    mo::server_state().kept.write = nullptr, mo::server_state().kept.read = nullptr;
  }
};
