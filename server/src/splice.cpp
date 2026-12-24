#include "articula/splice.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <map>
#include <optional>
#include <set>
#include <vector>

#include "articula/said.hpp"

namespace articula {

bool word_byte(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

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

bool opens_a_class(std::string_view word) {
  static constexpr std::array<std::string_view, 10> words = {
      "class", "model", "record", "block", "connector", "type", "package", "function", "operator", "optimization"};
  return std::ranges::find(words, word) != words.end();
}

bool keyword(std::string_view word) {
  static const std::set<std::string_view> words = {
      "algorithm",    "and",           "annotation",  "block",     "break",      "class",     "connect",  "connector",
      "constant",     "constrainedby", "der",         "discrete",  "each",       "else",      "elseif",   "elsewhen",
      "encapsulated", "end",           "enumeration", "equation",  "expandable", "extends",   "external", "false",
      "final",        "flow",          "for",         "function",  "if",         "import",    "impure",   "in",
      "initial",      "inner",         "input",       "loop",      "model",      "not",       "operator", "or",
      "outer",        "output",        "package",     "parameter", "partial",    "protected", "public",   "pure",
      "record",       "redeclare",     "replaceable", "return",    "stream",     "then",      "true",     "type",
      "when",         "while",         "within"};
  return words.contains(word);
}

namespace {

// A top-level class: its own name, and its bytes from its first word (`final` included) to the `;` after it.
struct Class {
  std::string_view name;
  std::size_t begin, end;
};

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

std::size_t closing(const std::vector<Token>& code, std::size_t open) {
  int depth = 0;
  for (std::size_t i = open; i < code.size(); ++i) {
    const std::string_view t = code[i].text;
    if (t == "(" || t == "{" || t == "[") ++depth;
    else if ((t == ")" || t == "}" || t == "]") && --depth == 0) return i;
  }
  return code.size();
}

namespace {

// The bracket after the word `word` among the arguments of the bracket at `open` (`then` past a `=`), or code.size().
std::size_t argument(const std::vector<Token>& code, std::size_t open, std::string_view word, std::string_view then) {
  const std::size_t close = closing(code, open);
  for (std::size_t i = open + 1; i < close; ++i) {
    const std::string_view t = code[i].text;
    if (t == "(" || t == "{" || t == "[") {
      i = closing(code, i);
      continue;
    }
    std::size_t next = i + 1;
    if (next < close && code[next].text == "=") ++next;
    if (t == word && next < close && code[next].text == then) return next;
  }
  return code.size();
}

}  // namespace

std::optional<std::vector<Graphic>> icon_graphics(std::string_view text, std::string_view name) {
  const std::optional<Lexed> lexed = lex(text);
  if (!lexed) return std::nullopt;
  const std::vector<Token>& code = lexed->code;
  const auto at = [&](std::size_t i) { return i < code.size() ? code[i].text : std::string_view(); };
  // the class's own annotation stands alone (not after a declaration) and its `end name;` follows it
  const auto alone = [&](std::size_t i) {
    const std::string_view before = at(i - 1);
    if (before == ";" || before == "equation" || before == "algorithm" || before == "public" || before == "protected")
      return true;
    return before == name || (before.starts_with('"') && at(i - 2) == name);  // a class with no elements
  };
  std::size_t annotation = code.size();
  for (std::size_t i = 1; i < code.size(); ++i) {
    if (at(i) != "annotation" || at(i + 1) != "(" || !alone(i)) continue;
    const std::size_t close = closing(code, i + 1);
    if (at(close + 1) == ";" && at(close + 2) == "end" && at(close + 3) == name && at(close + 4) == ";")
      annotation = i + 1;
  }
  if (annotation == code.size()) return std::nullopt;
  const std::size_t icon = argument(code, annotation, "Icon", "(");
  if (icon == code.size()) return std::nullopt;
  const std::size_t list = argument(code, icon, "graphics", "{");
  if (list == code.size()) return std::nullopt;
  return list_items(text, code[list].at);
}

std::optional<std::vector<Graphic>> list_items(std::string_view text, std::size_t open) {
  const std::optional<Lexed> lexed = lex(text);
  if (!lexed) return std::nullopt;
  const std::vector<Token>& code = lexed->code;
  const auto at = [&](std::size_t i) { return i < code.size() ? code[i].text : std::string_view(); };
  const auto list = static_cast<std::size_t>(std::ranges::find(code, open, &Token::at) - code.begin());
  const std::size_t list_end = closing(code, list);
  if (list_end == code.size()) return std::nullopt;

  const auto after = [&](std::size_t token) { return code[token].at + code[token].text.size(); };
  // the comment ending the line that goes on at `from`: its end, else `from`
  const auto ends_line = [&](std::size_t from) {
    for (const Token& comment : lexed->comments) {
      if (comment.at < from) continue;
      if (text.substr(from, comment.at - from).find_first_not_of(" \t") != std::string_view::npos) break;
      std::size_t end = comment.at + comment.text.size();
      if (comment.text.ends_with('\r')) --end;
      const std::size_t next = text.find_first_not_of(" \t", end);
      if (next == std::string_view::npos || text[next] == '\n' || text[next] == '\r') return end;
      break;
    }
    return from;
  };

  std::vector<Graphic> out;
  std::size_t separator = list;  // the `{` or `,` before the item
  for (std::size_t i = list + 1; i < list_end; ++i) {
    const std::size_t first = i;
    for (; i < list_end && at(i) != ","; ++i)
      if (at(i) == "(" || at(i) == "{" || at(i) == "[") i = closing(code, i);
    const std::size_t begin = code[first].at, end = after(i - 1);
    const std::size_t skip = ends_line(after(separator));  // the line's comment before: not this item's
    std::size_t lead = begin;
    for (const Token& comment : lexed->comments)
      if (comment.at >= skip && comment.at < begin) {
        lead = comment.at;
        break;
      }
    const std::size_t tail = i < list_end ? after(i) : end;
    out.push_back({{lead, begin}, {begin, end}, {tail, ends_line(tail)}});
    separator = i;
  }
  return out;
}

std::string reordered(std::string_view text, const std::vector<Graphic>& items, const std::vector<std::size_t>& from) {
  const auto cut = [&](Graphic::Range r) { return text.substr(r.begin, r.end - r.begin); };
  const std::string_view newline = text.find("\r\n") != std::string_view::npos ? "\r\n" : "\n";
  std::string out;
  std::size_t done = 0;
  const auto put = [&](Graphic::Range place, std::string_view what) {
    out.append(text.substr(done, place.begin - done)).append(what);
    done = place.end;
  };
  for (std::size_t i = 0; i < items.size(); ++i) {
    const Graphic &place = items[i], &item = items[from[i]];
    put(place.lead, cut(item.lead));
    put(place.code, cut(item.code));
    put(place.trail, cut(item.trail));
    if (cut(item.trail).find("//") == std::string_view::npos) continue;
    const std::size_t next = text.find_first_not_of(" \t", done);
    if (next == std::string_view::npos || text[next] == '\n' || text[next] == '\r') continue;
    const std::size_t line = text.rfind('\n', place.code.begin) + 1;  // npos + 1: the first line
    out.append(newline).append(text.substr(line, text.find_first_not_of(" \t", line) - line));
    done = next;  // the space that stood before that code is the indent's now
  }
  out.append(text.substr(done));
  return out;
}

std::string only_class(std::string_view file, std::string_view name) {
  const std::optional<Lexed> text = lex(file);
  const auto found = text ? classes(text->code) : std::nullopt;
  if (!found || found->size() < 2) return std::string(file);
  const auto one = std::ranges::find(*found, name, &Class::name);
  if (one == found->end()) return std::string(file);
  std::string out(file.substr(0, found->front().begin));
  if (one != found->begin()) {  // the comments over it: from the line after the class before it ends
    const std::size_t at = file.find_first_not_of("\r\n", file.find('\n', std::prev(one)->end));
    if (at < one->begin) out += file.substr(at, one->begin - at);
  }
  out += file.substr(one->begin, one->end - one->begin);
  out += file.find("\r\n") != std::string_view::npos ? "\r\n" : "\n";
  return out;
}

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
