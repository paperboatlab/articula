// A run's values, never all of them in memory (articula#647): a CSV's rows are read a block at a time into a file that
// holds them column by column, picked from there for a page, and written as CSV the same way.

#pragma once

#include <cstddef>
#include <filesystem>
#include <functional>
#include <istream>
#include <ostream>
#include <stop_token>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace articula {

// `count` rows of one column, from row `from`, into `out`.
using Rows = std::function<void(std::size_t column, std::size_t from, std::size_t count, double* out)>;

// A run's values as they are kept: column 0 the times, column i the curve of its names[i - 1].
struct Values {
  std::size_t rows = 0;
  Rows read = {};
  std::vector<double> column(std::size_t i) const;
};

// Rows as they come, a block at a time and column by column, into `block`, which has a vector for each column: how many
// rows it filled, 0 when there are no more.
using Blocks = std::function<std::size_t(std::vector<std::vector<double>>& block)>;

// `rows` rows of `width` columns, as `next` gives them: kept in `scratch` for as long as the values live. Throws when
// there are fewer.
Values values_by_blocks(std::size_t rows, std::size_t width, const std::filesystem::path& scratch, const Blocks& next);

// The same of rows that `next` gives one after the other.
Values values_by_rows(std::size_t rows, std::size_t width, const std::filesystem::path& scratch,
                      const std::function<bool(double* row)>& next);

// The rows that follow in `csv`, `width` numbers each, NaN where there is none: column i is the CSV's. They are in
// `scratch` for as long as the values live.
Values read_values(std::istream& csv, std::size_t width, const std::filesystem::path& scratch);

// The columns `which` of `values`, in that order.
Values only_columns(Values values, std::vector<std::size_t> which);
// The same of the blocks of `width` columns that `next` gives.
Blocks only_columns(Blocks next, std::size_t width, std::vector<std::size_t> which);

// The rows that a page gets of a run: none named for all of them, and of one with more than 10,001 as many, evenly
// spaced from the first to the last.
std::vector<std::size_t> page_rows(std::size_t rows);

// A column's values at `rows`, all of them when none are named: null where there is no number.
nlohmann::json picked(const Values& values, std::size_t column, const std::vector<std::size_t>& rows);

// `head` and then every row that `next` gives of as many columns, as CSV: the shortest digits, nothing where there is
// no number. Returns how many rows it wrote. A `stop` that is asked for ends it between two blocks, with what is written
// cut short.
std::size_t write_csv(std::ostream& out, const std::vector<std::string>& head, const Blocks& next,
                      const std::stop_token& stop = {});

}  // namespace articula
