#include "partial.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <system_error>

namespace articula {

namespace {

namespace fs = std::filesystem;

// Where the rows of a MAT 4 file stand: its last matrix, data_2, one column for each row in time, the time first.
struct Rows {
  std::streamoff count_at = 0;  // the count in the file, an int32
  std::int32_t count = 0;
  std::uintmax_t from = 0, size = 0;  // the first row, and the bytes of one
  bool single = false;                // 4 bytes for a number, not 8
};

std::optional<Rows> rows_of(std::ifstream& in, std::uintmax_t length) {
  constexpr std::array<std::uintmax_t, 6> bytes{8, 4, 4, 2, 2, 1};  // of a number, by the type's second digit
  std::uintmax_t at = 0;
  for (int matrix = 0; matrix < 8; ++matrix) {
    std::array<std::int32_t, 5> head{};  // type, rows, columns, imaginary, the length of the name with its 0
    in.seekg(static_cast<std::streamoff>(at));
    if (!in.read(reinterpret_cast<char*>(head.data()), sizeof head)) return std::nullopt;
    const auto [type, rows, columns, imaginary, named] = head;
    if (type < 0 || type >= 1000 || type / 10 % 10 > 5 || rows < 0 || columns < 0 || imaginary != 0 || named < 1 ||
        named > 64)
      return std::nullopt;
    std::string name(static_cast<std::size_t>(named), '\0');
    if (!in.read(name.data(), named)) return std::nullopt;
    const std::uintmax_t number = bytes[static_cast<std::size_t>(type / 10 % 10)],
                         data = at + sizeof head + name.size();
    if (std::strcmp(name.c_str(), "data_2") == 0) {
      if (rows == 0 || number < 4 || type / 10 % 10 > 1) return std::nullopt;
      return Rows{static_cast<std::streamoff>(at + 2 * sizeof(std::int32_t)), columns, data,
                  static_cast<std::uintmax_t>(rows) * number, number == 4};
    }
    at = data + static_cast<std::uintmax_t>(rows) * static_cast<std::uintmax_t>(columns) * number;
    if (at >= length) return std::nullopt;
  }
  return std::nullopt;
}

// In CSV: where the last whole line begins, and where it ends with its line break; none while there is only the head.
struct Line {
  std::uintmax_t from = 0, end = 0;
};

std::optional<Line> last_line(std::ifstream& in, std::uintmax_t length) {
  std::string tail;
  for (std::uintmax_t take = 1 << 16;; take *= 4) {
    take = std::min(take, length);
    tail.resize(static_cast<std::size_t>(take));
    in.seekg(static_cast<std::streamoff>(length - take));
    if (!in.read(tail.data(), static_cast<std::streamsize>(take))) return std::nullopt;
    const auto end = tail.rfind('\n');
    const auto before = end == std::string::npos || end == 0 ? std::string::npos : tail.rfind('\n', end - 1);
    if (before != std::string::npos) return Line{length - take + before + 1, length - take + end + 1};
    if (take == length) return std::nullopt;
  }
}

}  // namespace

std::optional<double> reached(const fs::path& result) {
  std::error_code ec;
  const std::uintmax_t length = fs::file_size(result, ec);
  std::ifstream in(result, std::ios::binary);
  if (ec || !in) return std::nullopt;
  if (result.extension() == ".csv") {
    const auto line = last_line(in, length);
    if (!line) return std::nullopt;
    std::string cell;
    in.clear();
    in.seekg(static_cast<std::streamoff>(line->from));
    std::getline(in, cell, ',');
    char* end = nullptr;
    const double time = std::strtod(cell.c_str(), &end);
    return end == cell.c_str() ? std::nullopt : std::optional(time);
  }
  const auto rows = rows_of(in, length);
  if (!rows || length < rows->from + rows->size) return std::nullopt;
  const std::uintmax_t last = (length - rows->from) / rows->size - 1;
  in.clear();
  in.seekg(static_cast<std::streamoff>(rows->from + last * rows->size));
  if (rows->single) {
    float time = 0;
    return in.read(reinterpret_cast<char*>(&time), sizeof time) ? std::optional<double>(time) : std::nullopt;
  }
  double time = 0;
  return in.read(reinterpret_cast<char*>(&time), sizeof time) ? std::optional(time) : std::nullopt;
}

void finish(const fs::path& result) {
  std::error_code ec;
  const std::uintmax_t length = fs::file_size(result, ec);
  if (ec) return;
  std::ifstream in(result, std::ios::binary);
  if (result.extension() == ".csv") {
    const auto line = last_line(in, length);
    in.close();
    if (line && line->end < length) fs::resize_file(result, line->end, ec);
    return;
  }
  const auto rows = rows_of(in, length);
  in.close();
  if (!rows || length < rows->from) return;
  const std::uintmax_t whole = (length - rows->from) / rows->size;
  if (rows->from + whole * rows->size < length) fs::resize_file(result, rows->from + whole * rows->size, ec);
  if (static_cast<std::uintmax_t>(rows->count) == whole) return;
  const auto count = static_cast<std::int32_t>(whole);
  std::fstream out(result, std::ios::binary | std::ios::in | std::ios::out);
  out.seekp(rows->count_at);
  out.write(reinterpret_cast<const char*>(&count), sizeof count);
}

}  // namespace articula
