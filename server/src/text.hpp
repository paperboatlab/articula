#pragma once

// Small text helpers the server's files share (internal: not under include/). omc's answers and Modelica's text
// come through them: a value trimmed, unquoted, read as a number, split at its top-level `=`.

#include <cctype>
#include <charconv>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

namespace articula {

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
  auto [p, ec] = std::from_chars(t.data(), end, v);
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
