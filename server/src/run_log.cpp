#include "run_log.hpp"

#include <algorithm>
#include <fstream>
#include <optional>
#include <set>
#include <sstream>
#include <string_view>
#include <system_error>

#include "articula/splice.hpp"
#include "text.hpp"

namespace articula {

namespace fs = std::filesystem;
using nlohmann::json;

namespace {

constexpr std::streamoff kMost = 65536;  // bytes read at a time, the newest

// A line as the program writes it: `STREAM | level | text`, and what continues one, `| | | text`, whose stream is "".
struct Line {
  std::string stream, level, text;
};
std::optional<Line> line_of(std::string_view line) {
  static const std::set<std::string_view> levels = {"error", "assert", "warning", "info", "debug", "unknown"};
  const auto first = line.find('|'), second = first == line.npos ? first : line.find('|', first + 1);
  if (second == line.npos) return std::nullopt;
  Line out{trim(line.substr(0, first)), trim(line.substr(first + 1, second - first - 1)), ""};
  std::string_view text = line.substr(second + 1);
  if (out.stream.empty() && out.level.empty()) {
    if (const auto third = text.find('|'); third == text.npos || !trim(text.substr(0, third)).empty())
      return std::nullopt;
    text.remove_prefix(std::min(text.find_first_not_of(" |"), text.size()));
  } else if (!levels.contains(out.level) || out.stream.empty() || !std::ranges::all_of(out.stream, word_byte)) {
    return std::nullopt;
  }
  out.text = trim(text);
  return out;
}

bool starts_a_message(std::string_view line) {
  const auto read = line_of(line);
  return read && !read->stream.empty();
}

}  // namespace

json run_messages(const std::string& log) {
  json out = json::array();
  bool kept = false;  // whether the last line that starts a message is one here: what continues it goes with it
  std::istringstream in(log);
  for (std::string whole; std::getline(in, whole);) {
    const auto line = line_of(whole);
    if (line && line->stream.empty()) {
      if (kept) out.back()["text"] = out.back()["text"].get<std::string>() + "\n" + line->text;
      continue;
    }
    const std::string text = line ? line->text : trim(whole), level = line ? line->level : "info";
    kept = !text.empty() && !(line && line->stream == "LOG_SUCCESS");
    if (kept)
      out.push_back({{"level", level == "error" || level == "warning" ? level
                               : level == "assert"                    ? "error"
                                                                      : "info"},
                     {"text", text}});
  }
  return out;
}

void RunLog::starts(const fs::path& file) {
  const std::lock_guard lock(mutex_);
  std::error_code ec;
  fs::remove(file, ec);
  file_ = file;
  read_ = 0;
  program_ = false;
}

json RunLog::news() {
  const std::lock_guard lock(mutex_);
  if (file_.empty()) return json::array();
  std::ifstream in(file_, std::ios::binary);
  if (!in.seekg(0, std::ios::end)) return json::array();
  const std::streamoff size = in.tellg();
  if (size < read_) read_ = 0, program_ = false;  // written anew
  const bool skipped = size - read_ > kMost;
  const std::streamoff from = skipped ? size - kMost : read_;
  in.seekg(from);
  std::string text(static_cast<std::size_t>(size - from), '\0');
  in.read(text.data(), static_cast<std::streamsize>(text.size()));
  text.resize(static_cast<std::size_t>(in.gcount()));
  text.resize(text.rfind('\n') + 1);  // a line on its way waits for its end
  const std::streamoff end = from + static_cast<std::streamoff>(text.size());
  if (skipped) text.erase(0, text.find('\n') + 1);
  if (!program_) {  // the compiler's lines, so far: read again until the program's first one
    std::size_t at = 0;
    while (at < text.size() && !starts_a_message(std::string_view(text).substr(at, text.find('\n', at) - at)))
      at = text.find('\n', at) + 1;
    if (at >= text.size()) return json::array();
    text.erase(0, at);
    program_ = true;
  }
  read_ = end;
  return run_messages(text);
}

}  // namespace articula
