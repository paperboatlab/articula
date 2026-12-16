#include "articula/splice.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <map>
#include <optional>
#include <vector>

#include "articula/said.hpp"

namespace articula {
namespace {

struct Token {
  std::string_view text;
  std::size_t at;
};

// A file's words and comments, apart. Strings and 'quoted names' are one word each.
struct Lexed {
  std::vector<Token> code;
  std::vector<Token> comments;
};

bool word_byte(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

// nullopt: a comment, string or quoted name that never ends
std::optional<Lexed> lex(std::string_view s) {
  Lexed out;
  std::size_t i = s.starts_with("\xEF\xBB\xBF") ? 3 : 0;
  while (i < s.size()) {
    const char c = s[i];
    std::size_t end = i + 1;
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
      continue;
    }
    if (s.substr(i, 2) == "//") {
      end = std::min(s.find('\n', i), s.size());
      out.comments.push_back({s.substr(i, end - i), i});
    } else if (s.substr(i, 2) == "/*") {
      end = s.find("*/", i + 2);
      if (end == std::string_view::npos) return std::nullopt;
      end += 2;
      out.comments.push_back({s.substr(i, end - i), i});
    } else {
      if (c == '"' || c == '\'') {
        while (end < s.size() && s[end] != c) end += s[end] == '\\' ? 2 : 1;
        if (end >= s.size()) return std::nullopt;
        ++end;
      } else if (word_byte(c)) {
        while (end < s.size() && word_byte(s[end])) ++end;
      }
      out.code.push_back({s.substr(i, end - i), i});
    }
    i = end;
  }
  return out;
}

// A top-level class: its own name, and its bytes from its first word (`final` included) to the `;` after it.
struct Class {
  std::string_view name;
  std::size_t begin, end;
};

bool opens_a_class(std::string_view word) {
  static constexpr std::array<std::string_view, 10> words = {
      "class", "model", "record", "block", "connector", "type", "package", "function", "operator", "optimization"};
  return std::ranges::find(words, word) != words.end();
}

bool prefix(std::string_view word) {
  return word == "final" || word == "encapsulated" || word == "partial" || word == "expandable" || word == "pure" ||
         word == "impure";
}

// nullopt: the file isn't `within` lines and classes, one after another
std::optional<std::vector<Class>> classes(const std::vector<Token>& code) {
  const auto at = [&](std::size_t i) { return i < code.size() ? code[i].text : std::string_view(); };
  std::vector<Class> out;
  for (std::size_t i = 0; i < code.size(); ++i) {
    if (at(i) == "within") {
      while (i < code.size() && at(i) != ";") ++i;
      continue;
    }
    const std::size_t begin = code[i].at;
    bool keyword = false;
    for (; prefix(at(i)) || opens_a_class(at(i)); ++i) keyword = keyword || opens_a_class(at(i));
    if (at(i) == "extends") ++i;
    const std::string_view name = at(i++);
    if (!keyword || name.empty()) return std::nullopt;
    if (at(i) == "=") {  // a short class ends at its own `;`
      for (int depth = 0; i < code.size() && !(depth == 0 && at(i) == ";"); ++i) {
        if (at(i) == "(" || at(i) == "[" || at(i) == "{") ++depth;
        if (at(i) == ")" || at(i) == "]" || at(i) == "}") --depth;
      }
    } else {  // a long one at `end Name;`, past any class of the same name inside it
      for (int open = 1; i < code.size(); ++i) {
        if (at(i) == "end" && at(i + 1) == name && at(i + 2) == ";") {
          if (--open == 0) {
            i += 2;
            break;
          }
        } else if (opens_a_class(at(i))) {
          const std::size_t named = at(i + 1) == "extends" ? i + 2 : i + 1;
          if (at(named) == name && at(named + 1) != "=") ++open;
        }
      }
    }
    if (i >= code.size()) return std::nullopt;
    out.push_back({name, begin, code[i].at + 1});
  }
  return out;
}

// How often each comment stands inside a class and outside it, whatever its spacing: omc indents them anew.
std::array<std::map<std::string, int>, 2> comments_of(const Lexed& text, const Class& cls) {
  std::array<std::map<std::string, int>, 2> out;
  for (const Token& comment : text.comments) {
    std::string words(comment.text);
    std::erase_if(words, [](char c) { return std::isspace(static_cast<unsigned char>(c)); });
    ++out[comment.at >= cls.begin && comment.at < cls.end ? 0 : 1][words];
  }
  return out;
}

}  // namespace

std::string with_class(std::string_view file, std::string_view saved, std::string_view model, std::string_view path) {
  const auto unplaced = [&] {
    return say("articula.msg.save-unplaced", {{"model", std::string(model)}, {"path", std::string(path)}});
  };
  const auto named = [&](const Class& c) {
    return model.ends_with(c.name) && (model.size() == c.name.size() || model[model.size() - c.name.size() - 1] == '.');
  };
  const std::optional<Lexed> old_text = lex(file), new_text = lex(saved);
  if (!old_text || !new_text) throw unplaced();
  const auto old_classes = classes(old_text->code), new_classes = classes(new_text->code);
  if (!old_classes || !new_classes || new_classes->size() != 1 || !named(new_classes->front()) ||
      std::ranges::count_if(*old_classes, named) != 1)
    throw unplaced();
  const Class was = *std::ranges::find_if(*old_classes, named), now = new_classes->front();

  auto [had, around] = comments_of(*old_text, was);
  auto [kept, outside] = comments_of(*new_text, now);
  for (const auto& [comment, times] : had)
    if (kept[comment] < times && outside[comment] > around[comment])
      throw say("articula.msg.save-comment", {{"model", std::string(model)}, {"comment", comment}});

  std::string piece(saved.substr(now.begin, now.end - now.begin));
  if (const auto line = file.find('\n'); line != std::string_view::npos && line > 0 && file[line - 1] == '\r') {
    std::erase(piece, '\r');
    for (std::size_t at = 0; (at = piece.find('\n', at)) != std::string::npos; at += 2) piece.insert(at, 1, '\r');
  }
  return std::string(file.substr(0, was.begin)) + piece + std::string(file.substr(was.end));
}

}  // namespace articula
