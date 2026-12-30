// A change made on the diagram, spliced into the file's own text (draw.hpp): each of the page's editing calls changes
// the declaration or annotation it names, and every other byte stays as it was.

#include "articula/draw.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <initializer_list>
#include <sstream>
#include <utility>

#include "articula/said.hpp"
#include "articula/splice.hpp"

namespace articula {
namespace {

constexpr std::size_t none = std::string_view::npos;
// How deep classes, statements or the parts of a name may stand in one another: far past any model, and well short of
// where following them would end the server
constexpr int deepest = 200;

Said broken() { return say("articula.msg.does-not-parse"); }
Said gone(std::string_view name) { return say("articula.msg.draw-gone", {{"name", std::string(name)}}); }
Said refused(const std::string& why) { return say("articula.msg.draw-refused", {{"why", why}}); }

// A text's words, asked for by their number
struct Code {
  std::string_view text;
  Lexed lexed;

  explicit Code(std::string_view s) : text(s) {
    std::optional<Lexed> got = lex(s);
    if (!got) throw broken();
    lexed = std::move(*got);
  }
  std::size_t size() const { return lexed.code.size(); }
  std::string_view at(std::size_t i) const { return i < size() ? lexed.code[i].text : std::string_view(); }
  std::size_t begin(std::size_t i) const { return lexed.code.at(i).at; }
  std::size_t end(std::size_t i) const { return begin(i) + lexed.code[i].text.size(); }
  // the words [from, to) without what stands between them: `R1 . p` is R1.p
  std::string joined(std::size_t from, std::size_t to) const {
    std::string out;
    for (std::size_t i = from; i < to; ++i) out += at(i);
    return out;
  }
};

bool opens(std::string_view w) { return w == "(" || w == "[" || w == "{"; }
bool closes(std::string_view w) { return w == ")" || w == "]" || w == "}"; }

// The bracket that closes the one at `i`
std::size_t closer(const Code& c, std::size_t i) {
  const std::size_t at = closing(c.lexed.code, i);
  if (at == c.size()) throw broken();
  return at;
}

// The first of `stops` at or after `i`, outside brackets
std::size_t find(const Code& c, std::size_t i, std::initializer_list<std::string_view> stops) {
  for (; i < c.size(); ++i) {
    const std::string_view w = c.at(i);
    if (std::ranges::find(stops, w) != stops.end()) return i;
    if (opens(w)) i = closer(c, i);
    else if (closes(w)) break;
  }
  throw broken();
}

// Whether a value may end with this word: a string or `if` after it is then the description or the condition
bool ends_operand(std::string_view w) {
  if (w.empty()) return false;
  if (closes(w) || w.front() == '"' || w.front() == '\'' || w == ".") return true;
  if (!word_byte(w.front())) return false;
  return w != "if" && w != "then" && w != "else" && w != "elseif" && w != "and" && w != "or" && w != "not";
}

// The word after the value that begins at `from`
std::size_t past_value(const Code& c, std::size_t from) {
  std::size_t i = from;
  for (; i < c.size(); ++i) {
    const std::string_view w = c.at(i);
    if (w == "," || w == ";" || w == "annotation" || w == "constrainedby" || closes(w)) break;
    if (i > from && (w == "if" || w.starts_with('"')) && ends_operand(c.at(i - 1))) break;
    if (opens(w)) i = closer(c, i);
  }
  if (i == from) throw broken();
  return i;
}

// A declaration, or one argument of a `(…)`: a name, then maybe modifiers, a value, a description, an annotation
struct Part {
  std::string name = {};                       // dotted; "" for a redeclaration, which nothing here changes
  std::size_t first = 0, end = 0;              // its words, [first, end)
  std::size_t named = 0;                       // past its name and subscripts, where `(` goes
  std::size_t open = none;                     // the `(` of its modifiers
  std::size_t value = none, value_end = none;  // the words of its value
  std::size_t when = none, when_end = none;    // the words of its condition
  std::size_t note = none;                     // the `(` of its annotation
};

Part part_at(const Code& c, std::size_t i) {
  Part p{.first = i};
  while (c.at(i) == "each" || c.at(i) == "final") ++i;
  if (c.at(i) == "redeclare" || c.at(i) == "replaceable") {
    p.end = find(c, i, {",", ")"});
    return p;
  }
  p.name = c.at(i++);
  if (p.name.empty()) throw broken();
  for (; c.at(i) == "."; i += 2) p.name.append(".").append(c.at(i + 1));
  if (c.at(i) == "[") i = closer(c, i) + 1;
  p.named = i;
  if (c.at(i) == "(") {
    p.open = i;
    i = closer(c, i) + 1;
  }
  if (c.at(i) == "=" || (c.at(i) == ":" && c.at(i + 1) == "=")) {
    p.value = i + (c.at(i) == "=" ? 1 : 2);
    i = p.value_end = past_value(c, p.value);
  }
  if (c.at(i) == "if") {
    p.when = i + 1;
    i = p.when_end = past_value(c, p.when);
  }
  while (c.at(i).starts_with('"') || c.at(i) == "+") ++i;
  if (c.at(i) == "annotation" && c.at(i + 1) == "(") {
    p.note = i + 1;
    i = closer(c, i + 1) + 1;
  }
  p.end = i;
  return p;
}

// The arguments of the `(` at `open`
std::vector<Part> arguments(const Code& c, std::size_t open) {
  std::vector<Part> out;
  for (std::size_t i = open + 1; c.at(i) != ")";) {
    out.push_back(part_at(c, i));
    i = out.back().end;
    if (c.at(i) == ",") ++i;
    else if (c.at(i) != ")") throw broken();
  }
  return out;
}

// --- the classes of a file ---

struct Clause {  // `parameter Real a = 1, b;`
  std::size_t first, type, semi;
  bool hidden;  // protected
  std::vector<Part> names;
  std::size_t note = none;  // the `(` of the annotation after its `constrainedby`
};

struct Piece {  // an element or a statement, or the word a section begins with; the first stands for the class's head
  std::size_t first, semi;
  char section;           // `p`ublic, protected (`h`), `e`quation, initial (`i`), `a`lgorithm
  std::string_view name;  // the first a declaration declares
};

struct Connect {
  std::size_t first, semi;
  std::string a, b;
  std::size_t block = none;  // the innermost it stands in
};

struct Block {  // an `if`, a `for` or a `when`
  std::size_t first, semi, parent;
  std::size_t inside = 0;  // how many statements stand in it, in all its branches; one that has its own counts once
};

struct Nested {  // a class in another, or in a file
  std::string_view name;
  std::size_t first, body, semi;  // its first word, past the prefixes of an element; where its body begins; its end
  bool brief = false;             // `connector In = input Real;`: it has no body, and begins after the `=`
};

struct Class {
  std::string within;  // of a file
  bool inherits = false;
  std::size_t from = 0;       // the byte its text begins at: 0 for the first of a file, whose comments are over it
  std::string_view more;      // the comments after it in a file, which are the class's to omc
  std::vector<Piece> pieces;  // but for `external` and the annotation
  std::vector<Clause> clauses;
  std::vector<Nested> classes;
  std::size_t last = none, last_semi = none;  // its last public element
  std::size_t kept = none, kept_semi = none;  // its last protected one
  std::size_t elements_end = none;            // where no public element can stand any more
  std::size_t sections = none;                // where no element can: equations and on
  std::size_t tail = none;                    // `external`, its annotation, or its `end`
  std::size_t note = none;                    // the `(` of its annotation
  std::vector<Connect> connects;              // each, inside a block too
  std::vector<Block> blocks;
  std::size_t statement = none, statement_semi = none;                  // the last of the statements read
  std::size_t equations = none, equation = none, equation_semi = none;  // the last `equation`, and its last one
  std::size_t end = none;                                               // its `end`
};

bool starts_section(const Code& c, std::size_t i) {
  const std::string_view w = c.at(i);
  return w == "public" || w == "protected" || w == "equation" || w == "algorithm" || w == "external" ||
         (w == "initial" && (c.at(i + 1) == "equation" || c.at(i + 1) == "algorithm"));
}

// The word after the `then` of the condition at `i` (an `if` inside the condition has a `then` of its own)
std::size_t past_then(const Code& c, std::size_t i) {
  for (int inner = 0;; ++i) {
    i = find(c, i, {"if", "then"});
    if (c.at(i) == "if") ++inner;
    else if (inner-- == 0) return i + 1;
  }
}

Connect connect_at(const Code& c, std::size_t i) {
  const std::size_t close = closer(c, i + 1), comma = find(c, i + 2, {","});
  return {.first = i, .semi = find(c, close + 1, {";"}), .a = c.joined(i + 2, comma), .b = c.joined(comma + 1, close)};
}

// The word that ends the equations or statements at `i`: a section, the class's annotation, an `end` or `else`.
// Each connect is noted in `cls`; `depth`: how many `if`s, `for`s and `when`s these stand in, `block`: the innermost.
std::size_t past_statements(const Code& c, std::size_t i, Class& cls, int depth, std::size_t block = none) {
  if (depth > deepest) throw broken();
  for (;;) {
    const std::string_view w = c.at(i);
    if (w.empty()) throw broken();
    if (starts_section(c, i) || w == "end" || w == "else" || w == "elseif" || w == "elsewhen" || w == "annotation")
      return i;
    const std::size_t first = i, own = cls.blocks.size();
    const bool loops = w == "for" || w == "while", opens = loops || w == "if" || w == "when";
    if (block != none) ++cls.blocks[block].inside;
    if (opens) cls.blocks.push_back({.first = first, .semi = none, .parent = block});
    if (loops) {
      i = past_statements(c, find(c, i + 1, {"loop"}) + 1, cls, depth + 1, own);
    } else if (opens) {
      do i = past_statements(c, past_then(c, i + 1), cls, depth + 1, own);
      while (c.at(i) == "elseif" || c.at(i) == "elsewhen");
      if (c.at(i) == "else") i = past_statements(c, i + 1, cls, depth + 1, own);
    } else if (w == "connect" && c.at(i + 1) == "(") {
      cls.connects.push_back(connect_at(c, i));
      cls.connects.back().block = block;
    }
    i = find(c, i, {";"});  // a plain statement's end, or the `;` after `end if`
    if (opens) cls.blocks[own].semi = i;
    if (depth == 0) {
      cls.statement = first, cls.statement_semi = i;
      cls.pieces.push_back({first, i, cls.pieces.back().section, {}});
    }
    ++i;
  }
}

bool prefixes_a_class(std::string_view w) {
  static constexpr std::array<std::string_view, 10> words = {
      "redeclare", "final", "inner", "outer", "replaceable", "encapsulated", "partial", "expandable", "pure", "impure"};
  return std::ranges::find(words, w) != words.end();
}

bool prefixes_a_component(std::string_view w) {
  static constexpr std::array<std::string_view, 12> words = {"redeclare",   "final",    "inner",  "outer",
                                                             "replaceable", "flow",     "stream", "discrete",
                                                             "parameter",   "constant", "input",  "output"};
  return std::ranges::find(words, w) != words.end();
}

Clause clause_at(const Code& c, std::size_t i, bool hidden) {
  Clause out{.first = i, .type = i, .semi = none, .hidden = hidden, .names = {}};
  while (prefixes_a_component(c.at(i))) ++i;
  out.type = i;
  if (c.at(i) == ".") ++i;  // the type: `.Modelica.Units.SI.Time[3]`
  for (++i; c.at(i) == "."; i += 2) {}
  if (c.at(i) == "[") i = closer(c, i) + 1;
  for (;; ++i) {
    out.names.push_back(part_at(c, i));
    i = out.names.back().end;
    if (c.at(i) != ",") break;
  }
  if (c.at(i) == "constrainedby") {
    i = find(c, i, {"annotation", ";"});
    if (c.at(i) == "annotation" && c.at(i + 1) == "(") out.note = i + 1;
    i = find(c, i, {";"});
  }
  if (c.at(i) != ";") throw broken();
  out.semi = i;
  return out;
}

// The class whose body begins at `i`; at the top of a file (`file`), the classes in it
Class body(const Code& c, std::size_t i, bool file, int depth = 0) {
  if (depth > deepest) throw broken();
  Class out;
  bool hidden = false;
  if (!file) out.pieces.push_back({i - 1, i - 1, 'p', {}});
  while (i < c.size() && (file || c.at(i) != "end")) {
    const std::string_view w = c.at(i);
    const bool note = w == "annotation" && c.at(i + 1) == "(";
    if ((note || starts_section(c, i)) && w != "public") {
      out.elements_end = std::min(out.elements_end, i);
      if (w != "protected") out.sections = std::min(out.sections, i);
    }
    if (note) out.note = i + 1;
    if (w == "external" || note) out.tail = std::min(out.tail, i);
    else if (starts_section(c, i)) out.pieces.push_back({i, i, w == "protected" ? 'h' : w[0], {}});
    if (w == "public" || w == "protected") {
      hidden = w == "protected";
      ++i;
    } else if (w == "equation") {
      out.equations = i;
      out.statement = out.statement_semi = none;
      i = past_statements(c, i + 1, out, 0);
      out.equation = out.statement, out.equation_semi = out.statement_semi;
    } else if (w == "algorithm") {
      i = past_statements(c, i + 1, out, 0);
    } else if (w == "initial" && starts_section(c, i)) {
      i = past_statements(c, i + 2, out, 0);
    } else if (w == "external" || note) {
      i = find(c, i, {";"}) + 1;
    } else {  // an element
      std::size_t semi = none, j = i;
      bool a_class = false;
      for (; prefixes_a_class(c.at(j)) || opens_a_class(c.at(j)); ++j) a_class = a_class || opens_a_class(c.at(j));
      if (w == "within" || w == "import" || w == "extends") {
        semi = find(c, i, {";"});
        if (w == "within") out.within = c.joined(i + 1, semi);
        out.inherits = out.inherits || w == "extends";
      } else if (a_class) {
        if (c.at(j) == "extends") ++j;
        const std::string_view name = c.at(j++);
        if (c.at(j) == "=") {
          semi = find(c, j, {";"});
          std::size_t first = i;
          while (prefixes_a_component(c.at(first))) ++first;
          out.classes.push_back({name, first, j + 1, semi, true});
        } else {
          if (c.at(j) == "(") j = closer(c, j) + 1;  // `model extends X(…)`
          while (c.at(j).starts_with('"') || c.at(j) == "+") ++j;
          const std::size_t end = body(c, j, false, depth + 1).end;
          if (c.at(end + 1) != name) throw broken();
          semi = find(c, end, {";"});
          std::size_t first = i;
          while (prefixes_a_component(c.at(first))) ++first;  // `replaceable`, `inner`: the element's, not the class's
          out.classes.push_back({name, first, j, semi});
        }
      } else {
        out.clauses.push_back(clause_at(c, i, hidden));
        semi = out.clauses.back().semi;
      }
      const bool declares = !out.clauses.empty() && out.clauses.back().first == i;
      out.pieces.push_back({i, semi, hidden ? 'h' : 'p', declares ? c.at(out.clauses.back().names[0].first) : ""});
      if (hidden) out.kept = i, out.kept_semi = semi;
      else out.last = i, out.last_semi = semi;
      i = semi + 1;
    }
  }
  if (!file) {
    if (c.at(i) != "end") throw broken();
    out.end = i;
    out.elements_end = std::min(out.elements_end, i);
    out.sections = std::min(out.sections, i);
    out.tail = std::min(out.tail, i);
  }
  return out;
}

// A class of one line, which has only an annotation to change
Class brief(const Code& c, const Nested& cls) {
  Class out;
  out.end = cls.semi;
  const std::size_t note = find(c, cls.body, {"annotation", ";"});
  if (c.at(note) == "annotation" && c.at(note + 1) == "(") out.note = note + 1;
  return out;
}

// The class `model` of the file: its `within` and the classes it is nested in name it. `noted`: only its annotation is
// asked for, which a class of one line has, too.
Class class_of(const Code& c, std::string_view model, bool noted = false) {
  Class at = body(c, 0, true);
  std::string_view left = model;
  if (!at.within.empty()) {
    if (!left.starts_with(at.within + ".")) throw gone(model);
    left.remove_prefix(at.within.size() + 1);
  }
  for (bool file = true; !left.empty(); file = false) {
    const std::string_view name = left.substr(0, left.find('.'));
    left.remove_prefix(std::min(left.size(), name.size() + 1));
    const auto it = std::ranges::find(at.classes, name, &Nested::name);
    if (it == at.classes.end() || (it->brief && !(noted && left.empty()))) throw gone(model);
    const std::size_t from = file && it == at.classes.begin() ? 0 : c.begin(it->first), past = c.end(it->semi);
    const std::size_t next = std::next(it) == at.classes.end() ? c.text.size() : c.begin(std::next(it)->first);
    at = it->brief ? brief(c, *it) : body(c, it->body, false);
    at.from = from;
    if (file) at.more = c.text.substr(past, next - past);
  }
  return at;
}

// The declaration of `name` in the class: its statement, and which of the statement's names it is
std::pair<const Clause*, std::size_t> declaration(const Class& cls, std::string_view name) {
  for (const Clause& clause : cls.clauses)
    for (std::size_t i = 0; i < clause.names.size(); ++i)
      if (clause.names[i].name == name) return {&clause, i};
  return {nullptr, 0};
}

// --- the text, changed ---

std::string newline(const Code& c) { return c.text.find("\r\n") != none ? "\r\n" : "\n"; }

std::size_t line_start(const Code& c, std::size_t at) {
  const std::size_t before = at == 0 ? none : c.text.rfind('\n', at - 1);
  if (before != none) return before + 1;
  return c.text.starts_with("\xEF\xBB\xBF") ? 3 : 0;
}

// The blank that begins the line `at` is on
std::string indent(const Code& c, std::size_t at) {
  const std::size_t from = line_start(c, at);
  return std::string(c.text.substr(from, std::min(c.text.find_first_not_of(" \t", from), c.text.size()) - from));
}

bool starts_line(const Code& c, std::size_t at) { return line_start(c, at) + indent(c, at).size() == at; }

// Past the comments that end the line going on at `at`
std::size_t past_comments(const Code& c, std::size_t at) {
  for (const Token& comment : c.lexed.comments) {
    if (comment.at < at) continue;
    if (c.text.substr(at, comment.at - at).find_first_not_of(" \t") != none) break;
    at = comment.at + comment.text.size() - (comment.text.ends_with('\r') ? 1 : 0);
  }
  return at;
}

// The text with [from, to) replaced by `with`; a comment that was in there stays, after it
std::string replaced(const Code& c, std::size_t from, std::size_t to, std::string_view with) {
  constexpr std::string_view blank = " \t\r\n";
  const std::string broke = newline(c) + indent(c, from);  // what a `//` comment needs after it
  const bool line_goes_on = to < c.text.size() && c.text[to] != '\r' && c.text[to] != '\n';
  std::string put(with);
  bool broken_last = false;
  for (const Token& comment : c.lexed.comments) {
    if (comment.at < from || comment.at >= to) continue;
    std::string_view words = comment.text;
    if (words.ends_with('\r')) words.remove_suffix(1);
    const char before = !put.empty() ? put.back() : from > 0 ? c.text[from - 1] : '\n';
    if (blank.find(before) == none) put += ' ';
    put += words;
    broken_last = words.starts_with("//");
    if (broken_last) put += broke;
  }
  if (broken_last && !line_goes_on) put.erase(put.size() - broke.size());
  else if (put.ends_with("*/") && line_goes_on && (word_byte(c.text[to]) || c.text[to] == '\'')) put += ' ';
  return std::string(c.text.substr(0, from)).append(put).append(c.text.substr(to));
}

// The bytes [from, to) without their comments
std::string bare(const Code& c, std::size_t from, std::size_t to) {
  std::string out;
  for (const Token& comment : c.lexed.comments) {
    if (comment.at < from || comment.at >= to) continue;
    out += c.text.substr(from, comment.at - from);
    from = comment.at + comment.text.size();
    if (from == to || out.empty()) continue;
    if (out.back() == ' ' && c.text[from] == ' ') ++from;
    else if (word_byte(out.back()) && word_byte(c.text[from])) out += ' ';
  }
  return out.append(c.text.substr(from, to - from));
}

// The text with `put` at `at`; what follows on the line goes to the next where `put` ends in a `//` comment
std::string put_at(const Code& c, std::size_t at, std::string put) {
  const std::size_t next = c.text.find_first_not_of(" \t\r", at);
  const std::vector<Token> comments = Code(put).lexed.comments;
  if (next != none && c.text[next] != '\n' && !comments.empty() && comments.back().text.starts_with("//") &&
      put.find('\n', comments.back().at) == none)
    put += newline(c) + indent(c, at);
  return replaced(c, at, at, put);
}

// The text without the statement [first, semi]: with its whole line, when it has one to itself
std::string without_statement(const Code& c, std::size_t first, std::size_t semi) {
  std::size_t from = c.begin(first), to = c.end(semi);
  if (std::ranges::any_of(c.lexed.comments, [&](const Token& t) { return t.at >= from && t.at < to; }))
    return replaced(c, from, to, "");
  const std::size_t next = c.text.find_first_not_of(" \t", to);
  if (!starts_line(c, from)) {  // after other code: the blank before it goes too
    from = c.text.find_last_not_of(" \t", from - 1) + 1;
  } else if (next == none || c.text[next] == '\n' || c.text[next] == '\r') {
    from = line_start(c, from);
    to = std::min(c.text.find('\n', to), c.text.size() - 1) + 1;
  } else {
    to = next;  // what follows keeps the line's indent
  }
  return std::string(c.text.substr(0, from)).append(c.text.substr(to));
}

// The text without item `i` of the list `a, b, c`, and its comma
std::string without_item(const Code& c, const std::vector<Part>& list, std::size_t i) {
  const bool last = i + 1 == list.size();
  return replaced(c, last ? c.end(list[i - 1].end - 1) : c.begin(list[i].first),
                  last ? c.end(list[i].end - 1) : c.begin(list[i + 1].first), "");
}

// The text with the argument `name` of the `(` at `open` written as `with`: replaced, else added
std::string with_argument(const Code& c, std::size_t open, std::string_view name, const std::string& with) {
  const std::vector<Part> list = arguments(c, open);
  for (const Part& p : list)
    if (p.name == name) return replaced(c, c.begin(p.first), c.end(p.end - 1), with);
  const std::size_t at = list.empty() ? c.end(open) : c.end(list.back().end - 1);
  return replaced(c, at, at, list.empty() ? with : ", " + with);
}

// --- the page's calls ---

bool is_name(std::string_view w) {
  return !w.empty() && std::ranges::all_of(w, word_byte) && !std::isdigit(static_cast<unsigned char>(w[0]));
}

// Whether the words [from, to) name a connector: `u`, `R1.p`, `sum.u[3]`
bool names_connector(const Code& c, std::size_t from, std::size_t to) {
  if (from >= to || !is_name(c.at(from))) return false;
  std::size_t at = from + 1;
  while (at < to) {
    if (c.at(at) == "." && is_name(c.at(at + 1))) at += 2;
    else if (c.at(at) == "[") at = closer(c, at) + 1;
    else return false;
  }
  return true;
}

struct Call {
  Code code;
  std::string_view name;
  std::vector<std::pair<std::size_t, std::size_t>> args;  // each one's words, [from, to)

  explicit Call(std::string_view expr) : code(expr), name(code.at(0)) {
    if (code.at(1) != "(") throw refused("that is no editing call");
    for (std::size_t i = 2;; ++i) {
      const std::size_t stop = find(code, i, {",", ")"});
      args.emplace_back(i, stop);
      i = stop;
      if (code.at(i) != ")") continue;
      if (i + 1 != code.size()) throw refused("that is no editing call");  // one call, and nothing behind it
      break;
    }
  }
  std::string arg(std::size_t i) const { return i < args.size() ? code.joined(args[i].first, args[i].second) : ""; }
  // the argument as it was written
  std::string_view raw(std::size_t i) const {
    if (i >= args.size() || args[i].first == args[i].second) throw refused("the call is missing an argument");
    return code.text.substr(code.begin(args[i].first), code.end(args[i].second - 1) - code.begin(args[i].first));
  }
  // what `$Code(…)`, the argument `i`, holds; `modification=$Code(…)` too
  std::string_view held(std::size_t i) const {
    std::string_view all = raw(i);
    if (all.starts_with("modification=")) all.remove_prefix(all.find('=') + 1);
    if (!all.starts_with("$Code(") || !all.ends_with(")")) throw refused("that is no modification");
    return all.substr(6, all.size() - 7);
  }
  // addComponent with the part's values, `modification=$Code((k = 2))`, before its annotation
  bool valued() const { return args.size() > 3 && code.at(args[3].first) == "modification"; }
  bool is_connector(std::size_t i) const {
    return i < args.size() && names_connector(code, args[i].first, args[i].second);
  }
  // the record of `annotate=Placement(…)`, the argument `i`
  Part annotation(std::size_t i) const {
    if (i >= args.size() || code.at(args[i].first) != "annotate") throw refused("the call has no annotation");
    return part_at(code, args[i].first + 2);
  }
};

// `Modelica.Blocks.Gain`
bool is_path(std::string_view w) {
  for (int parts = 0; parts < deepest; ++parts) {
    const std::size_t dot = w.find('.');
    if (dot == none) return is_name(w);
    if (!is_name(w.substr(0, dot))) return false;
    w.remove_prefix(dot + 1);
  }
  throw broken();
}

// One of the page's annotation records as omc writes it: `transformation=transformation(…)` is `transformation(…)`,
// and a space stands on each side of `=` and after a comma
std::string written(const Code& c, const Part& p) {
  const std::size_t from = p.value != none && c.at(p.value) == p.name ? p.value : p.first;
  std::string out;
  for (std::size_t i = from; i < p.end; ++i) {
    if (i > from && (c.at(i) == "=" || c.at(i - 1) == "=" || c.at(i - 1) == ",")) out += ' ';
    out += c.at(i);
  }
  return out;
}

// `Placement(…)` with each of its records written so
std::string record(const Code& c, const Part& p) {
  if (p.open == none) throw refused("the annotation is empty");
  std::string out = p.name + "(";
  for (const Part& arg : arguments(c, p.open)) out += (out.ends_with('(') ? "" : ", ") + written(c, arg);
  return out + ")";
}

// The class has no `name` of its own to change: it may be one it inherits
Said not_here(const Class& cls, const std::string& name) {
  return cls.inherits ? refused(name + " may be inherited: change it in the class that declares it") : gone(name);
}

// A statement on a line of its own after the word `word`, a line's comments kept on it; `statement` makes it, given
// the margin it has
template <class Statement>
std::string after(const Code& c, std::size_t word, const std::string& margin, const Statement& statement) {
  const std::size_t at = past_comments(c, c.end(word));
  return put_at(c, at, newline(c) + margin + statement(margin));
}

// … and before the word `word`, in a class whose own margin is that of its `end`
template <class Statement>
std::string before(const Code& c, const Class& cls, std::size_t word, const Statement& statement) {
  const std::size_t found = c.begin(word);
  if (!starts_line(c, found)) return put_at(c, found, statement("") + " ");
  const std::string margin = indent(c, c.begin(cls.end)) + "  ";
  const std::size_t at = line_start(c, found);
  return replaced(c, at, at, margin + statement(margin) + newline(c));
}

std::string added(const Code& c, const Class& cls, const Call& call) {
  const std::string name = call.arg(0), type = call.arg(1);
  const std::size_t place = call.valued() ? 4 : 3;
  if (call.args.size() > place + 1) throw refused("that is no editing call");
  if (!is_name(name) || !is_path(type)) throw refused("that is no component");
  if (declaration(cls, name).first || std::ranges::find(cls.classes, name, &Nested::name) != cls.classes.end())
    throw refused(name + " is taken");
  const auto statement = [&](const std::string& margin) {
    std::string out = type + " " + name;
    if (call.args.size() > place)
      out += " annotation(" + newline(c) + margin + "  " + record(call.code, call.annotation(place)) + ")";
    return out + ";";
  };
  if (cls.last == none) return before(c, cls, cls.elements_end, statement);
  return after(c, cls.last_semi, indent(c, c.begin(cls.last)), statement);
}

// --- connections ---

bool joins(const Connect& wire, const std::string& a, const std::string& b) {
  return (wire.a == a && wire.b == b) || (wire.a == b && wire.b == a);
}

// A statement at the end of the last `equation` section, as omc adds one; with none, in one made for it
template <class Statement>
std::string in_equations(const Code& c, const Class& cls, const Statement& statement) {
  if (cls.equation != none) return after(c, cls.equation_semi, indent(c, c.begin(cls.equation)), statement);
  const std::string margin = indent(c, c.begin(cls.end));
  if (cls.equations != none) return after(c, cls.equations, margin + "  ", statement);
  const std::size_t word = c.begin(cls.tail);
  if (!starts_line(c, word)) return replaced(c, word, word, "equation " + statement("") + " ");
  const std::size_t at = line_start(c, word);
  return replaced(c, at, at, margin + "equation" + newline(c) + margin + "  " + statement(margin + "  ") + newline(c));
}

std::string connected(const Code& c, const Class& cls, const Call& call) {
  for (const std::size_t i : {std::size_t{0}, std::size_t{1}}) {
    if (!call.is_connector(i)) throw refused("that is no connection");
    const std::string part(call.code.at(call.args[i].first));
    if (!declaration(cls, part).first && !cls.inherits) throw gone(part);
  }
  const std::string a = call.arg(0), b = call.arg(1);
  if (std::ranges::any_of(cls.connects, [&](const Connect& w) { return w.block == none && joins(w, a, b); }))
    return std::string(c.text);
  return in_equations(c, cls, [&](const std::string& margin) {
    std::string out = "connect(" + a + ", " + b + ")";
    if (call.args.size() > 3)
      out += " annotation(" + newline(c) + margin + "  " + record(call.code, call.annotation(3)) + ")";
    return out + ";";
  });
}

Said no_wire(const std::string& a, const std::string& b) { return gone("connect(" + a + ", " + b + ")"); }

// The text without each connection that `goes`, and without an `if` or a loop that has nothing else in it
template <class Goes>
std::string disconnected(std::string text, std::string_view model, const Goes& goes) {
  for (;;) {
    const Code c(text);
    const Class cls = class_of(c, model);
    const auto wire = std::ranges::find_if(cls.connects, goes);
    if (wire == cls.connects.end()) return text;
    std::size_t first = wire->first, semi = wire->semi;
    for (std::size_t b = wire->block; b != none && cls.blocks[b].inside == 1; b = cls.blocks[b].parent)
      first = cls.blocks[b].first, semi = cls.blocks[b].semi;
    text = without_statement(c, first, semi);
  }
}

// A wire's end moved to another port (updateConnectionNames, as omc names it): each connect() of the two ports it
// joined says the two it joins now, where it stands, with its words and comments. Its Line goes, which was drawn to the
// port it left: omc's own call keeps that.
std::string rewired(std::string text, std::string_view model, const Call& call) {
  std::array<std::string, 4> ends;  // the two it joined, then the two it joins now
  for (std::size_t i = 0; i < ends.size(); ++i) {
    const std::string_view word = call.raw(i + 1);
    if (word.size() < 2 || !word.starts_with('"') || !word.ends_with('"')) throw refused("that is no connection");
    ends[i] = word.substr(1, word.size() - 2);
    const Code path(ends[i]);
    if (!names_connector(path, 0, path.size())) throw refused("that is no connection");
  }
  const auto& [a, b, to_a, to_b] = ends;
  {
    const Code c(text);
    const Class cls = class_of(c, model);
    for (const std::string& end : {to_a, to_b}) {
      const std::string part(Code(end).at(0));
      if (!declaration(cls, part).first && !cls.inherits) throw gone(part);
    }
    if (std::ranges::none_of(cls.connects, [&](const Connect& w) { return joins(w, a, b); })) throw no_wire(a, b);
    if (std::minmax(a, b) == std::minmax(to_a, to_b)) return text;
    // where the new wire is there already, the old one only goes
    if (std::ranges::any_of(cls.connects, [&](const Connect& w) { return joins(w, to_a, to_b); }))
      return disconnected(text, model, [&](const Connect& w) { return joins(w, a, b); });
  }
  for (;;) {
    const Code c(text);
    const Class cls = class_of(c, model);
    const auto wire = std::ranges::find_if(cls.connects, [&](const Connect& w) { return joins(w, a, b); });
    if (wire == cls.connects.end()) return text;
    const std::size_t first = wire->first, close = closer(c, first + 1), comma = find(c, first + 2, {","});
    std::size_t note = close + 1;  // past what is said of it, its annotation
    while (c.at(note).starts_with('"') || c.at(note) == "+") ++note;
    std::string out = text;
    if (c.at(note) == "annotation" && c.at(note + 1) == "(") {
      const std::vector<Part> said = arguments(c, note + 1);
      const auto line = std::ranges::find(said, "Line", &Part::name);
      if (line != said.end())
        out = said.size() == 1 ? replaced(c, c.end(note - 1), c.end(closer(c, note + 1)), "")
                               : without_item(c, said, static_cast<std::size_t>(line - said.begin()));
    }
    const bool same = wire->a == a;
    // the later end first, so that the earlier one stays where it was
    out.replace(c.begin(comma + 1), c.end(close - 1) - c.begin(comma + 1), same ? to_b : to_a);
    out.replace(c.begin(first + 2), c.end(comma - 1) - c.begin(first + 2), same ? to_a : to_b);
    text = std::move(out);
  }
}

// The words of `{{x, y}, …}`, the points of a Line, as the call has them; `reversed`: its last first
std::string points_of(const Code& c, const Part& p, bool reversed) {
  if (p.value == none || c.at(p.value) != "{") throw refused("that is no list of points");
  // (`-2.5e+01` is several words: its sign, its digits, its point)
  for (std::size_t i = p.value; i < p.value_end; ++i)
    if (const std::string_view w = c.at(i); w != "{" && w != "}" && w != "," && w != "-" && w != "+" && w != "." &&
                                            !std::isdigit(static_cast<unsigned char>(w[0])))
      throw refused("that is no list of points");
  std::vector<std::string_view> points;
  for (std::size_t i = p.value + 1; c.at(i) != "}";) {
    const std::size_t stop = find(c, i, {",", "}"});
    points.push_back(c.text.substr(c.begin(i), c.end(stop - 1) - c.begin(i)));
    i = c.at(stop) == "," ? stop + 1 : stop;
  }
  if (reversed) std::ranges::reverse(points);
  std::string out = "{";
  for (const std::string_view point : points) out.append(out.size() > 1 ? ", " : "").append(point);
  return out + "}";
}

// The corners of a wire (updateConnection): each connect() of the two ports says these points in its Line, and all else
// it says stays, its colour, its words and comments. omc's own call writes the annotation anew.
std::string routed(std::string text, std::string_view model, const Call& call) {
  std::array<std::string, 2> ends;
  for (std::size_t i = 0; i < ends.size(); ++i) {
    const std::string_view word = call.raw(i + 1);
    if (word.size() < 2 || !word.starts_with('"') || !word.ends_with('"')) throw refused("that is no connection");
    ends[i] = word.substr(1, word.size() - 2);
    const Code path(ends[i]);
    if (!names_connector(path, 0, path.size())) throw refused("that is no connection");
  }
  const auto& [a, b] = ends;
  const Part given = call.annotation(3);
  if (given.name != "Line" || given.open == none) throw refused("only a Line draws a connection");
  const std::vector<Part> records = arguments(call.code, given.open);
  if (records.size() != 1 || records[0].name != "points") throw refused("only the points of a Line are written so");
  for (std::size_t nth = 0;; ++nth) {
    const Code c(text);
    const Class cls = class_of(c, model);
    const Connect* wire = nullptr;
    std::size_t seen = 0;
    for (const Connect& w : cls.connects)
      if (joins(w, a, b) && seen++ == nth) {
        wire = &w;
        break;
      }
    if (wire == nullptr) {
      if (nth == 0) throw no_wire(a, b);
      return text;
    }
    const std::string points = points_of(call.code, records[0], wire->a != a);
    const std::size_t close = closer(c, wire->first + 1);
    std::size_t note = close + 1;  // past what is said of it, its annotation
    while (c.at(note).starts_with('"') || c.at(note) == "+") ++note;
    if (c.at(note) != "annotation" || c.at(note + 1) != "(") {
      const std::size_t at = c.end(note - 1);
      text =
          replaced(c, at, at,
                   " annotation(" + newline(c) + indent(c, c.begin(wire->first)) + "  Line(points = " + points + "))");
      continue;
    }
    const std::vector<Part> said = arguments(c, note + 1);
    const auto line = std::ranges::find(said, "Line", &Part::name);
    if (line == said.end() || line->open == none) {
      text = with_argument(c, note + 1, "Line", "Line(points = " + points + ")");
      continue;
    }
    const std::vector<Part> drawn_by = arguments(c, line->open);
    const auto old = std::ranges::find(drawn_by, "points", &Part::name);
    text = old != drawn_by.end() && old->value != none
               ? replaced(c, c.begin(old->value), c.end(old->value_end - 1), points)
               : with_argument(c, line->open, "points", "points = " + points);
  }
}

// Whether the component `part` is at an end of the connection
bool is_at(const Connect& wire, std::string_view part) {
  return std::ranges::any_of(std::array<std::string_view, 2>{wire.a, wire.b},
                             [&](std::string_view end) { return end.substr(0, end.find_first_of(".[")) == part; });
}

// deleteComponent: with the connections at it that are still there, which would join nothing
std::string removed(const Code& c, const Class& cls, std::string_view model, const Call& call) {
  const std::string name = call.arg(0);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  return disconnected(
      clause->names.size() == 1 ? without_statement(c, clause->first, clause->semi) : without_item(c, clause->names, i),
      model, [&](const Connect& w) { return is_at(w, name); });
}

// --- modifiers ---

std::vector<std::string> names_of(std::string_view path) {
  std::vector<std::string> out;
  for (std::size_t dot = 0; dot != none; path.remove_prefix(dot == none ? path.size() : dot + 1)) {
    dot = path.find('.');
    out.emplace_back(path.substr(0, dot));
  }
  return out;
}

// What a path names, as far as it is there: the declaration, then each modifier inside the one before
struct Way {
  std::vector<Part> parts;
  std::size_t used = 1;  // how many names of the path they stand for
};

Way way_to(const Code& c, const Part& decl, const std::vector<std::string>& path) {
  Way out{.parts = {decl}};
  while (out.used < path.size() && out.parts.back().open != none) {
    const std::vector<Part> list = arguments(c, out.parts.back().open);
    const Part* next = nullptr;
    std::string name;
    std::size_t used = out.used;
    for (std::size_t n = out.used; n < path.size(); ++n) {  // `a(b.c = 1)` or `a(b(c = 1))`
      name += (name.empty() ? "" : ".") + path[n];
      for (const Part& p : list)
        if (p.name == name) next = &p, used = n + 1;
    }
    if (!next) {
      for (const Part& p : list)
        for (std::size_t i = p.first; p.name.empty() && i < p.end; ++i)
          if (c.at(i) == path[out.used]) throw refused(path[out.used] + " is redeclared there");
      break;
    }
    out.parts.push_back(*next);
    out.used = used;
  }
  return out;
}

// `b(c = 1)`: the path's names from `from` on, around what ends it
std::string nested(const std::vector<std::string>& path, std::size_t from, std::string_view end) {
  std::string out = path.back() + std::string(end);
  for (std::size_t n = path.size() - 1; n-- > from;) out = path[n] + "(" + out + ")";
  return out;
}

// The text with the modifier `name` of `part` written as `with`
std::string with_modifier(const Code& c, const Part& part, std::string_view name, const std::string& with) {
  if (part.open != none) return with_argument(c, part.open, name, with);
  const std::size_t at = c.end(part.named - 1);
  return replaced(c, at, at, "(" + with + ")");
}

std::string with_value(const Code& c, const Part& decl, const std::vector<std::string>& path,
                       const std::string& value) {
  const Way way = way_to(c, decl, path);
  const Part& at = way.parts.back();
  if (way.used < path.size()) return with_modifier(c, at, path[way.used], nested(path, way.used, " = " + value));
  if (at.value != none) return replaced(c, c.begin(at.value), c.end(at.value_end - 1), value);
  const std::size_t where = at.open != none ? c.end(closer(c, at.open)) : c.end(at.named - 1);
  return replaced(c, where, where, " = " + value);
}

// The text without the modifier the path names, and without those left empty around it
std::string without_modifier(const Code& c, const Part& decl, const std::vector<std::string>& path) {
  const Way way = way_to(c, decl, path);
  if (way.used < path.size()) return std::string(c.text);  // not there: cleared already
  std::size_t i = way.parts.size() - 1;
  if (i == 0) throw refused("only a modifier can be cleared");
  while (i > 1 && way.parts[i - 1].value == none && arguments(c, way.parts[i - 1].open).size() == 1) --i;
  const Part& parent = way.parts[i - 1];
  const std::vector<Part> list = arguments(c, parent.open);
  if (list.size() == 1) return replaced(c, c.end(parent.open - 1), c.end(closer(c, parent.open)), "");
  const auto at = std::ranges::find(list, way.parts[i].first, &Part::first);
  return without_item(c, list, static_cast<std::size_t>(at - list.begin()));
}

// `value` as one expression with no comment: what may stand after a `=`
std::string one_value(std::string_view value) {
  const Code v(value);
  if (!v.lexed.comments.empty() || v.size() == 0 || past_value(v, 0) != v.size())
    throw refused("that is not one value");
  return std::string(value.substr(v.begin(0), v.end(v.size() - 1) - v.begin(0)));
}

// The class's declaration of `name`, as it stands in `c`
Part part_of(const Code& c, std::string_view model, const std::string& name) {
  const Class cls = class_of(c, model);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  return clause->names[i];
}

// setElementModifierValue: each modifier of `code` in the place of the same one of what the path names, else added,
// and `code`'s value set; as omc merges them
std::string merged(std::string text, std::string_view model, const std::vector<std::string>& path,
                   std::string_view code) {
  const Code m(code);
  if (!m.lexed.comments.empty()) throw refused("a comment is typed in the Text view");
  std::vector<Part> given;
  std::size_t i = 0;
  if (m.at(0) == "(") {
    given = arguments(m, 0);
    i = closer(m, 0) + 1;
  }
  std::string value;
  if (m.at(i) == "=") {
    value = one_value(code.substr(m.end(i)));
    i = m.size();
  }
  if (i != m.size()) throw refused("that is no modification");
  for (const Part& arg : given) {
    if (arg.name.empty()) throw refused("a redeclaration is typed in the Text view");
    const std::string with(code.substr(m.begin(arg.first), m.end(arg.end - 1) - m.begin(arg.first)));
    const Code c(text);
    const Way way = way_to(c, part_of(c, model, path[0]), path);
    const Part& at = way.parts.back();
    const bool there = way.used == path.size();
    // `phi.start = 1` beside a `phi(start = 2)` would set it twice
    const std::string& name = there ? arg.name : path[way.used];
    if (at.open != none)
      for (const Part& p : arguments(c, at.open))
        if (p.name.starts_with(name + ".") || (there && name.starts_with(p.name + ".")))
          throw refused(name + " is written in two ways there");
    text = with_modifier(c, at, name, there ? with : nested(path, way.used, "(" + with + ")"));
  }
  if (value.empty()) return text;
  const Code c(text);
  return with_value(c, part_of(c, model, path[0]), path, value);
}

// The name `i` of the statement `clause` as a statement of its own, and the text without it. One of several takes the
// prefixes and the type along; where it has its line to itself, the comment that ends the line too.
std::pair<std::string, std::string> taken_out(const Code& c, const Class& cls, const Clause& clause, std::size_t i) {
  const std::vector<Part>& names = clause.names;
  const auto bytes = [&](std::size_t from, std::size_t to = none) {
    return std::string(c.text.substr(from, to - from));
  };
  const auto ends_line = [&](std::size_t at) { return c.text.find_first_not_of(" \t\r", at) == c.text.find('\n', at); };
  if (names.size() == 1) {
    const std::size_t from = c.begin(clause.first), to = past_comments(c, c.end(clause.semi));
    const bool own_line = starts_line(c, from) && ends_line(to);
    const std::size_t stop = own_line ? std::min(c.text.find('\n', to), c.text.size() - 1) + 1 : to;
    const std::string rest = bytes(0, own_line ? line_start(c, from) : from) + bytes(stop);
    // a `protected` with nothing else under it goes too
    const auto piece = std::ranges::find(cls.pieces, clause.first, &Piece::first), next = std::next(piece);
    const std::size_t over = std::prev(piece)->first;
    const bool last = next == cls.pieces.end() || next->first == next->semi;
    return {bytes(from, to), last && c.at(over) == "protected" ? without_statement(Code(rest), over, over) : rest};
  }
  const std::size_t from = c.begin(names[i].first), to = c.end(names[i].end - 1);
  const std::size_t stop = c.end(names[i].end), past = past_comments(c, stop);  // past its comma, or the `;`
  const std::size_t own = (i == 0 || starts_line(c, from)) && ends_line(past) ? past : stop;
  const std::string rest = bytes(0, from) + bytes(to, stop) + bytes(own);
  const Code left(rest);
  const std::size_t at = names[i].first;  // the comma or the `;` now
  return {bare(c, c.begin(clause.first), c.begin(names[0].first)) + bytes(from, to) + ";" + bytes(stop, own),
          i + 1 < names.size() ? replaced(left, left.begin(at), left.begin(at + 1), "")
                               : replaced(left, left.end(names[i - 1].end - 1), left.end(at), ";")};
}

// setComponentProperties as Export station sends it: a parameter, public or protected
std::string as_parameter(const std::string& text, std::string_view model, const Call& call) {
  const std::string flags = call.arg(2), name = call.arg(1);
  const bool hide = flags == "{false,false,false,true,false}";
  if ((!hide && flags != "{false,false,false,false,false}") || call.arg(3) != "{\"parameter\"}" ||
      call.arg(4) != "{false,false}" || call.arg(5) != "{\"\"}")
    throw refused("only a parameter's visibility is set from the diagram");
  const Code c(text);
  const Class cls = class_of(c, model);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  bool parameter = false;
  for (std::size_t w = clause->first; w < clause->type; ++w) parameter = parameter || c.at(w) == "parameter";
  if (!parameter && clause->type != clause->first) throw refused(name + " has prefixes only the Text view changes");
  const std::string prefix = parameter ? "" : "parameter ";
  const bool several = clause->names.size() > 1;
  if (clause->hidden == hide && (parameter || !several))
    return std::string(text).insert(c.begin(clause->first), prefix);
  if (several && c.at(clause->names.back().end) == "constrainedby")
    throw refused(name + " shares its statement with others");
  // moved, comments and all, to the end of the other section
  const auto [own, rest] = taken_out(c, cls, *clause, i);
  const std::string statement = prefix + own;
  const Code now(rest);
  const Class left = class_of(now, model);
  const auto same = [&](const std::string&) { return statement; };
  if (!hide)
    return left.last == none ? before(now, left, left.elements_end, same)
                             : after(now, left.last_semi, indent(now, now.begin(left.last)), same);
  if (left.kept != none) return after(now, left.kept_semi, indent(now, now.begin(left.kept)), same);
  const std::string margin = indent(now, now.begin(left.end));
  const std::size_t word = now.begin(left.sections);
  if (!starts_line(now, word)) return put_at(now, word, "protected " + statement + " ");
  const std::size_t at = line_start(now, word);
  return replaced(now, at, at, margin + "protected" + newline(now) + margin + "  " + statement + newline(now));
}

// setComponentProperties as a part that others look for by its name is added, `inner World world`: omc's own
// addComponent writes the `inner` where the class asks for one, and says nothing of it (#643)
std::string as_inner(const std::string& text, std::string_view model, const Call& call) {
  const std::string name = call.arg(1);
  if (call.arg(2) != "{false,false,false,false,false}" || call.arg(3) != "{\"\"}" || call.arg(5) != "{\"\"}")
    throw refused("only a part's `inner` is set from the diagram");
  const Code c(text);
  const Class cls = class_of(c, model);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  for (std::size_t w = clause->first; w < clause->type; ++w)
    if (c.at(w) == "inner") return text;
  if (clause->names.size() > 1) throw refused(name + " shares its statement with others");
  if (clause->type != clause->first) throw refused(name + " has prefixes only the Text view changes");
  return std::string(text).insert(c.begin(clause->first), "inner ");
}

// --- a new name ---

// Whether the word `i` is a name of another class: after a dot, of an argument, `a(name = 1)`, or in what is redeclared
bool names_elsewhere(const Code& c, std::size_t i) {
  std::size_t before = i - 1, after = i + 1;
  if (c.at(before) == ".") return true;
  if (ends_operand(c.at(before)) && !keyword(c.at(before))) return true;  // `redeclare Real name`
  while (c.at(before) == "each" || c.at(before) == "final") --before;
  if (c.at(before) != "(" && c.at(before) != ",") return false;
  while (c.at(after) == ".") after += 2;
  return c.at(after) == "(" || (c.at(after) == "=" && c.at(after + 1) != "=");
}

// A graphic's text, a word of the class: `"%k"` and `"%{k}"` say the value of its parameter k
std::string with_shown(std::string_view text, std::string_view from, const std::string& to) {
  std::string out;
  for (std::size_t i = 0; i < text.size();) {
    const std::size_t plain = text[i] != '%' ? 1 : text.substr(i, 2) == "%%" ? 2 : 0;
    const std::size_t name = plain || !text.substr(i).starts_with("%{") ? i + 1 : i + 2;
    std::size_t end = plain ? i + plain : name;
    while (!plain && end < text.size() && word_byte(text[end])) ++end;
    if (!plain && text.substr(name, end - name) == from) out.append(text.substr(i, name - i)).append(to);
    else out += text.substr(i, end - i);
    i = end;
  }
  return out;
}

// renameComponentInClass: the declaration's name, and it wherever the class reads it: in values, equations, annotations
// and the texts of its icon. Every other word stays.
std::string renamed(const Code& c, const Class& cls, const Call& call) {
  const std::string from = call.arg(1), to = call.arg(2);
  if (!is_name(to) || keyword(to)) throw refused(to + " isn't a Modelica name");
  const auto [clause, own] = declaration(cls, from);
  if (!clause) throw not_here(cls, from);
  for (std::size_t w = clause->first; w < clause->type; ++w)
    if (c.at(w) == "inner" || c.at(w) == "outer")
      throw refused(from + " is " + std::string(c.at(w)) + ": other parts look for that name");
  std::vector<std::size_t> types;  // the first word of each declaration's type
  for (const Clause& one : cls.clauses) types.push_back(one.type);
  std::string out;
  std::size_t done = 0;
  const auto say = [&](std::size_t i, const std::string& word) {
    out.append(c.text.substr(done, c.begin(i) - done)).append(word);
    done = c.end(i);
  };
  for (std::size_t i = cls.pieces.front().first + 1; i < cls.end; ++i) {
    const auto nested = std::ranges::find(cls.classes, i, &Nested::first);
    if (nested != cls.classes.end()) {  // it has names of its own
      if (nested->name == to) throw refused(to + " is taken");
      i = nested->semi;
      continue;
    }
    const std::string_view w = c.at(i);
    if (w == "enumeration") {  // its literals
      i = find(c, i, {";"});
      continue;
    }
    if (w.starts_with('"') && c.at(i - 1) == "=" && c.at(i - 2) == "textString" && from != "name") {
      say(i, with_shown(w, from, to));
      continue;
    }
    if (w != from && w != to) continue;
    const bool declares = std::ranges::any_of(cls.clauses, [&](const Clause& one) {
      return std::ranges::find(one.names, i, &Part::first) != one.names.end();
    });
    if (w == to && (declares || !names_elsewhere(c, i)))
      throw refused(to + (declares ? " is taken" : " is something else in the model already"));
    if (w == to) continue;
    if (declares) {
      say(i, to);
      continue;
    }
    if (names_elsewhere(c, i) || std::ranges::count(types, i) > 0 || c.at(i - 1) == "extends" ||
        c.at(i - 1) == "constrainedby")
      continue;
    if (c.at(i - 1) == "for" || c.at(i + 1) == "in") throw refused(from + " is the index of a loop there too");
    say(i, to);
  }
  return out.append(c.text.substr(done));
}

// The record `old` of the text, `transformation(…)`, saying what `with` says: an argument that says the same stays as it
// is written, comments and all
std::string refreshed(const Code& c, const Part& old, const std::string& with) {
  const Code now(with);
  std::string out(c.text.substr(c.begin(old.first), c.end(old.end - 1) - c.begin(old.first)));
  for (const Part& arg : arguments(now, 1)) {
    const Code was(out);
    const std::vector<Part> list = arguments(was, 1);
    const std::string words = now.joined(arg.first, arg.end);
    const auto there = std::ranges::find(list, arg.name, &Part::name);
    const std::string before = there == list.end() ? "" : was.joined(there->first, there->end);
    if (before == words) continue;
    const bool tight = !before.empty() && was.text.substr(was.begin(there->first)).starts_with(before);  // `a={1,2}`
    out = with_argument(was, 1, arg.name, tight ? words : written(now, arg));
  }
  for (;;) {  // and what `with` doesn't say goes
    const Code was(out);
    const std::vector<Part> list = arguments(was, 1), kept = arguments(now, 1);
    const auto extra = std::ranges::find_if(
        list, [&](const Part& p) { return std::ranges::find(kept, p.name, &Part::name) == kept.end(); });
    if (extra == list.end() || list.size() == 1) break;
    out = without_item(was, list, static_cast<std::size_t>(extra - list.begin()));
  }
  return std::string(c.text.substr(0, c.begin(old.first))).append(out).append(c.text.substr(c.end(old.end - 1)));
}

// The text without the place on the diagram that the annotation at `open` gives, nor what is left empty around it
std::string unplaced(const Code& c, std::size_t open) {
  const std::vector<Part> notes = arguments(c, open);
  const auto placement = std::ranges::find(notes, "Placement", &Part::name);
  if (placement == notes.end()) return std::string(c.text);
  const std::vector<Part> records = placement->open == none ? std::vector<Part>{} : arguments(c, placement->open);
  const auto place = std::ranges::find(records, "transformation", &Part::name);
  if (place == records.end() && !records.empty()) return std::string(c.text);
  if (records.size() > 1) return without_item(c, records, static_cast<std::size_t>(place - records.begin()));
  if (notes.size() > 1) return without_item(c, notes, static_cast<std::size_t>(placement - notes.begin()));
  if (open == 0) return "()";
  return replaced(c, c.end(open - 2), c.end(closer(c, open)), "");  // the word `annotation` with it
}

// The Placement an updateComponent gives
Part given_placement(const Call& call) {
  Part placement = call.annotation(3);
  if (placement.name != "Placement" || placement.open == none) throw refused("only a Placement moves a component");
  return placement;
}

// The annotation whose `(` is where `open` finds it, with the call's transformation and iconTransformation. What else it
// and its Placement say stays (omc would drop it: a Dialog, an icon's own place). `Placement()` takes the place on the
// diagram away.
template <class Open>
std::string replaced_place(std::string text, const Call& call, const Open& open) {
  const Part placement = given_placement(call);
  const std::vector<Part> records = arguments(call.code, placement.open);
  if (records.empty()) {
    const Code c(text);
    return unplaced(c, open(c));
  }
  for (const Part& given : records) {
    if (given.name != "transformation" && given.name != "iconTransformation") continue;
    const Code c(text);
    const std::size_t from = open(c);
    const std::vector<Part> notes = arguments(c, from);
    const auto at = std::ranges::find(notes, "Placement", &Part::name);
    if (at == notes.end() || at->open == none) {
      text = with_argument(c, from, "Placement", record(call.code, placement));
      continue;
    }
    const std::vector<Part> old = arguments(c, at->open);
    const auto same = std::ranges::find(old, given.name, &Part::name);
    const std::string with = written(call.code, given);
    text = same != old.end() && same->open != none && same->value == none
               ? refreshed(c, *same, with)
               : with_argument(c, at->open, given.name, with);
  }
  return text;
}

// Whether the annotation at `open`, `none` for none, has a Placement
bool has_place(const Code& c, std::size_t open) {
  if (open == none) return false;
  const std::vector<Part> notes = arguments(c, open);
  return std::ranges::find(notes, "Placement", &Part::name) != notes.end();
}

// The declaration of `name`, and the `(` of the annotation a move of it changes: its own, or the one after
// `constrainedby` where only that has a Placement (#539). A statement of several parts places them all with that one.
std::pair<Part, std::size_t> placed_at(const Code& c, std::string_view model, const std::string& name) {
  const Class cls = class_of(c, model);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  const Part& part = clause->names[i];
  const bool after = clause->names.size() == 1 && !has_place(c, part.note) && has_place(c, clause->note);
  return {part, after ? clause->note : part.note};
}

// updateComponent: the declaration's Placement gets the call's place
std::string moved(const std::string& text, std::string_view model, const Call& call) {
  const std::string name = call.arg(0);
  const Part placement = given_placement(call);
  const Code c(text);
  const auto [decl, note] = placed_at(c, model, name);
  if (note != none)
    return replaced_place(text, call, [&](const Code& now) { return placed_at(now, model, name).second; });
  if (arguments(call.code, placement.open).empty()) return text;
  const std::size_t at = c.end(decl.end - 1);
  return replaced(
      c, at, at,
      " annotation(" + newline(c) + indent(c, c.begin(decl.first)) + "  " + record(call.code, placement) + ")");
}

// --- an undo of a Delete ---

// How much further in the word `i` of `c` stands than the word `was` of `old`
std::string further_in(const Code& c, std::size_t i, const Code& old, std::size_t was) {
  const std::string is_in = indent(c, c.begin(i)), was_in = indent(old, old.begin(was));
  return is_in.starts_with(was_in) ? is_in.substr(was_in.size()) : "";
}

// `lines` with each line after the first set in by `margin`
std::string set_in(std::string lines, const std::string& margin) {
  for (std::size_t at = 0; (at = lines.find('\n', at)) != none; ++at) lines.insert(at + 1, margin);
  return lines;
}

// The statement of `old`, a listing of omc's, that begins at the word `first` of its class `was`, in the class `now` of
// `c`, a later listing: after the nearest piece before it in its section that is there too, and the comments between
// the two. `says`: what is put there, where that isn't all of the statement. Nullopt: its section isn't there.
std::optional<std::string> put(const Code& c, const Class& now, const Code& old, const Class& was, std::size_t first,
                               std::string_view says = {}) {
  const auto is = [&](const Piece& p, const Piece& before) {
    if (before.name.empty())
      return p.name.empty() && c.joined(p.first, p.semi + 1) == old.joined(before.first, before.semi + 1);
    const Clause& clause = *std::ranges::find(was.clauses, before.first, &Clause::first);
    return std::ranges::any_of(clause.names, [&](const Part& one) {  // the first of them may be gone
      const Clause* there = declaration(now, one.name).first;
      return there && there->first == p.first;
    });
  };
  const std::size_t of =
      static_cast<std::size_t>(std::ranges::find(was.pieces, first, &Piece::first) - was.pieces.begin());
  const Piece& piece = was.pieces.at(of);
  const bool whole = says.empty();
  if (whole) says = old.text.substr(old.begin(first), old.end(piece.semi) - old.begin(first));
  for (std::size_t i = of; i-- > 0;) {
    const Piece& before = was.pieces[i];
    if (before.section != piece.section) continue;
    const auto there = i == 0 ? now.pieces.begin() : std::ranges::find_if(now.pieces, [&](const Piece& p) {
      return p.section == piece.section && is(p, before);
    });
    if (there == now.pieces.end()) continue;
    const std::string further = further_in(c, there->first, old, before.first);
    std::size_t at = c.end(there->semi);
    auto next = std::ranges::lower_bound(c.lexed.comments, at, {}, &Token::at);
    for (const Token& comment : old.lexed.comments) {
      if (comment.at < old.end(before.semi) || comment.at > old.begin(first)) continue;
      if (next == c.lexed.comments.end() || c.text.substr(at, next->at - at).find_first_not_of(" \t\r\n") != none)
        break;
      if (next->text != comment.text) continue;  // of a statement that is gone
      at = next->at + next->text.size() - (next->text.ends_with('\r') ? 1 : 0);
      ++next;
    }
    std::size_t past = at;  // the comments that stood in it, which stayed when it went
    for (const Token& comment : old.lexed.comments) {
      if (!whole || comment.at < old.begin(first) || comment.at > old.end(piece.semi)) continue;
      if (next == c.lexed.comments.end() || next->text != comment.text ||
          c.text.substr(past, next->at - past).find_first_not_of(" \t\r\n") != none)
        break;
      past = next->at + next->text.size() - (next->text.ends_with('\r') ? 1 : 0);
      ++next;
    }
    return std::string(c.text.substr(0, at))
        .append(newline(c) + further + indent(old, old.begin(first)))
        .append(set_in(std::string(says), further))
        .append(c.text.substr(past));
  }
  return std::nullopt;
}

// The name `i` of the statement `clause` of `old`, for a `now` that hasn't all of the statement: beside the nearest of
// its other names that is there still, or in a statement of its own. The comments among the names stayed when it went.
std::optional<std::string> put_name(const Code& c, const Class& now, const Code& old, const Class& was,
                                    const Clause& clause, std::size_t i) {
  const std::vector<Part>& names = clause.names;
  const std::string says = bare(old, old.begin(names[i].first), old.end(names[i].end - 1));
  const std::string type = old.joined(clause.first, names[0].first);
  for (std::size_t n = 1; n < names.size(); ++n) {
    const std::size_t k = i + n < names.size() ? i + n : names.size() - 1 - n;  // those after it, then those before it
    const auto [there, at] = declaration(now, names[k].name);
    if (!there || there->hidden != clause.hidden || c.joined(there->first, there->names[0].first) != type) continue;
    const std::size_t from = k < i ? c.end(there->names[at].end - 1) : c.begin(there->names[at].first);
    const std::string put_in = set_in(says, further_in(c, there->first, old, clause.first));
    return replaced(c, from, from, k < i ? ", " + put_in : put_in + ", ");
  }
  return put(c, now, old, was, clause.first,
             bare(old, old.begin(clause.first), old.begin(names[0].first)) + says +
                 bare(old, old.end(names.back().end - 1), old.end(clause.semi)));
}

// The words [first, semi] but for the statements `went`, and for an `else` with nothing in it, which omc doesn't list
std::vector<std::string_view> words(const Code& c, std::size_t first, std::size_t semi,
                                    const std::vector<std::pair<std::size_t, std::size_t>>& went = {}) {
  std::vector<std::string_view> out;
  for (std::size_t i = first; i <= semi; ++i) {
    const auto gone_here = std::ranges::find(went, i, &std::pair<std::size_t, std::size_t>::first);
    if (gone_here != went.end()) {
      i = gone_here->second;
      continue;
    }
    if (c.at(i) == "end" && !out.empty() && out.back() == "else") out.pop_back();
    out.push_back(c.at(i));
  }
  return out;
}

// The statement [first, semi] of `old` again where `now` has what was left of it without the statements `went`, with
// its comments. Nullopt: it has changed since.
std::optional<std::string> put_whole(const Code& c, const Class& now, const Code& old, std::size_t first,
                                     std::size_t semi, const std::vector<std::pair<std::size_t, std::size_t>>& went) {
  const auto comments = [](const Code& in, std::size_t from, std::size_t to) {
    std::vector<std::string_view> out;
    for (const Token& t : in.lexed.comments)
      if (t.at > in.begin(from) && t.at < in.begin(to)) out.push_back(t.text);
    return out;
  };
  const std::vector<std::string_view> rest = words(old, first, semi, went), notes = comments(old, first, semi);
  const auto there = std::ranges::find_if(now.pieces, [&](const Piece& p) {
    return words(c, p.first, p.semi) == rest && comments(c, p.first, p.semi) == notes;
  });
  if (there == now.pieces.end()) return std::nullopt;
  const std::string says(old.text.substr(old.begin(first), old.end(semi) - old.begin(first)));
  return std::string(c.text.substr(0, c.begin(there->first)))
      .append(set_in(says, further_in(c, there->first, old, first)))
      .append(c.text.substr(c.end(there->semi)));
}

// The calls that are written into the text: each with the place of its argument that names the class, and how many
// arguments it takes at most
struct Written {
  std::string_view name;
  std::size_t names_class, most;
};

constexpr Written written_calls[] = {
    {"addComponent", 2, 5},          {"updateComponent", 2, 4},           {"deleteComponent", 1, 2},
    {"addConnection", 2, 4},         {"deleteConnection", 2, 3},          {"updateConnection", 0, 4},
    {"updateConnectionNames", 0, 5}, {"setComponentModifierValue", 0, 3}, {"setElementModifierValue", 0, 3},
    {"setParameterValue", 0, 3},     {"setComponentProperties", 0, 6},    {"renameComponentInClass", 0, 3},
    {"addClassAnnotation", 0, 2}};

// addClassAnnotation, as Simulation setup keeps a setup in the model: what the class says of the same name says that
std::string with_note(const std::string& text, std::string_view model, const Call& call) {
  const Part note = call.annotation(1);
  if (note.open == none || (note.name != "experiment" && note.name != "__OpenModelica_simulationFlags"))
    throw refused("only a simulation setup is kept so");
  const std::string with = written(call.code, note);
  const Code c(text);
  const Class cls = class_of(c, model);
  if (cls.note != none)
    for (const Part& old : arguments(c, cls.note))
      if (old.name == note.name && old.open != none && old.value == none) return refreshed(c, old, with);
  return noted(text, model, {note.name}, with);
}

std::string made(const std::string& text, std::string_view model, std::string_view expr) {
  const Call call(expr);
  const auto found = std::ranges::find(written_calls, call.name, &Written::name);
  if (found == std::end(written_calls)) throw refused(std::string(call.name) + " can't be written into the text yet");
  if (call.args.size() > found->most) throw refused("that is no editing call");
  if (call.arg(found->names_class) != model) throw refused("that edits another class");
  const Code c(text);
  const Class cls = class_of(c, model);
  if (call.name == "addComponent") {
    const std::string with = added(c, cls, call);
    return call.valued() ? merged(with, model, {call.arg(0)}, call.held(3)) : with;
  }
  if (call.name == "addClassAnnotation") return with_note(text, model, call);
  if (call.name == "updateComponent") return moved(text, model, call);
  if (call.name == "deleteComponent") return removed(c, cls, model, call);
  if (call.name == "addConnection") return connected(c, cls, call);
  if (call.name == "deleteConnection") {
    const std::string a = call.arg(0), b = call.arg(1);
    std::string without = disconnected(text, model, [&](const Connect& w) { return joins(w, a, b); });
    if (without == text) throw no_wire(a, b);
    return without;
  }
  if (call.name == "updateConnection") return routed(text, model, call);
  if (call.name == "updateConnectionNames") return rewired(text, model, call);
  if (call.name == "setComponentProperties")
    return call.arg(4) == "{true,false}" ? as_inner(text, model, call) : as_parameter(text, model, call);
  if (call.name == "renameComponentInClass") return renamed(c, cls, call);
  // a modifier or a binding
  const std::string path = call.arg(1);
  if (!is_path(path)) throw refused(path + " can't be set from the diagram");
  const std::vector<std::string> names = names_of(path);
  const Part decl = part_of(c, model, names[0]);
  if (call.name == "setParameterValue") return with_value(c, decl, names, one_value(call.raw(2)));
  const std::string_view held = call.held(2);
  if (call.name == "setElementModifierValue") return merged(text, model, names, held);
  if (held == "()") return without_modifier(c, decl, names);
  if (!held.starts_with("=")) throw refused("that is no modification");
  return with_value(c, decl, names, one_value(held.substr(1)));
}

}  // namespace

std::string noted(std::string_view text, std::string_view model, const std::vector<std::string>& path,
                  const std::string& with) {
  const Code c(text);
  const Class cls = class_of(c, model, true);
  const auto around = [&](std::size_t from) {  // `with` in what the class has not of the path
    std::string out = with;
    for (std::size_t n = path.size() - 1; n-- > from;) out = path[n] + "(" + out + ")";
    return out;
  };
  if (cls.note == none && c.at(cls.end) == ";")
    return replaced(c, c.begin(cls.end), c.begin(cls.end), " annotation(" + around(0) + ")");
  if (cls.note == none)
    return before(c, cls, cls.end, [&](const std::string&) { return "annotation(" + around(0) + ");"; });
  std::size_t open = cls.note;
  for (std::size_t n = 0; n + 1 < path.size(); ++n) {
    const std::vector<Part> list = arguments(c, open);
    const auto at = std::ranges::find(list, path[n], &Part::name);
    if (at == list.end() || at->open == none) return with_argument(c, open, path[n], around(n));
    open = at->open;
  }
  return with_argument(c, open, path.back(), with);
}

std::string unnoted(std::string_view text, std::string_view model, const std::vector<std::string>& path) {
  const Code c(text);
  const Class cls = class_of(c, model, true);
  std::vector<std::vector<Part>> lists;  // what stands beside each name of the path
  std::vector<std::size_t> at;           // and which of them it is
  for (std::size_t open = cls.note; open != none && at.size() < path.size(); open = lists.back()[at.back()].open) {
    lists.push_back(arguments(c, open));
    const auto one = std::ranges::find(lists.back(), path[at.size()], &Part::name);
    if (one == lists.back().end()) break;
    at.push_back(static_cast<std::size_t>(one - lists.back().begin()));
  }
  if (at.size() < path.size()) return std::string(text);
  for (std::size_t n = at.size(); n-- > 0;)
    if (lists[n].size() > 1) return without_item(c, lists[n], at[n]);
  if (c.at(cls.end) == ";") return replaced(c, c.end(cls.note - 2), c.end(closer(c, cls.note)), "");
  return without_statement(c, cls.note - 1, find(c, cls.note, {";"}));
}

std::optional<std::pair<std::size_t, std::size_t>> noted_at(std::string_view text, std::string_view model,
                                                            const std::vector<std::string>& path) {
  const Code c(text);
  std::size_t open = class_of(c, model, true).note;
  for (std::size_t n = 0; open != none; ++n) {
    const std::vector<Part> list = arguments(c, open);
    const auto at = std::ranges::find(list, path[n], &Part::name);
    if (at == list.end()) break;
    if (n + 1 == path.size()) {
      if (at->value == none) break;
      return std::pair{c.begin(at->value), c.end(at->value_end - 1)};
    }
    open = at->open;
  }
  return std::nullopt;
}

std::string placed(std::string_view annotation, std::string_view call) {
  return replaced_place(std::string(annotation), Call(call), [](const Code&) { return std::size_t{0}; });
}

bool goes_public(std::string_view text, std::string_view model) {
  const Code c(text);
  const Class cls = class_of(c, model);
  return std::ranges::any_of(cls.pieces, [&](const Piece& p) { return c.at(p.first) == "public"; });
}

bool goes_in_text(std::string_view text, std::string_view model, std::string_view expr) {
  const Call call(expr);
  const Code c(text);
  const Class cls = class_of(c, model);
  const std::string a = call.arg(0);
  if (call.name == "deleteConnection")
    return std::ranges::any_of(cls.connects,
                               [&, b = call.arg(1)](const Connect& w) { return w.block != none && joins(w, a, b); });
  const Clause* clause = declaration(cls, a).first;
  return clause &&
         (clause->names.size() > 1 || std::ranges::any_of(cls.connects, [&](const Connect& w) { return is_at(w, a); }));
}

std::string carried(std::string_view text, std::string_view from, std::string_view to) {
  if (text == from) return std::string(to);
  // the one place that differs: how much is the same before it, and after it
  const auto place = [&](std::string_view now) {
    const std::size_t least = std::min(from.size(), now.size());
    std::size_t start = 0, end = 0;
    while (start < least && from[start] == now[start]) ++start;
    while (end < least - start && from[from.size() - 1 - end] == now[now.size() - 1 - end]) ++end;
    return std::pair(start, end);
  };
  const auto [start, end] = place(to);
  const auto [their_start, their_end] = place(text);
  if (from.size() - end < their_start)
    return std::string(to.substr(0, to.size() - end)).append(text.substr(from.size() - end));
  if (from.size() - their_end < start)
    return std::string(text.substr(0, text.size() - (from.size() - start))).append(to.substr(start));
  throw refused("somebody else changed the same place");
}

bool same_but_comments(std::string_view one, std::string_view other) {
  if (one == other) return true;
  const auto a = lex(one), b = lex(other);
  const auto same = [](const Token& x, const Token& y) { return x.text == y.text; };
  if (!a || !b || !std::ranges::equal(a->code, b->code, same)) return false;
  // omc sets the later lines of a comment further in
  const auto words = [](const Lexed& of) {
    std::vector<std::string> out;
    for (const Token& comment : of.comments) {
      std::istringstream in{std::string(comment.text)};
      std::string all;
      for (std::string word; in >> word;) all += word + " ";
      out.push_back(std::move(all));
    }
    std::ranges::sort(out);
    return out;
  };
  return words(*a) == words(*b);
}

std::string place_after(std::string_view text, std::string_view model, std::string_view part) {
  const Code c(text);
  const Class cls = class_of(c, model);
  const auto [clause, i] = declaration(cls, part);
  if (!clause || has_place(c, clause->names[i].note) || !has_place(c, clause->note)) return "";
  return std::string(c.text.substr(c.begin(clause->note), c.end(closer(c, clause->note)) - c.begin(clause->note)));
}

std::string drawn(std::string_view text, std::string_view model, const std::vector<std::string>& calls,
                  const std::vector<std::string>& free) {
  std::string out(text);
  if (!free.empty()) {
    const Code c(text);
    const Class cls = class_of(c, model);
    for (const Connect& wire : cls.connects)
      for (const std::string& name : free)
        for (const std::string& end : {wire.a, wire.b})
          if (end.starts_with(name) &&
              (end.size() == name.size() || end[name.size()] == '.' || end[name.size()] == '['))
            throw refused(name + " is taken");
  }
  for (const std::string& call : calls) out = made(out, model, call);
  try {  // read again: what can't be read is never handed out
    class_of(Code(out), model);
  } catch (const Said&) {
    if (out == text) throw;
    throw refused("the change would leave text that can't be read");
  }
  return out;
}

std::string put_back(std::string_view now, std::string_view was, std::string_view name,
                     const std::vector<std::string>& parts,
                     const std::vector<std::pair<std::string, std::string>>& wires) {
  std::string before(was);
  if (now.find("\r\n") != none && was.find('\r') == none)  // a file's text, and omc's listing
    for (std::size_t at = 0; (at = before.find('\n', at)) != none; at += 2) before.insert(at, 1, '\r');
  const Code old(before);
  const Class cls = class_of(old, name);
  std::string out(now);
  for (const std::string& part : parts)
    if (!declaration(cls, part).first) throw gone(part);
  for (const auto& [a, b] : wires)
    if (std::ranges::none_of(cls.connects, [&](const Connect& w) { return joins(w, a, b); })) throw no_wire(a, b);
  for (const Clause& clause : cls.clauses) {
    const auto went = [&](const Part& p) { return std::ranges::count(parts, p.name) > 0; };
    const bool all = std::ranges::all_of(clause.names, went);
    for (std::size_t i = 0; i < clause.names.size(); ++i) {
      if (!went(clause.names[i])) continue;
      const Code c(out);
      const Class there = class_of(c, name);
      for (const Part& p : clause.names)
        if ((all || p.name == clause.names[i].name) && declaration(there, p.name).first)
          throw refused(p.name + " is taken");
      std::optional<std::string> put_there =
          all ? put(c, there, old, cls, clause.first) : put_name(c, there, old, cls, clause, i);
      if (!put_there) throw gone("protected");
      out = std::move(*put_there);
      if (all) break;
    }
  }
  const std::string with_parts = out;
  const Code c_now(with_parts);
  const Class is_now = class_of(c_now, name);
  const auto missing = [&](const Connect& wire) -> std::string {  // the part of an end that isn't there
    for (const std::string& end : {wire.a, wire.b})
      if (std::string part = end.substr(0, end.find_first_of(".["));
          !declaration(is_now, part).first && !is_now.inherits)
        return part;
    return "";
  };
  // the Delete took the connections at its parts too, asked for or not
  const auto cut = [&](const Connect& wire) {
    if (std::ranges::any_of(wires, [&](const auto& w) { return joins(wire, w.first, w.second); })) return true;
    return missing(wire).empty() &&
           std::ranges::any_of(parts, [&](const std::string& part) { return is_at(wire, part); });
  };
  std::vector<Block> left = cls.blocks;  // what stayed in each `if` and loop
  for (const Connect& wire : cls.connects)
    if (cut(wire))
      for (std::size_t b = wire.block; b != none && --left[b].inside == 0; b = left[b].parent) {}
  std::vector<std::pair<std::size_t, std::size_t>> went;  // each statement that a connection's Delete took
  for (const Connect& wire : cls.connects) {
    if (!cut(wire)) continue;
    went.emplace_back(wire.first, wire.semi);
    for (std::size_t b = wire.block; b != none && left[b].inside == 0; b = left[b].parent)
      went.back() = {left[b].first, left[b].semi};
  }
  std::vector<std::size_t> put_already;
  for (const Connect& wire : cls.connects) {
    if (!cut(wire)) continue;
    std::size_t first = wire.first, semi = wire.semi;  // the class's own statement that it is, or stands in
    bool stayed = false;
    for (std::size_t b = wire.block; b != none; b = left[b].parent)
      first = left[b].first, semi = left[b].semi, stayed = left[b].inside > 0;
    if (std::ranges::count(put_already, first) > 0) continue;
    put_already.push_back(first);
    const Code c(out);
    const Class there = class_of(c, name);
    if (std::ranges::any_of(there.connects, [&](const Connect& w) { return joins(w, wire.a, wire.b); })) continue;
    if (const std::string part = missing(wire); !part.empty()) throw gone(part);
    std::optional<std::string> put_there =
        stayed ? put_whole(c, there, old, first, semi, went) : put(c, there, old, cls, first);
    if (stayed && !put_there)
      throw refused("connect(" + wire.a + ", " + wire.b + ") was in an if or a loop that has changed since");
    out = put_there ? std::move(*put_there) : in_equations(c, there, [&](const std::string&) {
      return std::string(old.text.substr(old.begin(first), old.end(semi) - old.begin(first)));
    });
  }
  return out;
}

std::vector<Declared> declared(std::string_view text, std::string_view model) {
  const Code c(text);
  std::vector<Declared> out;
  for (const Clause& clause : class_of(c, model).clauses) {
    for (const Part& part : clause.names) {
      Declared one{.name = part.name, .condition = {}, .annotation = {}};
      if (part.when != none)
        one.condition = c.text.substr(c.begin(part.when), c.end(part.when_end - 1) - c.begin(part.when));
      for (const std::size_t note : {part.note, clause.note}) {
        if (note == none || c.at(note + 1) == ")") continue;
        one.annotation += (one.annotation.empty() ? "(" : ",") + c.joined(note + 1, closer(c, note));
      }
      if (!one.annotation.empty()) one.annotation += ')';
      out.push_back(std::move(one));
    }
  }
  return out;
}

std::string alone(std::string_view text, std::string_view model) {
  const Code c(text);
  const Class cls = class_of(c, model);
  std::string out;
  if (cls.from > 0) {
    const std::size_t dot = model.rfind('.');
    if (dot != none) out = "within " + std::string(model.substr(0, dot)) + ";";
    out.append(static_cast<std::size_t>(std::ranges::count(c.text.substr(0, cls.from), '\n')), '\n');
    out += indent(c, cls.from);
  }
  return out.append(c.text.substr(cls.from, c.end(cls.end + 1) - cls.from)).append(";").append(cls.more);
}

}  // namespace articula
