#pragma once

// Small text helpers the server's files share (internal: not under include/). omc's answers and Modelica's text
// come through them: a value trimmed, unquoted, read as a number, split at its top-level `=`.

#include <cctype>
#include <charconv>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>

#if defined(_LIBCPP_VERSION) && !(defined(__cpp_lib_to_chars) && __cpp_lib_to_chars >= 201611L)
#define ARTICULA_STRTOD_L 1  // libc++ before LLVM 20 has no std::from_chars for a double: strtod_l in the C locale
#endif
#ifdef ARTICULA_STRTOD_L
#include <cerrno>
#include <cstdlib>
#include <xlocale.h>
#endif

namespace articula {

// std::from_chars for a double (decimal or scientific, an optional leading minus), where libc++ has none.
inline std::from_chars_result double_from_chars(const char* first, const char* last, double& v) {
#ifdef ARTICULA_STRTOD_L
  // strtod also takes what from_chars refuses: leading space, a plus, hex
  const std::string_view s(first, static_cast<std::size_t>(last - first));
  const std::size_t at = s.starts_with('-') ? 1 : 0;
  if (s.size() == at ||
      !(std::isdigit(static_cast<unsigned char>(s[at])) || s[at] == '.' || s[at] == 'i' || s[at] == 'I' ||
        s[at] == 'n' || s[at] == 'N') ||
      s.substr(at).starts_with("0x") || s.substr(at).starts_with("0X"))
    return {first, std::errc::invalid_argument};
  static const locale_t c_locale = newlocale(LC_ALL_MASK, "C", nullptr);
  const std::string copy(s);
  char* end = nullptr;
  errno = 0;
  const double d = strtod_l(copy.c_str(), &end, c_locale);
  if (end == copy.c_str()) return {first, std::errc::invalid_argument};
  const char* ptr = first + (end - copy.c_str());
  if (errno == ERANGE) return {ptr, std::errc::result_out_of_range};
  v = d;
  return {ptr, std::errc()};
#else
  return std::from_chars(first, last, v);
#endif
}

// `s` without the white space at either end.
inline std::string trim(std::string_view s) {
  std::size_t a = 0;
  std::size_t b = s.size();
  while (a < b && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
  while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
  return std::string(s.substr(a, b - a));
}

// `s` trimmed, without the quotes around it, however many times omc quoted it ("…" or \"…\").
inline std::string unquote_all(std::string s) {
  for (;;) {
    s = trim(s);
    if (s.size() >= 4 && s.starts_with("\\\"") && s.ends_with("\\\"")) {
      s = s.substr(2, s.size() - 4);
      continue;
    }
    if (s.size() >= 2 && s.front() == '"' && s.back() == '"') {
      s = s.substr(1, s.size() - 2);
      continue;
    }
    break;
  }
  return s;
}

// A .mo file's text as omc reads it: no BOM and no CR.
inline std::string as_read(std::string text) {
  if (text.starts_with("\xEF\xBB\xBF")) text.erase(0, 3);
  std::erase(text, '\r');
  return text;
}

// A class's last name: Modelica.Blocks.Sources.Step → Step.
inline std::string short_name(std::string_view cls) {
  const auto dot = cls.rfind('.');
  return std::string(dot == std::string_view::npos ? cls : cls.substr(dot + 1));
}

// `text` as a number when all of it is one.
inline std::optional<double> parse_num(std::string_view text) {
  const std::string t = trim(text);
  if (t.empty() || t == "-") return std::nullopt;
  double v = 0.0;
  const char* end = t.data() + t.size();
  auto [p, ec] = double_from_chars(t.data(), end, v);
  if (ec != std::errc() || p != end) return std::nullopt;
  return v;
}

// `name = value` split at its `=` outside strings, brackets and comparisons; none when there is no such `=`.
inline std::optional<std::pair<std::string, std::string>> split_named(std::string_view atom) {
  int depth = 0;
  for (std::size_t i = 0; i < atom.size(); ++i) {
    const char c = atom[i];
    if (c == '"') {
      for (++i; i < atom.size() && atom[i] != '"'; ++i)
        if (atom[i] == '\\') ++i;
    } else if (c == '(' || c == '{') {
      ++depth;
    } else if (c == ')' || c == '}') {
      if (depth > 0) --depth;
    } else if (c == '=' && depth == 0) {
      if (i > 0 && (atom[i - 1] == '=' || atom[i - 1] == '!' || atom[i - 1] == '<' || atom[i - 1] == '>')) continue;
      if (i + 1 < atom.size() && atom[i + 1] == '=') continue;
      return std::make_pair(trim(atom.substr(0, i)), trim(atom.substr(i + 1)));
    }
  }
  return std::nullopt;
}

}  // namespace articula
