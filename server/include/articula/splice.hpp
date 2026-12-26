#pragma once

#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace articula {

struct Token {
  std::string_view text;
  std::size_t at;  // its first byte
};

// A file's words and comments, apart. Strings and 'quoted names' are one word each.
struct Lexed {
  std::vector<Token> code;
  std::vector<Token> comments;
};

// nullopt: a comment, string or quoted name that never ends
std::optional<Lexed> lex(std::string_view s);

// A letter, digit or `_`
bool word_byte(char c);

// `model`, `package`, `function`, `operator`…: a word that makes what follows a class
bool opens_a_class(std::string_view word);

// A word of Modelica's own, which no name can be
bool keyword(std::string_view word);

// `partial`, `encapsulated`…: a word before the one that opens a class, `final` too
bool class_prefix(std::string_view word);

// The word closing the bracket at `open`, or code.size(); `code`: words, each with its `text`.
template <class Words>
std::size_t closing(const Words& code, std::size_t open) {
  int depth = 0;
  for (std::size_t i = open; i < code.size(); ++i) {
    const std::string_view t = code[i].text;
    if (t == "(" || t == "{" || t == "[") ++depth;
    else if ((t == ")" || t == "}" || t == "]") && --depth == 0) return i;
  }
  return code.size();
}

// What a save writes into a .mo file that is there (#414): `file` with its class `model` replaced by the one in
// `saved` (omc's text for that class alone), and every other byte as it was: other classes, what stands between
// them, the `within` line, a BOM. The new class takes the file's CRLF. Throws `articula.msg.save-unplaced` when the
// file can't be told apart into its classes or holds no such class, and `articula.msg.save-comment` when omc moved a
// comment of the class out of it: writing then would lose something.
std::string with_class(std::string_view file, std::string_view saved, std::string_view model, std::string_view path);

// `file` with only its top-level class `name`: what stands before the first class (a BOM, `within`, the file's opening
// comments), the comments over that class, and the class. The file as it is when it holds no other class, or can't be
// told apart into its classes.
std::string only_class(std::string_view file, std::string_view name);

// One item of a class's Icon(graphics = {...}) as its own text has it, by where it stands. What moves with it: the
// comments on the lines before it (`lead`), the item itself (`code`) and a comment ending its line (`trail`). An empty
// range is where such a comment would stand.
struct Graphic {
  struct Range {
    std::size_t begin, end;
  };
  Range lead, code, trail;
};

// The items of the list whose `{` is the byte `open` of `text`. Nullopt: there are none, or it can't be told apart.
std::optional<std::vector<Graphic>> list_items(std::string_view text, std::size_t open);

// `text` with the item `from[i]` in the place of item `i`, for every item, and every other byte as it was. A `//`
// comment that lands where code follows it gets the line break it needs.
std::string reordered(std::string_view text, const std::vector<Graphic>& items, const std::vector<std::size_t>& from);

}  // namespace articula
