#include "columns.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <memory>
#include <system_error>
#include <utility>

#include "articula/said.hpp"
#include "text.hpp"

namespace articula {

namespace {

using json = nlohmann::json;

constexpr std::size_t kBlock = std::size_t{1} << 19;  // numbers held at a time
constexpr std::size_t kMostRows = 10001;              // of a run, on a page

struct Scratch {
  std::filesystem::path file;
  std::ifstream in = {};
  explicit Scratch(std::filesystem::path f) : file(std::move(f)) {}
  ~Scratch() {
    in.close();
    std::error_code ec;
    std::filesystem::remove(file, ec);
  }
};

std::string cell(const std::string& s) {
  if (s.find_first_of(",\"\n\r") == std::string::npos) return s;
  std::string out = "\"";
  for (const char c : s) out += c == '"' ? std::string("\"\"") : std::string(1, c);
  return out + '"';
}

}  // namespace

std::vector<double> Values::column(std::size_t i) const {
  std::vector<double> out(rows);
  if (rows) read(i, 0, rows, out.data());
  return out;
}

Values values_by_rows(std::size_t rows, std::size_t width, const std::filesystem::path& file,
                      const std::function<bool(double* row)>& next) {
  const auto scratch = std::make_shared<Scratch>(file);
  std::ofstream out(file, std::ios::binary | std::ios::trunc);
  const std::size_t block = std::max<std::size_t>(1, kBlock / std::max<std::size_t>(1, width));
  std::vector<double> held(block * width), row(width);
  std::size_t done = 0, now = 0;
  const auto flush = [&] {
    for (std::size_t c = 0; c < width; ++c) {
      out.seekp(static_cast<std::streamoff>((c * rows + done) * sizeof(double)));
      out.write(reinterpret_cast<const char*>(held.data() + c * block),
                static_cast<std::streamsize>(now * sizeof(double)));
    }
    done += now, now = 0;
  };
  while (done + now < rows && next(row.data())) {
    for (std::size_t c = 0; c < width; ++c) held[c * block + now] = row[c];
    if (++now == block) flush();
  }
  flush();
  out.close();
  if (!out) throw say("articula.msg.run-not-kept", {{"folder", file.parent_path().string()}});
  scratch->in.open(file, std::ios::binary);
  if (done != rows) throw say("articula.msg.run-gone");
  return {rows, [scratch, rows](std::size_t column, std::size_t from, std::size_t count, double* to) {
            scratch->in.seekg(static_cast<std::streamoff>((column * rows + from) * sizeof(double)));
            scratch->in.read(reinterpret_cast<char*>(to), static_cast<std::streamsize>(count * sizeof(double)));
            if (!scratch->in) throw say("articula.msg.run-gone");
          }};
}

Values read_values(std::istream& csv, std::size_t width, const std::filesystem::path& file) {
  const auto blank = [](const std::string& line) { return line.empty() || line == "\r"; };
  // the rows are counted first: a column's place in the file follows from that
  const auto start = csv.tellg();
  std::size_t rows = 0;
  for (std::string line; std::getline(csv, line);) rows += !blank(line);
  csv.clear();
  csv.seekg(start);
  std::string line;
  return values_by_rows(rows, width, file, [&](double* row) {
    do {
      if (!std::getline(csv, line)) return false;
    } while (blank(line));
    if (line.back() == '\r') line.pop_back();
    const char *at = line.data(), *end = at + line.size();
    for (std::size_t c = 0; c < width; ++c) {
      const char* cell_end = std::find(at, end, ',');
      double v = 0;
      const auto parsed = double_from_chars(at, cell_end, v);
      const bool is = parsed.ec == std::errc() && parsed.ptr == cell_end && std::isfinite(v);
      row[c] = is ? v : std::nan("");
      at = cell_end != end ? cell_end + 1 : end;
    }
    return true;
  });
}

Values only_columns(Values values, std::vector<std::size_t> which) {
  return {values.rows, [read = std::move(values.read), which = std::move(which)](std::size_t column, std::size_t from,
                                                                                 std::size_t count, double* to) {
            read(which[column], from, count, to);
          }};
}

std::vector<std::size_t> page_rows(std::size_t rows) {
  std::vector<std::size_t> out;
  if (rows <= kMostRows) return out;
  // evenly spaced from the first to the last: a whole step would leave half of them out just past a multiple
  out.reserve(kMostRows);
  for (std::size_t i = 0; i < kMostRows; ++i) out.push_back(i * (rows - 1) / (kMostRows - 1));
  return out;
}

json picked(const Values& values, std::size_t column, const std::vector<std::size_t>& rows) {
  const std::vector<double> v = values.column(column);
  json out = json::array();
  const auto put = [&](double x) { out.push_back(std::isfinite(x) ? json(x) : json()); };  // JSON has no NaN
  if (rows.empty())
    for (const double x : v) put(x);
  for (const std::size_t row : rows) put(v[row]);
  return out;
}

void write_csv(std::ostream& out, const std::vector<std::string>& head, const Values& values) {
  for (std::size_t c = 0; c < head.size(); ++c) out << (c ? "," : "") << cell(head[c]);
  out << '\n';
  const std::size_t width = head.size(), block = std::max<std::size_t>(1, kBlock / std::max<std::size_t>(1, width));
  std::vector<double> held(block * width);
  for (std::size_t from = 0; from < values.rows && out; from += block) {
    const std::size_t count = std::min(block, values.rows - from);
    for (std::size_t c = 0; c < width; ++c) values.read(c, from, count, held.data() + c * block);
    for (std::size_t row = 0; row < count; ++row) {
      for (std::size_t c = 0; c < width; ++c) {
        if (c) out << ',';
        const double v = held[c * block + row];
        if (!std::isfinite(v)) continue;
        std::string digits = json(v).dump();
        if (digits.ends_with(".0")) digits.resize(digits.size() - 2);
        out << digits;
      }
      out << '\n';
    }
  }
}

}  // namespace articula
