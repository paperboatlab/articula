// A change made on the diagram, spliced into the file's own text (draw.hpp): each of the page's editing calls changes
// the declaration or annotation it names, and every other byte stays as it was.

#include "articula/draw.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <initializer_list>
#include <utility>

#include "articula/said.hpp"
#include "articula/splice.hpp"

namespace articula {
namespace {

constexpr std::size_t none = std::string_view::npos;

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
    if (w == "," || w == ";" || w == "annotation" || closes(w)) break;
    if (i > from && (w == "if" || w.starts_with('"')) && ends_operand(c.at(i - 1))) break;
    if (opens(w)) i = closer(c, i);
  }
  if (i == from) throw broken();
  return i;
}

// A declaration, or one argument of a `(…)`: a name, then maybe modifiers, a value, a description, an annotation
struct Part {
  std::string name = {};           // dotted; "" for a redeclaration, which nothing here changes
  std::size_t first = 0, end = 0;  // its words, [first, end)
  std::size_t open = none;         // the `(` of its modifiers
  std::size_t value = none;        // the first word of its value
  std::size_t note = none;         // the `(` of its annotation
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
  if (c.at(i) == "(") {
    p.open = i;
    i = closer(c, i) + 1;
  }
  if (c.at(i) == "=" || (c.at(i) == ":" && c.at(i + 1) == "=")) {
    p.value = i + (c.at(i) == "=" ? 1 : 2);
    i = past_value(c, p.value);
  }
  if (c.at(i) == "if") i = past_value(c, i + 1);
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
  std::size_t first, semi;
  std::vector<Part> names;
};

struct Class {
  std::string within;  // of a file
  bool inherits = false;
  std::vector<Clause> clauses;
  std::vector<std::pair<std::string_view, std::size_t>> classes;  // nested: each one's name, and where its body begins
  std::size_t last = none, last_semi = none;                      // its last public element
  std::size_t elements_end = none;                                // where no public element can stand any more
  std::size_t end = none;                                         // its `end`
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

// The word that ends the equations or statements at `i`: a section, the class's annotation, an `end` or `else`
std::size_t past_statements(const Code& c, std::size_t i) {
  for (;;) {
    const std::string_view w = c.at(i);
    if (w.empty()) throw broken();
    if (starts_section(c, i) || w == "end" || w == "else" || w == "elseif" || w == "elsewhen" || w == "annotation")
      return i;
    if (w == "for" || w == "while") {
      i = past_statements(c, find(c, i + 1, {"loop"}) + 1);
    } else if (w == "if" || w == "when") {
      do i = past_statements(c, past_then(c, i + 1));
      while (c.at(i) == "elseif" || c.at(i) == "elsewhen");
      if (c.at(i) == "else") i = past_statements(c, i + 1);
    }
    i = find(c, i, {";"}) + 1;  // a plain statement's end, or the `;` after `end if`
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

Clause clause_at(const Code& c, std::size_t i) {
  Clause out{.first = i, .semi = none, .names = {}};
  while (prefixes_a_component(c.at(i))) ++i;
  if (c.at(i) == ".") ++i;  // the type: `.Modelica.Units.SI.Time[3]`
  for (++i; c.at(i) == "."; i += 2) {}
  if (c.at(i) == "[") i = closer(c, i) + 1;
  for (;; ++i) {
    out.names.push_back(part_at(c, i));
    i = out.names.back().end;
    if (c.at(i) != ",") break;
  }
  if (c.at(i) == "constrainedby") i = find(c, i, {";"});
  if (c.at(i) != ";") throw broken();
  out.semi = i;
  return out;
}

// The class whose body begins at `i`; at the top of a file (`file`), the classes in it
Class body(const Code& c, std::size_t i, bool file) {
  Class out;
  bool hidden = false;
  while (i < c.size() && (file || c.at(i) != "end")) {
    const std::string_view w = c.at(i);
    const bool note = w == "annotation" && c.at(i + 1) == "(";
    if ((note || starts_section(c, i)) && w != "public") out.elements_end = std::min(out.elements_end, i);
    if (w == "public" || w == "protected") {
      hidden = w == "protected";
      ++i;
    } else if (w == "equation" || w == "algorithm") {
      i = past_statements(c, i + 1);
    } else if (w == "initial" && starts_section(c, i)) {
      i = past_statements(c, i + 2);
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
        } else {
          if (c.at(j) == "(") j = closer(c, j) + 1;  // `model extends X(…)`
          while (c.at(j).starts_with('"') || c.at(j) == "+") ++j;
          out.classes.emplace_back(name, j);
          const std::size_t end = body(c, j, false).end;
          if (c.at(end + 1) != name) throw broken();
          semi = find(c, end, {";"});
        }
      } else {
        out.clauses.push_back(clause_at(c, i));
        semi = out.clauses.back().semi;
      }
      if (!hidden) out.last = i, out.last_semi = semi;
      i = semi + 1;
    }
  }
  if (!file) {
    if (c.at(i) != "end") throw broken();
    out.end = i;
    out.elements_end = std::min(out.elements_end, i);
  }
  return out;
}

// The class `model` of the file: its `within` and the classes it is nested in name it
Class class_of(const Code& c, std::string_view model) {
  Class at = body(c, 0, true);
  std::string_view left = model;
  if (!at.within.empty()) {
    if (!left.starts_with(at.within + ".")) throw gone(model);
    left.remove_prefix(at.within.size() + 1);
  }
  while (!left.empty()) {
    const std::string_view name = left.substr(0, left.find('.'));
    left.remove_prefix(std::min(left.size(), name.size() + 1));
    const auto it = std::ranges::find(at.classes, name, &std::pair<std::string_view, std::size_t>::first);
    if (it == at.classes.end()) throw gone(model);
    at = body(c, it->second, false);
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
      if (code.at(i) == ")") break;
    }
  }
  std::string arg(std::size_t i) const { return i < args.size() ? code.joined(args[i].first, args[i].second) : ""; }
  // the record of `annotate=Placement(…)`, the argument `i`
  Part annotation(std::size_t i) const {
    if (i >= args.size() || code.at(args[i].first) != "annotate") throw refused("the call has no annotation");
    return part_at(code, args[i].first + 2);
  }
};

bool is_name(std::string_view w) {
  return !w.empty() && std::ranges::all_of(w, word_byte) && !std::isdigit(static_cast<unsigned char>(w[0]));
}

// `Modelica.Blocks.Gain`
bool is_path(std::string_view w) {
  const std::size_t dot = w.find('.');
  return dot == none ? is_name(w) : is_name(w.substr(0, dot)) && is_path(w.substr(dot + 1));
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
  return replaced(c, at, at, newline(c) + margin + statement(margin));
}

// … and before the word `word`, in a class whose own margin is that of its `end`
template <class Statement>
std::string before(const Code& c, const Class& cls, std::size_t word, const Statement& statement) {
  const std::size_t found = c.begin(word);
  if (!starts_line(c, found)) return replaced(c, found, found, statement("") + " ");
  const std::string margin = indent(c, c.begin(cls.end)) + "  ";
  const std::size_t at = line_start(c, found);
  return replaced(c, at, at, margin + statement(margin) + newline(c));
}

std::string added(const Code& c, const Class& cls, const Call& call) {
  const std::string name = call.arg(0), type = call.arg(1);
  if (!is_name(name) || !is_path(type)) throw refused("that is no component");
  if (declaration(cls, name).first || std::ranges::any_of(cls.classes, [&](const auto& n) { return n.first == name; }))
    throw refused(name + " is taken");
  const auto statement = [&](const std::string& margin) {
    std::string out = type + " " + name;
    if (call.args.size() > 3)
      out += " annotation(" + newline(c) + margin + "  " + record(call.code, call.annotation(3)) + ")";
    return out + ";";
  };
  if (cls.last == none) return before(c, cls, cls.elements_end, statement);
  return after(c, cls.last_semi, indent(c, c.begin(cls.last)), statement);
}

std::string removed(const Code& c, const Class& cls, const Call& call) {
  const std::string name = call.arg(0);
  const auto [clause, i] = declaration(cls, name);
  if (!clause) throw not_here(cls, name);
  return clause->names.size() == 1 ? without_statement(c, clause->first, clause->semi)
                                   : without_item(c, clause->names, i);
}

// updateComponent: the declaration's Placement gets the call's transformation and iconTransformation. What else the
// annotation and the Placement say stays (omc would drop it: a Dialog, an icon's own place).
std::string moved(std::string text, std::string_view model, const Call& call) {
  const std::string name = call.arg(0);
  const Part placement = call.annotation(3);
  if (placement.name != "Placement" || placement.open == none) throw refused("only a Placement moves a component");
  for (const Part& given : arguments(call.code, placement.open)) {
    if (given.name != "transformation" && given.name != "iconTransformation") continue;
    const Code c(text);
    const Class cls = class_of(c, model);
    const auto [clause, i] = declaration(cls, name);
    if (!clause) throw not_here(cls, name);
    const Part& decl = clause->names[i];
    if (decl.note == none) {
      const std::size_t at = c.end(decl.end - 1);
      return replaced(
          c, at, at,
          " annotation(" + newline(c) + indent(c, c.begin(decl.first)) + "  " + record(call.code, placement) + ")");
    }
    const std::vector<Part> notes = arguments(c, decl.note);
    const auto old = std::ranges::find(notes, "Placement", &Part::name);
    text = old == notes.end() || old->open == none
               ? with_argument(c, decl.note, "Placement", record(call.code, placement))
               : with_argument(c, old->open, given.name, written(call.code, given));
  }
  return text;
}

std::string made(const std::string& text, std::string_view model, std::string_view expr) {
  const Call call(expr);
  const bool adds = call.name == "addComponent", moves = call.name == "updateComponent";
  if (!adds && !moves && call.name != "deleteComponent")
    throw refused(std::string(call.name) + " can't be written into the text yet");
  if (call.arg(adds || moves ? 2 : 1) != model) throw refused("that edits another class");
  const Code c(text);
  const Class cls = class_of(c, model);
  if (moves) return moved(text, model, call);
  return adds ? added(c, cls, call) : removed(c, cls, call);
}

}  // namespace

std::string drawn(std::string_view text, std::string_view model, const std::vector<std::string>& calls) {
  std::string out(text);
  for (const std::string& call : calls) out = made(out, model, call);
  try {  // read again: what can't be read is never handed out
    class_of(Code(out), model);
  } catch (const Said&) {
    if (out == text) throw;
    throw refused("the change would leave text that can't be read");
  }
  return out;
}

}  // namespace articula
