#include "articula/generate.hpp"

#include "articula/import.hpp"
#include "articula/server.hpp"
#include "articula/write.hpp"
#include "rig.hpp"
#include "run_flags.hpp"
#include "shape_files.hpp"
#include "text.hpp"

#include <algorithm>
#include <cstdio>
#include <cctype>
#include <charconv>
#include <cstdlib>
#include <fstream>
#include <array>
#include <cmath>
#include <map>
#include <memory>
#include <optional>
#include <regex>
#include <set>
#include <sstream>
#include <utility>

namespace articula {
namespace {

namespace fs = std::filesystem;

// --- text ---

std::string read_file(const fs::path& p) {
  std::ifstream in(p, std::ios::binary);
  if (!in) throw GenerateError("cannot read " + p.string());
  std::ostringstream s;
  s << in.rdbuf();
  return s.str();
}

// The words C++ keeps to itself, its alternative tokens among them.
const std::set<std::string> kCppWords = {
    "alignas",     "alignof",   "and",        "and_eq",    "asm",      "auto",         "bitand",
    "bitor",       "bool",      "break",      "case",      "catch",    "char",         "char8_t",
    "char16_t",    "char32_t",  "class",      "compl",     "concept",  "const",        "consteval",
    "constexpr",   "constinit", "const_cast", "continue",  "co_await", "co_return",    "co_yield",
    "decltype",    "default",   "delete",     "do",        "double",   "dynamic_cast", "else",
    "enum",        "explicit",  "export",     "extern",    "false",    "float",        "for",
    "friend",      "goto",      "if",         "inline",    "int",      "long",         "mutable",
    "namespace",   "new",       "noexcept",   "not",       "not_eq",   "nullptr",      "operator",
    "or",          "or_eq",     "private",    "protected", "public",   "register",     "reinterpret_cast",
    "requires",    "return",    "short",      "signed",    "sizeof",   "static",       "static_assert",
    "static_cast", "struct",    "switch",     "template",  "this",     "thread_local", "throw",
    "true",        "try",       "typedef",    "typeid",    "typename", "union",        "unsigned",
    "using",       "virtual",   "void",       "volatile",  "wchar_t",  "while",        "xor",
    "xor_eq"};

// A Modelica name as a C++ identifier: `$DER.rotor.phi` → der_rotor_phi, `t.y[1]` → t_y_1.
std::string ident(std::string_view name) {
  std::string out;
  std::string_view n = name;
  if (n.starts_with("$DER.")) out = "der_", n.remove_prefix(5);
  for (const char c : n) {
    if (std::isalnum(static_cast<unsigned char>(c))) out += c;
    else if (c != '$' && !out.empty() && out.back() != '_') out += '_';
  }
  while (!out.empty() && out.back() == '_') out.pop_back();
  if (out.empty() || std::isdigit(static_cast<unsigned char>(out[0]))) out = "v_" + out;
  return out;
}

std::optional<double> number(std::string_view s) {
  const std::string t = trim(s);
  if (t == "true") return 1.0;
  if (t == "false") return 0.0;
  double v = 0;
  const char* end = t.data() + t.size();
  auto [p, ec] = double_from_chars(t.data(), end, v);
  if (ec != std::errc() || p != end) return std::nullopt;
  return v;
}

std::string num(double v) {
  char buf[32];
  const auto end = std::to_chars(buf, buf + sizeof buf, v).ptr;  // shortest that reads back the same
  std::string out(buf, end);
  if (out.find_first_of(".eEn") == std::string::npos) out += ".0";
  return out;
}

std::string cpp_string(std::string_view s) {
  std::string out = "\"";
  for (const char c : s) {
    if (c == '"' || c == '\\') out += '\\';
    if (c == '\n') {
      out += "\\n";
      continue;
    }
    out += c;
  }
  return out + '"';
}

std::string toml_string(std::string_view s) { return cpp_string(s); }  // same escapes suffice here

std::string decode(std::string_view s) {
  std::string out;
  for (std::size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '&') {
      static const std::pair<std::string_view, char> ents[] = {
          {"&quot;", '"'}, {"&lt;", '<'}, {"&gt;", '>'}, {"&amp;", '&'}, {"&apos;", '\''}};
      bool hit = false;
      for (const auto& [e, c] : ents)
        if (s.substr(i, e.size()) == e) {
          out += c, i += e.size() - 1, hit = true;
          break;
        }
      if (hit) continue;
    }
    out += s[i];
  }
  return out;
}

std::string unquote(std::string s) {
  s = trim(s);
  if (s.size() >= 2 && s.front() == '"' && s.back() == '"') return s.substr(1, s.size() - 2);
  return s;
}

// --- the backend DAE (dumpXMLDAE) ---

struct Var {
  int id = 0;
  std::string name, variability, direction, type, unit, bind, start, comment;
  bool fixed = false;
};

struct Dae {
  std::vector<Var> ordered, known, alias;
  std::map<int, std::string> equations;  // id → `lhs = rhs`
  std::map<int, int> solved;             // variable id → equation id
  std::vector<std::vector<int>> blt;     // equation ids per block, in solving order
  std::vector<std::string> events;       // a when-clause: its branches come from the flat model (when_clauses())
  std::set<int> when_equations;          // the equations a when-clause assigns (their variables are held)
  std::map<int, std::pair<std::string, std::string>> unsupported;  // id → a kind an ODE can't hold, and its text
  std::vector<std::string>
      externals;  // external objects (an MSL table's ID), made by their constructors (articula#231)
  std::map<std::string, std::string> functions;  // the functions the model calls: name → their Modelica text
};

struct Tag {
  std::string name;
  bool close = false, self = false;
  std::map<std::string, std::string> attrs;
  std::string text;  // up to the next tag
};

// A flat walk over the tags: dumpXMLDAE's output is regular, so no XML library.
template <class Fn>
void scan(std::string_view x, Fn fn) {
  std::size_t i = 0;
  while ((i = x.find('<', i)) != std::string_view::npos) {
    if (x.substr(i, 4) == "<!--") {
      i = x.find("-->", i);
      if (i == std::string_view::npos) return;
      continue;
    }
    std::size_t j = i + 1;
    for (char q = 0; j < x.size() && (q || x[j] != '>'); ++j)
      if (x[j] == '"' || x[j] == '\'') q = q == x[j] ? 0 : q ? q : x[j];
    if (j >= x.size()) return;
    std::string_view body = x.substr(i + 1, j - i - 1);
    if (!body.empty() && (body[0] == '?' || body[0] == '!')) {
      i = j;
      continue;
    }
    Tag t;
    if (!body.empty() && body[0] == '/') t.close = true, body.remove_prefix(1);
    if (!body.empty() && body.back() == '/') t.self = true, body.remove_suffix(1);
    std::size_t k = 0;
    while (k < body.size() && !std::isspace(static_cast<unsigned char>(body[k]))) ++k;
    t.name = body.substr(0, k);
    while (k < body.size()) {
      while (k < body.size() && std::isspace(static_cast<unsigned char>(body[k]))) ++k;
      const std::size_t eq = body.find('=', k);
      if (eq == std::string_view::npos) break;
      const std::string key = trim(body.substr(k, eq - k));
      const char q = body[eq + 1];
      const std::size_t end = body.find(q, eq + 2);
      if (end == std::string_view::npos) break;
      t.attrs[key] = decode(body.substr(eq + 2, end - eq - 2));
      k = end + 1;
    }
    const std::size_t next = x.find('<', j + 1);
    t.text = decode(x.substr(j + 1, (next == std::string_view::npos ? x.size() : next) - j - 1));
    fn(t);
    i = j + 1;
  }
}

std::vector<std::string> split_list(std::string_view text, char sep = ',');

// The value of the element `name`, `I[2,3]`: omc writes the whole array, `{{…}, {…}}`, at each of its elements.
std::string of_element(const std::string& name, std::string value) {
  const auto open = name.rfind('[');
  if (open == std::string::npos || !name.ends_with("]") || !trim(value).starts_with("{")) return value;
  std::string at = trim(value);
  for (const auto& index : split_list(std::string_view(name).substr(open + 1, name.size() - open - 2))) {
    const auto parts = at.starts_with("{") && at.ends_with("}")
                           ? split_list(std::string_view(at).substr(1, at.size() - 2))
                           : std::vector<std::string>();
    const std::size_t i = index.find_first_not_of("0123456789") == std::string::npos ? std::stoul(index) : 0;
    if (i == 0 || i > parts.size()) return value;
    at = parts[i - 1];
  }
  return at;
}

// Where one equation solves a whole array, omc says which equation solves what, and in which order, by other numbers
// than those of its list: each part of the model that stands alone counts on from the variables of the parts before it,
// not from their equations. They are in the same order, so the n-th of them is the n-th of the list.
void as_listed(Dae& d) {
  std::set<int> listed, solving;
  for (const auto& [id, text] : d.equations) listed.insert(id);
  for (const auto& [id, other] : d.unsupported) listed.insert(id);
  listed.insert(d.when_equations.begin(), d.when_equations.end());
  for (const auto& [v, e] : d.solved) solving.insert(e);
  if (listed.size() != solving.size()) return;
  std::map<int, int> own;
  for (auto at = listed.begin(); const int e : solving) own[e] = *at++;
  for (auto& [v, e] : d.solved) e = own.at(e);
  for (auto& block : d.blt)
    for (int& e : block)
      if (const auto it = own.find(e); it != own.end()) e = it->second;
}

Dae parse_dae(std::string_view xml) {
  Dae d;
  std::vector<Var>* list = nullptr;
  Var* var = nullptr;
  bool in_equations = false, in_externals = false, in_function = false;
  int depth = 0;  // inside <equations>
  std::set<int> blocks_seen;
  int block = -1;
  std::string function;
  scan(xml, [&](const Tag& t) {
    const std::string& n = t.name;
    auto attr = [&](const char* k) {
      auto it = t.attrs.find(k);
      return it == t.attrs.end() ? std::string() : it->second;
    };
    if (t.close) {
      if (n == "orderedVariables" || n == "knownVariables" || n == "aliasVariables") list = nullptr;
      else if (n == "externalVariables") in_externals = false;
      else if (n == "variable") var = nullptr;
      else if (n == "function") in_function = false;
      else if (n == "equations") in_equations = false;
      else if (in_equations) --depth;
      return;
    }
    if (n == "whenEquation" && !(in_equations && depth == 0)) {  // a when-clause omc keeps among its simple equations
      if (std::find(d.events.begin(), d.events.end(), "a when-clause") == d.events.end())
        d.events.push_back("a when-clause");
    }
    if (in_equations) {
      if (depth == 0 && n == "equation") d.equations[std::stoi(attr("id"))] = trim(t.text);
      else if (depth == 0 && n == "whenEquation") {
        d.when_equations.insert(std::stoi(attr("id")));
        if (std::find(d.events.begin(), d.events.end(), "a when-clause") == d.events.end())
          d.events.push_back("a when-clause");
      } else if (depth == 0) d.unsupported[attr("id").empty() ? 0 : std::stoi(attr("id"))] = {n, trim(t.text)};
      if (!t.self) ++depth;
      return;
    }
    if (n == "orderedVariables") list = &d.ordered;
    else if (n == "knownVariables") list = &d.known;
    else if (n == "aliasVariables") list = &d.alias;
    else if (n == "externalVariables") in_externals = !t.self;
    else if (n == "equations" && !t.self) in_equations = true, depth = 0;
    else if (n == "variable") {
      if (in_externals) {
        d.externals.push_back(attr("name"));
        return;
      }
      if (!list) return;
      Var v;
      v.id = attr("id").empty() ? 0 : std::stoi(attr("id"));
      v.name = attr("name");
      v.variability = attr("variability");
      v.direction = attr("direction");
      v.type = attr("type");
      v.comment = attr("comment");
      v.fixed = attr("fixed") == "true";
      list->push_back(std::move(v));
      var = t.self ? nullptr : &list->back();
    } else if (var && n == "bindExpression") var->bind = of_element(var->name, attr("string"));
    else if (var && n == "unit") var->unit = unquote(of_element(var->name, attr("string")));
    else if (var && n == "initialValue") var->start = of_element(var->name, attr("string"));
    else if (var && n == "fixed") var->fixed = attr("string") == "true";
    else if (n == "function") in_function = true, function = attr("id").empty() ? attr("name") : attr("id");
    else if (in_function && n == "ModelicaImplementation") d.functions[function] = t.text;
    else if (n == "solvedIn") d.solved[std::stoi(attr("variableId"))] = std::stoi(attr("equationId"));
    else if (n == "bltBlock") {
      const int id = std::stoi(attr("id"));
      block = blocks_seen.insert(id).second ? id : -1;  // the dump repeats the BLT; keep one
      if (block >= 0) d.blt.emplace_back();
    } else if (block >= 0 && n == "involvedEquation") d.blt.back().push_back(std::stoi(attr("equationId")));
  });
  if (!d.unsupported.empty()) as_listed(d);
  return d;
}

// --- Modelica expressions → C++ ---

struct Tok {
  enum Kind { Num, Id, Sym, Str, End } kind = End;
  std::string s;  // a Str's text, unescaped
};

std::vector<Tok> lex(std::string_view e) {
  std::vector<Tok> out;
  for (std::size_t i = 0; i < e.size();) {
    const char c = e[i];
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
    } else if (e.substr(i, 2) == "/*") {  // omc's casts: /*Real*/(n)
      const std::size_t close = e.find("*/", i + 2);
      if (close == std::string_view::npos) throw GenerateError("unclosed /* in `" + std::string(e) + "`");
      i = close + 2;
    } else if (std::isdigit(static_cast<unsigned char>(c)) ||
               (c == '.' && i + 1 < e.size() && std::isdigit(static_cast<unsigned char>(e[i + 1])))) {
      std::size_t j = i;
      while (j < e.size() && (std::isdigit(static_cast<unsigned char>(e[j])) || e[j] == '.')) ++j;
      if (j < e.size() && (e[j] == 'e' || e[j] == 'E')) {
        ++j;
        if (j < e.size() && (e[j] == '+' || e[j] == '-')) ++j;
        while (j < e.size() && std::isdigit(static_cast<unsigned char>(e[j]))) ++j;
      }
      out.push_back({Tok::Num, std::string(e.substr(i, j - i))});
      i = j;
    } else if (std::isalpha(static_cast<unsigned char>(c)) || c == '_' || c == '$') {
      std::size_t j = i;
      while (j < e.size()) {
        const char d = e[j];
        if (std::isalnum(static_cast<unsigned char>(d)) || d == '_' || d == '$') {
          ++j;
        } else if (d == '.' && j + 1 < e.size() &&
                   (std::isalpha(static_cast<unsigned char>(e[j + 1])) || e[j + 1] == '_' || e[j + 1] == '$')) {
          ++j;
        } else if (d == '[') {  // a scalarised element: x[1], m[2, 3]
          const std::size_t close = e.find(']', j);
          if (close == std::string_view::npos) throw GenerateError("unclosed [ in `" + std::string(e) + "`");
          j = close + 1;
        } else {
          break;
        }
      }
      out.push_back({Tok::Id, std::string(e.substr(i, j - i))});
      i = j;
    } else if (c == '"') {  // a String: an external function's argument (articula#231)
      std::string s;
      std::size_t j = i + 1;
      for (; j < e.size() && e[j] != '"'; ++j) {
        if (e[j] == '\\' && j + 1 < e.size()) {
          const char n = e[++j];
          s += n == 'n' ? '\n' : n == 't' ? '\t' : n;
        } else {
          s += e[j];
        }
      }
      if (j >= e.size()) throw GenerateError("unclosed \" in `" + std::string(e) + "`");
      out.push_back({Tok::Str, std::move(s)});
      i = j + 1;
    } else {
      static const std::string_view two[] = {"<=", ">=", "==", "<>"};
      std::string s(1, c);
      for (auto t : two)
        if (e.substr(i, 2) == t) s = std::string(t);
      if (s.size() == 1 && std::string_view("+-*/^()<>,{}[];").find(c) == std::string_view::npos)
        throw GenerateError("can't translate `" + std::string(1, c) + "` in `" + std::string(e) + "`");
      out.push_back({Tok::Sym, s});
      i += s.size();
    }
  }
  out.push_back({Tok::End, ""});
  return out;
}

// One reader of Modelica expressions as omc prints them. The grammar (if-expressions, or, and, not, relations, + -,
// * /, ^, parentheses) is here once; `Build` makes each rule's value: C++ text (Translator), an affine form (Affine)
// or a tree (SymParser). A name is the builder's to read, with this parser's cursor: a variable, or a call and its
// arguments.
template <class Build>
class Parser {
 public:
  using Value = typename Build::Value;
  Parser(std::string_view src, Build& build) : src_(src), t_(lex(src)), b_(build) {}

  Value run() {
    Value out = expr();
    if (peek().kind != Tok::End) fail("unexpected `" + peek().s + "`");
    return out;
  }

  [[noreturn]] void fail(const std::string& what) const {
    throw GenerateError(what + " in `" + std::string(src_) + "`");
  }
  const Tok& peek() const { return t_[i_]; }
  void skip() { ++i_; }
  bool at(std::string_view s) const { return (peek().kind == Tok::Sym || peek().kind == Tok::Id) && peek().s == s; }
  bool eat(std::string_view s) {
    if (!at(s)) return false;
    ++i_;
    return true;
  }
  void want(std::string_view s) {
    if (!eat(s)) fail("expected `" + std::string(s) + "`");
  }

  // `(x)` after `fn`, x a name: der(x), pre(x).
  std::string name_arg(const std::string& fn) {
    want("(");
    const Tok v = peek();
    if (v.kind != Tok::Id) fail(fn + "() of an expression");
    ++i_;
    want(")");
    return v.s;
  }
  // A call's arguments: `(a, b)`.
  std::vector<Value> args() {
    want("(");
    std::vector<Value> out;
    if (eat(")")) return out;
    do out.push_back(expr());
    while (eat(","));
    want(")");
    return out;
  }
  // The tokens read since `from`, as text: a space between two, none inside parentheses or before a comma.
  std::string text_from(std::size_t from) const {
    std::string text;
    for (std::size_t k = from; k < i_; ++k)
      text += (text.empty() || t_[k].s == ")" || t_[k].s == "," || t_[k - 1].s == "(" ? "" : " ") + t_[k].s;
    return text;
  }

  Value expr() {
    if (!eat("if")) return logical_or();
    std::vector<Value> parts{expr()};  // condition, value, …, else
    want("then");
    parts.push_back(expr());
    while (eat("elseif")) {
      parts.push_back(expr());
      want("then");
      parts.push_back(expr());
    }
    want("else");
    parts.push_back(expr());
    return b_.if_(std::move(parts));
  }

 private:
  Value logical_or() {
    Value a = logical_and();
    while (eat("or")) a = b_.or_(std::move(a), logical_and());
    return a;
  }
  Value logical_and() {
    Value a = logical_not();
    while (eat("and")) a = b_.and_(std::move(a), logical_not());
    return a;
  }
  Value logical_not() {
    if (eat("not")) return b_.not_(logical_not());
    return relation();
  }
  Value relation() {
    const std::size_t from = i_;
    Value a = arithmetic();
    for (std::string_view op : {"<=", ">=", "==", "<>", "<", ">"}) {
      if (!eat(op)) continue;
      Value b = arithmetic();
      return b_.relation(*this, std::move(a), op, std::move(b), from);
    }
    return a;
  }
  Value arithmetic() {
    Value a;
    if (eat("-")) a = b_.neg(term());
    else {
      eat("+");
      a = term();
    }
    for (;;) {
      if (eat("+")) a = b_.add(std::move(a), term());
      else if (eat("-")) a = b_.sub(std::move(a), term());
      else return a;
    }
  }
  Value term() {
    Value a = factor();
    for (;;) {
      if (eat("*")) a = b_.mul(std::move(a), factor());
      else if (eat("/")) a = b_.div(std::move(a), factor());
      else return a;
    }
  }
  Value factor() {
    if (eat("-")) return b_.neg(factor());  // omc prints `x + -1.0`
    Value a = primary();
    if (eat("^")) return b_.pow(std::move(a), primary());
    return a;
  }
  Value primary() {
    const Tok tok = peek();
    if (tok.kind == Tok::Num) {
      ++i_;
      return b_.num(tok.s);
    }
    if (eat("(")) {
      Value a = expr();
      want(")");
      return a;
    }
    if (tok.kind != Tok::Id) fail("unexpected `" + tok.s + "`");
    ++i_;
    return b_.name(*this, tok.s);
  }

  std::string_view src_;
  std::vector<Tok> t_;
  std::size_t i_ = 0;
  Build& b_;
};

// The hybrid part (F3, articula#183) as the Translator sees it, while the generator translates the equations eval()
// runs: a relation outside noEvent() reads its held value, pre(v) the discrete state.
struct Hybrid {
  // a relation `text`, a op b in C++ → its held value
  std::function<std::string(const std::string& a, std::string_view op, const std::string& b, const std::string& text)>
      relation;
  std::function<std::string(std::string_view name)> pre;
  std::string initial;  // what initial() reads, in a when-condition; empty elsewhere: refused
};
thread_local const Hybrid* t_hybrid = nullptr;

// The model's external functions (F4, articula#184) as the Translator sees them, while the generator translates: a
// call to one is a call to its C wrapper, or the reason the ODE path doesn't take it.
struct Calls {
  std::function<std::string(std::string_view id)> builtin;  // an external "builtin" function's own name, else ""
  // which of `id`'s arguments the call takes as Modelica text, untranslated: an array, a String, an enumeration
  // (articula#231); empty when none, or when `id` is no external function
  std::function<std::vector<bool>(std::string_view id)> raw;
  // a call to `id` with these C++ arguments (Modelica text where raw() says so) → C++; nullopt: not an external
  // function; throws its refusal
  std::function<std::optional<std::string>(std::string_view id, const std::vector<std::string>& args)> call;
};
thread_local const Calls* t_calls = nullptr;
struct Calling {
  explicit Calling(const Calls* c) : was(t_calls) { t_calls = c; }
  ~Calling() { t_calls = was; }
  Calling(const Calling&) = delete;
  Calling& operator=(const Calling&) = delete;
  const Calls* was;
};
// For a scope: the equations eval() runs hold their relations; nothing else does.
struct Holding {
  explicit Holding(const Hybrid* h) : was(t_hybrid) { t_hybrid = h; }
  ~Holding() { t_hybrid = was; }
  Holding(const Holding&) = delete;
  Holding& operator=(const Holding&) = delete;
  const Hybrid* was;
};

// Calls the ODE path refuses, with the reason (F3). An integer function's jumps are events where relations make
// them (`events`); in a when-clause's body, which runs only at events, it is taken as it is.
std::optional<std::string> refused_call(std::string_view id, bool events = true) {
  static const std::set<std::string_view> clocked = {"sample",      "Clock",       "hold",       "subSample",
                                                     "superSample", "shiftSample", "backSample", "noClock",
                                                     "previous",    "interval",    "firstTick"};
  static const std::set<std::string_view> integer = {"floor", "ceil", "integer", "div", "mod", "rem"};
  if (clocked.contains(id))
    return "it uses " + std::string(id) + "(), a sampled or clocked part, which the ODE path doesn't take";
  if (events && integer.contains(id))
    return "it calls " + std::string(id) + "() outside noEvent(), whose jumps are events the ODE path doesn't take yet";
  if (id == "delay" || id == "spatialDistribution")
    return "it uses " + std::string(id) + "(), which the ODE path doesn't take";
  if (id == "initial" || id == "terminal")
    return "it reads " + std::string(id) + "(), which the ODE path doesn't take yet";
  return std::nullopt;
}

// Modelica text → C++: `name` writes a variable, or der() of one, as the station reads it.
class Translator {
 public:
  using Value = std::string;
  Translator(std::string_view src, const std::function<std::string(std::string_view, bool)>& name)
      : src_(src), name_(name) {}

  std::string run() { return Parser<Translator>(src_, *this).run(); }
  std::string condition() { return cond(run()); }

 private:
  friend class Parser<Translator>;
  using P = Parser<Translator>;

  // A Boolean is a double here (true is 1.0): as a condition it is compared with 0, unless it is a comparison or a
  // logical expression already. A double read as a bool is an error under clang's -Wfloat-conversion (articula#371).
  std::string boolean(std::string e) { return *bools_.insert(std::move(e)).first; }
  std::string cond(const std::string& a) const { return bools_.contains(a) ? a : "(" + a + " != 0.0)"; }
  std::string if_(const std::vector<std::string>& parts) {
    std::string out;
    std::size_t k = 0;
    for (; k + 1 < parts.size(); k += 2) out += "(" + cond(parts[k]) + " ? " + parts[k + 1] + " : ";
    return out + parts[k] + std::string(k / 2, ')');
  }
  std::string or_(const std::string& a, const std::string& b) {
    return boolean("(" + cond(a) + " || " + cond(b) + ")");
  }
  std::string and_(const std::string& a, const std::string& b) {
    return boolean("(" + cond(a) + " && " + cond(b) + ")");
  }
  std::string not_(const std::string& a) { return boolean("(!" + cond(a) + ")"); }
  std::string relation(P& p, const std::string& a, std::string_view op, const std::string& b, std::size_t from) {
    if (t_hybrid && t_hybrid->relation && quiet_ == 0 && op != "==" && op != "<>")  // held (F3)
      return boolean(t_hybrid->relation(a, op, b, p.text_from(from)));
    return boolean("(" + a + " " + (op == "<>" ? "!=" : std::string(op)) + " " + b + ")");
  }
  static std::string neg(const std::string& a) { return "(-" + a + ")"; }
  static std::string add(const std::string& a, const std::string& b) { return "(" + a + " + " + b + ")"; }
  static std::string sub(const std::string& a, const std::string& b) { return "(" + a + " - " + b + ")"; }
  static std::string mul(const std::string& a, const std::string& b) { return "(" + a + " * " + b + ")"; }
  static std::string div(const std::string& a, const std::string& b) { return "(" + a + " / " + b + ")"; }
  static std::string pow(const std::string& a, const std::string& b) { return "std::pow(" + a + ", " + b + ")"; }
  static std::string num(std::string s) {
    if (s.find_first_of(".eE") == std::string::npos) s += ".0";  // 1/2 is 0.5 in Modelica
    else if (s.front() == '.') s = "0" + s;
    return s;
  }

  // A call's arguments, each translated, or as Modelica text where `raw` says so (its tokens, a String quoted again).
  std::vector<std::string> raw_args(P& p, const std::vector<bool>& raw) {
    p.want("(");
    std::vector<std::string> out;
    if (p.eat(")")) return out;
    do {
      if (out.size() < raw.size() && raw[out.size()]) {
        std::string text;
        for (int depth = 0; p.peek().kind != Tok::End; p.skip()) {
          const Tok& t = p.peek();
          if (t.kind == Tok::Sym && (t.s == "(" || t.s == "{" || t.s == "[")) ++depth;
          if (t.kind == Tok::Sym && (t.s == ")" || t.s == "}" || t.s == "]") && depth-- == 0) break;
          if (t.kind == Tok::Sym && t.s == "," && depth == 0) break;
          text += (text.empty() ? "" : " ") + (t.kind == Tok::Str ? cpp_string(t.s) : t.s);
        }
        out.push_back(std::move(text));
      } else {
        out.push_back(p.expr());
      }
    } while (p.eat(","));
    p.want(")");
    return out;
  }

  std::string name(P& p, std::string id) {
    if (t_calls && t_calls->builtin)  // Modelica.Math.sin is external "builtin" sin
      if (std::string b = t_calls->builtin(id); !b.empty()) id = std::move(b);
    if (id == "true") return "1.0";
    if (id == "false") return "0.0";
    if (id == "time") return "t";
    if (!p.at("(")) return name_(id, false);
    if (id == "der") return name_(p.name_arg(id), true);
    if (id == "pre" || id == "edge" || id == "change") {  // of a discrete variable (F3)
      const std::string v = p.name_arg(id);
      if (!t_hybrid) p.fail(id + "() outside the equations");
      const std::string now = name_(v, false), before = t_hybrid->pre(v);
      if (id == "pre") return before;
      if (id == "edge") return "(" + now + " != 0.0 && " + before + " == 0.0)";
      return "(" + now + " != " + before + ")";
    }
    if (id == "initial" && t_hybrid && !t_hybrid->initial.empty()) {  // a when-condition: true at the start only
      p.want("(");
      p.want(")");
      return boolean(t_hybrid->initial);
    }
    if (t_hybrid && quiet_ == 0)  // in the equations eval() runs (a parameter's binding is computed once)
      if (const auto why = refused_call(id, static_cast<bool>(t_hybrid->relation))) throw GenerateError(*why);
    if (t_calls && t_calls->raw && t_calls->call)  // an external function taking an array, a String or an enumeration
      if (const std::vector<bool> raw = t_calls->raw(id); !raw.empty()) {
        std::vector<std::string> a = raw_args(p, raw);
        if (auto c = t_calls->call(id, a)) return *c;
      }
    const bool quiet = id == "noEvent" || id == "smooth";  // omc makes no events inside smooth() either
    if (quiet) ++quiet_;
    static const std::map<std::string_view, std::pair<std::string_view, std::size_t>> fns = {
        {"sin", {"std::sin", 1}},     {"cos", {"std::cos", 1}},   {"tan", {"std::tan", 1}},
        {"asin", {"std::asin", 1}},   {"acos", {"std::acos", 1}}, {"atan", {"std::atan", 1}},
        {"atan2", {"std::atan2", 2}}, {"sinh", {"std::sinh", 1}}, {"cosh", {"std::cosh", 1}},
        {"tanh", {"std::tanh", 1}},   {"exp", {"std::exp", 1}},   {"log", {"std::log", 1}},
        {"log10", {"std::log10", 1}}, {"sqrt", {"std::sqrt", 1}}, {"abs", {"std::abs", 1}},
        {"min", {"std::min", 2}},     {"max", {"std::max", 2}}};
    std::vector<std::string> a = p.args();
    if (quiet) --quiet_;
    auto arity = [&](std::size_t n) {
      if (a.size() != n) p.fail(id + "() with " + std::to_string(a.size()) + " arguments");
    };
    if (const auto it = fns.find(id); it != fns.end()) {
      arity(it->second.second);
      std::string out = std::string(it->second.first) + "(";
      for (std::size_t k = 0; k < a.size(); ++k) out += (k ? ", " : "") + a[k];
      return out + ")";
    }
    if (id == "noEvent") return arity(1), a[0];
    // MultiBody's maximum with no event, and what omc makes of its derivatives (a spring's length)
    if (id.ends_with(".maxWithoutEvent")) return arity(2), "std::fmax(" + a[0] + ", " + a[1] + ")";
    if (id.ends_with(".maxWithoutEvent_d"))
      return arity(4), "((" + a[0] + ") > (" + a[1] + ") ? (" + a[2] + ") : (" + a[3] + "))";
    if (id.ends_with(".maxWithoutEvent_dd"))
      return arity(6), "((" + a[0] + ") > (" + a[1] + ") ? (" + a[4] + ") : (" + a[5] + "))";
    if (id == "smooth") return arity(2), a[1];
    if (id == "homotopy") return arity(2), a[0];  // the actual expression
    if (id == "floor" || id == "integer") return arity(1), "std::floor(" + a[0] + ")";
    if (id == "ceil") return arity(1), "std::ceil(" + a[0] + ")";
    if (id == "div") return arity(2), "std::trunc((" + a[0] + ") / (" + a[1] + "))";
    if (id == "mod") return arity(2), "((" + a[0] + ") - std::floor((" + a[0] + ") / (" + a[1] + ")) * (" + a[1] + "))";
    if (id == "rem") return arity(2), "((" + a[0] + ") - std::trunc((" + a[0] + ") / (" + a[1] + ")) * (" + a[1] + "))";
    if (id == "sign") return arity(1), "((" + a[0] + ") > 0.0 ? 1.0 : ((" + a[0] + ") < 0.0 ? -1.0 : 0.0))";
    if (t_calls && t_calls->call)
      if (auto c = t_calls->call(id, a)) return *c;
    p.fail("calls `" + id + "()`");
  }

  std::string_view src_;
  int quiet_ = 0;                // inside noEvent() or smooth(): relations are evaluated as they are, never held
  std::set<std::string> bools_;  // what this translation wrote as a bool: comparisons and logical expressions
  const std::function<std::string(std::string_view, bool)>& name_;
};

// `a = b` split at the equation's `=` (not ==, <=, >=).
std::optional<std::pair<std::string, std::string>> split_equation(std::string_view eq) {
  int depth = 0;
  for (std::size_t i = 0; i < eq.size(); ++i) {
    const char c = eq[i];
    if (c == '(' || c == '[' || c == '{') ++depth;
    else if (c == ')' || c == ']' || c == '}') --depth;
    else if (c == '"') return std::nullopt;
    else if (c == '=' && depth == 0) {
      const char before = i ? eq[i - 1] : ' ', after = i + 1 < eq.size() ? eq[i + 1] : ' ';
      if (before == '<' || before == '>' || before == '=' || before == ':' || after == '=') continue;
      return std::pair{trim(eq.substr(0, i)), trim(eq.substr(i + 1))};
    }
  }
  return std::nullopt;
}

// --- linear torn sets (F1, articula#181) ---

// An expression affine in a torn set's unknowns, as Modelica text: c + Σ k[j]·z[j]. Empty text is zero.
struct Lin {
  std::string c;
  std::map<std::size_t, std::string> k;
};

struct Nonlinear {
  std::string why;
};

// Reads one side of an equation as a Lin over the set's unknowns (`unknown`: a name, or der() of one, → its index;
// `alias`: an alias variable's binding, read in its place). An unknown anywhere but under +, −, a product with an
// expression free of unknowns or a division by one throws Nonlinear; everything free of unknowns is kept as text.
class Affine {
 public:
  using Value = Lin;
  using Unknown = std::function<std::optional<std::size_t>(std::string_view, bool)>;
  using Alias = std::function<std::optional<std::string>(std::string_view)>;
  Affine(std::string_view src, const Unknown& unknown, const Alias& alias, int depth = 0)
      : src_(src), unknown_(unknown), alias_(alias), depth_(depth) {}

  Lin run() { return Parser<Affine>(src_, *this).run(); }

 private:
  friend class Parser<Affine>;
  using P = Parser<Affine>;

  [[noreturn]] void nonlinear(const std::string& how) const {
    throw Nonlinear{how + " in `" + std::string(src_) + "`"};
  }
  static std::string par(const std::string& t) { return "(" + t + ")"; }
  static Lin constant(std::string c) { return {std::move(c), {}}; }
  // The text of an expression free of unknowns; `how` names the place an unknown can't be.
  std::string fixed(const Lin& a, const std::string& how) const {
    if (!a.k.empty()) nonlinear("an unknown " + how);
    return a.c.empty() ? "0" : a.c;
  }
  static std::string sum(const std::string& a, const std::string& b, bool minus) {
    if (b.empty()) return a;
    if (a.empty()) return minus ? "-" + par(b) : b;
    return par(a) + (minus ? " - " : " + ") + par(b);
  }
  static Lin plus(Lin a, const Lin& b, bool minus) {
    a.c = sum(a.c, b.c, minus);
    for (const auto& [j, t] : b.k) a.k[j] = sum(a.k.contains(j) ? a.k[j] : "", t, minus);
    return a;
  }
  static Lin scaled(Lin a, const std::string& s, const char* op) {
    if (!a.c.empty()) a.c = par(a.c) + op + par(s);
    for (auto& [j, t] : a.k) t = par(t) + op + par(s);
    return a;
  }
  static Lin par_lin(Lin a) {
    if (!a.c.empty()) a.c = par(a.c);
    for (auto& [j, t] : a.k) t = par(t);
    return a;
  }

  Lin if_(const std::vector<Lin>& parts) const {
    const std::string how = "in an if-expression";
    std::string out = "if " + fixed(parts[0], how) + " then " + fixed(parts[1], how);
    std::size_t k = 2;
    for (; k + 1 < parts.size(); k += 2) out += " elseif " + fixed(parts[k], how) + " then " + fixed(parts[k + 1], how);
    return constant(par(out + " else " + fixed(parts[k], how)));
  }
  Lin or_(const Lin& a, const Lin& b) const {
    return constant(par(fixed(a, "in a condition") + " or " + fixed(b, "in a condition")));
  }
  Lin and_(const Lin& a, const Lin& b) const {
    return constant(par(fixed(a, "in a condition") + " and " + fixed(b, "in a condition")));
  }
  Lin not_(const Lin& a) const { return constant(par("not " + fixed(a, "in a condition"))); }
  Lin relation(P&, const Lin& a, std::string_view op, const Lin& b, std::size_t) const {
    return constant(par(fixed(a, "in a relation") + " " + std::string(op) + " " + fixed(b, "in a relation")));
  }
  static Lin neg(const Lin& a) { return plus(Lin{}, a, true); }
  static Lin add(Lin a, const Lin& b) { return plus(std::move(a), b, false); }
  static Lin sub(Lin a, const Lin& b) { return plus(std::move(a), b, true); }
  Lin mul(Lin a, Lin b) const {
    if (!a.k.empty() && !b.k.empty()) nonlinear("a product of unknowns");
    if (a.k.empty()) std::swap(a, b);  // a holds the unknowns, if any; b is free of them
    return b.c.empty() ? Lin{} : scaled(std::move(a), b.c, " * ");
  }
  Lin div(Lin a, const Lin& b) const { return scaled(std::move(a), fixed(b, "in a divisor"), " / "); }
  Lin pow(const Lin& a, const Lin& b) const {
    return constant(par(fixed(a, "under a power")) + " ^ " + par(fixed(b, "in an exponent")));
  }
  static Lin num(const std::string& s) { return constant(s); }

  Lin name(P& p, const std::string& id) {
    if (!p.at("(")) {
      if (const auto j = unknown_(id, false)) return {"", {{*j, "1"}}};
      if (const auto bind = alias_(id)) {
        if (depth_ > 32) p.fail("alias loop at " + id);
        return par_lin(Affine(*bind, unknown_, alias_, depth_ + 1).run());
      }
      return constant(id);
    }
    if (id == "der") {
      const std::string v = p.name_arg(id);
      if (const auto j = unknown_(v, true)) return {"", {{*j, "1"}}};
      return constant("der(" + v + ")");
    }
    std::string call = id + "(";
    for (const Lin& a : p.args()) call += (call.back() == '(' ? "" : ", ") + fixed(a, "in " + id + "()");
    return constant(call + ")");
  }

  std::string_view src_;
  const Unknown& unknown_;
  const Alias& alias_;
  int depth_;
};

// --- nonlinear torn sets (F2, articula#182) ---

// An expression tree, for the Jacobian of a nonlinear torn set: the generator differentiates each residual by the
// set's unknowns. Printed back as Modelica text, which to_cpp() translates.
struct Sym;
using SymP = std::shared_ptr<const Sym>;
struct Sym {
  enum Kind { Num, Name, Der, Neg, Add, Sub, Mul, Div, Pow, Call, If, Rel, Not } kind = Num;
  std::string s;        // a number's text, a name, a function, a relation's operator
  std::vector<SymP> a;  // operands; If: cond, value, …, else
};
struct NoRule {
  std::string fn;
};

SymP sym(Sym::Kind k, std::string s, std::vector<SymP> a = {}) {
  return std::make_shared<const Sym>(Sym{k, std::move(s), std::move(a)});
}
SymP num_sym(const std::string& t) { return sym(Sym::Num, t); }
bool is_num(const SymP& e, double v) {
  if (!e || e->kind != Sym::Num) return false;
  double d = 0;
  return double_from_chars(e->s.data(), e->s.data() + e->s.size(), d).ec == std::errc{} && d == v;
}
// Constructors that drop zeros (nullptr) and ones, so a Jacobian stays readable.
SymP add_sym(const SymP& a, const SymP& b) { return !a ? b : !b ? a : sym(Sym::Add, "", {a, b}); }
SymP neg_sym(const SymP& a) { return a ? sym(Sym::Neg, "", {a}) : nullptr; }
SymP sub_sym(const SymP& a, const SymP& b) { return !b ? a : !a ? neg_sym(b) : sym(Sym::Sub, "", {a, b}); }
SymP mul_sym(const SymP& a, const SymP& b) {
  if (!a || !b) return nullptr;
  if (is_num(a, 1)) return b;
  if (is_num(b, 1)) return a;
  return sym(Sym::Mul, "", {a, b});
}
SymP div_sym(const SymP& a, const SymP& b) { return a ? sym(Sym::Div, "", {a, b}) : nullptr; }
SymP call_sym(const std::string& f, std::vector<SymP> a) { return sym(Sym::Call, f, std::move(a)); }

std::string print(const SymP& e) {
  if (!e) return "0.0";
  const auto p = [](const SymP& x) { return "(" + print(x) + ")"; };
  switch (e->kind) {
    case Sym::Num: return e->s;
    case Sym::Name: return e->s;
    case Sym::Der: return "der(" + e->s + ")";
    case Sym::Neg: return "(-" + p(e->a[0]) + ")";
    case Sym::Add: return "(" + p(e->a[0]) + " + " + p(e->a[1]) + ")";
    case Sym::Sub: return "(" + p(e->a[0]) + " - " + p(e->a[1]) + ")";
    case Sym::Mul: return "(" + p(e->a[0]) + " * " + p(e->a[1]) + ")";
    case Sym::Div: return "(" + p(e->a[0]) + " / " + p(e->a[1]) + ")";
    case Sym::Pow: return "(" + p(e->a[0]) + " ^ " + p(e->a[1]) + ")";
    case Sym::Rel: return "(" + p(e->a[0]) + " " + e->s + " " + p(e->a[1]) + ")";
    case Sym::Not: return "(not " + p(e->a[0]) + ")";
    case Sym::Call: {
      std::string out = e->s + "(";
      for (std::size_t i = 0; i < e->a.size(); ++i) out += (i ? ", " : "") + print(e->a[i]);
      return out + ")";
    }
    case Sym::If: {
      std::string out = "(if " + print(e->a[0]) + " then " + print(e->a[1]);
      std::size_t i = 2;
      for (; i + 1 < e->a.size(); i += 2) out += " elseif " + print(e->a[i]) + " then " + print(e->a[i + 1]);
      return out + " else " + print(e->a[i]) + ")";
    }
  }
  return "0.0";
}

// Reads Modelica text into a Sym; alias variables become their bindings (so an unknown behind one is seen).
class SymParser {
 public:
  using Value = SymP;
  using Alias = std::function<std::optional<std::string>(std::string_view)>;
  SymParser(std::string_view src, const Alias& alias, int depth = 0) : src_(src), alias_(alias), depth_(depth) {}

  SymP run() { return Parser<SymParser>(src_, *this).run(); }

 private:
  friend class Parser<SymParser>;
  using P = Parser<SymParser>;

  static SymP if_(std::vector<SymP> parts) { return sym(Sym::If, "", std::move(parts)); }
  static SymP or_(const SymP& a, const SymP& b) { return sym(Sym::Rel, "or", {a, b}); }
  static SymP and_(const SymP& a, const SymP& b) { return sym(Sym::Rel, "and", {a, b}); }
  static SymP not_(const SymP& a) { return sym(Sym::Not, "", {a}); }
  static SymP relation(P&, const SymP& a, std::string_view op, const SymP& b, std::size_t) {
    return sym(Sym::Rel, std::string(op), {a, b});
  }
  static SymP neg(const SymP& a) { return sym(Sym::Neg, "", {a}); }
  static SymP add(const SymP& a, const SymP& b) { return sym(Sym::Add, "", {a, b}); }
  static SymP sub(const SymP& a, const SymP& b) { return sym(Sym::Sub, "", {a, b}); }
  static SymP mul(const SymP& a, const SymP& b) { return sym(Sym::Mul, "", {a, b}); }
  static SymP div(const SymP& a, const SymP& b) { return sym(Sym::Div, "", {a, b}); }
  static SymP pow(const SymP& a, const SymP& b) { return sym(Sym::Pow, "", {a, b}); }
  static SymP num(const std::string& s) { return num_sym(s); }

  SymP name(P& p, const std::string& id) {
    if (!p.at("(")) {
      if (const auto bind = alias_(id)) {
        if (depth_ > 32) p.fail("alias loop at " + id);
        return SymParser(*bind, alias_, depth_ + 1).run();
      }
      return sym(Sym::Name, id);
    }
    if (id == "der") return sym(Sym::Der, p.name_arg(id));
    return call_sym(id, p.args());
  }

  std::string_view src_;
  const Alias& alias_;
  int depth_;
};

// d e / d z, z an unknown (`is_z`: a Name or Der node is it); nullptr is zero. Throws NoRule for a call it has no rule for.
SymP diff(const SymP& e, const std::function<bool(const Sym&)>& is_z) {
  const auto d = [&](const SymP& x) { return diff(x, is_z); };
  const auto n = [](const char* t) { return num_sym(t); };
  switch (e->kind) {
    case Sym::Num:
    case Sym::Rel:
    case Sym::Not: return nullptr;
    case Sym::Name:
    case Sym::Der: return is_z(*e) ? n("1.0") : nullptr;
    case Sym::Neg: return neg_sym(d(e->a[0]));
    case Sym::Add: return add_sym(d(e->a[0]), d(e->a[1]));
    case Sym::Sub: return sub_sym(d(e->a[0]), d(e->a[1]));
    case Sym::Mul: return add_sym(mul_sym(d(e->a[0]), e->a[1]), mul_sym(e->a[0], d(e->a[1])));
    case Sym::Div: {
      const SymP &u = e->a[0], &v = e->a[1];
      const SymP du = d(u), dv = d(v);
      return sub_sym(div_sym(du, v), div_sym(mul_sym(u, dv), sym(Sym::Mul, "", {v, v})));
    }
    case Sym::Pow: {
      const SymP &u = e->a[0], &v = e->a[1];
      const SymP du = d(u), dv = d(v);
      if (!dv) return mul_sym(mul_sym(v, sym(Sym::Pow, "", {u, sym(Sym::Sub, "", {v, n("1.0")})})), du);
      return mul_sym(e, add_sym(mul_sym(dv, call_sym("log", {u})), div_sym(mul_sym(v, du), u)));
    }
    case Sym::If: {
      std::vector<SymP> a;
      bool any = false;
      for (std::size_t i = 0; i < e->a.size(); ++i) {
        const bool value = i + 1 == e->a.size() || i % 2 == 1;
        if (!value) {
          a.push_back(e->a[i]);
          continue;
        }
        SymP di = d(e->a[i]);
        any = any || di;
        a.push_back(di ? di : n("0.0"));
      }
      return any ? sym(Sym::If, "", std::move(a)) : nullptr;
    }
    case Sym::Call: {
      const std::string& f = e->s;
      const auto& a = e->a;
      const auto one = [&](std::size_t k) {
        if (a.size() != k) throw NoRule{f};
      };
      if (f == "noEvent" || f == "homotopy") return one(f == "noEvent" ? 1 : 2), d(a[0]);
      if (f == "smooth") return one(2), d(a[1]);
      if (f == "sign") return one(1), nullptr;
      if (f == "atan2") {
        one(2);
        const SymP &y = a[0], &x = a[1];
        return div_sym(sub_sym(mul_sym(x, d(y)), mul_sym(y, d(x))),
                       sym(Sym::Add, "", {sym(Sym::Mul, "", {x, x}), sym(Sym::Mul, "", {y, y})}));
      }
      if (f == "min" || f == "max" || f.ends_with(".maxWithoutEvent")) {
        one(2);
        const SymP da = d(a[0]), db = d(a[1]);
        if (!da && !db) return nullptr;
        return sym(Sym::If, "",
                   {sym(Sym::Rel, f == "min" ? "<" : ">", {a[0], a[1]}), da ? da : n("0.0"), db ? db : n("0.0")});
      }
      one(1);
      const SymP u = a[0], du = d(u);
      if (!du) return nullptr;
      const auto sq = [](const SymP& x) { return sym(Sym::Mul, "", {x, x}); };
      SymP g;  // d f / d u
      if (f == "sin") g = call_sym("cos", {u});
      else if (f == "cos") g = neg_sym(call_sym("sin", {u}));
      else if (f == "tan") g = div_sym(n("1.0"), sq(call_sym("cos", {u})));
      else if (f == "asin") g = div_sym(n("1.0"), call_sym("sqrt", {sym(Sym::Sub, "", {n("1.0"), sq(u)})}));
      else if (f == "acos") g = neg_sym(div_sym(n("1.0"), call_sym("sqrt", {sym(Sym::Sub, "", {n("1.0"), sq(u)})})));
      else if (f == "atan") g = div_sym(n("1.0"), sym(Sym::Add, "", {n("1.0"), sq(u)}));
      else if (f == "sinh") g = call_sym("cosh", {u});
      else if (f == "cosh") g = call_sym("sinh", {u});
      else if (f == "tanh") g = sym(Sym::Sub, "", {n("1.0"), sq(call_sym("tanh", {u}))});
      else if (f == "exp") g = e;
      else if (f == "log") g = div_sym(n("1.0"), u);
      else if (f == "log10") g = div_sym(n("1.0"), sym(Sym::Mul, "", {u, call_sym("log", {n("10.0")})}));
      else if (f == "sqrt") g = div_sym(n("1.0"), sym(Sym::Mul, "", {n("2.0"), e}));
      else if (f == "abs") g = call_sym("sign", {u});
      else throw NoRule{f};
      return mul_sym(g, du);
    }
  }
  return nullptr;
}

// Gaussian elimination with row partial pivoting, and damped Newton on it, emitted into each station that has a torn set.
constexpr std::string_view kTornSolver = R"cpp(
// The torn sets' tolerances and limits, all fixed (the same inputs give the same bits):
constexpr double kTornPivot = 1e-12;   // singular: a pivot at most this of its row's largest |entry|
constexpr double kNewtonStep = 1e-12;  // converged: every full Newton step |Δ_i| ≤ this·max(1, |z_i|)
constexpr double kNewtonStall = 1e-8;  // or ≤ this·max(1, |z_i|) when the full step no longer lowers max|r|: rounding
                                       // (an ill-conditioned set's step stays at about cond(J)·ε·|z| at its root)
constexpr int kNewtonHalvings = 10;    // a step halves at most this often while it doesn't lower max|r|
constexpr int kNewtonIterations = 50;

// Solves the n×n row-major a·z = b in place (b becomes z): a linear torn set of the model's equations (`what`, as the
// run's log names it: "the torn set of equations 3, 4"). Gaussian
// elimination with row partial pivoting (the lowest row on a tie), in a fixed order; no BLAS. A pivot that isn't
// finite or is at most kTornPivot of its row's largest |entry| in a (as given) makes the set singular here: it throws,
// and the run ends. Relative to each row, so an equation written in small units isn't taken for a singular one.
// A NaN in a always ends at a non-finite pivot (0·NaN spreads); a NaN in b gives NaN unknowns, as any equation would.
[[maybe_unused]] void solve_torn(double* a, double* b, int n, const char* what, double t) {
  std::vector<double> rows(static_cast<std::size_t>(n), 0.0);
  double* const row = rows.data();  // each row's largest |entry|, following its swaps
  for (int i = 0; i < n; ++i)
    for (int j = 0; j < n; ++j)
      if (std::fabs(a[i * n + j]) > row[i]) row[i] = std::fabs(a[i * n + j]);
  for (int k = 0; k < n; ++k) {
    int p = k;
    for (int i = k + 1; i < n; ++i)
      if (std::fabs(a[i * n + k]) > std::fabs(a[p * n + k])) p = i;
    const double pivot = a[p * n + k];
    if (!std::isfinite(pivot) || !(std::fabs(pivot) > kTornPivot * row[p])) {
      char when[32];
      std::snprintf(when, sizeof when, "%.17g", t);
      throw std::runtime_error(std::string(what) + " is singular at t = " + when);
    }
    if (p != k) {
      for (int j = 0; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
      std::swap(b[k], b[p]);
      std::swap(row[k], row[p]);
    }
    for (int i = k + 1; i < n; ++i) {
      const double f = a[i * n + k] / pivot;
      for (int j = k; j < n; ++j) a[i * n + j] -= f * a[k * n + j];
      b[i] -= f * b[k];
    }
  }
  for (int k = n - 1; k >= 0; --k) {
    double s = b[k];
    for (int j = k + 1; j < n; ++j) s -= a[k * n + j] * b[j];
    b[k] = s / a[k * n + k];
  }
}

// The Jacobian of `residual` at z by forward differences, column by column in order: h = √ε·max(1, |z_j|).
template <class Residual>
[[maybe_unused]] void fd_jacobian(const Residual& residual, const double* z, const double* r, double* jac, int n) {
  std::vector<double> moved(z, z + n), there(static_cast<std::size_t>(n));
  double* const at = moved.data();  // z, one unknown of it moved at a time
  double* const rh = there.data();  // the residual there
  for (int j = 0; j < n; ++j) {
    const double zj = at[j], h = (zj + 1.4901161193847656e-08 * std::fmax(1.0, std::fabs(zj))) - zj;
    at[j] = zj + h;
    residual(at, rh);
    at[j] = zj;
    for (int i = 0; i < n; ++i) jac[i * n + j] = (rh[i] - r[i]) / h;
  }
}

// Solves residual(z) = 0 in place from z (the unknowns' start values): a nonlinear torn set of the model's equations, or
// its initial problem (`what`, as the run's log names it).
// Damped Newton: J·Δ = −r by solve_torn; the step halves while it doesn't lower max|r|, at most kNewtonHalvings times.
// Converged when r is 0, or every full step |Δ_i| ≤ kNewtonStep·max(1, |z_i|), or ≤ kNewtonStall·max(1, |z_i|) once the
// full step no longer lowers max|r|; at most kNewtonIterations, else it throws, and the run ends. A NaN residual is never
// lower, nor converged. Nothing carries over from the last call, so the same inputs give the same bits.
template <class Residual, class Jacobian>
[[maybe_unused]] void solve_newton(double* z, int n, const Residual& residual, const Jacobian& jacobian, const char* what, double t) {
  const std::size_t m = static_cast<std::size_t>(n);
  std::vector<double> r(m), trial(m), rt(m), jac(m * m), dz(m);
  const auto norm = [](const std::vector<double>& v) {
    double out = 0.0;
    for (const double e : v) {
      if (std::isnan(e)) return e;  // wherever it is: never lower than a finite max|r|, never 0
      out = std::fmax(out, std::fabs(e));
    }
    return out;
  };
  const auto say = [](const char* format, double value) {
    char text[64];
    std::snprintf(text, sizeof text, format, value);
    return std::string(text);
  };
  residual(z, r.data());
  for (int it = 0; it < kNewtonIterations; ++it) {
    const double rn = norm(r);
    if (rn == 0.0) return;
    jacobian(z, r.data(), jac.data());
    for (std::size_t i = 0; i < m; ++i) dz[i] = -r[i];
    solve_torn(jac.data(), dz.data(), n, what, t);
    bool small = true, settled = true;  // the full step, against kNewtonStep and kNewtonStall
    for (std::size_t i = 0; i < m; ++i) {
      const double scale = std::fmax(1.0, std::fabs(z[i]));
      if (!(std::fabs(dz[i]) <= kNewtonStep * scale)) small = false;
      if (!(std::fabs(dz[i]) <= kNewtonStall * scale)) settled = false;
    }
    double lambda = 1.0;
    bool lower = false;
    for (int halved = 0;; ++halved) {
      for (std::size_t i = 0; i < m; ++i) trial[i] = z[i] + lambda * dz[i];
      residual(trial.data(), rt.data());
      if (norm(rt) < rn) {
        lower = true;
        break;
      }
      if (halved == kNewtonHalvings) break;
      lambda *= 0.5;
    }
    if (settled && !small && !(lower && lambda == 1.0) && std::isfinite(rn)) return;  // at the rounding floor
    for (std::size_t i = 0; i < m; ++i) z[i] = trial[i];
    std::swap(r, rt);
    if (small && std::isfinite(norm(r))) return;
  }
  throw std::runtime_error(std::string(what) + " did not converge at t = " +
                           say("%.17g", t) + " in " + std::to_string(kNewtonIterations) + " iterations (|r| = " +
                           say("%.3g", norm(r)) + ")");
}
)cpp";

// The closed chains of a station (articula#799): this comes after kChains, kStates, kPlaces and kLast (chains_cpp()).
// All of it is in a namespace of its own, chain_, whose name no model's class can have.
constexpr std::string_view kFollow = R"cpp(
// A closed chain has more than one way to lie for the same states, so its equations don't say which: it is the way that
// goes on from the last place the station had it in. d has that place, so a run gives the same numbers again, also from a
// saved state. Each guess is the place before carried on at the speed it had, and a step is halved until it is right. So
// a chain that comes to lie flat, where it could go on in two ways, goes on in the one it was moving in.
constexpr double kTurn = 0.3;       // right: no chain's determinant is further than this from its guess's (1 is flat),
constexpr double kReach = 0.5;      // none of its unknowns (rad, m) from where it was before,
constexpr double kDrift = 0.25;     // and none from its guess than this part of what the step, or the one before, went
constexpr double kShortest = 1e-6;  // no step of this part of the way is right: the chain can't go on
constexpr int kSteps = 3;           // a way of more steps than this wants a new last place
constexpr double kPeek = 1e-5;      // the speeds at the last place: over this part of the way
constexpr double kFlat = 1e-3;      // flat, or at a dead point: this part of the chain's largest determinant. A step
                                    // goes through from there to there, and its speeds are 0/0 where it is flat
constexpr double kClear = 0.02;     // a last place is this clear of that

// The determinant of each chain's equations at a place, and how far the guess's was from it.
struct Fit {
  std::array<double, kChains> det{};
  double turn = 0.0;
  double guessed = 0.0;   // of the last chain solved, at its guess
  std::size_t chain = 0;  // the last chain solved
};

// The determinant of the n×n row-major a, which it changes, by elimination with row partial pivoting.
double determinant(double* a, int n) {
  double out = 1.0;
  for (int k = 0; k < n; ++k) {
    int p = k;
    for (int i = k + 1; i < n; ++i)
      if (std::fabs(a[i * n + k]) > std::fabs(a[p * n + k])) p = i;
    if (a[p * n + k] == 0.0) return 0.0;
    if (p != k) {
      for (int j = k; j < n; ++j) std::swap(a[k * n + j], a[p * n + j]);
      out = -out;
    }
    out *= a[k * n + k];
    for (int i = k + 1; i < n; ++i)
      if (const double f = a[i * n + k] / a[k * n + k]; f != 0.0)
        for (int j = k; j < n; ++j) a[i * n + j] -= f * a[k * n + j];
  }
  return out;
}

// Closes chain `c` from the guess z, in place; false when it has no place near it.
template <class Residual, class Jacobian>
bool close_chain(std::size_t c, double* z, int n, const Residual& residual, const Jacobian& jacobian, double t, Fit& fit) {
  std::vector<double> jac(static_cast<std::size_t>(n) * static_cast<std::size_t>(n));
  fit.chain = c;
  jacobian(z, nullptr, jac.data());
  const double guessed = determinant(jac.data(), n);
  fit.guessed = guessed;
  try {
    solve_newton(z, n, residual, jacobian, "", t);
  } catch (const std::runtime_error&) {
    return false;
  }
  jacobian(z, nullptr, jac.data());
  fit.det[c] = determinant(jac.data(), n);
  fit.turn = std::fmax(fit.turn, std::fabs(guessed / fit.det[c] - 1.0));
  return std::isfinite(guessed) && std::isfinite(fit.det[c]) && fit.det[c] != 0.0;
}

// The chains at the end of the way (1) from their last place (0): `at` closes them at a part of it, from a guess.
struct Way {
  std::array<double, kPlaces> z{};
  Fit fit;
  int steps = 0;
  bool there = false;
};
template <class At>
Way follow(const At& at, const double* last) {
  Way way;
  std::copy(last, last + kPlaces, way.z.begin());
  std::copy(last + kPlaces, last + kPlaces + kChains, way.fit.det.begin());
  const double* largest = last + kPlaces + kChains;
  const auto same_side = [&](const Fit& fit) {  // no chain's side changes, but through a flat place
    for (std::size_t c = 0; c < kChains; ++c)
      if (std::signbit(fit.det[c]) != std::signbit(way.fit.det[c]) &&
          std::fmax(std::fabs(fit.det[c]), std::fabs(way.fit.det[c])) > kFlat * largest[c])
        return false;
    return true;
  };
  if (kMoved) {  // a relation may have changed since the last place: the same place by the new one, on the same side
    std::array<double, kPlaces> z = way.z;
    Fit fit;
    if (!at(0.0, z.data(), fit) || !same_side(fit)) return way.fit.chain = fit.chain, way;
    way.z = z;
    way.fit = fit;
  }
  std::array<double, kPlaces> speed = way.z;
  if (Fit fit; !at(kPeek, speed.data(), fit)) return way.fit = fit, way;
  for (std::size_t i = 0; i < kPlaces; ++i) speed[i] = (speed[i] - way.z[i]) / kPeek;
  double before = 0.0;  // how far the last step went
  for (double from = 0.0, h = 1.0; h > kShortest;) {
    way.there = h >= 1.0 - from;  // once this step is right
    if (way.there) h = 1.0 - from;
    std::array<double, kPlaces> next;
    for (std::size_t i = 0; i < kPlaces; ++i) next[i] = way.z[i] + h * speed[i];
    const std::array<double, kPlaces> guess = next;
    Fit fit;
    bool right = at(way.there ? 1.0 : from + h, next.data(), fit) && fit.turn <= kTurn;
    double went = 0.0, off = 0.0;
    for (std::size_t i = 0; i < kPlaces; ++i) {
      went = std::fmax(went, std::fabs(next[i] - way.z[i]));
      off = std::fmax(off, std::fabs(next[i] - guess[i]));
    }
    right = right && went <= kReach && off <= kDrift * std::fmax(went, before) + 1e-9 && same_side(fit);
    if (!right) {
      way.there = false;
      way.fit.chain = fit.chain;
      h *= 0.5;
      continue;
    }
    for (std::size_t i = 0; i < kPlaces; ++i) speed[i] = (next[i] - way.z[i]) / h;
    before = went;
    way.z = next;
    way.fit = fit;
    ++way.steps;
    if (way.there) break;
    from += h;
    h *= 2.0;
  }
  return way;
}
)cpp";

// And this after places() and others(), which are the station's own.
constexpr std::string_view kChained = R"cpp(
// The time, the states and the inputs at a part of the straight way from the last place (0) to those given (1).
struct Point {
  double t;
  State x;
  std::array<double, kInputs> u;
};
Point on_the_way(double part, double t, Span x, Span u, const State& d) {
  Point at{t, State(x.begin(), x.end()), {}};
  std::ranges::copy(u, at.u.begin());
  if (part == 1.0) return at;
  const double* last = d.data() + kLast;
  at.t = last[0] + part * (t - last[0]);
  for (std::size_t i = 0; i < kStates; ++i) at.x[i] = last[1 + i] + part * (x[i] - last[1 + i]);
  const double* held = last + 1 + kStates;
  for (std::size_t i = 0; i < kInputs; ++i) at.u[i] = held[i] + part * (u[i] - held[i]);
  return at;
}

// The unknowns at the chains' last place, which their determinants follow.
const double* place_in(const State& d) { return d.data() + kLast + 1 + kStates + kInputs; }

void set_place(State& d, double t, Span x, Span u, const Way& way) {
  auto last = d.begin() + kLast;
  *last++ = t;
  last = std::copy(x.begin(), x.end(), last);
  last = std::copy(u.begin(), u.end(), last);
  last = std::copy(way.z.begin(), way.z.end(), last);
  last = std::copy(way.fit.det.begin(), way.fit.det.end(), last);
  for (const double det : way.fit.det) *last = std::fmax(*last, std::fabs(det)), ++last;
}

// The chains at t, x and the inputs, or at another part of the way there or beyond, their places in v.
Way go(Vars& v, double t, Span x, Span u, const Params& p_, const State& d, double to = 1.0) {
  return follow(
      [&](double part, double* z, Fit& fit) {
        const Point at = on_the_way(part == 1.0 ? to : part * to, t, x, u, d);
        return places(v, at.t, at.x, at.u, p_, d, z, fit);
      },
      place_in(d));
}

// Whether a chain is this near to flat, or to a dead point.
bool flat(const Way& way, const State& d, double part) {
  const double* largest = place_in(d) + kPlaces + kChains;
  for (std::size_t c = 0; c < kChains; ++c)
    if (std::fabs(way.fit.det[c]) < part * largest[c]) return true;
  return false;
}

// Moves the chains' last place to t, x and the inputs where they are far from it and clear of flat. Called wherever a
// run asks for the events, which it does at both ends of every step, so it moves also where they were far already at a
// step's start. At t = 0 it moves to whatever inputs the run gives: the start's place is at the inputs at 0.
void keep_near(double t, Span x, Span u, const Params& p_, State& d) {
  Vars v;
  const Way way = go(v, t, x, u, p_, d);
  if (way.there && way.steps > (t > 0.0 ? kSteps : 0) && !flat(way, d, kClear)) set_place(d, t, x, u, way);
}

// d with the chains' last place at t, x and the inputs, unless they are near flat there.
State moved_on(double t, Span x, Span u, const Params& p_, State d) {
  Vars v;
  const Way way = go(v, t, x, u, p_, d);
  if (way.there && !flat(way, d, kClear)) set_place(d, t, x, u, way);
  return d;
}

// Why a run ends where a chain is flat.
constexpr const char* kStopped =
    " can't go on: it is at a dead point, or it stands still where it lies flat, or it is pulled apart";
)cpp";

// The station's own pass over its equations, the chains closed first: after the namespace.
constexpr std::string_view kChainedEval = R"cpp(
Vars eval(double t, Span x, Span u, const Params& p_, const State& d) {
  Vars v;
  chain_::Way way = chain_::go(v, t, x, u, p_, d);
  if (way.there && !chain_::flat(way, d, chain_::kFlat)) {
    chain_::others(v, t, x, u, p_, d);
    return v;
  }
  // Flat: between what the equations give before it and after it, where they have a value (through four places)
  using Numbers = std::array<double, sizeof(Vars) / sizeof(double)>;
  // each side's distance (in asides) and its weight
  constexpr std::array<std::pair<double, double>, 4> kSides{
      {{-2.0, -1.0 / 6}, {-1.0, 4.0 / 6}, {1.0, 4.0 / 6}, {2.0, -1.0 / 6}}};
  for (double aside = 1e-3; aside < 0.5; aside *= 2.0) {
    Numbers between{};
    bool clear = true;
    for (const auto& [away, weight] : kSides) {
      const double part = 1.0 + away * aside;
      Vars side;
      way = chain_::go(side, t, x, u, p_, d, part);
      clear = clear && way.there && !chain_::flat(way, d, chain_::kFlat);
      if (!clear) break;
      const chain_::Point at = chain_::on_the_way(part, t, x, u, d);
      chain_::others(side, at.t, at.x, at.u, p_, d);
      const auto numbers = std::bit_cast<Numbers>(side);
      for (std::size_t i = 0; i < between.size(); ++i) between[i] += weight * numbers[i];
    }
    if (clear) return std::bit_cast<Vars>(between);
  }
  end_run(t, std::string(chain_::kChainNames[way.fit.chain]) + chain_::kStopped);
}
)cpp";

// The number `e` is while the unknowns are at their first guesses, `at`, whatever the model's other values are; none
// when they decide it.
std::optional<double> at_guess(const SymP& e, const std::function<std::optional<double>(const Sym&)>& at) {
  if (!e) return 0.0;
  std::vector<std::optional<double>> a;
  for (const SymP& one : e->a) a.push_back(at_guess(one, at));
  const auto zero = [&](std::size_t i) { return a[i] && *a[i] == 0.0; };
  switch (e->kind) {
    case Sym::Num: return number(e->s);
    case Sym::Name:
    case Sym::Der: return at(*e);
    case Sym::Mul:
      if (zero(0) || zero(1)) return 0.0;
      break;
    case Sym::Div:
      if (zero(0) && !zero(1)) return 0.0;
      break;
    default: break;
  }
  if (!std::ranges::all_of(a, [](const auto& one) { return one.has_value(); })) return std::nullopt;
  switch (e->kind) {
    case Sym::Neg: return -*a[0];
    case Sym::Add: return *a[0] + *a[1];
    case Sym::Sub: return *a[0] - *a[1];
    case Sym::Mul: return *a[0] * *a[1];
    case Sym::Div: return *a[0] / *a[1];
    case Sym::Pow: return std::pow(*a[0], *a[1]);
    case Sym::Call:
      if (e->s == "sin") return std::sin(*a[0]);
      if (e->s == "cos") return std::cos(*a[0]);
      return std::nullopt;
    default: return std::nullopt;
  }
}

// Whether an n×n matrix with these entries other than zero (row-major) can be solved: each row with an unknown of its
// own. One that can't is singular whatever the entries are.
bool solvable(const std::vector<bool>& filled, std::size_t n) {
  std::vector<std::optional<std::size_t>> row_of(n);
  std::vector<bool> tried;
  const std::function<bool(std::size_t)> takes = [&](std::size_t i) {
    for (std::size_t j = 0; j < n; ++j) {
      if (!filled[i * n + j] || tried[j]) continue;
      tried[j] = true;
      if (!row_of[j] || takes(*row_of[j])) return row_of[j] = i, true;
    }
    return false;
  };
  for (std::size_t i = 0; i < n; ++i) {
    tried.assign(n, false);
    if (!takes(i)) return false;
  }
  return true;
}

// --- external functions (F4, articula#184) ---

// An external function as the model's functions declare it (omc's back-end dump keeps each one's Modelica text): what
// the station passes it and gets back. The ODE path takes an external "C" function compiled from its C sources: inputs
// of Real, Integer, Boolean and enumeration scalars, arrays of these, Strings and external objects (articula#231), and
// one output, a scalar or an external object (a constructor), or none (a destructor); anything else is refused with
// `why`.
struct ExternalArg {
  std::string name, type;             // type: Real, Integer, Boolean, String, ExternalObject or enumeration
  std::size_t dims = 0;               // an array's dimensions; 0 for a scalar
  std::vector<std::string> literals;  // an enumeration's, in order (its values are 1, 2, …)
};
struct ExternalFunction {
  std::string name;               // as the equations call it: Ext.twice
  std::string language = "C";     // the external clause's: "C", "builtin", "FORTRAN 77"
  std::string c_name;             // the C function the external clause calls
  std::string result;             // the output its return value sets; "" when it returns void
  std::vector<std::string> call;  // the external clause's arguments, each an input or an output (passed by pointer)
  std::vector<ExternalArg> inputs, outputs;
  std::optional<std::string> why;  // why the ODE path doesn't take it
  // Its C, once found (generate(): its annotations and files, through omc)
  std::string include;          // its Include annotation, with each #include "…" pointing at the copy
  std::set<std::string> files;  // what it needs under domain/externals/: copied headers, included files, sources
};
// The model's external functions, by name, with the files they need, under domain/externals/: relative path → text.
struct Externals {
  std::map<std::string, ExternalFunction> functions;
  std::map<std::string, std::string> files;
  std::set<std::string> sources;  // the files among them compiled as C: a Library's sources
};

// ModelicaUtilities.h's functions, which a tool gives an external function's C (MLS 12.9.6): messages and warnings
// to stderr (a station's stdout is the run's), an error ends the run with its message (an exception, through the C
// frames: WebAssembly's exceptions unwind any frame), strings from malloc, kept for the run.
constexpr const char* kModelicaUtilities = R"cpp(
extern "C" {
void ModelicaMessage(const char* string) { std::fputs(string, stderr); }
void ModelicaVFormatMessage(const char* format, va_list args) { std::vfprintf(stderr, format, args); }
void ModelicaFormatMessage(const char* format, ...) {
  va_list args;
  va_start(args, format);
  ModelicaVFormatMessage(format, args);
  va_end(args);
}
void ModelicaWarning(const char* string) { std::fprintf(stderr, "warning: %s\n", string); }
void ModelicaVFormatWarning(const char* format, va_list args) {
  std::fputs("warning: ", stderr);
  std::vfprintf(stderr, format, args);
  std::fputs("\n", stderr);
}
void ModelicaFormatWarning(const char* format, ...) {
  va_list args;
  va_start(args, format);
  ModelicaVFormatWarning(format, args);
  va_end(args);
}
[[noreturn]] void ModelicaError(const char* string) { throw std::runtime_error(string); }
[[noreturn]] void ModelicaVFormatError(const char* format, va_list args) {
  char text[1024];
  std::vsnprintf(text, sizeof text, format, args);
  throw std::runtime_error(text);
}
[[noreturn]] void ModelicaFormatError(const char* format, ...) {
  va_list args;
  va_start(args, format);
  ModelicaVFormatError(format, args);
}
char* ModelicaAllocateStringWithErrorReturn(std::size_t len) { return static_cast<char*>(std::calloc(len + 1, 1)); }
char* ModelicaAllocateString(std::size_t len) {
  char* s = ModelicaAllocateStringWithErrorReturn(len);
  if (!s) ModelicaError("out of memory for a string");
  return s;
}
char* ModelicaDuplicateStringWithErrorReturn(const char* str) {
  char* s = ModelicaAllocateStringWithErrorReturn(std::strlen(str));
  if (s) std::strcpy(s, str);
  return s;
}
char* ModelicaDuplicateString(const char* str) { return std::strcpy(ModelicaAllocateString(std::strlen(str)), str); }
}
)cpp";

// The same functions' declarations, for C that includes ModelicaUtilities.h when its library has none of its own.
constexpr const char* kModelicaUtilitiesH =
    R"(/* ModelicaUtilities.h, as Articula gives it to an external function's C (articula#184): the functions a tool gives
   it (MLS 12.9.6), defined in the station's domain C++. */
#ifndef MODELICA_UTILITIES_H
#define MODELICA_UTILITIES_H

#include <stdarg.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif
void ModelicaMessage(const char* string);
void ModelicaFormatMessage(const char* format, ...);
void ModelicaVFormatMessage(const char* format, va_list args);
void ModelicaWarning(const char* string);
void ModelicaFormatWarning(const char* format, ...);
void ModelicaVFormatWarning(const char* format, va_list args);
_Noreturn void ModelicaError(const char* string);
_Noreturn void ModelicaFormatError(const char* format, ...);
_Noreturn void ModelicaVFormatError(const char* format, va_list args);
char* ModelicaAllocateString(size_t len);
char* ModelicaAllocateStringWithErrorReturn(size_t len);
char* ModelicaDuplicateString(const char* str);
char* ModelicaDuplicateStringWithErrorReturn(const char* str);
#ifdef __cplusplus
}
#endif

#endif
)";

// --- the MultiBody shapes (visual_shapes(): numbers, and crefs as names), on either path ---

// Whether a shape is the World's own, an arrow or a letter of its axes: a station draws none of them.
bool of_world(const nlohmann::json& sh) { return sh["ident"].get<std::string>().starts_with("world."); }

// A shape's 24 values in shape_entity()'s order: T (world → frame, row-major), r, r_shape, lengthDir, widthDir, length,
// width, height; a missing one is 0.
void for_each_shape_value(const nlohmann::json& sh, const std::function<void(const nlohmann::json&)>& fn) {
  for (const char* k : {"T", "r", "r_shape", "lengthDir", "widthDir"})
    for (std::size_t i = 0; i < (std::string_view(k) == "T" ? 9u : 3u); ++i)
      fn(i < sh[k].size() ? sh[k][i] : nlohmann::json(0.0));
  for (const char* k : {"length", "width", "height"}) fn(sh[k]);
}

std::string shape_color(const nlohmann::json& sh) {
  char color[8] = "#888888";
  if (sh["color"].size() == 3 && sh["color"][0].is_number() && sh["color"][1].is_number() && sh["color"][2].is_number())
    std::snprintf(color, sizeof color, "#%02x%02x%02x", std::clamp(sh["color"][0].get<int>(), 0, 255),
                  std::clamp(sh["color"][1].get<int>(), 0, 255), std::clamp(sh["color"][2].get<int>(), 0, 255));
  return color;
}

// 0 box, 1 sphere, 2 cylinder (cones, pipes, springs too), 3 a mesh (take_meshes gave it a `src`), 4 one as its file
// has it
int shape_kind(const nlohmann::json& sh) {
  const std::string type = sh["type"];
  return sh.contains("src") ? (sh.value("as_is", false) ? 4 : 3)
         : type == "sphere" ? 1
         : (type == "cylinder" || type == "pipecylinder" || type == "pipe" || type == "gearwheel" || type == "spring" ||
            type == "cone")
             ? 2
             : 0;
}

// The C++ both paths' stations draw a shape with: its look, and its entity from its 24 values.
constexpr const char* kShapeEntity = R"(
// Its MultiBody shapes (omc's _visual.xml), each drawn from 24 values: T (world → frame, row-major), r, r_shape,
// lengthDir, widthDir, length, width, height.
struct Look {
  const char* id;
  int kind;  // 0 box, 1 sphere, 2 cylinder (cones, pipes, springs too), 3 a mesh, 4 a mesh as its file has it
  const char* color;      // the name model.json has it under, as 0xRRGGBB; "" for a mesh that has its own
  const char* src = "";  // a mesh's file, from the station's folder
};

paperboat::Entity shape_entity(const std::string& id, const Look& look, const std::array<double, 24>& v) {
  using V = std::array<double, 3>;
  const auto dot = [](const V& a, const V& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  const auto unit = [](V a) {
    const double n = std::hypot(a[0], a[1], a[2]);
    return n > 1e-12 ? V{a[0] / n, a[1] / n, a[2] / n} : V{0, 0, 0};
  };
  const auto cross = [](const V& a, const V& b) { return V{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; };
  const double* T = v.data();
  const auto world = [&](const V& u) {  // Tᵀu: a frame vector in world
    return V{T[0] * u[0] + T[3] * u[1] + T[6] * u[2], T[1] * u[0] + T[4] * u[1] + T[7] * u[2], T[2] * u[0] + T[5] * u[1] + T[8] * u[2]};
  };
  const V r{v[9], v[10], v[11]}, rs{v[12], v[13], v[14]}, ld{v[15], v[16], v[17]}, wd{v[18], v[19], v[20]};
  const double L = v[21], W = v[22], H = v[23];
  const V ex = unit(ld);
  const double k = dot(wd, ex);
  V ey = unit(V{wd[0] - k * ex[0], wd[1] - k * ex[1], wd[2] - k * ex[2]});
  if (std::hypot(ey[0], ey[1], ey[2]) == 0) ey = unit(cross(ex, std::abs(ex[0]) < 0.9 ? V{1, 0, 0} : V{0, 1, 0}));
  const V X = world(ex), Y = world(ey), Z = world(cross(ex, ey)), p = world(rs);
  // the shape runs from its origin along the length: its centre is half a length on
  paperboat::Entity e;
  e.id = id + "/" + look.id;
  if (*look.color) {  // none for a mesh that has its own
    char color[8];
    std::snprintf(color, sizeof color, "#%06x", static_cast<unsigned>(of(look.color)) & 0xffffffU);
    e.color = color;
  }
  e.pos = {r[0] + p[0] + X[0] * L / 2, r[1] + p[1] + X[1] * L / 2, r[2] + p[2] + X[2] * L / 2};
  // a rotation with columns a, b, c (unit) as Euler angles, x then y then z (three.js's XYZ order)
  const auto euler = [](const V& a, const V& b, const V& c) {
    const double s13 = std::clamp(c[0], -1.0, 1.0);
    if (std::abs(s13) < 0.9999999) return V{std::atan2(-c[1], c[2]), std::asin(s13), std::atan2(-b[0], a[0])};
    return V{std::atan2(b[2], b[1]), std::asin(s13), 0.0};
  };
  const auto u = [&](const V& a) { return unit(a); };
  if (look.kind == 1) {
    e.shape = "sphere";
    e.size = {L / 2, L / 2, L / 2};
  } else if (look.kind == 2) {
    // the Station's cylinder runs along its y: length on y, the width the diameter
    e.shape = "cylinder";
    e.size = {W / 2, L, W / 2};
    const V nz = u(Z);
    e.rot = euler(u(Y), u(X), V{-nz[0], -nz[1], -nz[2]});
  } else if (look.kind >= 3) {
    // a mesh is where its file's own origin and axes put it, its numbers times the three, or as they are
    e.shape = "mesh";
    e.src = look.src;
    e.pos = {r[0] + p[0], r[1] + p[1], r[2] + p[2]};
    e.scale = look.kind == 4 ? V{1, 1, 1} : V{L, W, H};
    e.rot = euler(u(X), u(Y), u(Z));
  } else {
    e.size = {L, W, H};
    e.rot = euler(u(X), u(Y), u(Z));
  }
  return e;
}
)";

// The shapes' looks, as kShapes.
std::string looks_cpp(const std::vector<std::string>& rows) {
  std::string out = "const std::array<Look, " + std::to_string(rows.size()) + "> kShapes = {{\n";
  for (const auto& r : rows) out += "    " + r + ",\n";
  return out + "}};\n";
}

// --- the station's interface, and the ODE ---

struct Prop {
  std::string id, unit;
  double value = 0;
  std::string code;  // the value as the station's code reads it (Spec::kept())
};
struct Port {
  std::string id, unit, modelica;
  std::string pin = {};  // of a port that is a pin of the board: what the pin does (rig.hpp)
};

struct Spec {
  std::string model, name, id, cls, label, description;
  std::vector<Prop> props;
  std::vector<Port> inputs, outputs;
  // ODE only
  std::vector<std::string> param_fields, param_lines;  // Params, computed by params_of()
  std::vector<std::string> var_fields, eq_lines;       // Vars, computed by eval()
  std::vector<std::string> start_exprs, der_fields;    // per state
  std::vector<std::string> output_exprs;
  std::vector<std::pair<std::string, std::string>> states;  // per state: its name and unit (Model::states())
  bool feedthrough = false;                                 // an output reads an input (Model::feedthrough())
  std::string linear;                                       // a linear station's LinearModel, as C++ (Model::linear())
  bool torn = false;                                        // a torn set: eval() calls solve_torn() or solve_newton()
  bool pins = false;                                        // a rig's: its ports are named after a board's pins
  // The initial problem: start() solves these residuals (through eval()'s v and x) for these states by solve_newton()
  std::vector<std::string> init_residuals;
  std::vector<std::size_t> init_states;
  std::string init_what;
  bool init_reads_inputs = false;  // they depend on an input, so they are solved again with the inputs of a run's start
  // The hybrid part (F3, articula#183): the discrete state d is the discrete variables, then the held relations.
  struct Relation {
    std::string g, text;  // its function a − b (through eval()'s v), and the relation as the model has it
    bool above = false;   // true when g > 0: a > b, a >= b
    bool equal = false;   // true at g = 0: a >= b, a <= b
  };
  std::vector<std::string> discrete_fields, discrete_names, discrete_starts;  // eval()'s v.<field>, its name, its start
  // The inputs held as discrete variables, whose change is an event: (the slot in d, the index in u)
  std::vector<std::pair<std::size_t, std::size_t>> input_events;
  std::set<std::string> whole_inputs;  // eval()'s fields of the Boolean, Integer and enumeration inputs
  std::vector<Relation> relations;
  // The when-clauses (F3b): each branch's condition (C++, in d after the relations), whether it may run at the start
  // (it reads initial()), and settle()'s code running them
  std::vector<std::string> conditions, condition_texts;
  std::vector<bool> at_start;
  std::string when_code;
  bool reinit = false;
  // The closed chains of bodies (articula#799): the nonlinear torn sets that only say where the parts are. d has, after
  // the rest, the last place the station had them in: the time, the states, the chains' unknowns, and each chain's
  // determinant there and its largest one.
  std::vector<std::string> chains;                      // each as the run's log names it
  std::vector<std::string> chain_unknowns;              // their names, chain after chain
  std::vector<std::string> chain_starts, chain_states;  // C++: a place that closes them, and the states there
  std::vector<std::string> place_lines;                 // of eq_lines, those that say where the chains are
  bool events() const { return !discrete_fields.empty() || !relations.empty() || !conditions.empty(); }
  bool pin_ports() const {  // a port of the block is a pin of the board, which takes Simplicial 0.19.0
    const auto pin = [](const Port& p) { return !p.pin.empty(); };
    return std::ranges::any_of(inputs, pin) || std::ranges::any_of(outputs, pin);
  }
  bool hybrid() const { return events() || !chains.empty(); }
  // Relations inside a nonlinear torn set: the Newton evaluates them as they are, with no event (omc makes one)
  std::vector<std::string> unheld;
  std::string linear_feedthrough;  // a linear station: whether D has a nonzero entry, as C++
  // The MultiBody shapes (F5, articula#185): each one's look and its 24 values (shape_entity()'s order) as C++ through
  // eval()'s v, x and Params
  struct Shape {
    std::string ident, color;
    int kind = 0;
    std::vector<std::string> values;
    std::string src = {};  // a mesh's file in the station
  };
  std::vector<Shape> shapes;
  // The model's asserts, each whether it holds and its message, a std::string (C++ through eval()'s v, x and Params):
  // those of parameters alone, which params_of() checks, and those watched while the station runs. `says`: any, a
  // when-clause's too. Those left out: as the flat model has them, and why.
  struct Assert {
    std::string holds, message, text;
  };
  std::vector<Assert> fixed_asserts, asserts;
  bool says = false;
  std::vector<std::pair<std::string, std::string>> unchecked;
  std::vector<std::string> notices;
  std::vector<std::string> no_props;       // the parameters that are no prop, each with why
  std::size_t dead_props = 0;              // those of them the station reads nowhere
  std::optional<std::string> ode_blocker;  // why this can't be an ODE
  // The external functions (F4, articula#184), and those eval() or params_of() call, through their C wrappers
  Externals externals;
  std::set<std::string> calls;
  std::set<std::string> object_fields;  // the Params holding an external object (articula#231): std::shared_ptr<void>
  // Those among them that are a CombiTimeTable's, whose C keeps the interval its time events reached (articula#258)
  std::vector<std::string> time_tables;
  nlohmann::json icon = nlohmann::json::object();
  std::map<std::string, ConnectorDef> connectors;
  // The model's numbers, which model.json has by the names the code reads them by: a changed one compiles nothing.
  std::map<std::string, double> numbers;
  // `v` as the code reads it, of("<name>"). One that JSON can't hold stays in the code.
  std::string kept(const std::string& key, double v) {
    if (!std::isfinite(v)) return num(v);
    numbers[key] = v;
    return "of(" + cpp_string(key) + ")";
  }
};

// The fields of Vars (v.<field>) C++ of the generator's names.
std::set<std::string> fields_in(std::string_view code) {
  std::set<std::string> out;
  const auto word = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; };
  for (std::size_t at = code.find("v."); at != std::string_view::npos; at = code.find("v.", at + 2)) {
    if (at > 0 && (word(code[at - 1]) || code[at - 1] == '.')) continue;
    std::size_t end = at + 2;
    while (end < code.size() && word(code[end])) ++end;
    out.emplace(code.substr(at + 2, end - at - 2));
  }
  return out;
}

// Whether `code`, C++ as eval() has it, changes only at events: it reads no state, no time and no torn set, and only
// fields in `kept`, which do too.
bool changes_at_events(std::string_view code, const std::set<std::string>& kept) {
  const auto word = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; };
  for (std::size_t at = 0; at < code.size();) {
    if (!word(code[at])) {
      ++at;
      continue;
    }
    std::size_t end = at;
    while (end < code.size() && word(code[end])) ++end;
    const std::string_view name = code.substr(at, end - at);
    const bool member = at > 0 && code[at - 1] == '.';
    if (!member && (name == "t" || name.starts_with("torn_") || (name == "x" && code.substr(end, 1) == "[")))
      return false;
    at = end;
  }
  return std::ranges::all_of(fields_in(code), [&](const std::string& f) { return kept.contains(f); });
}

// Takes the equations that say where the closed chains are out of eq_lines, each with those it reads.
void split_places(Spec& s) {
  std::set<std::string> read;  // fields the chains read, and torn_<n> of a set that gives one
  const auto torn = [](const std::string& line) {
    const auto at = line.find(" = torn_");
    return at == std::string::npos ? std::string() : line.substr(at + 3, line.find_first_of("_", at + 8) - at - 3);
  };
  std::vector<bool> place(s.eq_lines.size());
  for (std::size_t i = s.eq_lines.size(); i-- > 0;) {
    const std::string& line = s.eq_lines[i];
    const bool set = line.starts_with("// the torn set");
    const std::string field = set ? "" : line.substr(2, line.find(" = ") - 2);
    if (set) {
      const auto id = line.find("torn_");
      place[i] =
          line.find("close_chain(") != std::string::npos || read.contains(line.substr(id, line.find('_', id + 5) - id));
    } else {
      place[i] = read.contains(field);
      if (place[i] && !torn(line).empty()) read.insert(torn(line));
    }
    if (place[i]) read.merge(fields_in(set ? line : line.substr(line.find(" = "))));
  }
  std::vector<std::string> rest;
  std::set<std::string> sets;  // the torn sets among the places: all their unknowns go with them
  for (std::size_t i = 0; i < s.eq_lines.size(); ++i) {
    std::string& line = s.eq_lines[i];
    if (place[i] && line.starts_with("// the torn set")) {
      const auto id = line.find("torn_");
      sets.insert(line.substr(id, line.find('_', id + 5) - id));
    }
    (place[i] || sets.contains(torn(line)) ? s.place_lines : rest).push_back(std::move(line));
  }
  s.eq_lines = std::move(rest);
}

// Whether `code` reads one of these fields of Vars (v.<field>).
bool reads_field(std::string_view code, const std::set<std::string>& fields) {
  for (std::size_t at = code.find("v."); at != std::string_view::npos; at = code.find("v.", at + 2)) {
    if (at > 0 &&
        (std::isalnum(static_cast<unsigned char>(code[at - 1])) || code[at - 1] == '_' || code[at - 1] == '.'))
      continue;
    std::size_t end = at + 2;
    while (end < code.size() && (std::isalnum(static_cast<unsigned char>(code[end])) || code[end] == '_')) ++end;
    if (fields.contains(std::string(code.substr(at + 2, end - at - 2)))) return true;
  }
  return false;
}

// The fields of Vars that depend on `from`, through the equations: the fields each line reads. With `held`, also
// those that depend on the discrete state d, which a run's start finds again with its inputs.
std::set<std::string> fields_from(const Spec& s, std::set<std::string> from, bool held) {
  const auto reads = [&](std::string_view code) {
    return reads_field(code, from) || (held && code.find("d[") != std::string_view::npos);
  };
  // A torn set is one entry ("// the torn set …", then its assembly and solve, all of torn_<n>…) followed by a line per
  // unknown, "v.<field> = torn_<n>_b[j];" (or _z): each unknown reads all that the set reads.
  const auto torn_id = [](std::string_view code) -> std::string {
    const auto at = code.find("torn_");
    if (at == std::string_view::npos) return {};
    std::size_t end = at + 5;
    while (end < code.size() && std::isdigit(static_cast<unsigned char>(code[end]))) ++end;
    return end > at + 5 ? std::string(code.substr(at, end - at)) : std::string();
  };
  for (const auto& line : s.eq_lines) {  // "v.<field> = <expr>;", in solving order
    if (line.starts_with("// the torn set")) {
      if (reads(line)) from.insert(torn_id(line));
      continue;
    }
    const auto eq = line.find(" = ");
    if (eq == std::string::npos) continue;
    const std::string_view rhs = std::string_view(line).substr(eq + 3);
    if (reads(rhs) || (!torn_id(rhs).empty() && from.contains(torn_id(rhs)))) from.insert(line.substr(2, eq - 2));
  }
  return from;
}

// The fields of Vars that depend on any input, through the equations.
std::set<std::string> input_fields(const Spec& s, bool held) {
  // the inputs' own fields come first in Vars (build())
  const std::size_t n = std::min(s.inputs.size(), s.var_fields.size());
  return fields_from(
      s, std::set<std::string>(s.var_fields.begin(), s.var_fields.begin() + static_cast<std::ptrdiff_t>(n)), held);
}

// The non-pin inputs of a rig that some output reads directly, through the equations (board pins stay sampled so a
// controller's loop through the rig is never an algebraic loop).
std::vector<std::size_t> direct_inputs(const Spec& s) {
  std::vector<std::size_t> out;
  const std::size_t n = std::min(s.inputs.size(), s.var_fields.size());
  for (std::size_t i = 0; i < n; ++i) {
    if (!s.inputs[i].pin.empty()) continue;
    const std::set<std::string> from = fields_from(s, {s.var_fields[i]}, false);
    if (std::ranges::any_of(s.output_exprs, [&](const std::string& e) { return reads_field(e, from); }))
      out.push_back(i);
  }
  return out;
}

// Whether an output reads an input, through the equations.
bool reads_inputs(const Spec& s) {
  const std::set<std::string> from = input_fields(s, false);
  return std::ranges::any_of(s.output_exprs, [&](const std::string& e) { return reads_field(e, from); });
}

bool top_level(const Var& v) { return v.name.find('.') == std::string::npos && v.name.find('$') == std::string::npos; }

// The model's sections in `flat`, the model as instantiateModel prints it: each section's header (`equation`,
// `initial equation`, `algorithm`, …) and its text, in order. The model is the last class at column 0, the functions
// it calls before it; its sections start at column 0 too.
std::vector<std::pair<std::string, std::string>> flat_sections(std::string_view flat) {
  std::vector<std::string_view> lines;
  for (std::size_t at = 0; at < flat.size();) {
    std::size_t end = flat.find('\n', at);
    if (end == std::string_view::npos) end = flat.size();
    if (flat.substr(at, 6) == "class ") lines.clear();
    lines.push_back(flat.substr(at, end - at));
    at = end + 1;
  }
  std::vector<std::pair<std::string, std::string>> out;
  for (const auto line : lines) {
    if (line.empty()) continue;
    if (line.front() != ' ' && line.front() != '\t') out.emplace_back(trim(line), std::string());
    else if (!out.empty()) out.back().second += std::string(line) + "\n";
  }
  return out;
}

// The private parameters, never props: `protected` in the flat model, of a class the model extends too.
std::set<std::string> private_parameters(std::string_view flat) {
  std::set<std::string> out;
  constexpr std::string_view mark = "\n  protected ";
  for (std::size_t at = 0; (at = flat.find(mark, at)) != std::string_view::npos;) {
    at += mark.size();
    std::string_view line = flat.substr(at, flat.find('\n', at) - at);
    if (line.starts_with("final ")) line.remove_prefix(6);
    if (!line.starts_with("parameter ")) continue;
    line.remove_prefix(10);
    line.remove_prefix(std::min(line.find(' '), line.size() - 1) + 1);  // its type
    out.emplace(line.substr(0, line.starts_with('\'') ? line.find('\'', 1) + 1 : line.find_first_of(" (;")));
  }
  return out;
}

// A name without its subscripts: `body.r_CM[1]` is the model's `body.r_CM`.
std::string without_subscripts(std::string_view name) {
  std::string out;
  int depth = 0;
  for (const char c : name) {
    depth += c == '[' ? 1 : 0;
    if (depth == 0) out += c;
    depth -= c == ']' ? 1 : 0;
  }
  return out;
}

// Whether `name` is a number of a matrix, as `tab.table[2,1]`: its own subscripts are two or more.
bool of_matrix(std::string_view name) {
  return name.ends_with(']') && name.find(',', name.rfind('[')) != std::string_view::npos;
}

// The parameters of parts that a flat model has `final`, as `resistor.useHeatPort`: omc has put their values in.
std::set<std::string> final_part_parameters(std::string_view flat) {
  std::set<std::string> out;
  constexpr std::string_view mark = "final parameter ";
  for (std::size_t at = 0; (at = flat.find(mark, at)) != std::string_view::npos;) {
    at += mark.size();
    std::string_view line = flat.substr(at, flat.find('\n', at) - at);
    line.remove_prefix(std::min(line.find(' '), line.size() - 1) + 1);  // its type
    const std::string name = without_subscripts(line.substr(0, line.find_first_of(" (;")));
    if (name.find('.') != std::string::npos) out.insert(name);
  }
  return out;
}

// The parameters that get their value from an initial equation (`fixed = false`), as a FixedRotation's R_rel_inv.
std::vector<std::string> solved_parameters(std::string_view flat) {
  std::vector<std::string> out;
  constexpr std::string_view mark = "fixed = false";
  for (std::size_t at = 0; (at = flat.find(mark, at)) != std::string_view::npos; at += mark.size()) {
    const std::size_t begin = flat.rfind('\n', at) + 1;
    const std::string_view line =
        flat.substr(begin, at - begin);  // up to the attribute: `parameter T r.R[1](unit = "1", `
    const std::size_t is = line.find("parameter ");
    if (is == std::string_view::npos || !(line.ends_with('(') || line.ends_with(", "))) continue;
    const std::string_view name = line.substr(std::min(line.find(' ', is + 10), line.size() - 1) + 1);
    out.emplace_back(name.substr(0, name.find_first_of("[( ")));
  }
  return out;
}

// Whether an equation has a parameter, or the record it is a part of, by itself on its left.
bool gives(std::string_view equation, const std::string& parameter) {
  const std::string left = trim(equation.substr(0, equation.find('=')));
  return parameter == left || parameter.starts_with(left + ".");
}

// Whether Modelica text names `name`, a part of it or an element of it.
bool names_it(std::string_view text, std::string_view name) {
  const auto word = [&](std::size_t i) {
    return i < text.size() && (std::isalnum(static_cast<unsigned char>(text[i])) || text[i] == '_');
  };
  for (std::size_t at = 0; (at = text.find(name, at)) != std::string_view::npos; at += name.size())
    if (!word(at + name.size()) && (at == 0 || (!word(at - 1) && text[at - 1] != '.'))) return true;
  return false;
}

// A section's statements, split at each `;` outside brackets: strings kept inside a call (assert's message), dropped
// at the top (a comment).
std::vector<std::string> flat_statements(const std::string& text) {
  std::vector<std::string> out;
  std::string now;
  int depth = 0;
  const auto keep = [&] {
    if (std::string st = trim(now); !st.empty()) out.push_back(std::move(st));
    now.clear();
  };
  for (std::size_t i = 0; i < text.size(); ++i) {
    const char c = text[i];
    if (c == '"') {
      std::size_t j = i + 1;
      while (j < text.size() && text[j] != '"') j += text[j] == '\\' ? 2U : 1U;
      if (depth > 0) now += text.substr(i, j + 1 - i);
      i = j;
      continue;
    }
    if (c == '(' || c == '[' || c == '{') ++depth;
    if (c == ')' || c == ']' || c == '}') --depth;
    if (c == ';' && depth == 0) {
      keep();
      continue;
    }
    now += c == '\n' ? ' ' : c;
  }
  keep();
  return out;
}

// `a, f(b, c), {d, e}` split at its commas (or `sep`) outside brackets and strings, each part trimmed.
std::vector<std::string> split_list(std::string_view text, char sep) {
  std::vector<std::string> out;
  int depth = 0;
  std::size_t from = 0;
  for (std::size_t i = 0; i <= text.size(); ++i) {
    const char c = i < text.size() ? text[i] : sep;
    if (c == '"') {
      for (++i; i < text.size() && text[i] != '"'; ++i)
        if (text[i] == '\\') ++i;
      continue;
    }
    if (c == '(' || c == '[' || c == '{') ++depth;
    else if (c == ')' || c == ']' || c == '}') --depth;
    else if (c == sep && depth == 0) {
      if (std::string part = trim(text.substr(from, i - from)); !part.empty() || i < text.size())
        out.push_back(std::move(part));
      from = i + 1;
    }
  }
  return out;
}

// Whether `st` is a call of `f`: `assert(…)`.
bool is_call(std::string_view st, std::string_view f) {
  return st.starts_with(f) && trim(st.substr(f.size())).starts_with("(");
}

// `size(a, k)` in an external clause, for an array input a of `f`: a and k, else nullopt.
std::optional<std::pair<const ExternalArg*, std::size_t>> size_arg(const ExternalFunction& f, std::string_view text) {
  std::string t = trim(text);
  if (!t.starts_with("size") || !t.ends_with(")")) return std::nullopt;
  t = trim(std::string_view(t).substr(4));
  if (!t.starts_with("(")) return std::nullopt;
  const auto parts = split_list(std::string_view(t).substr(1, t.size() - 2));
  if (parts.size() != 2) return std::nullopt;
  const std::string a = trim(parts[0]), k = trim(parts[1]);
  if (k.empty() || !std::all_of(k.begin(), k.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)); }))
    return std::nullopt;
  for (const auto& in : f.inputs)
    if (in.name == a && in.dims > 0) return std::pair{&in, static_cast<std::size_t>(std::stoul(k))};
  return std::nullopt;
}

// An external function's declaration, from its Modelica text as omc prints it (`impure function Ext.twice … external
// "C" y = ext_twice(x); end Ext.twice;`), or nullopt when it isn't external (an algorithm: the ODE path refuses its
// call). The external clause as omc prints it is complete: its default form already spelled out.
std::optional<ExternalFunction> parse_external(const std::string& name, std::string_view text) {
  ExternalFunction f;
  f.name = name;
  const std::size_t head = text.find('\n');
  if (head == std::string_view::npos) return std::nullopt;
  std::string body(text.substr(head + 1));
  if (const auto end = body.rfind("\nend "); end != std::string::npos) body.resize(end + 1);
  const auto word_at = [](std::string_view s, std::string_view w) {
    return s.starts_with(w) && (s.size() == w.size() || std::isspace(static_cast<unsigned char>(s[w.size()])));
  };
  const std::vector<std::string> statements = flat_statements(body);
  if (std::none_of(statements.begin(), statements.end(),
                   [&](const std::string& st) { return word_at(st, "external"); }))
    return std::nullopt;
  // the language, which flat_statements() drops with every string: the first `external "…"` outside a comment's
  for (std::size_t k = body.find("external"); k != std::string::npos; k = body.find("external", k + 1)) {
    if (k > 0 && !std::isspace(static_cast<unsigned char>(body[k - 1]))) continue;
    const std::string after = trim(std::string_view(body).substr(k + 8));
    if (const std::size_t close = after.find('"', 1); after.starts_with("\"") && close != std::string::npos) {
      f.language = after.substr(1, close - 1);
      break;
    }
  }
  std::string clause;
  for (std::string st : statements) {
    for (const std::string_view section : {"protected", "public"})
      if (word_at(st, section)) st = trim(std::string_view(st).substr(section.size()));
    const bool in = word_at(st, "input"), out = word_at(st, "output");
    if (word_at(st, "external")) {
      clause = trim(std::string_view(st).substr(8));
      continue;
    }
    if (!in && !out) continue;
    // `input Real x(unit = "m")`: the type, then the name; brackets on either make an array. omc prints an external
    // object's type as `ExternalObject <its class>`, an enumeration's as `enumeration(a, b)`.
    const std::string decl = trim(std::string_view(st).substr(in ? 5 : 6));
    std::string_view rest = decl;
    std::size_t k = 0;
    while (k < rest.size() && !std::isspace(static_cast<unsigned char>(rest[k])) && rest[k] != '[' && rest[k] != '(')
      ++k;
    std::string type(rest.substr(0, k));
    std::vector<std::string> literals;
    if (type == "enumeration" && k < rest.size() && rest[k] == '(') {
      const std::size_t close = rest.find(')', k);
      for (const auto& lit :
           split_list(rest.substr(k + 1, close == std::string_view::npos ? std::string_view::npos : close - k - 1)))
        literals.push_back(trim(lit.substr(0, lit.find_first_of(" \t"))));
      k = close == std::string_view::npos ? rest.size() : close + 1;
    }
    std::size_t dims = 0;
    const auto count_dims = [&](std::string_view at) {  // `[:, :]` → 2
      const std::size_t close = at.find(']');
      dims += 1 + static_cast<std::size_t>(std::count(
                      at.begin(), at.begin() + static_cast<std::ptrdiff_t>(std::min(close, at.size())), ','));
      return close == std::string_view::npos ? at.size() : close + 1;
    };
    if (k < rest.size() && rest[k] == '[') k += count_dims(rest.substr(k));
    std::string named = trim(rest.substr(std::min(k, rest.size())));
    if (type == "ExternalObject") {  // its class's name, then the variable's
      std::size_t c = 0;
      while (c < named.size() && !std::isspace(static_cast<unsigned char>(named[c]))) ++c;
      named = trim(std::string_view(named).substr(c));
    }
    k = 0;
    while (k < named.size() && (std::isalnum(static_cast<unsigned char>(named[k])) || named[k] == '_')) ++k;
    const std::string var = named.substr(0, k);
    if (const std::string after = trim(std::string_view(named).substr(k)); after.starts_with("[")) count_dims(after);
    (in ? f.inputs : f.outputs).push_back({.name = var, .type = type, .dims = dims, .literals = std::move(literals)});
    const std::string what = std::string(in ? "its input " : "its output ") + var;
    if (f.why) continue;
    const bool scalar = type == "Real" || type == "Integer" || type == "Boolean" || type == "enumeration";
    if (out && dims > 0) f.why = what + " is an array";
    else if (out && type == "String") f.why = what + " is a String";
    else if (dims > 0 && !scalar) f.why = what + " is an array of " + type;
    else if (!scalar && type != "String" && type != "ExternalObject") f.why = what + " is a " + type;
  }
  const auto refuse = [&](const std::string& why) {
    if (!f.why) f.why = why;
    return f;
  };
  if (f.language == "builtin") {  // Modelica.Math.sin: the builtin sin
    const auto open = clause.find('(');
    const auto eq = split_equation(clause);
    const std::string call = eq ? eq->second : clause;
    f.c_name = trim(std::string_view(call).substr(0, call.find('(')));
    if (open == std::string::npos || f.c_name.empty()) return refuse("its builtin external clause is `" + clause + "`");
    f.why.reset();  // the builtin takes it as it is
    return f;
  }
  if (f.language != "C")
    return refuse("it is external \"" + f.language + "\"; the ODE path compiles external \"C\" functions");
  if (const auto a = clause.find(" annotation("); a != std::string::npos)
    clause = trim(std::string_view(clause).substr(0, a));
  std::string call = clause;
  if (const auto eq = split_equation(clause)) f.result = eq->first, call = eq->second;
  const auto open = call.find('('), close = call.rfind(')');
  if (open == std::string::npos || close == std::string::npos || close < open)
    return refuse("its external clause is `" + clause + "`");
  f.c_name = trim(std::string_view(call).substr(0, open));
  int depth = 0;
  std::string arg;
  const std::string args = call.substr(open + 1, close - open - 1);
  for (std::size_t k = 0; k <= args.size(); ++k) {
    const char c = k < args.size() ? args[k] : ',';
    if (c == '(' || c == '[' || c == '{') ++depth;
    if (c == ')' || c == ']' || c == '}') --depth;
    if (c == ',' && depth == 0) {
      if (std::string a = trim(arg); !a.empty() || k < args.size()) f.call.push_back(std::move(a));
      arg.clear();
    } else {
      arg += c;
    }
  }
  if (f.why) return f;
  if (f.outputs.size() > 1 || (f.outputs.empty() && !f.name.ends_with(".destructor")))
    return refuse("it has " + std::to_string(f.outputs.size()) +
                  " outputs; the ODE path calls an external function with one");
  const auto named = [](const std::vector<ExternalArg>& v, const std::string& n) {
    return std::any_of(v.begin(), v.end(), [&](const ExternalArg& a) { return a.name == n; });
  };
  if (!f.result.empty() && !named(f.outputs, f.result))
    return refuse("its external clause sets `" + f.result + "`, not its output");
  for (const auto& a : f.call) {
    if (named(f.inputs, a) || named(f.outputs, a)) continue;
    if (const auto d = size_arg(f, a); d && d->second <= d->first->dims) continue;  // size(table, 1)
    return refuse("its external clause passes `" + a +
                  "`; the ODE path passes inputs, outputs and their sizes as they are");
  }
  for (const auto& o : f.outputs) {
    if (o.type == "ExternalObject" && (!f.name.ends_with(".constructor") || f.result != o.name))
      return refuse("its output " + o.name + " is an external object, which only a constructor returns");
    if (f.result.empty() && std::find(f.call.begin(), f.call.end(), o.name) == f.call.end())
      return refuse("its external clause never sets its output " + o.name);
  }
  return f;
}

// The C type Modelica's external interface gives an input `a` (MLS 12.9.1): a scalar's, an array's element pointer, a
// String's const char*, an external object's void*.
std::string c_type(const ExternalArg& a) {
  if (a.type == "ExternalObject") return "void*";
  if (a.type == "String") return "const char*";
  const std::string scalar = a.type == "Real" ? "double" : "int";  // Integer, Boolean and enumeration: int
  return a.dims > 0 ? "const " + scalar + "*" : scalar;
}

// What the wrapper of `f` returns: its output as a double (a scalar), void* (an external object), or void (none).
std::string wrapper_return(const ExternalFunction& f) {
  if (f.outputs.empty()) return "void";
  return f.outputs.front().type == "ExternalObject" ? "void*" : "double";
}

// The wrapper's parameters, type and name: the inputs in declaration order, each array followed by its sizes.
std::vector<std::pair<std::string, std::string>> wrapper_params(const ExternalFunction& f) {
  std::vector<std::pair<std::string, std::string>> out;
  for (const auto& a : f.inputs) {
    out.emplace_back(c_type(a), a.name);
    for (std::size_t k = 1; k <= a.dims; ++k) out.emplace_back("size_t", a.name + "_size_" + std::to_string(k));
  }
  return out;
}

// The wrapper the station's C++ calls for `f`: the inputs in declaration order, as C types (an array with its sizes),
// the output back as wrapper_return() says. In C, beside the function's Include, so a static function the Include
// defines is in reach.
std::string external_wrapper(const ExternalFunction& f, const std::string& wrapper) {
  std::string params, args;
  for (const auto& [type, name] : wrapper_params(f)) params += (params.empty() ? "" : ", ") + type + " " + name;
  const ExternalArg* out = f.outputs.empty() ? nullptr : &f.outputs.front();
  for (std::size_t k = 0; k < f.call.size(); ++k) {
    std::string arg = f.call[k];
    if (out && arg == out->name) arg = "&" + out->name;
    else if (const auto d = size_arg(f, arg)) arg = d->first->name + "_size_" + std::to_string(d->second);
    args += (k ? ", " : "") + arg;
  }
  std::string s =
      "/* " + f.name + " */\n" + wrapper_return(f) + " " + wrapper + "(" + (params.empty() ? "void" : params) + ") {\n";
  if (!out && !f.inputs.empty() &&
      f.inputs.front().type == "ExternalObject")  // a destructor: of nothing, nothing to do
    s += "  if (!" + f.inputs.front().name + ") return;\n";
  if (!out) return s + "  " + f.c_name + "(" + args + ");\n}\n";
  if (out->type == "ExternalObject") return s + "  return " + f.c_name + "(" + args + ");\n}\n";
  s += "  " + c_type(*out) + " " + out->name + " = 0;\n  ";
  if (!f.result.empty()) s += out->name + " = ";
  s += f.c_name + "(" + args + ");\n";
  if (out->type == "Boolean") return s + "  return " + out->name + " != 0 ? 1.0 : 0.0;\n}\n";
  return s + "  return (double)" + out->name + ";\n}\n";
}

// The C prototype Modelica's external interface gives `f`'s C function, for one with no Include to declare it: an
// array as its element pointer, size(a, k) as size_t.
std::string external_prototype(const ExternalFunction& f) {
  std::string params;
  for (std::size_t k = 0; k < f.call.size(); ++k) {
    std::string type;
    for (const auto& a : f.inputs)
      if (a.name == f.call[k]) type = c_type(a);
    for (const auto& a : f.outputs)
      if (a.name == f.call[k]) type = c_type(a) + "*";
    if (type.empty() && size_arg(f, f.call[k])) type = "size_t";
    params += (k ? ", " : "") + type;
  }
  const std::string ret = f.result.empty() ? "void" : c_type(f.outputs.front());
  return ret + " " + f.c_name + "(" + (params.empty() ? "void" : params) + ");\n";
}

// The model's initial equations in `flat` (omc's back-end dump has none): each statement of its `initial equation`
// sections but assert() and terminate() (checks, not equations). An initial algorithm throws: not on the ODE path.
std::vector<std::string> initial_equations(std::string_view flat) {
  std::vector<std::string> out;
  for (const auto& [head, text] : flat_sections(flat)) {
    if (head == "initial algorithm") throw GenerateError("it has an initial algorithm");
    if (head != "initial equation") continue;
    for (auto& st : flat_statements(text))
      if (!is_call(st, "assert") && !is_call(st, "terminate")) out.push_back(std::move(st));  // #203's review
  }
  return out;
}

// A when-clause of the model's equations (F3b): its branches, `when` then each `elsewhen`, each a condition and the
// statements it runs, as Modelica text. omc's back-end dump keeps only a clause's first branch, so they come from
// `flat`. What the ODE path doesn't take throws, with its reason.
struct WhenBranch {
  std::string condition;
  std::vector<std::string> body;
};
using WhenClause = std::vector<WhenBranch>;

// `cond then rest` at the `then` no `if` of cond pairs with.
std::pair<std::string, std::string> split_then(std::string_view st) {
  int depth = 0, ifs = 0;
  const auto word = [&](std::size_t i, std::string_view w) {
    const auto edge = [&](std::size_t k) {
      return k >= st.size() || !(std::isalnum(static_cast<unsigned char>(st[k])) || st[k] == '_');
    };
    return st.substr(i, w.size()) == w && (i == 0 || edge(i - 1)) && edge(i + w.size());
  };
  for (std::size_t i = 0; i < st.size(); ++i) {
    const char c = st[i];
    if (c == '(' || c == '[' || c == '{') ++depth;
    else if (c == ')' || c == ']' || c == '}') --depth;
    else if (depth == 0 && word(i, "if")) ++ifs;
    else if (depth == 0 && word(i, "then")) {
      if (ifs == 0) return {trim(st.substr(0, i)), trim(st.substr(i + 4))};
      --ifs;
    }
  }
  throw GenerateError("a when-clause without `then`: `" + std::string(st) + "`");
}

std::vector<WhenClause> when_clauses(std::string_view flat) {
  std::vector<WhenClause> out;
  const auto first = [](const std::string& st) {
    std::size_t k = 0;
    while (k < st.size() && (std::isalnum(static_cast<unsigned char>(st[k])) || st[k] == '_')) ++k;
    return st.substr(0, k);
  };
  for (const auto& [head, text] : flat_sections(flat)) {
    if (head == "algorithm" && text.find("when ") != std::string::npos)
      throw GenerateError("it has a when-statement in an algorithm, which the ODE path doesn't take");
    if (head != "equation") continue;
    WhenClause* open = nullptr;
    int nest = 0;  // inside an if- or for-equation
    for (const auto& st : flat_statements(text)) {
      const std::string w = first(st);
      if (!open) {
        if (w == "if" || w == "for") ++nest;
        else if (st == "end if" || st == "end for") --nest;
        if (w != "when") continue;
        if (nest > 0)
          throw GenerateError("it has a when-clause inside an if- or for-equation, which the ODE path doesn't take");
        auto [cond, rest] = split_then(std::string_view(st).substr(4));
        out.push_back({{std::move(cond), {}}});
        open = &out.back();
        if (!rest.empty()) open->back().body.push_back(std::move(rest));
      } else if (w == "elsewhen") {
        auto [cond, rest] = split_then(std::string_view(st).substr(8));
        open->push_back({std::move(cond), {}});
        if (!rest.empty()) open->back().body.push_back(std::move(rest));
      } else if (st == "end when") {
        open = nullptr;
      } else if (w == "if" || w == "for" || w == "when") {
        throw GenerateError("it has an " + w + " inside a when-clause, which the ODE path doesn't take yet");
      } else {
        open->back().body.push_back(st);
      }
    }
  }
  return out;
}

// An assert of the flat model but for a when-clause's, which when_clauses() has.
struct FlatAssert {
  std::string text;
  bool initial = false;  // an initial equation's
  bool nested = false;   // inside an if or a for
};

std::vector<FlatAssert> flat_asserts(std::string_view flat) {
  std::vector<FlatAssert> out;
  for (const auto& [head, text] : flat_sections(flat)) {
    const bool initial = head.starts_with("initial ");
    if (!initial && head != "equation" && head != "algorithm") continue;
    int nest = 0;
    bool when = false;
    for (const auto& st : flat_statements(text)) {
      if (st.starts_with("when ")) when = true;
      if (st == "end when") when = false;
      if (when) continue;
      if (st.starts_with("if ") || st.starts_with("for ")) ++nest;
      else if (st == "end if" || st == "end for") --nest;
      if (is_call(st, "assert")) out.push_back({st, initial, nest > 0});
      else if (const auto at = st.find(" assert("); nest > 0 && at != std::string::npos)  // `if c then assert(…)`
        out.push_back({st.substr(at + 1), initial, true});
    }
  }
  return out;
}

// An assert's condition, message and level, as Modelica text.
struct AssertParts {
  std::string condition, message, level;
};
AssertParts assert_parts(std::string_view st) {
  const std::size_t open = st.find('('), close = st.rfind(')');
  const auto parts = split_list(st.substr(open + 1, close - open - 1));
  return {parts.empty() ? "true" : parts[0], parts.size() > 1 ? parts[1] : "\"\"", parts.size() > 2 ? parts[2] : ""};
}

// Whether C++ of the generator's reads what a run has, the time, a state, an input, a computed variable or a discrete
// one: t, x, in, v, d.
bool reads_the_run(std::string_view code) {
  const auto word = [](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; };
  for (std::size_t i = 0; i < code.size();) {
    if (!word(code[i])) {
      ++i;
      continue;
    }
    std::size_t end = i;
    while (end < code.size() && word(code[end])) ++end;
    const std::string_view w = code.substr(i, end - i);
    if ((i == 0 || (code[i - 1] != '.' && code[i - 1] != ':')) &&
        (w == "t" || w == "x" || w == "in" || w == "v" || w == "d"))
      return true;
    i = end;
  }
  return false;
}

// The model's external functions as its DAE declares them, their C not looked for yet (generate() finds it).
Externals externals_of(const Dae& d) {
  Externals ex;
  for (const auto& [n, text] : d.functions)
    if (auto f = parse_external(n, text)) ex.functions.emplace(n, std::move(*f));
  return ex;
}

// The C wrapper the station calls an external "C" function through: <id>_external_<k>, k in name order.
std::map<std::string, std::string> wrappers(const Spec& s) {
  std::map<std::string, std::string> out;
  for (const auto& [n, f] : s.externals.functions)
    if (f.language == "C") out.emplace(n, s.id + "_external_" + std::to_string(out.size()));
  return out;
}

// A variable's value at the start, as omc's initial problem has it; none when it has none.
using Starts = std::function<std::optional<double>(const std::string&)>;

// A model's Spec from its DAE, in steps: its names, its variables by kind, the enumerations' literals, the props and
// ports; then the equations (assignments, torn sets, when-clauses), the outputs and shapes, the states, the initial
// problem and the parameters. `components`: the model's top-level components in declaration order; probes among them;
// `of_parts`: the parameters of its parts that the model sets (set_on_parts()); `fixed`: parameters omc evaluated, so
// no prop can change them (unfold()); `flat`: the model as instantiateModel prints it, for its private parameters,
// initial equations and when-clauses (none when empty); `externals`: the model's external functions with their C found
// (generate()); without, externals_of(d); `starts`: omc's values at the start.
class SpecBuilder {
 public:
  SpecBuilder(const Dae& dae, const std::string& model_name, const std::vector<std::string>& declared,
              const std::set<std::string>& probed, const std::set<std::string>& set_parts,
              const std::set<std::string>& evaluated, std::string_view flat_model, const Externals* found,
              const nlohmann::json& shape_list, const Starts& starts)
      : d(dae),
        model(model_name),
        components(declared),
        probes(probed),
        of_parts(set_parts),
        fixed(evaluated),
        flat(flat_model),
        externals(found),
        shapes(shape_list),
        omc_starts(starts),
        blocks(dae.blt) {}

  Spec run() {
    names();
    s.externals = externals ? *externals : externals_of(d);
    wrapper = wrappers(s);
    index_variables();
    enumerations();
    props();
    ports();
    discrete_state();
    try {
      const Calling calling(&calls);
      if (!s.ode_blocker && !d.unsupported.empty()) leave_out_unread();
      for (const auto& p : s.inputs) s.var_fields.push_back(cname(p.modelica));
      std::optional<Holding> holding(std::in_place, &hybrid);
      equations();
      if (!s.ode_blocker) when_code();
      holding.reset();
      for (std::size_t i = 0; i < s.discrete_starts.size(); ++i) {
        std::string& start = s.discrete_starts[i];
        const auto literal = number(start);
        start = literal ? s.kept("start " + s.discrete_names[i], *literal) : to_cpp(start, spell);
      }
      event_notices();
      const std::vector<std::string> initial = s.ode_blocker ? std::vector<std::string>() : initial_problem();
      if (!s.ode_blocker) {
        outputs();
        add_shapes();
        asserts();
        states(initial);
        if (!initial.empty()) initial_residuals(initial);
        if (!s.chains.empty()) chain_places();
        parameters();
        leave_out_dead_props();
      }
    } catch (const GenerateError& e) {
      if (!s.ode_blocker) s.ode_blocker = e.what();  // the first reason: what follows from it says less
    }
    if (s.ode_blocker) s.param_lines.clear(), s.eq_lines.clear();
    return std::move(s);
  }

 private:
  // Where the closed chains' last place is at first: where omc's initial problem has the model, or else where its start
  // values have it.
  void chain_places() {
    for (std::size_t i = 0; i < s.states.size(); ++i) {
      const auto had = started(s.states[i].first);
      s.chain_states.push_back(had ? s.kept("place " + s.states[i].first, *had) : s.start_exprs[i]);
    }
    split_places(s);
    s.says = true;
  }

  // The value omc's initial problem gives a variable; none for a model it wasn't run for.
  std::optional<double> started(const std::string& name) const { return omc_starts ? omc_starts(name) : std::nullopt; }

  // The station's names: its label, file, id and class.
  void names() {
    s.model = model;
    s.label = short_name(model);
    s.name = station_name(model);
    s.id = "model";  // the code's names, the same whatever the model is called
    s.cls = "Station";

    // omc's dynamic state selection: a set of candidates, of which a run takes other ones as it goes
    for (const auto* list : {&d.ordered, &d.known, &d.alias})
      if (std::ranges::any_of(*list, [](const Var& v) { return v.name.starts_with("$STATESET"); })) {
        s.ode_blocker =
            "its states change while it runs, and a station keeps the same ones. A closed chain of bodies does that, "
            "and so do a Spherical joint and a body that moves freely, unless their enforceStates is true and their "
            "useQuaternions is false";
        return;
      }

    if (flat.empty())  // a when-clause's branches are in the flat model only (omc's dump keeps the first)
      for (const auto& e : d.events) {
        s.ode_blocker = "it has " + e + ", whose branches need the flat model";
        break;
      }
  }

  // The DAE's variables by name (ordered: the unknowns; known: parameters and constants; alias), the unknowns by id,
  // and each state's index in x.
  void index_variables() {
    for (const auto& v : d.ordered) {
      ordered[v.name] = &v;
      by_id[v.id] = &v;
      if (v.variability == "continuousState") state_index.emplace(v.name, state_index.size());
    }
    for (const auto& v : d.known) known[v.name] = &v;
    for (const auto& v : d.alias) alias[v.name] = &v;
  }

  // An enumeration literal (Modelica.Blocks.Types.Smoothness.LinearSegments, articula#231) as its value, 1 for the
  // first: by its type's literals, known from a parameter of that type bound to one of them, else from the external
  // functions' enumeration inputs when the literal's name has one value in all of them.
  static std::vector<std::string> literals_of(std::string_view type) {
    std::vector<std::string> out;
    if (!type.starts_with("enumeration(") || !type.ends_with(")")) return out;
    for (const auto& lit : split_list(type.substr(12, type.size() - 13)))
      out.push_back(trim(lit.substr(0, lit.find_first_of(" \t"))));
    return out;
  }
  void enumerations() {
    for (const auto& v : d.known)
      if (auto lits = literals_of(v.type); !lits.empty()) {
        const std::string bound = trim(v.bind.empty() ? v.start : v.bind);
        if (const auto dot = bound.rfind('.'); dot != std::string::npos) enum_types[bound.substr(0, dot)] = lits;
        enum_lists.push_back(std::move(lits));
      }
    for (const auto& [n, f] : s.externals.functions)
      for (const auto& a : f.inputs)
        if (!a.literals.empty()) enum_lists.push_back(a.literals);
  }
  std::optional<std::size_t> enum_literal(const std::string& n) const {
    const auto dot = n.rfind('.');
    if (dot == std::string::npos) return std::nullopt;
    const std::string type = n.substr(0, dot), lit = n.substr(dot + 1);
    const auto at = [&](const std::vector<std::string>& lits) -> std::optional<std::size_t> {
      const auto it = std::find(lits.begin(), lits.end(), lit);
      if (it == lits.end()) return std::nullopt;
      return static_cast<std::size_t>(it - lits.begin()) + 1;
    };
    if (const auto it = enum_types.find(type); it != enum_types.end()) return at(it->second);
    std::optional<std::size_t> found;
    for (const auto& lits : enum_lists)
      if (const auto i = at(lits)) {
        if (found && *found != *i) return std::nullopt;  // the name means two values: unknown
        found = i;
      }
    return found;
  }

  // A Modelica name's C++ name, unique: fields of Vars and Params (v.x, p_.k), so only C++ keywords are off limits.
  const std::string& cname(const std::string& n) {
    auto it = idents.find(n);
    if (it != idents.end()) return it->second;
    std::string c = ident(n), base = c;
    if (taken.contains(c) || c == "defined") base = c += "_";  // `#undef defined` isn't allowed
    for (int k = 2; !taken.insert(c).second; ++k) c = base + std::to_string(k);
    return idents[n] = c;
  }

  // A number of the model's (Spec::kept) that the equations or a shape read at each evaluation: a field of Params.
  std::string stored(const std::string& name, double v) {
    const std::string field = cname(name);
    s.param_fields.push_back(field);
    s.param_lines.push_back("p_." + field + " = " + s.kept(name, v) + ";");
    return "p_." + field;
  }

  // Props: the top-level parameters with a value, and those of the model's parts that the model itself sets, as
  // `motor.R` (the fixed states' starts come with the states). A part's matrix is none, as a measured table has
  // thousands of numbers.
  void props() {
    const std::set<std::string> priv = private_parameters(flat), finals = final_part_parameters(flat);
    std::vector<const Var*> computed;
    std::vector<std::string> matrices;  // those of parts, with numbers of their own
    for (const auto& v : d.known) {
      const bool inside = !top_level(v);
      const std::string plain = inside ? without_subscripts(v.name) : v.name;
      if (inside && !of_parts.contains(plain)) continue;
      if (v.variability != "parameter" || v.direction == "input" || priv.contains(v.name)) continue;
      if (v.type != "Real" && v.type != "Integer" && v.type != "Boolean") continue;
      const auto value = number(v.bind.empty() ? v.start : v.bind);
      if (inside && of_matrix(v.name)) {  // said once, not for each number
        if (value && std::ranges::find(matrices, plain) == matrices.end()) matrices.push_back(plain);
        continue;
      }
      if (inside ? finals.contains(plain) : fixed.contains(v.name)) {
        s.no_props.push_back(
            "parameter " + v.name + " = " + (v.bind.empty() ? v.start : v.bind) +
            " is fixed in the station, not a prop: omc evaluates it, as it decides the model's structure "
            "(change it in the model and export again)");
        continue;
      }
      if (!value) {
        // a part's value that is computed, as `R = 2 * load`, follows what it reads: nothing to say of it
        if (!inside) computed.push_back(&v);
        continue;
      }
      s.props.push_back({v.name, v.unit, *value, s.kept("prop " + v.name, *value)});
      prop_vars.insert(v.name);
    }
    if (computed.size() == 1)
      s.no_props.push_back("parameter " + computed[0]->name + " = " + computed[0]->bind + " is computed, not a prop");
    if (computed.size() > 1) {
      std::string names;
      for (const Var* v : computed) names += (names.empty() ? "" : ", ") + v->name;
      s.no_props.push_back("parameters " + names + " are computed, not props");
    }
    if (matrices.size() == 1)
      s.no_props.push_back("parameter " + matrices[0] +
                           " is fixed in the station, not a prop: it is a matrix (change it in the model and export "
                           "again)");
    if (matrices.size() > 1) {
      std::string names;
      for (const auto& name : matrices) names += (names.empty() ? "" : ", ") + name;
      s.no_props.push_back("parameters " + names +
                           " are fixed in the station, not props: they are matrices (change them in the model and "
                           "export again)");
    }

    std::stable_sort(s.props.begin(), s.props.end(), [&](const Prop& a, const Prop& b) {
      auto rank = [&](const Prop& p) {  // a part's values are where the part is
        const auto dot = p.id.find('.');
        const std::string of = dot == std::string::npos ? p.id : without_subscripts(p.id.substr(0, dot));
        return std::find(components.begin(), components.end(), of) - components.begin();
      };
      return rank(a) < rank(b);
    });
    parameter_props = s.props.size();
  }

  // A parameter the station reads nowhere is no prop, as changing it would change nothing: omc has put its value into
  // the equations, or the model reads it nowhere.
  void leave_out_dead_props() {
    std::vector<std::string> names;
    for (std::size_t i = 0; i < parameter_props;) {
      const std::string id = s.props[i].id;
      if (needed.contains(id)) {
        ++i;
        continue;
      }
      const Var& v = *known.at(id);
      names.push_back(id);
      if (names.size() == 1) names.push_back(v.bind.empty() ? v.start : v.bind);  // one alone is said with its value
      s.props.erase(s.props.begin() + static_cast<std::ptrdiff_t>(i));
      --parameter_props;
      ++s.dead_props;
    }
    if (s.dead_props == 1)
      s.no_props.push_back("parameter " + names[0] + " = " + names[1] +
                           " is fixed in the station, not a prop: the station's equations don't read it (change it in "
                           "the model and export again)");
    if (s.dead_props > 1) {
      names.erase(names.begin() + 1);
      std::string all;
      for (const auto& n : names) all += (all.empty() ? "" : ", ") + n;
      s.no_props.push_back("parameters " + all +
                           " are fixed in the station, not props: the station's equations don't read them (change them "
                           "in the model and export again)");
    }
  }

  // The inputs and outputs (and probes), each in declaration order.
  void by_declaration(std::vector<Port>& ports) const {
    auto rank = [&](const Port& p) {
      return std::find(components.begin(), components.end(), p.modelica) - components.begin();
    };
    std::stable_sort(ports.begin(), ports.end(), [&](const Port& a, const Port& b) { return rank(a) < rank(b); });
  }
  void ports() {
    for (const auto& v : d.known)
      if (top_level(v) && v.direction == "input") s.inputs.push_back({v.name, v.unit, v.name});
    for (const auto& v : d.ordered)  // an input the backend kept as an unknown
      if (top_level(v) && v.direction == "input") s.inputs.push_back({v.name, v.unit, v.name});
    by_declaration(s.inputs);
    for (const auto& p : s.inputs) input_names.insert(p.id);

    for (const auto* list : {&d.ordered, &d.alias, &d.known})
      for (const auto& v : *list)
        if (top_level(v) && (v.direction == "output" || probes.contains(v.name)))
          s.outputs.push_back({v.name, v.unit, v.name});
    by_declaration(s.outputs);
  }

  // A variable as the C++ reads it: a state x[i], an unknown or input v.x, a parameter p_.x (noted as needed), an
  // alias's binding, an enumeration literal's value.
  std::string spell_of(std::string_view sv, bool der) {
    const std::string n(sv);
    if (der) {
      if (state_index.contains(n)) return "v.der_" + cname(n);
      if (ordered.contains("$DER." + n)) return spell("$DER." + n, false);
      throw GenerateError("der(" + n + ") of a non-state");
    }
    if (auto it = state_index.find(n); it != state_index.end()) return "x[" + std::to_string(it->second) + "]";
    if (unread.contains(n)) throw GenerateError("it reads " + n + ", which a station can't solve yet");
    if (ordered.contains(n)) return "v." + cname(n);
    if (input_names.contains(n)) return "v." + cname(n);
    if (known.contains(n)) {
      needed.insert(n);
      if (reads) reads->insert(n);
      return "p_." + cname(n);
    }
    if (auto it = alias.find(n); it != alias.end()) {
      if (++alias_depth > 32) throw GenerateError("alias loop at " + n);
      std::string out = "(" + to_cpp(it->second->bind, spell) + ")";
      --alias_depth;
      return out;
    }
    if (const auto index = enum_literal(n)) return num(static_cast<double>(*index));
    throw GenerateError("unknown variable " + n);
  }

  // An array argument (articula#231): a variable omc scalarised (table → table[1,1], table[1,2], …), a vector {a, b} or
  // a matrix [a, b; c, d], as a temporary array of its elements in row-major order, Modelica's external layout, then
  // its sizes. A String: a literal, or a parameter bound to one.
  std::string raw_arg(const ExternalFunction& f, const ExternalArg& in, const std::string& text) const {
    const auto refuse = [&](const std::string& why) -> std::string {
      throw GenerateError("it calls the external function " + f.name + ": its input " + in.name + " is `" + text +
                          "`, " + why);
    };
    if (in.type == "String") {
      if (text.starts_with("\"")) return text;  // a literal, as the Translator quotes it
      const auto it = known.find(text);
      if (it == known.end() || it->second->type != "String") return refuse("which isn't a constant String");
      const std::string bound = trim(it->second->bind.empty() ? it->second->start : it->second->bind);
      const auto toks = lex(bound);
      if (toks.size() != 2 || toks[0].kind != Tok::Str)
        return refuse("bound to `" + bound + "`, which isn't a constant String");
      return cpp_string(toks[0].s);
    }
    std::vector<std::vector<std::string>> rows;  // its elements as Modelica text, by row (a vector: one row)
    std::size_t dims = 1;
    if (text.starts_with("{") || text.starts_with("[")) {
      const std::string inner = text.substr(1, text.size() - 2);
      std::size_t from = 0;
      for (std::size_t i = 0; i <= inner.size(); ++i)  // a matrix's rows at its ;
        if (i == inner.size() || (inner[i] == ';' && text.starts_with("["))) {
          rows.push_back(split_list(std::string_view(inner).substr(from, i - from)));
          from = i + 1;
        }
      dims = text.starts_with("[") ? 2 : 1;
      if (rows.size() == 1 && rows[0].empty()) rows.clear();
    } else {
      // the scalarised elements: name[i] or name[i,j], wherever omc keeps them
      std::map<std::vector<std::size_t>, std::string> at;
      for (const auto* list : {&d.known, &d.ordered, &d.alias})
        for (const auto& v : *list) {
          if (!v.name.starts_with(text + "[") || !v.name.ends_with("]")) continue;
          std::vector<std::size_t> index;
          for (const auto& i :
               split_list(std::string_view(v.name).substr(text.size() + 1, v.name.size() - text.size() - 2))) {
            if (i.empty() ||
                !std::all_of(i.begin(), i.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)); })) {
              index.clear();
              break;
            }
            index.push_back(std::stoul(i));
          }
          if (!index.empty()) at[index] = v.name;
        }
      if (at.empty()) return refuse("which the ODE path can't find as an array");
      dims = at.begin()->first.size();
      std::size_t n = 0, m = 1;
      for (const auto& [index, name] : at) {
        if (index.size() != dims || dims > 2) return refuse("an array of " + std::to_string(dims) + " dimensions");
        n = std::max(n, index[0]);
        if (dims == 2) m = std::max(m, index[1]);
      }
      rows.assign(dims == 2 ? n : 1, {});
      for (std::size_t i = 1; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
          const auto it = at.find(dims == 2 ? std::vector<std::size_t>{i, j} : std::vector<std::size_t>{i});
          if (it == at.end())
            return refuse("an array with no element [" + std::to_string(i) +
                          (dims == 2 ? ", " + std::to_string(j) : "") + "]");
          rows[dims == 2 ? i - 1 : 0].push_back(it->second);
        }
    }
    if (dims != in.dims)
      return refuse("an array of " + std::to_string(dims) + " dimensions, for one of " + std::to_string(in.dims));
    std::size_t cols = rows.empty() ? 0 : rows.front().size();
    for (const auto& r : rows)
      if (r.size() != cols) return refuse("a matrix whose rows differ in length");
    if (rows.empty() || cols == 0) return refuse("an empty array");
    const bool real = in.type == "Real";
    std::string elements;
    for (const auto& r : rows)
      for (const auto& e : r) {
        const std::string v = to_cpp(e, spell);
        elements +=
            (elements.empty() ? "" : ", ") + (real                   ? v
                                              : in.type == "Boolean" ? "((" + v + ") != 0.0 ? 1 : 0)"
                                                                     : "static_cast<int>(std::lround(" + v + "))");
      }
    std::string out = std::string(real ? "std::vector<double>{" : "std::vector<int>{") + elements + "}.data()";
    if (dims == 2)
      out += ", std::size_t{" + std::to_string(rows.size()) + "}, std::size_t{" + std::to_string(cols) + "}";
    else out += ", std::size_t{" + std::to_string(rows.size() * cols) + "}";
    return out;
  }

  // A call to one of the model's external functions, through its C wrapper; nullopt: `id` is none of them.
  std::optional<std::string> external_call(std::string_view id, const std::vector<std::string>& a) {
    const auto it = s.externals.functions.find(std::string(id));
    if (it == s.externals.functions.end()) return std::nullopt;
    const ExternalFunction& f = it->second;
    if (f.why) throw GenerateError("it calls the external function " + f.name + ": " + *f.why);
    if (a.size() != f.inputs.size())
      throw GenerateError(f.name + "() with " + std::to_string(a.size()) + " arguments, for its " +
                          std::to_string(f.inputs.size()) + " inputs");
    // an MSL table read from a file (or usertab()): a station's module has no file access (articula#231)
    if (f.c_name.starts_with("ModelicaStandardTables_"))
      for (std::size_t k = 0; k < a.size(); ++k)
        if (f.inputs[k].name == "fileName" || f.inputs[k].name == "tableName") {
          std::string value;
          try {
            value = raw_arg(f, f.inputs[k], a[k]);
          } catch (const GenerateError&) {  // not a constant: computed from the file's name
          }
          if (value == cpp_string("NoName")) continue;
          std::string table = binding.ends_with(".tableID") ? binding.substr(0, binding.size() - 8) : binding;
          throw GenerateError(
              "the table " + (table.empty() ? std::string() : table + " ") +
              "is read from a file (tableOnFile = true), and a station's module has no file access: give "
              "the table in the model (table = [...], tableOnFile = false)");
        }
    s.calls.insert(f.name);
    std::string out = "::" + wrapper.at(f.name) + "(";
    for (std::size_t k = 0; k < a.size(); ++k) {
      const ExternalArg& in = f.inputs[k];
      out += k ? ", " : "";
      if (in.dims > 0 || in.type == "String") out += raw_arg(f, in, a[k]);
      else if (in.type == "Real") out += a[k];
      else if (in.type == "ExternalObject") out += "(" + a[k] + ").get()";
      else if (in.type == "Boolean") out += "((" + a[k] + ") != 0.0 ? 1 : 0)";
      else out += "static_cast<int>(std::lround(" + a[k] + "))";  // Integer, enumeration
    }
    out += ")";
    if (f.outputs.empty() || f.outputs.front().type != "ExternalObject") return out;
    // a constructor: the object held by the Params, its destructor called when the last of them goes
    std::string type = f.name.substr(0, f.name.size() - std::string_view(".constructor").size());
    const auto dtor = s.externals.functions.find(type + ".destructor");
    if (dtor == s.externals.functions.end()) throw GenerateError("the external object " + type + " has no destructor");
    if (dtor->second.why)
      throw GenerateError("it calls the external function " + dtor->second.name + ": " + *dtor->second.why);
    s.calls.insert(dtor->second.name);
    return "std::shared_ptr<void>(" + out + ", ::" + wrapper.at(dtor->second.name) + ")";
  }

  static std::vector<std::optional<double>> no_starts(std::size_t n) { return std::vector<std::optional<double>>(n); }

  // The unknowns of a torn set where omc's initial problem has them. A common subexpression of omc's isn't in its
  // result: its equation gives it from the others.
  std::vector<std::optional<double>> started(const std::vector<int>& block, const std::vector<const Var*>& z,
                                             const Affine::Unknown& unknown, const Affine::Alias& aliased) const {
    std::vector<std::optional<double>> had = no_starts(z.size());
    for (std::size_t j = 0; j < z.size(); ++j) had[j] = started(z[j]->name);
    const auto at = [&](const Sym& e) -> std::optional<double> {
      if (const auto j = unknown(e.s, e.kind == Sym::Der)) return had[*j];
      return e.kind == Sym::Der ? std::nullopt : started(e.s);
    };
    for (bool more = omc_starts != nullptr; more;) {
      more = false;
      for (const int e : block) {
        const auto sides = split_equation(d.equations.at(e));
        if (!sides) continue;
        const SymP a = SymParser(sides->first, aliased).run(), b = SymParser(sides->second, aliased).run();
        for (const auto& [name, value] : {std::pair(a, b), std::pair(b, a)}) {
          const auto j = name && name->kind == Sym::Name ? unknown(name->s, false) : std::nullopt;
          if (!j || had[*j]) continue;
          had[*j] = at_guess(value, at);
          more = more || had[*j];
        }
      }
    }
    return had;
  }

  // A closed chain as the run's log names it: by its joints, or by its unknowns when it has none.
  static std::string chain_name(const std::vector<const Var*>& unknowns) {
    std::vector<std::string> joints, others;
    for (const Var* v : unknowns) {
      const std::string& n = v->name;
      if (n.starts_with("$") || n.find('[') != std::string::npos) continue;
      if ((n.ends_with(".phi") && v->unit == "rad") || (n.ends_with(".s") && v->unit == "m"))
        joints.push_back(n.substr(0, n.rfind('.')));
      else if (!v->unit.empty() && v->unit != "1") others.push_back(n);
    }
    const auto listed = [](const std::vector<std::string>& of) {
      std::string out;
      for (std::size_t i = 0; i < of.size(); ++i) out += (i == 0 ? "" : i + 1 < of.size() ? ", " : " and ") + of[i];
      return out;
    };
    if (joints.size() == 1) return "the closed chain with the joint " + joints[0];
    if (!joints.empty()) return "the closed chain with the joints " + listed(joints);
    return "the closed chain that " + listed(others) + " close";
  }

  // A torn set of equations (a BLT block of more than one): linear in its unknowns, it is assembled as A·z = b at each
  // pass and solved with solve_torn(); else it can't be an ODE yet (F2). False when it set ode_blocker.
  bool torn_set(const std::vector<int>& block) {
    std::string set;
    for (const int e : block) set += (set.empty() ? "" : ", ") + std::to_string(e);
    std::vector<const Var*> z;
    for (const int e : block) {
      const Var* var = nullptr;
      for (const auto& [v, eq] : d.solved)
        if (eq == e && by_id.contains(v)) var = by_id[v];
      if (!var || !d.equations.contains(e)) {
        s.ode_blocker = "equation " + std::to_string(e) + " of the torn set " + set + " solves for nothing";
        return false;
      }
      z.push_back(var);
    }
    const Affine::Unknown unknown = [&](std::string_view n, bool der) -> std::optional<std::size_t> {
      for (std::size_t j = 0; j < z.size(); ++j) {
        if (z[j]->name == n && state_index.contains(z[j]->name) == der) return j;
        if (der && z[j]->name == "$DER." + std::string(n)) return j;  // a dummy derivative, as spell() reads der(n)
      }
      return std::nullopt;
    };
    const Affine::Alias aliased = [&](std::string_view n) -> std::optional<std::string> {
      const auto it = alias.find(std::string(n));
      if (it == alias.end()) return std::nullopt;
      return it->second->bind;
    };
    const std::size_t n = z.size();
    std::vector<std::string> a(n * n, "0.0"), b(n, "0.0");
    bool nonlinear = false;
    for (std::size_t i = 0; i < n; ++i) {
      const std::string& text = d.equations.at(block[i]);
      const auto sides = split_equation(text);
      if (!sides) {
        s.ode_blocker = "equation " + std::to_string(block[i]) + " isn't an equation of two sides";
        return false;
      }
      Lin r;
      if (nonlinear) continue;
      try {
        const Lin lhs = Affine(sides->first, unknown, aliased).run(),
                  rhs = Affine(sides->second, unknown, aliased).run();
        r = lhs;
        r.c = rhs.c.empty() ? lhs.c : lhs.c.empty() ? "-(" + rhs.c + ")" : "(" + lhs.c + ") - (" + rhs.c + ")";
        for (const auto& [j, t] : rhs.k) r.k[j] = r.k.contains(j) ? "(" + r.k[j] + ") - (" + t + ")" : "-(" + t + ")";
      } catch (const Nonlinear&) {
        nonlinear = true;  // Newton, below
        continue;
      }
      for (const auto& [j, t] : r.k) a[i * n + j] = to_cpp(t, spell);
      if (!r.c.empty()) b[i] = "-(" + to_cpp(r.c, spell) + ")";
    }
    const std::string id = "torn_" + std::to_string(block.front());
    const auto field_of = [&](std::size_t j) {
      return state_index.contains(z[j]->name) ? "der_" + cname(z[j]->name) : cname(z[j]->name);
    };
    if (nonlinear) {
      // Its relations read z, so they are evaluated as they are, never held, and noted (omc makes an event of each,
      // so the model isn't at parity with omc's run); pre() reads d, which holds through the solve.
      const Hybrid* outer = t_hybrid;
      const Hybrid direct{
          .relation =
              [&](const std::string& lhs, std::string_view op, const std::string& rhs, const std::string& text) {
                if (std::find(s.unheld.begin(), s.unheld.end(), text) == s.unheld.end()) s.unheld.push_back(text);
                return "(" + lhs + " " + std::string(op) + " " + rhs + ")";
              },
          .pre = [outer](std::string_view var) { return outer->pre(var); },
          .initial = ""};
      const Holding holding_direct(outer ? &direct : nullptr);
      // Damped Newton (solve_newton) from the unknowns' start values, with the Jacobian derived here
      const auto zspell = [&](std::string_view name, bool der) -> std::string {
        if (const auto j = unknown(name, der)) return "z[" + std::to_string(*j) + "]";
        return spell(name, der);
      };
      const auto is_z = [&](const Sym& e) { return unknown(e.s, e.kind == Sym::Der).has_value(); };
      // A closed chain of bodies: its unknowns only say where the parts are
      const auto length = [](const Var* v) { return v->unit == "rad" || v->unit == "m"; };
      bool chain = std::ranges::any_of(z, length) && std::ranges::all_of(z, [&](const Var* v) {
                     return !state_index.contains(v->name) && (length(v) || v->unit.empty() || v->unit == "1");
                   });
      const std::vector<std::optional<double>> had = chain ? started(block, z, unknown, aliased) : no_starts(n);
      const std::size_t unheld = s.unheld.size();
      // the first guess, as the station has it (`starts`, below)
      const auto guess_at = [&](const Sym& e) -> std::optional<double> {
        const auto j = unknown(e.s, e.kind == Sym::Der);
        if (!j) return std::nullopt;
        if (chain && had[*j]) return had[*j];
        return state_index.contains(z[*j]->name) || z[*j]->start.empty() ? 0.0 : number(z[*j]->start);
      };
      std::vector<bool> filled(n * n);
      std::string residuals, jacobian;
      for (std::size_t i = 0; i < n; ++i) {
        const auto sides = split_equation(d.equations.at(block[i]));
        const SymP res =
            sym(Sym::Sub, "", {SymParser(sides->first, aliased).run(), SymParser(sides->second, aliased).run()});
        residuals += "    out[" + std::to_string(i) + "] = " + to_cpp(print(res), zspell) + ";\n";
        for (std::size_t j = 0; j < n; ++j) {
          SymP dj;
          try {
            dj = diff(res, [&](const Sym& e) { return is_z(e) && unknown(e.s, e.kind == Sym::Der) == j; });
          } catch (const NoRule& e) {
            s.ode_blocker = "equations " + set +
                            " form a nonlinear torn set with a call the generator can't differentiate (" + e.fn + ")";
            return false;
          }
          filled[i * n + j] = at_guess(dj, guess_at) != 0.0;
          jacobian += "    jac[" + std::to_string(i * n + j) +
                      "] = " + (dj ? to_cpp(print(dj), zspell) : std::string("0.0")) + ";\n";
        }
      }
      if (s.unheld.size() != unheld) chain = false;  // it changes its equations as it goes
      if (!solvable(filled, n)) {
        std::string names;
        for (const Var* v : z)
          if (!v->name.starts_with("$") && v->name.find('[') == std::string::npos)
            names += (names.empty() ? "" : ", ") + v->name;
        s.ode_blocker =
            "its equations for " + names +
            " are solved together, and the station would stop at its start: at their start values these equations are "
            "singular. A closed chain of bodies has such equations";
        return false;
      }
      std::string starts;
      for (std::size_t j = 0; j < n; ++j) {
        std::string guess = "0.0";
        if (chain && had[j]) {
          guess = stored("guess " + z[j]->name, *had[j]);
        } else if (!state_index.contains(z[j]->name)) {
          if (const auto start = z[j]->start.empty() ? std::optional(0.0) : number(z[j]->start)) {
            guess = stored("start " + z[j]->name, *start);
          } else {
            try {
              guess = to_cpp(z[j]->start, spell);
            } catch (const GenerateError&) {}
          }
        }
        starts += (j ? ", " : "") + guess;
      }
      std::string line = "// the torn set of equations " + set + ", nonlinear in";
      for (const Var* v : z) line += " " + (state_index.contains(v->name) ? "der(" + v->name + ")" : v->name);
      line += "\n  const auto " + id + "_r = [&](const double* z, double* out) {\n" + residuals + "  };\n" +
              "  const auto " + id + "_j = [&]([[maybe_unused]] const double* z, const double*, double* jac) {\n" +
              jacobian + "  };\n";
      if (chain) {
        line += "  double* const " + id + "_z = guess + " + std::to_string(s.chain_unknowns.size()) +
                ";\n  if (!close_chain(" + std::to_string(s.chains.size()) + ", " + id + "_z, " + std::to_string(n) +
                ", " + id + "_r, " + id + "_j, t, fit)) return false;";
        s.chains.push_back(chain_name(z));
        s.chain_starts.push_back(starts);
        for (const Var* v : z) s.chain_unknowns.push_back(v->name);
      } else {
        line += "  double " + id + "_z[] = {" + starts + "};\n" + "  solve_newton(" + id + "_z, " + std::to_string(n) +
                ", " + id + "_r, " + id + "_j, " + cpp_string("the nonlinear torn set of equations " + set) + ", t);";
      }
      s.eq_lines.push_back(line);
      for (std::size_t j = 0; j < n; ++j) {
        s.var_fields.push_back(field_of(j));
        s.eq_lines.push_back("v." + field_of(j) + " = " + id + "_z[" + std::to_string(j) + "];");
      }
      s.torn = true;
      return true;
    }
    std::string line = "// the torn set of equations " + set + ", linear in";
    for (const Var* v : z) line += " " + (state_index.contains(v->name) ? "der(" + v->name + ")" : v->name);
    line += "\n  double " + id + "_a[] = {";
    for (std::size_t k = 0; k < a.size(); ++k) line += (k ? ", " : "") + a[k];
    line += "};\n  double " + id + "_b[] = {";
    for (std::size_t k = 0; k < b.size(); ++k) line += (k ? ", " : "") + b[k];
    line += "};\n  solve_torn(" + id + "_a, " + id + "_b, " + std::to_string(n) + ", " +
            cpp_string("the torn set of equations " + set) + ", t);";
    s.eq_lines.push_back(line);
    for (std::size_t j = 0; j < n; ++j) {
      const std::string field = state_index.contains(z[j]->name) ? "der_" + cname(z[j]->name) : cname(z[j]->name);
      s.var_fields.push_back(field);
      s.eq_lines.push_back("v." + field + " = " + id + "_b[" + std::to_string(j) + "];");
    }
    s.torn = true;
    return true;
  }

  // The discrete state (F3): the discrete variables, read by pre(); `hybrid` holds each relation the equations read.
  void discrete_state() {
    for (const auto& v : d.ordered)
      if (v.variability == "discrete" && !v.name.starts_with("$")) {  // not omc's $whenCondition: eval() has it
        discrete_slot.emplace(v.name, discrete_slot.size());
        s.discrete_fields.push_back(cname(v.name));
        s.discrete_names.push_back(v.name);
        s.discrete_starts.push_back(v.start.empty() ? "0.0" : v.start);  // translated with the params, below
      }
    // A Boolean, Integer or enumeration input is held too, where the model asks when it changes (a when-clause, pre(),
    // edge(), change()): a change of it is then an event of its own.
    const bool asks = asks_when_inputs_change();
    for (std::size_t j = 0; j < s.inputs.size(); ++j) {
      const std::string& name = s.inputs[j].modelica;
      const auto unknown = ordered.find(name), given = known.find(name);
      const Var* v = unknown != ordered.end() ? unknown->second : given != known.end() ? given->second : nullptr;
      if (!v || v->type == "Real") continue;
      s.whole_inputs.insert(cname(name));
      if (!asks || discrete_slot.contains(name)) continue;
      s.input_events.emplace_back(discrete_slot.size(), j);
      discrete_slot.emplace(name, discrete_slot.size());
      s.discrete_fields.push_back(cname(name));
      s.discrete_names.push_back(name);
      s.discrete_starts.push_back(v->start.empty() ? "0.0" : v->start);
    }
  }

  bool asks_when_inputs_change() const {
    if (!when_clauses(flat).empty()) return true;
    return std::ranges::any_of(s.inputs, [&](const Port& p) {
      return std::ranges::any_of(std::initializer_list<const char*>{"pre(", "edge(", "change("}, [&](const char* f) {
        return flat.find(f + p.modelica + ")") != std::string_view::npos;
      });
    });
  }

  // The variables an equation or an expression names: der(x) too, an alias by what it stands for, an array by its
  // elements.
  void named_in(const std::string& text, std::vector<std::string>& out) const {
    std::vector<Tok> toks;
    try {
      toks = lex(text);
    } catch (const GenerateError&) {
      return;  // the station can't have it: said where it is needed
    }
    for (const Tok& tok : toks) {
      if (tok.kind != Tok::Id) continue;
      if (ordered.contains("$DER." + tok.s)) out.push_back("$DER." + tok.s);
      if (ordered.contains(tok.s) || alias.contains(tok.s)) out.push_back(tok.s);
      else
        for (auto it = ordered.lower_bound(tok.s + "["); it != ordered.end() && it->first.starts_with(tok.s + "[");
             ++it)
          out.push_back(it->first);
    }
  }

  // Of a model with equations that a station can't hold, the ones nothing reads are left out: an ordinary World turns
  // the letters of its axes with equations of whole matrices, and only the picture has them. What is read is what the
  // station shows, its outputs and shapes, and what its states, its events and its start need. An equation that a
  // station can't hold stops the export where one of these reads it; an assert that reads it is left out and said.
  void leave_out_unread() {
    std::map<std::string, std::size_t> block_of;  // the block that solves a variable
    for (std::size_t b = 0; b < d.blt.size(); ++b)
      for (const auto& [v, e] : d.solved)
        if (by_id.contains(v) && std::ranges::find(d.blt[b], e) != d.blt[b].end()) block_of[by_id.at(v)->name] = b;
    std::set<std::string> seen;
    std::set<std::size_t> read;
    // Why the station can't have what is in `todo`; none when it can, and then all that they need is read.
    const auto why_unread = [&](std::vector<std::string> todo) -> std::optional<std::string> {
      std::set<std::string> now_seen = seen;
      std::set<std::size_t> now_read = read;
      while (!todo.empty()) {
        const std::string name = std::move(todo.back());
        todo.pop_back();
        if (!now_seen.insert(name).second) continue;
        if (const auto it = alias.find(name); it != alias.end()) named_in(it->second->bind, todo);
        const auto it = block_of.find(name);
        if (it == block_of.end() || !now_read.insert(it->second).second) continue;
        for (const int e : d.blt[it->second]) {
          if (const auto other = d.unsupported.find(e); other != d.unsupported.end())
            return why_not(other->second.first, other->second.second);
          if (!d.equations.contains(e)) continue;
          if (const auto sides = split_equation(d.equations.at(e)))
            named_in(sides->first, todo), named_in(sides->second, todo);
        }
      }
      seen = std::move(now_seen), read = std::move(now_read);
      return std::nullopt;
    };
    std::vector<std::string> todo, checks;
    for (const auto& [name, i] : state_index) todo.push_back(name);
    for (const auto& [name, i] : discrete_slot) todo.push_back(name);
    for (const auto& p : s.outputs) todo.push_back(p.modelica);
    for (const auto& sh : shapes)
      if (!of_world(sh))
        for_each_shape_value(sh, [&](const nlohmann::json& v) {
          if (v.is_string()) named_in(v.get<std::string>(), todo);
        });
    for (const auto& clause : when_clauses(flat))
      for (const auto& branch : clause) {
        named_in(branch.condition, todo);
        for (const auto& st : branch.body)
          if (is_call(st, "assert")) checks.push_back(st);
          else named_in(st, todo);
      }
    for (const auto& text : initial_problem()) named_in(text, todo);
    s.ode_blocker = why_unread(std::move(todo));
    if (s.ode_blocker) return;
    for (const auto& a : flat_asserts(flat))
      if (!a.nested && !a.initial) checks.push_back(a.text);
    for (const auto& text : checks) {
      std::vector<std::string> names;
      named_in(text, names);
      why_unread(std::move(names));  // where it can't be had, checked() says so
    }
    for (const auto& [name, b] : block_of)
      if (!read.contains(b)) unread.insert(name);
    blocks.clear();
    for (const std::size_t b : read) blocks.push_back(d.blt[b]);
  }

  // Why an equation that isn't one of numbers stops the export, with what to change in the model.
  static std::string why_not(const std::string& kind, const std::string& text) {
    if (kind == "arrayOfEquations")
      return "the equation `" + text +
             "` is of a whole array, which a station can't solve yet: write it out for each element in the model, or, "
             "where only the picture needs it, turn the part's animation off";
    return "it has " + (kind == "algorithm" ? std::string("an algorithm section") : "an equation of the kind " + kind) +
           (text.empty() ? "" : ", `" + text + "`") + ", which a station can't solve yet";
  }

  // The equations eval() runs, block by block of omc's BLT: an assignment, a torn set, or a when-clause's variable.
  void equations() {
    for (const auto& block : blocks) {
      if (s.ode_blocker) return;
      if (block.size() > 1) {
        if (!torn_set(block)) return;
        continue;
      }
      const int eq_id = block.front();
      int var_id = -1;
      for (const auto& [v, e] : d.solved)
        if (e == eq_id) var_id = v;
      const Var* var = by_id.contains(var_id) ? by_id[var_id] : nullptr;
      if (d.when_equations.contains(eq_id)) {  // a when-clause assigns it: held in d between events
        const auto slot = var ? discrete_slot.find(var->name) : discrete_slot.end();
        if (slot == discrete_slot.end()) {
          s.ode_blocker = "equation " + std::to_string(eq_id) + ", a when-clause's, assigns no discrete variable";
          return;
        }
        s.var_fields.push_back(cname(var->name));
        s.eq_lines.push_back("v." + cname(var->name) + " = d[" + std::to_string(slot->second) + "];");
        continue;
      }
      const auto text = d.equations.contains(eq_id) ? d.equations.at(eq_id) : std::string();
      const auto sides = split_equation(text);
      if (!var || !sides) {
        s.ode_blocker = "equation " + std::to_string(eq_id) + " isn't an assignment";
        return;
      }
      const bool state = state_index.contains(var->name);
      const std::string target = state ? "der(" + var->name + ")" : var->name;
      std::string rhs;
      if (sides->first == target) rhs = sides->second;
      else if (sides->second == target) rhs = sides->first;
      else {
        s.ode_blocker = "equation `" + text + "` is implicit in " + var->name;
        return;
      }
      const std::string field = state ? "der_" + cname(var->name) : cname(var->name);
      s.var_fields.push_back(field);
      s.eq_lines.push_back("v." + field + " = " + to_cpp(rhs, spell) + ";");
    }
  }

  // The when-clauses, from the flat model: a branch runs when its condition rises, the first of its clause.
  void when_code() {
    const Hybrid in_condition{.relation = hybrid.relation, .pre = hybrid.pre, .initial = "initial_"};
    const Hybrid in_body{.relation = nullptr, .pre = hybrid.pre, .initial = ""};  // run at events: as they are
    for (const auto& clause : when_clauses(flat)) {
      s.when_code += "    ";
      for (std::size_t j = 0; j < clause.size(); ++j) {
        const auto& b = clause[j];
        // a vector of conditions, when {a, b} (a CombiTimeTable's time events, articula#231): it runs when any rises
        std::vector<std::string> parts = {b.condition};
        if (b.condition.starts_with("{") && b.condition.ends_with("}"))
          parts = split_list(std::string_view(b.condition).substr(1, b.condition.size() - 2));
        std::string rose;
        for (const auto& part : parts) {
          rose += (rose.empty() ? "" : " || ") + ("rose(" + std::to_string(s.conditions.size()) + ")");
          {
            const Holding h(&in_condition);
            s.conditions.push_back(Translator(part, spell).condition());
          }
          s.condition_texts.push_back(part);
          s.at_start.push_back(part.find("initial()") != std::string::npos);
        }
        // The body's equations, sorted so each reads the new values of those it needs (a when-clause's equations hold
        // together: nextTimeEvent from nextTimeEventScaled); the reinits last, from the new values too.
        struct Assign {
          std::string st, rhs;
          std::size_t slot = 0;
          std::set<std::string> reads;
        };
        std::vector<Assign> assigns;
        std::vector<std::string> reinits, checks;
        const Holding h(&in_body);
        for (const auto& st : b.body) {
          if (is_call(st, "assert")) {
            checks.push_back(st);
            continue;
          }
          if (is_call(st, "terminate")) throw GenerateError("it calls terminate(), which the ODE path doesn't take");
          if (is_call(st, "reinit")) {
            reinits.push_back(st);
            continue;
          }
          const auto sides = split_equation(st);
          const auto slot = sides ? discrete_slot.find(sides->first) : discrete_slot.end();
          if (slot == discrete_slot.end())
            throw GenerateError("the when-clause's `" + st + "` assigns no discrete variable omc's back end keeps");
          Assign a{.st = st, .rhs = sides->second, .slot = slot->second, .reads = {}};
          const std::function<std::string(std::string_view, bool)> recording = [&](std::string_view n, bool der) {
            a.reads.insert(std::string(n));
            return spell(n, der);
          };
          to_cpp(a.rhs, recording);
          assigns.push_back(std::move(a));
        }
        std::map<std::string, std::size_t> now;  // a variable this branch has assigned → its slot in next
        const std::function<std::string(std::string_view, bool)> body_spell = [&](std::string_view n, bool der) {
          if (const auto it = now.find(std::string(n)); !der && it != now.end())
            return "next[" + std::to_string(it->second) + "]";
          return spell(n, der);
        };
        std::string body;
        for (std::vector<bool> done(assigns.size(), false); std::find(done.begin(), done.end(), false) != done.end();) {
          bool moved = false;
          for (std::size_t k = 0; k < assigns.size(); ++k) {
            if (done[k]) continue;
            const bool waits = std::any_of(assigns.begin(), assigns.end(), [&](const Assign& o) {
              const std::size_t i = static_cast<std::size_t>(&o - assigns.data());
              return i != k && !done[i] && assigns[k].reads.contains(s.discrete_names[o.slot]);
            });
            if (waits) continue;
            body += "      next[" + std::to_string(assigns[k].slot) + "] = static_cast<double>(" +
                    to_cpp(assigns[k].rhs, body_spell) + ");\n";
            now[s.discrete_names[assigns[k].slot]] = assigns[k].slot;
            done[k] = moved = true;
          }
          if (!moved)
            throw GenerateError(
                "the when-clause's equations read each other in a loop, which the ODE path doesn't take");
        }
        for (const auto& st : reinits) {
          const std::size_t open = st.find('('), close = st.rfind(')');
          const std::string args = st.substr(open + 1, close - open - 1);
          const auto parts_of = split_list(args);
          const auto it = parts_of.size() == 2 ? state_index.find(parts_of[0]) : state_index.end();
          if (it == state_index.end()) throw GenerateError("`" + st + "` reinitialises no state omc's back end keeps");
          body += "      xr[" + std::to_string(it->second) + "] = " + to_cpp(parts_of[1], body_spell) + ";\n";
          s.reinit = true;
        }
        for (const auto& st : checks)
          if (const auto a = checked(st, body_spell)) {
            body += "      if (!" + a->holds + ") end_run(t, " + a->message + ");\n";
            s.says = true;
          }
        s.when_code += std::string(j ? " else " : "") + "if (" + rose + ") {  // " +
                       std::string(j ? "elsewhen " : "when ") + b.condition + "\n" + body + "    }";
      }
      s.when_code += "\n";
    }
  }

  // What an assert checks and says, as C++; none for one that a station can't keep, which is left out and said. Its
  // relations are read as they are: that it stops holding is an event of its own.
  std::optional<Spec::Assert> checked(const std::string& text,
                                      const std::function<std::string(std::string_view, bool)>& spelt) {
    const auto [condition, message, level] = assert_parts(text);
    if (!level.empty() && !level.ends_with("AssertionLevel.error")) {
      s.unchecked.emplace_back(text, "a station shows no warnings");
      return std::nullopt;
    }
    const std::set<std::string> needed_before = needed, calls_before = s.calls;
    try {
      const Hybrid as_is{.relation = nullptr, .pre = hybrid.pre, .initial = ""};
      const Holding h(&as_is);
      Spec::Assert a{
          .holds = Translator(condition, spelt).condition(), .message = message_of(message, spelt), .text = {}};
      a.text = condition;
      // the parameters it brings in are ones that a station can have: a String isn't
      for (std::set<std::string> seen = needed_before; seen != needed;)
        for (const std::set<std::string> now = needed; const auto& n : now) {
          if (!seen.insert(n).second || prop_vars.contains(n)) continue;
          const Var& v = *known.at(n);
          if (v.type == "String" || v.type == "ExternalObject") throw GenerateError("it reads " + n + ", a " + v.type);
          if (const std::string& bound = v.bind.empty() ? v.start : v.bind; !bound.empty()) to_cpp(bound, spell);
        }
      return a;
    } catch (const GenerateError& e) {
      needed = needed_before, s.calls = calls_before;
      s.unchecked.emplace_back(text, e.what());
      return std::nullopt;
    }
  }

  // An assert's message, a std::string in C++: its Strings, a constant one by its value, and each String(x) as x's
  // value; what else it joins stands as the model has it.
  std::string message_of(const std::string& text, const std::function<std::string(std::string_view, bool)>& spelt) {
    std::string out, literal;
    const auto join = [&](const std::string& code) { out += (out.empty() ? "" : " + ") + code; };
    const auto flush = [&] {
      if (!literal.empty() || out.empty()) join("std::string(" + cpp_string(literal) + ")");
      literal.clear();
    };
    const auto constant = [](const std::string& t) -> std::optional<std::string> {
      if (!t.starts_with("\"")) return std::nullopt;
      const auto toks = lex(t);
      return toks.size() == 2 && toks[0].kind == Tok::Str ? std::optional(toks[0].s) : std::nullopt;
    };
    for (const auto& part : split_list(text, '+')) {
      const auto it = known.find(part);
      if (const auto c = constant(it == known.end()          ? part
                                  : it->second->bind.empty() ? it->second->start
                                                             : it->second->bind)) {
        literal += *c;
        continue;
      }
      if (is_call(part, "String")) try {
          const auto open = part.find('(');
          const std::string value = to_cpp(split_list(part.substr(open + 1, part.rfind(')') - open - 1)).at(0), spelt);
          flush();
          join("text_of(" + value + ")");
          continue;
        } catch (const std::exception&) {}
      literal += part;
    }
    flush();
    return out;
  }

  // The model's asserts: one of parameters alone is checked once, as the station is made; the others end its run where
  // they stop holding.
  void asserts() {
    for (const auto& a : flat_asserts(flat)) {
      if (a.nested) {
        s.unchecked.emplace_back(a.text, "it is inside an if or a for");
        continue;
      }
      auto c = checked(a.text, spell);
      if (!c) continue;
      const bool fixed_one = !reads_the_run(c->holds);
      if (a.initial && !fixed_one) {
        s.unchecked.emplace_back(a.text, "it is about the start only");
        continue;
      }
      (fixed_one ? s.fixed_asserts : s.asserts).push_back(std::move(*c));
      s.says = true;
    }
  }

  // What the events came to, for the notices: relations held, discrete variables, when-branches; relations not held.
  void event_notices() {
    if (s.events())
      s.notices.push_back("events: " + std::to_string(s.relations.size()) + " relations held, " +
                          std::to_string(s.discrete_fields.size()) + " discrete variables, " +
                          std::to_string(s.conditions.size()) + " when-branches");
    for (const auto& text : s.unheld)
      s.notices.push_back("events: " + text +
                          " is inside a nonlinear torn set, so the ODE station evaluates it as it is, with no event");
  }

  // Whether anything but the initial equations reads a parameter, or a part of it: an equation, another value, a shape.
  bool read_anywhere(const std::string& name) const {
    for (const auto& [e, text] : d.equations)
      if (names_it(text, name)) return true;
    for (const auto* list : {&d.ordered, &d.known, &d.alias})
      for (const Var& v : *list)
        if (!names_it(v.name, name) && (names_it(v.bind, name) || names_it(v.start, name))) return true;
    return names_it(shapes.dump(), name);
  }

  // The initial equations, and a variable other than a state with fixed = true, held at its start too (a mass's
  // position, when omc picked a spring's stretch for the state), as omc's initial problem holds it.
  std::vector<std::string> initial_problem() const {
    std::vector<std::string> initial = initial_equations(flat);
    // A FixedRotation has its turn the other way round too, in a parameter that an initial equation gives its value:
    // neither is needed where nothing else reads it.
    const std::vector<std::string> solved = solved_parameters(flat);
    std::erase_if(initial, [&](const std::string& eq) {
      return std::ranges::any_of(solved, [&](const std::string& p) { return gives(eq, p); }) &&
             !read_anywhere(trim(eq.substr(0, eq.find('='))));
    });
    if (!flat.empty())
      for (const auto& v : d.ordered)
        if (v.fixed && !state_index.contains(v.name) && v.type == "Real" && v.direction != "input" &&
            (v.variability == "continuous" || v.variability == "continuousDummyState"))
          initial.push_back(v.name + " = " + (v.start.empty() ? "0.0" : v.start));
    return initial;
  }

  // The outputs as the C++ reads them, and whether an output reads an input directly (feedthrough).
  void outputs() {
    for (const auto& o : s.outputs) s.output_exprs.push_back(spell(o.modelica, false));
    s.feedthrough = reads_inputs(s);
  }

  // The MultiBody shapes, each value as the equations spell its variable: before the parameters, which they may read.
  void add_shapes() {
    for (const auto& sh : shapes) {
      if (of_world(sh)) continue;
      Spec::Shape shape{.ident = sh["ident"].get<std::string>(), .color = {}, .kind = shape_kind(sh), .values = {}};
      shape.color = "color " + shape.ident;
      if (sh.contains("src")) {
        shape.src = sh["src"].get<std::string>();
        if (sh.value("coloured", false)) shape.color = "";
      }
      if (!shape.color.empty())
        s.numbers[shape.color] = static_cast<double>(std::stoul(shape_color(sh).substr(1), nullptr, 16));
      for_each_shape_value(sh, [&](const nlohmann::json& v) {
        std::string value = "0.0";
        const std::string name = "shape " + shape.ident + " " + std::to_string(shape.values.size());
        if (v.is_number()) value = stored(name, v.get<double>());
        else try {
            value = spell(v.get<std::string>(), false);
          } catch (const GenerateError&) {
            s.notices.push_back("the ODE has no " + v.get<std::string>() + "; its shape uses 0");
          }
        shape.values.push_back(std::move(value));
      });
      s.shapes.push_back(std::move(shape));
    }
  }

  // The states, their derivatives and their starts: a fixed start is a prop.
  void states(const std::vector<std::string>& initial) {
    for (const auto& v : d.ordered) {
      if (!state_index.contains(v.name)) continue;
      s.states.emplace_back(v.name, v.unit);
      s.der_fields.push_back("der_" + cname(v.name));
      const auto value = number(v.start);
      if (v.fixed && value) {
        const std::string id = cname(v.name) + "_start";
        s.props.push_back({id, v.unit, *value, s.kept("prop " + id, *value)});
        s.start_exprs.push_back("get_or(in, " + cpp_string(id) + ")");
      } else {
        const auto start = v.start.empty() ? std::optional(0.0) : number(v.start);
        s.start_exprs.push_back(start ? s.kept("start " + v.name, *start) : to_cpp(v.start, spell));
        if (!v.fixed && initial.empty())
          s.notices.push_back("state " + v.name + " starts at its start value " + (v.start.empty() ? "0" : v.start) +
                              " (it has no initial equations)");
      }
    }
  }

  // The initial equations, for the states not fixed: as many as those states, each a residual through eval().
  void initial_residuals(const std::vector<std::string>& initial) {
    std::string names;
    for (const auto& v : d.ordered)
      if (state_index.contains(v.name) && !v.fixed) {
        s.init_states.push_back(state_index.at(v.name));
        names += (names.empty() ? "" : ", ") + v.name;
      }
    const auto count = [](std::size_t n, const std::string& what) {
      return std::to_string(n) + " " + what + (n == 1 ? "" : "s");
    };
    for (const auto& solved : solved_parameters(flat))
      if (read_anywhere(solved) ||
          std::ranges::any_of(initial, [&](const auto& eq) { return gives(eq, solved) || names_it(eq, solved); }))
        throw GenerateError("an initial equation gives the parameter " + solved +
                            " its value, which a station can't work out yet (each FixedRotation has such a parameter)");
    if (initial.size() != s.init_states.size())
      throw GenerateError(count(initial.size(), "initial equation") + " for " + count(s.init_states.size(), "state") +
                          " not fixed" + (names.empty() ? "" : " (" + names + ")") +
                          (initial.size() < s.init_states.size()
                               ? ": each of them needs one, or a start value with fixed = true"
                               : ""));
    for (const auto& eq : initial) {
      const auto sides = split_equation(eq);
      if (!sides) throw GenerateError("the initial equation `" + eq + "` isn't an equation of two sides");
      s.init_residuals.push_back("(" + to_cpp(sides->first, spell) + ") - (" + to_cpp(sides->second, spell) + ")");
    }
    s.init_what = "the initial problem for " + names;
    const bool held =
        !s.inputs.empty() && (!s.discrete_fields.empty() || !s.relations.empty() || !s.conditions.empty());
    const std::set<std::string> from = input_fields(s, held);
    s.init_reads_inputs = std::ranges::any_of(s.init_residuals, [&](const std::string& r) {
      return reads_field(r, from) || (held && r.find("d[") != std::string::npos);
    });
    s.notices.push_back(
        "the initial equations solve for " + names +
        (s.init_reads_inputs
             ? " (Newton from the start values, with the inputs as a run starts; at 0 in a flow with Step "
               "blocks, and maybe still in the sample at t = 0)"
             : " (Newton from the start values, the inputs at 0)"));
  }

  // Parameters in dependency order: each after what its binding reads.
  void parameters() {
    std::set<std::string> done, visiting;
    std::function<void(const std::string&)> emit = [&](const std::string& n) {
      if (done.contains(n)) return;
      if (!visiting.insert(n).second) throw GenerateError("parameter binding loop at " + n);
      const Var& v = *known.at(n);
      std::string value;
      if (prop_vars.contains(n)) {
        value = "get_or(in, " + cpp_string(n) + ")";
      } else {
        const std::string expr = v.bind.empty() ? v.start : v.bind;
        if (expr.empty()) s.notices.push_back(n + " has no value; using 0");
        std::set<std::string> mine, *outer = reads;
        reads = &mine;
        const std::string outer_binding = std::exchange(binding, n);
        std::optional<double> literal;
        if (v.type != "String" && v.type != "ExternalObject") {
          literal = expr.empty() ? std::optional(0.0) : number(expr);
          if (const auto index = enum_literal(trim(expr)); !literal && index) literal = static_cast<double>(*index);
        }
        value = literal ? s.kept(n, *literal) : expr.empty() ? "0.0" : to_cpp(expr, spell);
        binding = outer_binding;
        reads = outer;
        if (v.type == "ExternalObject") {  // an MSL table's ID: its constructor's object (articula#231)
          if (!value.starts_with("std::shared_ptr<void>("))
            throw GenerateError("the external object " + n + " is bound to `" + expr + "`, not to its constructor");
          s.object_fields.insert(cname(n));
          if (expr.starts_with("Modelica.Blocks.Types.ExternalCombiTimeTable.constructor("))
            s.time_tables.push_back(cname(n));
        }
        for (const auto& m : mine) emit(m);
      }
      visiting.erase(n);
      done.insert(n);
      s.param_fields.push_back(cname(n));
      s.param_lines.push_back("p_." + cname(n) + " = " + value + ";");
    };
    for (const std::set<std::string> first = needed; const auto& n : first) emit(n);
    for (bool more = true; more;) {  // bindings may have pulled in more
      more = false;
      for (const std::set<std::string> now = needed; const auto& n : now)
        if (!done.contains(n)) emit(n), more = true;
    }
  }

  const Dae& d;
  const std::string& model;
  const std::vector<std::string>& components;
  const std::set<std::string>& probes;
  const std::set<std::string>& of_parts;
  const std::set<std::string>& fixed;
  std::string_view flat;
  const Externals* externals;
  const nlohmann::json& shapes;
  const Starts& omc_starts;
  std::vector<std::vector<int>> blocks;  // omc's BLT, less what nothing reads (leave_out_unread())
  std::set<std::string> unread;          // the variables those solve for

  Spec s;
  std::map<std::string, std::string> wrapper;  // an external "C" function → its wrapper (wrappers())

  std::map<std::string, const Var*> ordered, known, alias;
  std::map<int, const Var*> by_id;
  std::map<std::string, std::size_t> state_index;
  std::map<std::string, std::vector<std::string>> enum_types;  // its type's name → its literals
  std::vector<std::vector<std::string>> enum_lists;
  std::map<std::string, std::string> idents;
  std::set<std::string> taken = kCppWords;
  std::set<std::string> prop_vars;
  std::size_t parameter_props = 0;  // the first of s.props, before the states' starts
  std::set<std::string> input_names;

  std::set<std::string> needed;            // known variables the C++ reads
  std::set<std::string>* reads = nullptr;  // and those one binding reads, while emitting it
  int alias_depth = 0;
  const std::function<std::string(std::string_view, bool)> spell = [this](std::string_view n, bool der) {
    return spell_of(n, der);
  };
  // The parameter whose binding is being translated, for a refusal's words.
  std::string binding;
  const Calls calls{

      .builtin = [this](std::string_view id) -> std::string {
        const auto it = s.externals.functions.find(std::string(id));
        return it != s.externals.functions.end() && it->second.language == "builtin" ? it->second.c_name
                                                                                     : std::string();
      },
      .raw = [this](std::string_view id) -> std::vector<bool> {
        const auto it = s.externals.functions.find(std::string(id));
        if (it == s.externals.functions.end() || it->second.why || it->second.language != "C") return {};
        std::vector<bool> raw;
        for (const auto& a : it->second.inputs) raw.push_back(a.dims > 0 || a.type == "String");
        return std::find(raw.begin(), raw.end(), true) == raw.end() ? std::vector<bool>() : raw;
      },
      .call = [this](std::string_view id, const std::vector<std::string>& a) { return external_call(id, a); }};

  std::map<std::string, std::size_t> discrete_slot;
  std::map<std::string, std::size_t> relation_index;
  const Hybrid hybrid{
      .relation =
          [this](const std::string& a, std::string_view op, const std::string& b, const std::string& text) {
            Spec::Relation r{
                .g = "(" + a + ") - (" + b + ")", .text = text, .above = op.front() == '>', .equal = op.size() == 2};
            const auto [it, added] = relation_index.emplace(r.g + " " + std::string(op), s.relations.size());
            if (added) s.relations.push_back(std::move(r));
            return "(d[" + std::to_string(s.discrete_fields.size() + it->second) + "] != 0.0)";
          },
      .pre = [this](std::string_view n) -> std::string {
        if (const auto it = discrete_slot.find(std::string(n)); it != discrete_slot.end())
          return "d[" + std::to_string(it->second) + "]";
        return spell(n, false);  // a continuous variable: its value, as between events
      },
      .initial = {}};
};

Spec build(const Dae& d, const std::string& model, const std::vector<std::string>& components,
           const std::set<std::string>& probes, const std::set<std::string>& of_parts = {},
           const std::set<std::string>& fixed = {}, std::string_view flat = {}, const Externals* externals = nullptr,
           const nlohmann::json& shapes = nlohmann::json::array(), const Starts& starts = {}) {
  return SpecBuilder(d, model, components, probes, of_parts, fixed, flat, externals, shapes, starts).run();
}

// --- files ---

void write(GenerateResult& r, const fs::path& rel, const std::string& text, bool once = false) {
  if (r.dry) {
    r.files[rel.generic_string()] = text;
    return;
  }
  const fs::path p = r.out / rel;
  if (once && fs::exists(p)) return;
  fs::create_directories(p.parent_path());
  write_file(p, text);
  r.written.push_back(rel);
}

std::string header(std::string_view path) {
  return "// Generated by `articula generate` (path: " + std::string(path) +
         ").\n// Regenerate rather than edit: the next generate rewrites this file.\n";
}

std::string props_cpp(const Spec& s) {
  std::string out;
  for (const auto& p : s.props) {
    out += out.empty() ? "                 " : ",\n                 ";
    out += "{.id = " + cpp_string(p.id) + ", .default_value = " + p.code +
           (p.unit.empty() ? "" : ", .unit = " + cpp_string(p.unit)) + "}";
  }
  return out + "},\n";
}

std::string ports_cpp(const std::vector<Port>& ports) {
  std::string out;
  for (std::size_t i = 0; i < ports.size(); ++i) {
    const Port& p = ports[i];
    const std::string port = "{" + cpp_string(p.id) + ", \"signal\", " + cpp_string(p.unit) + "}";
    out += std::string(i ? ", " : "") +
           (p.pin.empty() ? port : "pin_port(paperboat::PortDef" + port + ", " + cpp_string(p.pin) + ")");
  }
  return out;
}

// A board's ports say their pins, so that a flow is wired straight to them and a pin block goes to them.
constexpr const char* kPinPort = R"cpp(
// A port that is a pin of the board says what the pin does (Simplicial 0.19.0); an SDK before it has no such field.
template <class Port>
Port pin_port(Port port, const char* pin) {
  if constexpr (requires { port.pin = pin; }) port.pin = pin;
  return port;
}
)cpp";

// start_view() of a model with shapes, after register_model: the numbers move the view without a new export.
constexpr const char* kStartView = R"(
// The view the Station page opens with: the camera on the box of the shapes at the start, the floor under its reach.
// None for a model that fails at its start values (an assert, a start that isn't found, a chain that can't be put
// together): the station opens, and says why as its object is made, so the value can be changed.
nlohmann::json start_view(const paperboat::Registry& registry, const std::string& name) try {
  Values props;
  for (const auto& prop : registry.find_object(name + "/" + name)->def.props) props[prop.id] = prop.default_value;
  std::array<double, 3> lo{1e9, 1e9, 1e9}, hi{-1e9, -1e9, -1e9};
  for (const auto& v : Station(props).shape_rows()) {  // T (world to frame), r, r_shape, lengthDir, …, length, width, height
    const auto world = [&v](std::size_t at) {  // Tᵀu, u the three values from `at`
      std::array<double, 3> out;
      for (std::size_t i = 0; i < 3; ++i) out[i] = v[i] * v[at] + v[3 + i] * v[at + 1] + v[6 + i] * v[at + 2];
      return out;
    };
    const auto offset = world(12), along = world(15);
    const double length = std::hypot(v[15], v[16], v[17]), pad = std::max(v[22], v[23]) / 2;
    for (const double end : {0.0, length > 0 ? v[21] / length : 0.0})
      for (std::size_t i = 0; i < 3; ++i) {
        const double p = v[9 + i] + offset[i] + along[i] * end;
        lo[i] = std::min(lo[i], p - pad);
        hi[i] = std::max(hi[i], p + pad);
      }
  }
  if (lo[0] > hi[0]) return nullptr;
  const std::array<double, 3> c{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2};
  // ponytail: the reach is the start's box diagonal, from its centre; a model that travels further leaves it
  const double reach = std::max(0.5, std::hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
  return {{"mode", "3d"},
          {"floor", c[1] - reach},
          {"camera", {{"target", c}, {"eye", {c[0] + 0.96 * reach, c[1] + 0.8 * reach, c[2] + 1.6 * reach}}}}};
} catch (const std::exception&) {
  return nullptr;
}
)";

// A field has the name of the model's variable also where a header has a macro of that name (`NULL`, `unix`, `M_E`):
// the station's code, below this, means the field.
std::string field_names(const Spec& s) {
  std::string out = "\n// The model's variables, where a header has a macro of the same name.\n";
  for (const auto* list : {&s.param_fields, &s.var_fields})
    for (const auto& field : *list) out += "#undef " + field + "\n";
  return out;
}

std::string register_cpp(const Spec& s) {
  const std::string conns =
      s.connectors.empty() ? ""
                           : "  for (const auto& [connector, definition] : about.connectors)\n"
                             "    registry.add_connector(about.name, connector, nlohmann::json::parse(definition));\n";
  const std::string view_line =
      (!s.icon.is_null() && !s.icon.empty())
          ? ",\n                                    .view = {.icon = nlohmann::json::parse(about.icon)}"
          : "";
  return std::string(s.pin_ports() ? kPinPort : "") + "void register_" + s.id +
         "(paperboat::Registry& registry, const About& about) {\n  model_numbers = about.numbers;\n" + conns +
         "  registry.add(paperboat::define_object<" + s.cls +
         ">(\n"
         "      about.name,\n"
         "      {.type = about.name,\n"
         "       .label = about.label,\n"
         "       .role = \"body\",\n"
         "       .props = {\n" +
         props_cpp(s) +
         "       .links = {},\n"
         "       .block = paperboat::BlockDef{.type = about.name,\n"
         "                                    .label = about.label,\n"
         "                                    .kind = paperboat::Kind::Source,\n"
         "                                    .inputs = {" +
         ports_cpp(s.inputs) +
         "},\n"
         "                                    .outputs = {" +
         ports_cpp(s.outputs) +
         "},\n"
         "                                    .params = {},\n"
         "                                    .feedthrough = false" +
         view_line +
         "},\n"
         "       .description = about.description}));\n}\n";
}

// The model's numbers in the station's code, and of(), which reads one.
constexpr const char* kNumbers = R"cpp(
// The model's numbers, as model.json has them (register_model() keeps them): a changed one there compiles nothing.
std::map<std::string, double, std::less<>> model_numbers;
[[maybe_unused]] double of(const char* name) {
  const auto it = model_numbers.find(name);
  if (it == model_numbers.end()) throw std::runtime_error(std::string("model.json has no ") + name);
  return it->second;
}
)cpp";

std::string fields(const std::vector<std::string>& names, const std::set<std::string>& objects = {}) {
  std::string out;
  for (const auto& n : names)
    out += objects.contains(n) ? "  std::shared_ptr<void> " + n + ";  // an external object\n"
                               : "  double " + n + " = 0.0;\n";
  return out;
}

// A linear station (Transfer's export): the generated states are the DAE's x[k], its ports the
// block's u and y, so A, B, C and D map onto them by index and by name, as Model::linear() gives them.
void linearize(Spec& s, const LinearSpec& l) {
  const auto at = [](const std::vector<std::string>& names, const std::string& name, const char* what) {
    const auto it = std::find(names.begin(), names.end(), name);
    if (it == names.end()) throw GenerateError(std::string("the linear station has no ") + what + " " + name);
    return static_cast<std::size_t>(it - names.begin());
  };
  std::vector<std::size_t> xs, us, ys;
  for (auto& [name, unit] : s.states) {
    std::size_t k = 0;
    if (name.size() < 4 || name.rfind("x[", 0) != 0 || name.back() != ']' ||
        std::from_chars(name.data() + 2, name.data() + name.size() - 1, k).ptr != name.data() + name.size() - 1 ||
        k == 0 || k > l.states.size())
      throw GenerateError("the linear station's state " + name + " is not one of x[1.." +
                          std::to_string(l.states.size()) + "]");
    xs.push_back(k - 1);
    name = l.states[k - 1];
    unit.clear();
  }
  for (const auto& p : s.inputs) us.push_back(at(l.inputs, p.id, "input"));
  for (const auto& p : s.outputs) ys.push_back(at(l.outputs, p.id, "output"));
  // A, B, C and D are props (A[i,j] … of the class transfer_export writes): an entry reads its field of Params, so
  // linear() follows a changed prop as f and g do; one omc didn't keep as a parameter is its exported number.
  std::map<std::string, std::string>
      field_of;  // prop → p_.<field>, from params_of()'s `p_.<field> = get_or(in, "<prop>");`
  for (const auto& line : s.param_lines) {
    const auto eq = line.find(" = get_or(in, \"");
    if (line.rfind("p_.", 0) != 0 || eq == std::string::npos || !line.ends_with("\");")) continue;
    field_of[line.substr(eq + 15, line.size() - eq - 15 - 3)] = line.substr(0, eq);
  }
  const auto entry = [&](const std::vector<std::vector<double>>& m, char name, std::size_t r, std::size_t c) {
    if (r >= m.size() || c >= m[r].size())
      throw GenerateError(std::string("the linear station's ") + name + " is too small");
    const auto it =
        field_of.find(std::string(1, name) + "[" + std::to_string(r + 1) + "," + std::to_string(c + 1) + "]");
    return it != field_of.end()
               ? it->second
               : s.kept(std::string("linear ") + name + " " + std::to_string(r + 1) + " " + std::to_string(c + 1),
                        m[r][c]);
  };
  const auto flat = [&](const std::vector<std::vector<double>>& m, const std::vector<std::size_t>& rows,
                        const std::vector<std::size_t>& cols, char name) {
    std::string out;
    for (const std::size_t r : rows)
      for (const std::size_t c : cols) out += (out.empty() ? "" : ", ") + entry(m, name, r, c);
    return "{" + out + "}";
  };
  // feedthrough: D has a nonzero entry (a strictly proper plant has none, so a loop through it is no algebraic loop)
  std::string d_nonzero;
  for (const std::size_t r : ys)
    for (const std::size_t c : us) {
      const std::string e = entry(l.D, 'D', r, c);
      if (e.rfind("p_.", 0) == 0) d_nonzero += (d_nonzero.empty() ? "" : " || ") + e + " != 0.0";
      else if (l.D[r][c] != 0.0) d_nonzero = "true";
      if (d_nonzero == "true") break;
    }
  s.linear_feedthrough = d_nonzero.empty() ? "false" : d_nonzero.find("true") != std::string::npos ? "true" : d_nonzero;
  std::string ins, outs;
  for (const auto& p : s.inputs) ins += (ins.empty() ? "" : ", ") + cpp_string(p.id);
  for (const auto& p : s.outputs) outs += (outs.empty() ? "" : ", ") + cpp_string(p.id);
  s.linear = ".inputs = {" + ins + "}, .outputs = {" + outs + "}, .states = " + std::to_string(xs.size()) +
             ",\n                                         .A = " + flat(l.A, xs, xs, 'A') +
             ", .B = " + flat(l.B, xs, us, 'B') + ", .C = " + flat(l.C, ys, xs, 'C') +
             ", .D = " + flat(l.D, ys, us, 'D');
}

// The doubles of a CombiTimeTable's event state (kMslTablesSuffix, articula#258).
constexpr int kTableState = 6;

// What a station with asserts ends its run with: the model's words, and when.
constexpr const char* kEndRun = R"cpp(
[[maybe_unused]] std::string text_of(double value) {
  char text[32];
  std::snprintf(text, sizeof text, "%.6g", value);
  return text;
}
[[maybe_unused, noreturn]] void end_run(double t, const std::string& why) {
  throw std::runtime_error(why + " (at " + text_of(std::round(t * 1e9) / 1e9) + " s)");
}
)cpp";

// The closed chains' part of the station (articula#799): where they are, then the equations that need to know it.
std::string chains_cpp(const Spec& s, const std::string& inputs, const std::string& others) {
  const auto listed = [](const std::vector<std::string>& of) {
    std::string out;
    for (const auto& one : of) out += (out.empty() ? "" : ", ") + one;
    return out;
  };
  std::vector<std::string> names, own;
  for (const auto& n : s.chains) names.push_back(cpp_string(n));
  for (const auto& p : s.props) own.push_back("{" + cpp_string(p.id) + ", " + p.code + "}");
  std::string places;
  for (const auto& l : s.place_lines) places += "  " + l + "\n";
  const std::size_t nd = s.discrete_fields.size(), last = nd + s.relations.size() + s.conditions.size();
  const bool reads_relations = places.find("d[") != std::string::npos;
  // The relations that the chains' equations read, known before the first chain at the start: a crank moved in time
  std::string before, held;
  if (reads_relations) {
    std::set<std::string> known;
    for (std::size_t i = 0; i < s.inputs.size(); ++i) known.insert(s.var_fields[i]);
    for (const auto& l : s.place_lines) {
      if (l.find("close_chain(") != std::string::npos) break;
      before += "    " + l + "\n";
      if (l.starts_with("v.")) known.insert(l.substr(2, l.find(" = ") - 2));
    }
    for (std::size_t k = 0; k < s.relations.size(); ++k)
      if (const auto& r = s.relations[k]; std::ranges::includes(known, fields_in(r.g)))
        held += "    if (const double g = " + r.g + "; g != 0.0) next[" + std::to_string(nd + k) +
                "] = " + (r.above ? "g > 0.0" : "g < 0.0") + " ? 1.0 : 0.0;\n    else next[" + std::to_string(nd + k) +
                "] = " + (r.equal ? "1.0" : "0.0") + ";  // " + r.text + "\n";
  }
  const std::string at_t =
      "[[maybe_unused]] double t, [[maybe_unused]] Span x, [[maybe_unused]] Span u,\n"
      "            [[maybe_unused]] const Params& p_, [[maybe_unused]] const State& d";
  return "// The closed chains of bodies (articula#799): how many, the states, the inputs, the chains' unknowns, and "
         "where\n"
         "// d has their last place: its time, the states, the inputs, the unknowns and each chain's determinant "
         "there, "
         "then\n"
         "// its largest one.\n"
         "namespace chain_ {\n\n"
         "constexpr std::size_t kChains = " +
         std::to_string(s.chains.size()) + ", kStates = " + std::to_string(s.states.size()) +
         ", kInputs = " + std::to_string(s.inputs.size()) + ", kPlaces = " + std::to_string(s.chain_unknowns.size()) +
         ", kLast = " + std::to_string(last) +
         ";\n// The chains' equations read a relation too, which may have changed since their last place.\n"
         "constexpr bool kMoved = " +
         (reads_relations ? "true" : "false") + ";\nconstexpr const char* kChainNames[] = {" + listed(names) + "};\n" +
         std::string(kFollow) +
         "\n// Closes the chains at t and x from the guess z, in place; false when one has no place near it.\n"
         "bool places(Vars& v, " +
         at_t + ", double* guess, Fit& fit) {\n" + inputs + places +
         "  return true;\n}\n\n// The equations that need the chains' places, once v has them.\n"
         "void others([[maybe_unused]] Vars& v, " +
         at_t + ") {\n" + others + "}\n" + std::string(kChained) +
         "\n// d with the chains' first last place: the model's start, where they are known to close, and from there "
         "with "
         "the\n// props moved from the model's own to those given.\n"
         "State first_place(const Values& props, State d) {\n"
         "  const auto moved = [&](double part) {\n    const Values own = {" +
         listed(own) +
         "};\n    Values out = own;\n    for (const auto& one : own)\n"
         "      out[one.first] = get_or(own, one.first) + part * (get_or(props, one.first) - get_or(own, one.first));\n"
         "    return out;\n  };\n"
         "  [[maybe_unused]] const Values in = moved(0.0);\n  [[maybe_unused]] const Params p_ = params_of(in);\n"
         "  const State x = {" +
         listed(s.chain_states) + "};\n  std::array<double, kPlaces> z = {" + listed(s.chain_starts) + "};\n" +
         (held.empty() ? ""
                       : "  // the relations that the chains' equations read, from what is known before them\n"
                         "  for (int round = 0; round < 100; ++round) {\n    [[maybe_unused]] const double t = 0.0;\n"
                         "    Vars v;\n    State next = d;\n" +
                             before + held + "    if (next == d) break;\n    d = std::move(next);\n  }\n") +
         "  const auto at = [&](double part, double* guess, Fit& fit) {\n    Vars v;\n"
         "    return places(v, 0.0, x, kNoInputs, params_of(moved(part)), d, guess, fit);\n  };\n"
         "  d.resize(kLast + 1 + kStates + kInputs + kPlaces + 2 * kChains);\n"
         "  // A chain's determinant is small against the largest the station has seen, and at the start that can't be "
         "the\n"
         "  // start's own alone, which at a flat start is rounding: also the largest with what drives it turned from "
         "there.\n"
         "  double* const largest = d.data() + kLast + 1 + kStates + kInputs + kPlaces + kChains;\n"
         "  for (const double turn : {0.05, -0.05, 0.5, -0.5, 1.5, -1.5})\n"
         "    for (const double shake : {0.0, 0.1}) {  // a flat guess has to be left before it can be solved\n"
         "      std::array<double, kPlaces> near = z;\n"
         "      for (std::size_t i = 0; i < kPlaces; ++i) near[i] += shake * static_cast<double>(1 + i % 3);\n"
         "      State turned = x;\n      for (double& one : turned) one += turn;\n"
         "      std::array<double, kInputs> driven;\n      driven.fill(turn);\n"
         "      Vars v;\n      Fit fit;\n"
         "      try {\n        places(v, turn, turned, driven, p_, d, near.data(), fit);\n"
         "      } catch (const std::runtime_error&) {  // the model has no value there: the chains solved before it "
         "count\n      }\n"
         "      for (std::size_t c = 0; c < kChains; ++c)\n"
         "        if (std::isfinite(fit.det[c])) largest[c] = std::fmax(largest[c], std::fabs(fit.det[c]));\n    }\n"
         "  Way way;\n"
         "  way.there = at(0.0, z.data(), way.fit);\n  way.z = z;\n"
         "  // flat at the start, to the last bit or beside it, is flat: the way on from there can't be told\n"
         "  if (way.there ? flat(way, d, kFlat) : std::fabs(way.fit.guessed) <= kFlat * largest[way.fit.chain])\n"
         "    end_run(0.0, std::string(kChainNames[way.fit.chain]) + kStopped);\n"
         "  if (way.there) set_place(d, 0.0, x, kNoInputs, way), way = follow(at, place_in(d));\n"
         "  if (!way.there)\n"
         "    end_run(0.0, std::string(kChainNames[way.fit.chain]) + \" can't be put together with these values\");\n"
         "  set_place(d, 0.0, x, kNoInputs, way);\n  return d;\n}\n\n}  // namespace chain_\n" +
         std::string(kChainedEval) + "\n";
}

std::string ode_cpp(const Spec& s) {
  std::string outputs;  // y and dx, in the linked block's outputs' order and the states'
  for (std::size_t i = 0; i < s.outputs.size(); ++i)
    outputs += "  y[" + std::to_string(i) + "] = " + s.output_exprs[i] + ";\n";
  std::string inputs, eqs, params, starts, ders;
  for (std::size_t i = 0; i < s.inputs.size(); ++i)  // the inputs' fields come first in Vars (build())
    inputs += "  v." + s.var_fields[i] + " = u[" + std::to_string(i) + "];\n";
  for (const auto& l : s.eq_lines) eqs += "  " + l + "\n";
  for (const auto& l : s.param_lines) params += "  " + l + "\n";
  for (std::size_t i = 0; i < s.start_exprs.size(); ++i) starts += std::string(i ? ", " : "") + s.start_exprs[i];
  for (std::size_t i = 0; i < s.der_fields.size(); ++i)
    ders += "    dx[" + std::to_string(i) + "] = v." + s.der_fields[i] + ";\n";
  // The hybrid part (F3, articula#183): eval() reads the discrete state d, held relations and pre() from it
  const bool hybrid = s.hybrid();
  const std::string with_d = hybrid ? ", d" : "", own_d = hybrid ? ", d()" : "";
  // What the model asserts (Spec::Assert): of its parameters, checked in params_of(); of what a run has, a function of
  // its own for each in events(), whose turn is an event that ends the run with the model's words.
  for (const auto& a : s.fixed_asserts)
    params += "  if (!" + a.holds + ") throw std::runtime_error(" + a.message + ");  // " + a.text + "\n";
  std::string asserted, watch;
  if (!s.asserts.empty()) {
    const std::string n = std::to_string(s.asserts.size()),
                      d_const = hybrid ? ",\n              [[maybe_unused]] const State& d" : "";
    std::string holds, ends;
    for (std::size_t k = 0; k < s.asserts.size(); ++k) {
      holds +=
          "      " + s.asserts[k].holds + (k + 1 < s.asserts.size() ? "," : "") + "  // " + s.asserts[k].text + "\n";
      ends += "  if (!holds[" + std::to_string(k) + "]) end_run(t, " + s.asserts[k].message + ");\n";
    }
    asserted = "// Whether what the model asserts holds.\nstd::array<bool, " + n +
               "> asserted([[maybe_unused]] double t, Span x, Span u, const Params& p_" + d_const +
               ") {\n  [[maybe_unused]] const Vars v = eval(t, x, u, p_" + with_d + ");\n  return {{\n" + holds +
               "  }};\n}\n\n"
               "// Ends the run with the model's words where one doesn't.\n"
               "void check(double t, Span x, Span u, const Params& p_" +
               d_const + ") {\n  [[maybe_unused]] const Vars v = eval(t, x, u, p_" + with_d +
               ");\n  const auto holds = asserted(t, x, u, p_" + with_d + ");\n" + ends + "}\n\n";
    watch =
        "    // what the model asserts, 1 while it holds; one that never held ends the run right after its start, when "
        "the inputs are there\n"
        "    std::size_t at = " +
        std::to_string(s.relations.size()) + ";\n    for (const bool holds : asserted(t, x, u, p_" + own_d +
        ")) g[at++] = holds || t <= 0.0 ? 1.0 : -1.0;\n";
  }
  const bool chained = !s.chains.empty();
  // events()' first lines: the closed chains' last place is kept near there
  const std::string near =
      chained
          ? "    // The closed chains' last place moves on here, not at an event: a run asks for these at both ends "
            "of every\n    // step, so it moves also when the chains were far from it already at a step's start.\n"
            "    chain_::keep_near(t, x, u, p_, const_cast<" +
                s.cls + "*>(this)->discrete());\n"
          : "";
  std::string events, members, construct;
  std::string event_members;  // the class's private members for the events
  // Where the initial equations read an input, the run's start is one more event, after the others
  const std::size_t others = !s.relations.empty() || !s.input_events.empty()
                                 ? s.relations.size() + s.asserts.size() + s.input_events.size()
                             : !s.asserts.empty() ? s.asserts.size()
                             : chained            ? 1
                                                  : 0;
  const std::string first = std::to_string(others);
  const std::string due = s.init_reads_inputs ? "    g[" + first + "] = due_at_start(t, u);\n" : "";
  const std::string at_start =
      s.init_reads_inputs ? "    if (which == " + first + ") return initialise(t, x, u);\n" : "";
  bool begins = false;  // the station finds its discrete state again at the run's start
  if ((!s.asserts.empty() || chained) && s.relations.empty() && s.input_events.empty()) {
    members = std::string(s.asserts.empty()
                              ? "  // No event of its own: the run asks for these, which keeps the closed chains' last "
                                "place near.\n"
                              : "  // What the model asserts, each a function whose turn is an event that ends the "
                                "run.\n") +
              // a run asks only where there is a function
              "  std::size_t event_count() const override { return " +
              std::to_string(others + (s.init_reads_inputs ? 1 : 0)) +
              "; }\n  void events_into(double t, Span x, Span u, std::span<double> g) const override {\n" + near +
              (s.asserts.empty() ? "    g[0] = 1.0;  // never turns\n" : watch) + due + "  }\n\n";
    if (!s.asserts.empty() && !s.init_reads_inputs)
      members += "  void take_event(std::size_t, double t, std::span<double> x, Span u) override { check(t, x, u, p_" +
                 own_d + "); }\n\n";
    else if (s.init_reads_inputs)
      members += "  void take_event(std::size_t which, double t, std::span<double> x, Span u) override {\n" + at_start +
                 (s.asserts.empty() ? std::string() : "    check(t, x, u, p_" + own_d + ");\n") + "  }\n\n";
  }
  if (hybrid) {
    const std::size_t nd = s.discrete_fields.size(), nr = s.relations.size(), nc = s.conditions.size();
    const std::size_t na = s.asserts.size(), ni = s.input_events.size();
    // the discrete state found with every input at 0 is found again at the run's start, with the inputs there
    begins = !s.inputs.empty() && nd + nr + nc > 0;
    std::string d0, next, gs, above, equal, jumps, names, cs, starts_at;
    std::set<std::string> kept = s.whole_inputs;  // eval()'s fields that change only at events, not by a way there
    for (const auto& line : s.eq_lines)
      if (const auto eq = line.find(" = "); line.starts_with("v.") && eq != std::string::npos &&
                                            changes_at_events(std::string_view(line).substr(eq + 3), kept))
        kept.insert(line.substr(2, eq - 2));
    for (std::size_t i = 0; i < nd; ++i) {
      d0 += (i ? ", " : "") + ("static_cast<double>(" + s.discrete_starts[i] + ")");
      next += "    next[" + std::to_string(i) + "] = static_cast<double>(v." + s.discrete_fields[i] + ");\n";
      names += (i ? ", " : "") + ("{" + cpp_string(s.discrete_names[i]) + ", \"\"}");
    }
    for (std::size_t k = 0; k < nr; ++k) {
      const auto& r = s.relations[k];
      d0 += (nd + k ? ", " : "") + std::string("0.0");
      gs += "      " + r.g + (k + 1 < nr ? "," : "") + "  // " + r.text + "\n";
      above += std::string(k ? ", " : "") + (r.above ? "true" : "false");
      equal += std::string(k ? ", " : "") + (r.equal ? "true" : "false");
      jumps += std::string(k ? ", " : "") + (changes_at_events(r.g, kept) ? "true" : "false");
      names += (nd + k ? ", " : "") + ("{" + cpp_string(r.text) + ", \"\"}");
    }
    for (std::size_t j = 0; j < nc; ++j) {
      d0 += (nd + nr + j ? ", " : "") + std::string("0.0");
      cs += "      " + s.conditions[j] + (j + 1 < nc ? "," : "") + "  // " + s.condition_texts[j] + "\n";
      starts_at += std::string(j ? ", " : "") + (s.at_start[j] ? "true" : "false");
      names += (nd + nr + j ? ", " : "") + ("{" + cpp_string("when " + s.condition_texts[j]) + ", \"\"}");
    }
    if (chained) {
      const std::string sep = nd + nr + nc ? ", " : "";
      names += sep + "{\"the last place of the closed chains: time\", \"s\"}";
      for (const auto& [id, unit] : s.states)
        names += ", {" + cpp_string("the last place of the closed chains: " + id) + ", " + cpp_string(unit) + "}";
      for (const auto& in : s.inputs)
        names += ", {" + cpp_string("the last place of the closed chains: " + in.id) + ", " + cpp_string(in.unit) + "}";
      for (const auto& n : s.chain_unknowns)
        names += ", {" + cpp_string("the last place of the closed chains: " + n) + ", \"\"}";
      for (const char* which : {"the determinant of ", "the largest determinant of "})
        for (const auto& n : s.chains) names += ", {" + cpp_string(which + n) + ", \"\"}";
    }
    const std::string when_settle =
        nc == 0 ? std::string()
                : "    // the when-clauses: a branch runs when its condition rises (c and not pre(c)), the first of "
                  "its clause;\n"
                  "    // at the start only one reading initial()\n"
                  "    const bool c[] = {\n" +
                      cs +
                      "    };\n"
                      "    const auto rose = [&](std::size_t j) {\n"
                      "      return c[j] && d[kWhen + j] == 0.0 && (crossed != kStart || kAtStart[j]);\n    };\n"
                      "    for (std::size_t j = 0; j < kConditions; ++j) next[kWhen + j] = c[j] ? 1.0 : 0.0;\n" +
                      s.when_code;
    const std::string settled =
        s.asserts.empty() ? "return;"
                          : "{\n      if (crossed != kStart) check(t, x, u, p_, d);  // what the model asserts\n      "
                            "return;\n    }";
    const std::string relations_settle =
        nr == 0 ? std::string()
                : "    const double g[] = {\n" + gs +
                      "    };\n"
                      "    if (round == 0 && crossed < kRelations) at_crossing = g[crossed];\n"
                      "    for (std::size_t k = 0; k < kRelations; ++k) {\n"
                      "      // it keeps the side it took while its function stands as it did at the crossing\n"
                      "      if (k == crossed && g[k] == at_crossing) continue;\n"
                      "      if (g[k] != 0.0) next[kDiscrete + k] = (g[k] > 0.0) == kAbove[k] ? 1.0 : 0.0;\n"
                      "      else if (crossed == kStart || kJumps[k]) next[kDiscrete + k] = kEqual[k] ? 1.0 : 0.0;  "
                      "// at 0, as written\n"
                      "    }\n";
    events =
        "// The discrete state d (articula#183): the discrete variables, then the held relations (1 true, 0 false). A\n"
        "// relation holds its value between events; a sign change of its function g = a − b is an event.\n"
        "template <class M>\nconstexpr bool kHasDiscrete = requires(const M& m) { m.d(); };\n"
        "static_assert(kHasDiscrete<paperboat::Model>, \"this station's events need Simplicial with a Model's discrete "
        "state (articula#183)\");\n"
        "[[maybe_unused]] constexpr std::size_t kDiscrete = " +
        std::to_string(nd) + ", kRelations = " + std::to_string(nr) +
        ", kWhen = kDiscrete + kRelations, kConditions = " + std::to_string(nc) + ";\n" +
        (nc ? "constexpr bool kAtStart[] = {" + starts_at + "};  // a condition reading initial()\n" : "") +
        "[[maybe_unused]] constexpr std::size_t kStart = static_cast<std::size_t>(-1);  // settle() at the start: no "
        "relation has crossed\n"
        "constexpr int kEventRounds = 100;\n" +
        (nr ? "constexpr bool kAbove[] = {" + above + "};  // true when g > 0\nconstexpr bool kEqual[] = {" + equal +
                  "};  // true at g = 0\n"
                  "// reads no state, time or Real input: it changes only at events, so that at 0 it is as written; "
                  "another one\n"
                  "// keeps its value there, as in OpenModelica\n"
                  "constexpr bool kJumps[] = {" +
                  jumps +
                  "};\n\n"
                  "// The relations' functions, in d's order: an event is a sign change of one.\n"
                  "std::array<double, kRelations> crossings(double t, Span x, Span u, const Params& p_, const State& "
                  "d) "
                  "{\n  [[maybe_unused]] const Vars v = eval(t, x, u, p_, d);\n  return {\n" +
                  gs + "  };\n}\n\n"
            : std::string("\n")) +
        "// Modelica's event iteration at t: the discrete variables, the relations and the when-clauses, from the "
        "equations,\n"
        "// until none changes (pre() reads the last round's), each round's reinit() applied after it; the relation "
        "that\n"
        "// crossed keeps the side it took until a reinit() or a when-clause's assignment moves its function; one at "
        "exactly 0\n"
        "// keeps its value, unless it changes only at events. At most kEventRounds, else it throws, and the run "
        "ends.\n"
        "void settle(double t, [[maybe_unused]] std::span<double> x, Span u, const Params& p_, State& d, "
        "[[maybe_unused]] std::size_t crossed) {\n"
        "  [[maybe_unused]] const bool initial_ = crossed == kStart;\n" +
        std::string(nr ? "  double at_crossing = 0.0;  // the function of the relation that crossed, as it was then\n"
                       : "") +
        "  for (int round = 0; round < kEventRounds; ++round) {\n"
        "    [[maybe_unused]] const Vars v = eval(t, x, u, p_, d);\n"
        "    State next = d;\n" +
        (s.reinit ? "    State xr(x.begin(), x.end());\n" : "") + next + relations_settle + when_settle +
        (s.reinit ? "    const bool moved = !std::ranges::equal(xr, x);\n    std::ranges::copy(xr, x.begin());\n    if "
                    "(next == d "
                    "&& !moved) " +
                        settled + "\n"
                  : "    if (next == d) " + settled + "\n") +
        "    d = std::move(next);\n  }\n"
        "  char when[32];\n  std::snprintf(when, sizeof when, \"%.17g\", t);\n"
        "  throw std::runtime_error(std::string(\"the event iteration at t = \") + when + \" did not settle in \" + "
        "std::to_string(kEventRounds) + \" rounds\");\n}\n\n"
        "// The discrete state at the start, at the state x: the discrete variables' starts, then the event iteration\n"
        "// (a when initial() may reinit x).\n"
        "State discrete_start(State& x, const Params& p_" +
        (chained ? ", const Values& props" : "") + ") {\n  State d = {" + d0 + "};\n" +
        (chained ? "  d = chain_::first_place(props, std::move(d));\n" : "") +
        "  settle(0.0, x, kNoInputs, p_, d, kStart);\n  return " +
        (chained ? "chain_::moved_on(0.0, x, kNoInputs, p_, d)" : "d") + ";\n}\n\n";
    if (nr + ni)
      events +=
          "// What events_into() gives for one of them, its function `g`, on whose side `side` (±1) its held value is. "
          "One at\n"
          "// exactly 0 is on the held side, as Simplicial puts a function an event left at 0 on the side it came "
          "from: "
          "a run fires\n"
          "// on a sign change into or through 0, never on one out of an exact 0. One on the other side at the very "
          "time it was\n"
          "// last seen on the held one is so because an input jumped between two steps of the run, which looks only "
          "for a sign\n"
          "// change within a step: it is given as held at this first look and as it is at any later one, so that it "
          "crosses at\n"
          "// once.\n"
          "void held_side(double t, double side, double& g, double& seen) {\n"
          "  if (g == 0.0) g = side * 1e-300;\n"
          "  if ((g > 0.0) == (side > 0.0))\n"
          "    seen = t;\n"
          "  else if (t - seen <= 8.0 * std::numeric_limits<double>::epsilon() * std::max(1.0, t))\n"
          "    g = side * 1e-300;\n"
          "}\n\n";
    if (!s.time_tables.empty()) {
      std::string saves, restores;
      for (std::size_t k = 0; k < s.time_tables.size(); ++k) {
        const std::string f = "((p_." + s.time_tables[k] + ").get(), s[" + std::to_string(k) + "].data());\n";
        saves += "  ::Articula_CombiTimeTable_saveState" + f;
        restores += "  ::Articula_CombiTimeTable_restoreState" + f;
      }
      events +=
          "// Each CombiTimeTable's event state, which its C keeps and its time events move (articula#258): saved "
          "before an\n"
          "// event and put back if the event fails, so a retried event reads the tables as one that never failed.\n"
          "using TableStates = std::array<std::array<double, " +
          std::to_string(kTableState) + ">, " + std::to_string(s.time_tables.size()) +
          ">;\n\n"
          "TableStates save_tables(const Params& p_) {\n  TableStates s{};\n" +
          saves +
          "  return s;\n}\n\n"
          "void restore_tables(const Params& p_, const TableStates& s) {\n" +
          restores + "}\n\n";
    }
    std::string on_event_body = "    State& d = discrete();\n";
    // The relations say what drives a chain: its last place is taken before they change, so that the way from it goes
    // by the new ones from where the chain is now.
    if (chained) on_event_body += "    d = chain_::moved_on(t, x, u, p_, d);\n";
    std::string taken =
        "    const double g = crossings(t, x, u, p_, d)[which];\n"
        "    d[kDiscrete + which] = g != 0.0 ? ((g > 0.0) == kAbove[which] ? 1.0 : 0.0)\n"
        "                           : kJumps[which] ? (kEqual[which] ? 1.0 : 0.0)\n"
        "                           : d[kDiscrete + which] != 0.0 ? 0.0 : 1.0;\n";
    if (nr && ni) {  // a relation's event, not an input's
      std::string inner;
      std::istringstream lines(taken);
      for (std::string line; std::getline(lines, line);) inner += "  " + line + "\n";
      taken = "    if (which < kRelations) {\n" + inner + "    }\n";
    }
    on_event_body += (nr ? taken : std::string()) + "    settle(t, x, u, p_, d, which);\n";
    if (nr + ni) on_event_body += "    seen_.fill(t);  // each as the event iteration left it\n";
    if (chained) on_event_body += "    d = chain_::moved_on(t, x, u, p_, d);\n";
    if (!s.time_tables.empty()) {  // articula#258: the tables' C state goes back with d when the event fails
      std::string inner;
      std::istringstream lines(on_event_body);
      for (std::string line; std::getline(lines, line);) inner += "  " + line + "\n";
      on_event_body =
          "    // The tables' event state, put back if the event fails, as the run puts back d (articula#258).\n"
          "    const TableStates tables = save_tables(p_);\n"
          "    try {\n" +
          inner +
          "    } catch (...) {\n"
          "      restore_tables(p_, tables);\n"
          "      throw;\n"
          "    }\n";
    }
    if (na && (nr || ni))  // after the relations' events, those of the asserts
      on_event_body = std::string(ni ? "    if (which - kRelations < " + std::to_string(na) + ")"
                                     : "    if (which >= kRelations)") +
                      " return check(t, x, u, p_, d());\n" + on_event_body;
    // the inputs held as discrete variables, after the relations and the asserts: 1 while u is as held, -1 once it isn't
    std::string held_inputs, looks;
    for (std::size_t i = 0; i < ni; ++i) {
      const auto [slot, j] = s.input_events[i];
      const std::string at = "g[" + std::to_string(nr + na + i) + "]";
      held_inputs += "    " + at + " = u[" + std::to_string(j) + "] == d()[" + std::to_string(slot) +
                     "] ? 1.0 : -1.0;  // " + s.discrete_names[slot] + "\n";
      looks += "    held_side(t, 1.0, " + at + ", seen_[" + std::to_string(nr + i) + "]);\n";
    }
    if (nr)
      looks =
          "    for (std::size_t k = 0; k < kRelations; ++k) {\n"
          "      if (kJumps[k] && g[k] == 0.0) g[k] = kEqual[k] == kAbove[k] ? 1e-300 : -1e-300;  // as written\n"
          "      held_side(t, (d()[kDiscrete + k] != 0.0) == kAbove[k] ? 1.0 : -1.0, g[k], seen_[k]);\n"
          "    }\n" +
          looks;
    const std::string begun = begins ? "    begin(t, x, u);\n" : "";
    members +=
        (nr + ni
             ? "  // The relations' functions and the held inputs', each as held_side() gives it.\n"
               "  std::size_t event_count() const override { return " +
                   std::to_string(nr + na + ni + (s.init_reads_inputs ? 1 : 0)) +
                   "; }\n  void events_into(double t, Span x, Span u, std::span<double> g) const override {\n" + near +
                   begun + (nr ? "    std::ranges::copy(crossings(t, x, u, p_, d()), g.begin());\n" : "") +
                   held_inputs + looks + watch + due +
                   "  }\n\n"
                   "  // A relation crossed, it takes the side its function is on now (at exactly 0, the other side "
                   "from the one\n"
                   "  // it held: it came from there); then, as for a held input that changed, the event iteration. "
                   "Another\n"
                   "  // event at the same time may have settled it already, so it is not simply flipped.\n"
                   "  void take_event(std::size_t which, double t, std::span<double> x, Span u) override {\n" +
                   at_start + on_event_body + "  }\n\n"
             : std::string()) +
        "  std::vector<paperboat::toolkit::StateDef> discrete_states() const override { return {" + names + "}; }\n\n";
    if (begins) {
      events +=
          "// The discrete state before the event iteration: the discrete variables' starts, nothing else held.\n"
          "State unsettled([[maybe_unused]] const Params& p_) { return {" +
          d0 + "}; }\n\n";
    }
    if (nr + ni) {
      const std::string n = std::to_string(nr + ni);
      event_members +=
          "  // When each function was last seen on the side its held value has (held_side()).\n"
          "  mutable std::array<double, " +
          n +
          "> seen_ = [] {\n"
          "    std::array<double, " +
          n +
          "> never{};\n"
          "    never.fill(-std::numeric_limits<double>::infinity());\n"
          "    return never;\n"
          "  }();\n";
    }
    if (begins) {
      const bool tables = !s.time_tables.empty();
      event_members +=
          std::string(
              "  // The run's start: the station was made before any input was there, its discrete state found with "
              "every input at 0,\n"
              "  // so it is found again with the inputs as they are. A condition that holds from the start so fires "
              "no when-clause,\n"
              "  // as in Modelica.\n"
              "  void begin(double t, Span x, Span u) const {\n"
              "    begun_ = begun_ || t > 0.0;\n"
              "    if (begun_ || std::ranges::all_of(u, [](double v) { return v == 0.0; })) return;\n"
              "    State& kept = const_cast<") +
          s.cls +
          "*>(this)->discrete();\n"
          "    State d = unsettled(p_);\n"
          "    d.insert(d.end(), kept.begin() + static_cast<std::ptrdiff_t>(d.size()), kept.end());\n"
          "    State from(x.begin(), x.end());  // a when initial() that reinits from an input is not applied to x\n" +
          (tables ? "    restore_tables(p_, made_);\n" : "") +
          "    settle(0.0, from, u, p_, d, kStart);\n"
          "    kept = std::move(d);\n"
          "  }\n"
          "  mutable bool begun_ = false;\n" +
          (tables ? "  TableStates made_{};  // the tables' event state before the start\n" : "");
    }
    construct = (begins && !s.time_tables.empty() ? std::string(" made_ = save_tables(p_);") : std::string()) +
                " discrete() = discrete_start(state(), p_" + std::string(chained ? ", props" : "") +
                "); ";  // a when initial() may reinit the state
  }
  if (s.init_reads_inputs) {
    if (others == 0)
      members =
          "  // Its one event: the run's start.\n"
          "  std::size_t event_count() const override { return 1; }\n"
          "  void events_into(double t, Span, Span u, std::span<double> g) const override {\n" +
          due +
          "  }\n\n"
          "  void take_event(std::size_t, double t, std::span<double> x, Span u) override { initialise(t, x, u); "
          "}\n\n" +
          members;
    // the discrete state the initial equations read, found at the start values as the constructor finds it, and again
    // at the solved state
    const std::string fresh =
        !begins ? std::string()
                : "    const auto found = [&](std::span<double> at) {\n"
                  "      State d = unsettled(p_);\n"
                  "      d.insert(d.end(), discrete().begin() + static_cast<std::ptrdiff_t>(d.size()), "
                  "discrete().end());\n" +
                      std::string(s.time_tables.empty() ? "" : "      restore_tables(p_, made_);\n") +
                      "      settle(0.0, at, u, p_, d, kStart);\n"
                      "      return d;\n"
                      "    };\n"
                      "    State from = start_;\n";
    const std::string read = !hybrid ? "" : begins ? ", found(from)" : ", d()";
    event_members +=
        "  // The run's start, where the initial equations read an input: the station was made before any input was "
        "there.\n"
        "  // With inputs other than 0 there, it is an event that is due at once: +1 at t = 0 and -1 after it, until "
        "it is\n"
        "  // taken.\n"
        "  double due_at_start(double t, Span u) const {\n"
        "    solved_ = solved_ || (t <= 0.0 && std::ranges::all_of(u, [](double v) { return v == 0.0; }));\n"
        "    return t <= 0.0 || solved_ ? 1.0 : -1.0;\n"
        "  }\n\n"
        "  // The initial equations again, with these inputs" +
        std::string(begins ? ", and the discrete state at what they give" : "") +
        ".\n"
        "  void initialise(" +
        std::string(!s.relations.empty() || !s.input_events.empty() || chained ? "double t" : "double") +
        ", std::span<double> x, Span u) {\n" + fresh + "    const State at = initialised(start_, u, p_" + read +
        ");\n"
        "    std::ranges::copy(at, x.begin());\n" +
        (begins ? "    discrete() = found(x);\n    begun_ = true;\n" : "") +
        (chained ? "    discrete() = chain_::moved_on(t, x, u, p_, d());\n" : "") +
        (!s.relations.empty() || !s.input_events.empty()
             ? "    seen_.fill(t);  // each as the event iteration left it\n"
             : "") +
        "    solved_ = true;\n"
        "  }\n"
        "  mutable bool solved_ = false;\n";
  }
  std::string start = "State start([[maybe_unused]] const Values& in, [[maybe_unused]] const Params& p_) { return {" +
                      starts + "}; }\n\n";
  if (const std::size_t n = s.init_states.size(); n > 0) {
    // the free states z: x is their start values with z in place; at t = 0
    std::string place, residuals, guess, back;
    for (std::size_t j = 0; j < n; ++j) {
      const std::string xi = std::to_string(s.init_states[j]), zj = std::to_string(j);
      place += "    x[" + xi + "] = z[" + zj + "];\n";
      guess += (j ? ", " : "") + ("x0[" + xi + "]");
      back += "  x0[" + xi + "] = init_z[" + zj + "];\n";
    }
    for (std::size_t i = 0; i < n; ++i)
      residuals += "    out[" + std::to_string(i) + "] = " + s.init_residuals[i] + ";\n";
    const std::string m = std::to_string(n);
    const std::string found =
        hybrid ? "  // the discrete state the initial equations read: from a copy at the start values, then dropped. "
                 "The\n"
                 "  // constructor settles again at the solved state, so a when initial() runs twice and only that "
                 "second\n"
                 "  // pass (its d and its reinit) counts; this first one must change nothing it keeps.\n"
                 "  State xd = x0;\n  const State d = discrete_start(xd, p_" +
                     std::string(chained ? ", in" : "") + ");\n"
               : "";
    const std::string solve =
        "  const auto init_r = [&](const double* z, double* out) {\n"
        "    State x = x0;\n" +
        place +
        "    [[maybe_unused]] const double t = 0.0;\n"
        "    [[maybe_unused]] const Vars v = eval(0.0, x, " +
        std::string(s.init_reads_inputs ? "u" : "kNoInputs") + ", p_" + with_d + ");\n" + residuals +
        "  };\n"
        "  double init_z[] = {" +
        guess +
        "};\n"
        "  solve_newton(init_z, " +
        m + ", init_r, [&](const double* z, const double* r, double* jac) { fd_jacobian(init_r, z, r, jac, " + m +
        "); },\n"
        "               " +
        cpp_string(s.init_what) + ", 0.0);\n" + back + "  return x0;\n}\n\n";
    const std::string head = "State start([[maybe_unused]] const Values& in, [[maybe_unused]] const Params& p_) {\n";
    if (!s.init_reads_inputs)
      start =
          "// The initial state: the fixed states' starts, and the initial equations solved for the others by Newton "
          "from\n"
          "// their start values, at t = 0 with the inputs at 0.\n" +
          head + "  State x0 = {" + starts + "};\n" + found + solve;
    else
      start =
          "// The states' starts.\n"
          "State start_values([[maybe_unused]] const Values& in, [[maybe_unused]] const Params& p_) { return {" +
          starts +
          "}; }\n\n"
          "// The fixed states' starts in x0, and the initial equations solved for the others by Newton from theirs, "
          "at t = 0\n"
          "// with the inputs u.\n"
          "State initialised(State x0, Span u, const Params& p_" +
          std::string(hybrid ? ", const State& d" : "") + ") {\n" + solve +
          "// The initial state, with the inputs at 0: a run that has others solves it again (initialise()).\n" + head +
          "  State x0 = start_values(in, p_);\n" + found + "  return initialised(std::move(x0), kNoInputs, p_" +
          with_d + ");\n}\n\n";
  }
  const bool solver = s.torn || !s.init_states.empty();
  const std::string d_param = hybrid ? ",\n          [[maybe_unused]] const State& d" : "";
  // The MultiBody shapes (F5, articula#185): their values from one pass over the equations, at the state now and at
  // the latest time the run gave derivatives() or outputs(), with that call's inputs (articula#240): entities() is
  // given neither. A run draws after its step, whose state is at the step's end; RK4's and RK45's last stage is there,
  // while Euler's derivatives and the pass's outputs are at its start, so on Euler a shape that reads the time is
  // drawn a clock step late (exact needs the SDK to give entities() the time).
  std::string shapes,
      entities =
          "  std::vector<paperboat::Entity> entities(const std::string&, double) const override { return {}; }\n\n";
  if (!s.shapes.empty()) {
    std::vector<std::string> looks;
    std::string rows;
    for (const auto& sh : s.shapes) {
      looks.push_back("Look{" + cpp_string(sh.ident) + ", " + std::to_string(sh.kind) + ", " + cpp_string(sh.color) +
                      (sh.src.empty() ? "" : ", " + cpp_string(sh.src)) + "}");
      std::string values;
      for (const auto& v : sh.values) values += (values.empty() ? "" : ", ") + v;
      rows += "      {" + values + "},  // " + sh.ident + "\n";
    }
    const std::string n = std::to_string(s.shapes.size());
    shapes = std::string(kShapeEntity) + "\n" + looks_cpp(looks) +
             "\n"
             "// Each shape's values at (t, x, u), from the equations' variables.\n"
             "std::array<std::array<double, 24>, " +
             n + "> shape_values(double t, Span x, Span u, const Params& p_" + (hybrid ? ", const State& d" : "") +
             ") {\n"
             "  [[maybe_unused]] const Vars v = eval(t, x, u, p_" +
             with_d + ");\n  return {{\n" + rows + "  }};\n}\n\n";
    entities =
        "  // Its shapes' values at the state now, at the latest time it was given and that call's inputs "
        "(articula#240).\n"
        "  auto shape_rows() const { return shape_values(" +
        std::string(chained ? "std::max(t_, d()[chain_::kLast])" : "t_") + ", x(), u_, p_" + own_d +
        "); }\n\n"
        "  std::vector<paperboat::Entity> entities(const std::string& id, double) const override {\n"
        "    const auto values = shape_rows();\n"
        "    std::vector<paperboat::Entity> out;\n"
        "    for (std::size_t i = 0; i < kShapes.size(); ++i) out.push_back(shape_entity(id, kShapes[i], values[i]));\n"
        "    return out;\n  }\n\n";
  }
  std::string externs;  // the external functions' C wrappers (F4, articula#184), and the functions their C may call
  if (!s.calls.empty()) {
    const auto wrapper = wrappers(s);
    externs =
        "\n// The model's external functions (articula#184): their C, compiled as C, is under externals/; each is "
        "called\n"
        "// through its wrapper in externals/" +
        s.id + "_externals.c.\nextern \"C\" {\n";
    for (const auto& n : s.calls) {
      const ExternalFunction& f = s.externals.functions.at(n);
      std::string types;
      for (const auto& [type, name] : wrapper_params(f))
        types += (types.empty() ? "" : ", ") + (type == "size_t" ? "std::size_t" : type);
      externs += wrapper_return(f) + " " + wrapper.at(n) + "(" + types + ");  // " + n + "\n";
    }
    if (!s.time_tables.empty())
      externs +=
          "// A CombiTimeTable's event state, in ModelicaStandardTables.c's copy (articula#258)\n"
          "void Articula_CombiTimeTable_saveState(void*, double*);\n"
          "void Articula_CombiTimeTable_restoreState(void*, const double*);\n";
    externs += "}\n" + std::string(kModelicaUtilities);
  }
  const bool keeps = !s.shapes.empty() || chained;  // the latest time and its inputs
  // A rig with states reads its pins as a board does, from what drove them in the step before: then no output reads a
  // pin input of its step, and a controller's loop through the rig is no algebraic loop. Non-pin inputs that an output
  // reads directly still come through feedthrough_from() when the SDK supports it (#1033).
  const bool sampled = s.pins && !s.states.empty() && s.linear.empty();
  const std::vector<std::size_t> direct = sampled ? direct_inputs(s) : std::vector<std::size_t>{};
  const bool mixed = sampled && !direct.empty();
  const std::string given = mixed ? "given" : sampled ? "Span(held_)" : "u";  // what the outputs are read under
  const std::string pass =
      chained ? chains_cpp(s, inputs, eqs)
              : "Vars eval([[maybe_unused]] double t, [[maybe_unused]] Span x, [[maybe_unused]] Span u,\n"
                "          [[maybe_unused]] const Params& p_" +
                    d_param + ") {\n  Vars v;\n" + inputs + eqs + "  return v;\n}\n\n";
  std::string states;
  for (const auto& [id, unit] : s.states)
    states += (states.empty() ? "{.id = " : ", {.id = ") + cpp_string(id) + ", .unit = " + cpp_string(unit) + "}";
  const std::string n_inputs = std::to_string(s.inputs.size());
  std::string mix_inputs, feedthrough_from;
  if (mixed) {
    std::string copies, cond;
    for (const std::size_t i : direct) {
      copies += "    in_now[" + std::to_string(i) + "] = u[" + std::to_string(i) + "];\n";
      cond += (cond.empty() ? "" : " || ") + ("index == " + std::to_string(i));
    }
    mix_inputs =
        "#ifdef PAPERBOAT_MODEL_FEEDTHROUGH_FROM\n"
        "    std::array<double, " +
        n_inputs + "> in_now = held_;\n" + copies +
        "    const Span given = in_now;\n"
        "#else\n"
        "    const Span given = held_;\n"
        "#endif\n";
    feedthrough_from =
        "#ifdef PAPERBOAT_MODEL_FEEDTHROUGH_FROM\n"
        "  // Model inputs read by an output are given before the first step without waiting on board pins.\n"
        "  bool feedthrough_from(std::size_t index) const override { return " +
        cond +
        "; }\n"
        "#endif\n\n";
  }
  // read() is NumericModel's: g at t = 0 with no inputs. A chain has to be followed there from where the run left it.
  const std::string read_outputs = "    outputs_of(t, x, " + given + ", p_" + own_d + ", y);\n";
  const std::string chain_outputs = "    try {\n  " + read_outputs +
                                    "    } catch (const std::runtime_error&) {\n"
                                    "      // read(), at a run's end, asks at t = 0 with no inputs: where the closed "
                                    "chains can't be followed back to "
                                    "there,\n      // it is of the latest time, where they are\n"
                                    "      if (t > 0.0 || t_ == 0.0) throw;\n"
                                    "      outputs_of(std::max(t_, d()[chain_::kLast]), x, u_, p_" +
                                    own_d + ", y);\n    }\n";
  return header("ode") + "\n#include \"" + s.id + ".hpp\"\n\n#include <algorithm>\n#include <array>\n" +
         (chained ? "#include <bit>\n" : "") + "#include <cmath>\n" + (hybrid ? "#include <limits>\n" : "") +
         "#include <optional>\n" +
         "#include <map>\n#include <span>\n#include <stdexcept>\n#include <string>\n#include <vector>\n" +
         (solver || hybrid || s.says || !externs.empty() || !shapes.empty() ? "#include <cstdio>\n#include <utility>\n"
                                                                            : "") +
         (externs.empty() ? ""
                          : "#include <cstdarg>\n#include <cstddef>\n#include <cstdlib>\n#include <cstring>\n" +
                                std::string(s.object_fields.empty() ? "" : "#include <memory>\n") + externs) +
         field_names(s) + "\nnamespace " + s.id +
         " {\nnamespace {\n\nusing paperboat::Values;\nusing paperboat::get_or;\nusing paperboat::solve::State;\n"
         "using Span = std::span<const double>;  // x and u, as a run hands them over\n"
         "[[maybe_unused]] constexpr std::array<double, " +
         n_inputs + "> kNoInputs{};  // every input 0, as before a run gives any\n" + kNumbers +
         (solver ? std::string(kTornSolver) : std::string()) + (s.says ? kEndRun : "") +
         "\n"
         "// The model's parameters and constants, computed once from the props.\nstruct Params {\n" +
         fields(s.param_fields, s.object_fields) +
         "};\n\n"
         "// One pass over the equations: the inputs, then each unknown in solving order.\nstruct Vars {\n" +
         fields(s.var_fields) +
         "};\n\n"
         "[[maybe_unused]] Params params_of([[maybe_unused]] const Values& in) {\n  Params p_;\n" +
         params + "  return p_;\n}\n\n" + pass + asserted + events + start +
         "// The outputs, g(t, x, u), into y in the linked block's outputs' order: a function of the time, the state "
         "and the\n// inputs, as f is.\n"
         "void outputs_of(double t, Span x, Span u, const Params& p_" +
         (hybrid ? ", const State& d" : "") +
         ", [[maybe_unused]] std::span<double> y) {\n"
         "  [[maybe_unused]] const Vars v = eval(t, x, u, p_" +
         with_d + ");\n" + outputs + "}\n\n" + shapes + "class " + s.cls +
         " final : public paperboat::NumericModel {\n public:\n"
         "  explicit " +
         s.cls + "(const Values& props) : " + s.cls +
         "(props, params_of(props)) {}\n\n"
         "  void derivatives_into([[maybe_unused]] double t, [[maybe_unused]] Span x, [[maybe_unused]] Span u,\n"
         "                        [[maybe_unused]] std::span<double> dx) const override {\n" +
         (begins ? "    begin(t, x, u);\n" : "") + (keeps ? "    keep(t, u);  // for the shapes\n" : "") +
         (sampled ? "    std::ranges::copy(u, held_.begin());  // for the pins' readings\n" : "") +
         "    [[maybe_unused]] const Vars v = eval(t, x, u, p_" + own_d + ");\n" + ders + "  }\n\n" + members +
         "  // g, at the run's time and state, and its inputs when it has feedthrough (else zeros).\n"
         "  void outputs_into(double t, Span x, " +
         (sampled ? "[[maybe_unused]] " : "") + "Span u, std::span<double> y) const override {\n" +
         (begins && s.feedthrough && !sampled ? "    begin(t, x, u);\n" : "") + mix_inputs +
         (keeps ? "    if (t > t_) keep(t, " + given +
                      ");  // for the shapes; at a time derivatives_into() had, its inputs (all of them) stay\n"
                : "") +
         (chained ? chain_outputs : read_outputs) + "  }\n\n" +
         (!s.linear.empty()
              ? "  // A linear station: an output reads an input when D has a nonzero entry (its props).\n"
                "  bool feedthrough() const override { return " +
                    s.linear_feedthrough + "; }\n\n"
          : sampled
              ? std::string("  // A pin is read from the step before: no output reads an input of its step.\n"
                            "  bool feedthrough() const override { return false; }\n\n") +
                    feedthrough_from
              : "  // " +
                    std::string(s.feedthrough
                                    ? "An output reads an input: the run gives this pass's inputs to outputs_into()."
                                    : "No output reads an input: the run reads the outputs before the pass.") +
                    "\n  bool feedthrough() const override { return " + (s.feedthrough ? "true" : "false") +
                    "; }\n\n") +
         "  // The states, as x() holds them: the model's names and units.\n"
         "  std::vector<paperboat::toolkit::StateDef> states() const override { return {" +
         states + "}; }\n\n" +
         (s.linear.empty() ? std::string()
                           : "  // Linear: x' = A x + B u, y = C x + D u exactly, over the linked block's ports.\n"
                             "  std::optional<paperboat::toolkit::LinearModel> linear() const override {\n    return "
                             "paperboat::toolkit::LinearModel{" +
                                 s.linear + "};\n  }\n\n") +
         entities +
         " private:\n"
         "  " +
         s.cls + "(const Values& props, Params p) : NumericModel(start(props, p)), p_(p)" +
         (s.init_reads_inputs ? ", start_(start_values(props, p_))" : "") + " {" + construct +
         "}  // the run's solver (Run menu)\n\n"
         "  Params p_;\n" +
         (s.init_reads_inputs ? "  const State start_;  // the states' starts, before the initial equations\n" : "") +
         (!keeps ? ""
                 : "  // The latest time the run gave derivatives_into() or outputs_into(), and that call's inputs: "
                   "where the\n"
                   "  // shapes are drawn (articula#240). A run's step evaluates its state's derivatives up "
                   "to the step's end.\n"
                   "  void keep(double t, Span u) const {\n"
                   "    if (t < t_) return;\n    t_ = t;\n    std::ranges::copy(u, u_.begin());\n  }\n\n"
                   "  mutable double t_ = 0.0;\n  mutable std::array<double, " +
                       n_inputs + "> u_{};\n") +
         (!sampled ? std::string()
                   : "  mutable std::array<double, " + n_inputs + "> held_{};  // the inputs of the step before\n") +
         event_members + "};\n\n}  // namespace\n\n" + register_cpp(s) + (s.shapes.empty() ? "" : kStartView) +
         "\n}  // namespace " + s.id + "\n";
}

// domain/externals/<id>_externals.c: the wrappers of the external functions the station calls, each after its
// Include (each text once) and, for one with none, its C function's prototype. C, compiled as C.
std::string externals_c(const Spec& s) {
  const auto wrapper = wrappers(s);
  std::string out =
      "/* Generated by `articula generate`: the model's external functions (articula#184),\n"
      "   each called through a wrapper the station's C++ declares. Rewritten on every generate, as is all of\n"
      "   domain/externals/. */\n";
  for (const auto& n : s.calls) {  // an array's sizes are size_t
    const auto& in = s.externals.functions.at(n).inputs;
    if (std::any_of(in.begin(), in.end(), [](const ExternalArg& a) { return a.dims > 0; })) {
      out += "\n#include <stddef.h>\n";
      break;
    }
  }
  std::set<std::string> included;
  for (const auto& n : s.calls) {
    const ExternalFunction& f = s.externals.functions.at(n);
    if (!f.include.empty() && included.insert(f.include).second)
      out += "\n/* " + f.name + "'s Include */\n" + f.include + "\n";
  }
  for (const auto& n : s.calls) {
    const ExternalFunction& f = s.externals.functions.at(n);
    out += "\n" + (f.include.empty() ? external_prototype(f) : std::string()) + external_wrapper(f, wrapper.at(n));
  }
  return out;
}

// The external functions' files the station needs: its wrappers, and each called function's copied C.
std::map<std::string, std::string> external_files(const Spec& s) {
  std::map<std::string, std::string> out;
  if (s.calls.empty()) return out;
  out["externals/" + s.id + "_externals.c"] = externals_c(s);
  for (const auto& n : s.calls)
    for (const auto& file : s.externals.functions.at(n).files) out["externals/" + file] = s.externals.files.at(file);
  return out;
}

// The installed SDK is asked for by no version (simplicial#811): it takes a request for its own major one only, so a
// number would be refused by 0.x or by 1.x, and Articula writes a station without knowing which one builds it.
std::string cmake(const Spec& s) {
  std::string
      c_sources;  // the external functions' C (articula#184), compiled as C, as the station's module compiles it
  for (const auto& [file, text] : external_files(s))
    if (file.ends_with(".c")) c_sources += "\n  domain/" + file;
  std::string out = R"(# Generated by `articula generate`; rewritten on every generate.
# A Paperboat station as a project of its own: it uses the engine, the engine doesn't know it.
cmake_minimum_required(VERSION 3.25)
project(paperboat_)" +
                    s.id + (!s.calls.empty() ? " LANGUAGES C CXX" : " LANGUAGES CXX") + R"()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The engine, 0.2.0 or later (the station is a paperboat::NumericModel): the sources of a Paperboat
# checkout (-DPAPERBOAT_ENGINE_DIR=…, or the checkout this sits in), else an installed SDK
# (find_package(Paperboat), e.g. -DPaperboat_DIR=…).
if(NOT PAPERBOAT_ENGINE_DIR AND NOT Paperboat_DIR)
  foreach(dir "${CMAKE_CURRENT_LIST_DIR}/../../engine" "${CMAKE_CURRENT_LIST_DIR}/../../../engine"
              "${CMAKE_CURRENT_LIST_DIR}/../../paperboat/engine" "${CMAKE_CURRENT_LIST_DIR}/../../../paperboat/engine")
    if(EXISTS "${dir}/CMakeLists.txt")
      set(PAPERBOAT_ENGINE_DIR "${dir}")
      break()
    endif()
  endforeach()
endif()
if(PAPERBOAT_ENGINE_DIR)
  set(PAPERBOAT_ENGINE_DIR "${PAPERBOAT_ENGINE_DIR}" CACHE PATH "Paperboat engine sources")
  add_subdirectory(${PAPERBOAT_ENGINE_DIR} paperboat EXCLUDE_FROM_ALL)
else()
  find_package(Paperboat CONFIG REQUIRED)
)" +
                    std::string(s.pin_ports() ? R"(  if(Paperboat_VERSION AND Paperboat_VERSION VERSION_LESS 0.19)
    message(FATAL_ERROR "A station whose block has a board's pins takes Paperboat Simplicial 0.19.0 or later, "
                        "and this is ${Paperboat_VERSION}: update Simplicial")
  endif()
)"
                                              : "") +
                    R"(endif()
# The program lands in build/ under every generator (station.toml's run), also multi-config ones.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}")

add_executable(paperboat-)" +
                    s.name + " main.cpp domain/" + s.id + ".cpp" + c_sources + R"()
target_link_libraries(paperboat-)" +
                    s.name + R"( PRIVATE paperboat::core paperboat::warnings)
target_compile_definitions(paperboat-)" +
                    s.name + R"( PRIVATE
  PAPERBOAT_DESCRIPTOR="${CMAKE_CURRENT_SOURCE_DIR}/descriptor.toml")
)";
  return out;
}

// model.json: what the station's code reads of the model and doesn't hold, so that a changed number, name or picture
// compiles nothing.
std::string model_json(const Spec& s) {
  nlohmann::json connectors = nlohmann::json::object();
  for (const auto& [name, definition] : s.connectors) connectors[name] = to_json(definition);
  nlohmann::json out{
      {"name", s.name},
      {"label", s.label},
      {"description", s.description.empty() ? "Generated from the Modelica model " + s.model : s.description},
      {"icon", s.icon},
      {"connectors", connectors},
      {"numbers", s.numbers}};
  return out.dump(1) + "\n";
}

std::string main_cpp(bool scene, int port) {
  return header("main") + R"(
// The model is domain/model.cpp: a station object with a linked block, whose numbers, names and picture are
// model.json. The descriptor, next to this file, is yours: imports, starters, variables.

#include <paperboat/sdk.hpp>

#include <filesystem>
#include <fstream>
#include <stdexcept>

#include "domain/model.hpp"

int main(int argc, char** argv) {
  static const nlohmann::json json = [] {
    std::ifstream file(std::filesystem::path(PAPERBOAT_DESCRIPTOR).parent_path() / "model.json");
    if (!file)  // a host that gives the module no folder: Julix up to 0.12, Paperboat before 0.10
      throw std::runtime_error(
          "can't read model.json beside descriptor.toml. This station needs Julix 0.13.0 or newer, or Paperboat 0.10.0 "
          "or newer; with one of those, generate the station again if this stays");
    return nlohmann::json::parse(file);
  }();
  static const model::About about = [] {
    model::About a;
    a.name = json.at("name");
    a.label = json.at("label");
    a.description = json.at("description");
    a.icon = json.at("icon").dump();
    for (const auto& [name, definition] : json.at("connectors").items())
      a.connectors.emplace_back(name, definition.dump());
    a.numbers = json.at("numbers").get<decltype(a.numbers)>();
    return a;
  }();
  static const paperboat::Registry registry = [] {
    paperboat::Registry r = paperboat::builtins();
    model::register_model(r, about);
    return r;
  }();
  static const paperboat::Catalog catalog = paperboat::load_descriptor_file(PAPERBOAT_DESCRIPTOR, registry);
  return paperboat::main({.engine = about.name, .catalog = &catalog)" +
         (scene ? ", .view = model::start_view(registry, about.name)" : "") + R"(}, argc, argv,
                         )" +
         std::to_string(port) + R"();
}
)";
}

std::string hpp(bool scene) {
  return header("header") + R"(
#pragma once

#include <map>
#include <string>
#include <utility>
#include <vector>

#include <paperboat/sdk.hpp>

namespace model {

// What model.json has of the model: the station's name, label, picture and connectors, and the model's numbers by the
// names the code reads them by.
struct About {
  std::string name, label, description, icon;                   // icon: JSON
  std::vector<std::pair<std::string, std::string>> connectors;  // each: its name, its JSON
  std::map<std::string, double, std::less<>> numbers;
};

// Adds the station object (and its linked block) to `registry`.
void register_model(paperboat::Registry& registry, const About& about);
)" +
         std::string(
             scene ? "// The view the Station page opens with, after register_model: the model's numbers move it.\n"
                     "nlohmann::json start_view(const paperboat::Registry& registry, const std::string& name);\n"
                   : "") +
         R"(
}  // namespace model
)";
}

std::string connectors_toml(const Spec& s) {
  if (s.connectors.empty()) return {};
  std::string out;
  for (const auto& [cname, cdef] : s.connectors) {
    const nlohmann::json cj = to_json(cdef);
    out += "[connectors." + cname + "]\n";
    out += "kind = " + toml_string(cdef.kind) + "\n";
    out += "handle = " + toml_string(cdef.handle) + "\n";
    if (!cdef.alt.empty()) out += "alt = " + toml_string(cdef.alt) + "\n";
    out += "size = " + std::to_string(cdef.size) + "\n";
    out += "weight = " + cj.at("weight").dump() + "\n";
    if (!cdef.dash.empty() && cdef.dash != "solid") out += "dash = " + toml_string(cdef.dash) + "\n";
    auto vars_line = [&](const char* key, const std::vector<VarUnit>& list) {
      if (list.empty()) return;
      out += std::string(key) + " = [";
      for (std::size_t i = 0; i < list.size(); ++i) {
        out += std::string(i ? ", " : "") + "{ id = " + toml_string(list[i].id) +
               ", unit = " + toml_string(list[i].unit) + " }";
      }
      out += "]\n";
    };
    vars_line("potential", cdef.potential);
    vars_line("flow", cdef.flow);
    vars_line("stream", cdef.stream);
    out += "\n";
  }
  return out;
}

// A rig's block: each port says its name inside the plate (paperboat-ui's view.icon.names), inputs on the left and
// outputs on the right, 16 px apart. The board's pins come first, hollow, and below a line what is no pin. The model's
// drawing is made as small as the room above the line and stands there, between the pins' names.
nlohmann::json pin_icon(const nlohmann::json& drawing, const std::vector<IconPort>& ports, const Spec& s) {
  constexpr double kPad = 8, kRow = 16, kLetter = 7.5;  // px: the plate's margin, a port's row, a letter of a name
  std::vector<IconPort> pins[2], others[2];             // on the left, on the right
  std::size_t letters = 0;                              // of the longest pin's name
  for (const bool out : {false, true})
    for (const Port& p : out ? s.outputs : s.inputs) {
      IconPort port = *std::ranges::find(ports, p.id, &IconPort::id);
      port.side = out ? "right" : "left";
      if (!p.pin.empty()) {
        port.variant = "hollow";
        letters = std::max(letters, p.id.size());
      }
      (p.pin.empty() ? others : pins)[out].push_back(std::move(port));
    }
  const double pin_rows = static_cast<double>(std::max(pins[0].size(), pins[1].size()));
  const double other_rows = static_cast<double>(std::max(others[0].size(), others[1].size()));
  const double gap = other_rows > 0 ? 8 : 0, below = kRow * other_rows;
  const int h = static_cast<int>(std::ceil((kPad + std::max(kRow * pin_rows, 48.0) + gap + below) / 56));
  const double height = 56.0 * h, above = height - kPad - gap - below;  // a plate's cell is 64 by 56 px
  const double was_w = 64.0 * drawing.value("w", 1) - 2 * kPad, was_h = 56.0 * drawing.value("h", 1) - 2 * kPad;
  const double scale = std::min(1.0, (above - 4) / was_h);
  const int w =
      std::max(1, static_cast<int>(std::ceil((20 + 2 * kLetter * static_cast<double>(letters) + was_w * scale) / 64)));
  // on the icon's grid: 0 to 100 in steps of 5
  const auto grid = [](double v) { return std::clamp(5 * static_cast<int>(std::lround(v / 5)), 0, 100); };
  const auto x = [&](double was) {
    const double px = 32.0 * w - was_w * scale / 2 + was / 100 * was_w * scale;
    return grid(100 * (px - kPad) / (64.0 * w - 2 * kPad));
  };
  const auto y = [&](double was) {
    const double px = 4 + (above - was_h * scale) / 2 + was / 100 * was_h * scale;
    return grid(100 * (px - kPad) / (height - 2 * kPad));
  };

  nlohmann::json out = drawing, shapes = nlohmann::json::array(), placed = nlohmann::json::array();
  for (nlohmann::json shape : drawing.value("g", nlohmann::json::array())) {
    if (shape.contains("p")) {
      for (auto& point : shape["p"]) point = {x(point.at(0).get<double>()), y(point.at(1).get<double>())};
    } else {
      const double left = shape.value("x", 0.0), top = shape.value("y", 0.0);
      if (shape.contains("w")) {
        shape["w"] = std::max(5, x(left + shape.value("w", 0.0)) - x(left));
        shape["h"] = std::max(5, y(top + shape.value("h", 0.0)) - y(top));
      }
      shape["x"] = x(left), shape["y"] = y(top);
    }
    shapes.push_back(std::move(shape));
  }
  const auto row = [&](std::vector<IconPort>& list, double first) {  // `first`: the px of the first port's row
    for (std::size_t i = 0; i < list.size(); ++i) {
      list[i].at = grid(100 * (first + kRow * static_cast<double>(i) - 1) / height);
      placed.push_back(to_json(list[i]));
    }
  };
  const double pins_at = 4 + (above - kRow * pin_rows) / 2 + kRow / 2;
  const double others_at = 4 + above + gap + kRow / 2;
  for (auto& side : pins) row(side, pins_at);
  for (auto& side : others) row(side, others_at);
  if (other_rows > 0) {
    const int line = grid(100 * (4 + above + gap / 2 - kPad) / (height - 2 * kPad));
    shapes.push_back({{"t", "line"}, {"p", {{0, line}, {100, line}}}, {"stroke", "muted"}, {"weight", "thin"}});
  }
  out["w"] = w, out["h"] = h, out["names"] = true, out["g"] = std::move(shapes), out["ports"] = std::move(placed);
  return out;
}

std::string descriptor(const Spec& s, bool scene = false) {
  std::string nodes =
      "  { id = " + toml_string(s.name + "-1") + ", type = " + toml_string(s.name) + ", pos = [260, 0] },\n";
  std::string edges;
  int y = 0;
  for (const auto& p : s.inputs) {
    // With a board, no input has a Step: 1 may be far outside what the rig takes (articula#1062). A pin is wired on the
    // block (with nothing on it the pin is low), and another input left unwired is 0, whatever its start value.
    if (s.pins) break;
    const std::string from = "step-" + p.id;
    nodes += "  { id = " + toml_string(from) + ", type = \"step\", pos = [0, " + std::to_string(y) + "] },\n";
    edges += "  { from = [" + toml_string(from) + ", \"y\"], to = [" + toml_string(s.name + "-1") + ", " +
             toml_string(p.id) + "] },\n";
    y += 120;
  }
  y = 0;
  for (const auto& p : s.outputs) {
    nodes +=
        "  { id = " + toml_string("graph-" + p.id) + ", type = \"graph\", pos = [520, " + std::to_string(y) + "] },\n";
    edges += "  { from = [" + toml_string(s.name + "-1") + ", " + toml_string(p.id) + "], to = [" +
             toml_string("graph-" + p.id) + ", \"in\"] },\n";
    y += 120;
  }
  return "# " + s.label +
         " as a Paperboat station, generated by `articula generate` from\n"
         "# modelica/" +
         s.label +
         ".mo. Written once: edit it freely, generate leaves it alone.\n"
         "# The " +
         s.label + " station object is domain/" + s.id +
         ".cpp (its props: the model's\n"
         "# parameters and fixed starts); each one spawns a linked block on the Flow page.\n"
         "domain = " +
         toml_string(s.name) + "\nimport = [\"signal\", \"math\", \"board\"" + (s.pins ? ", \"pins\"" : "") + "]\n\n" +
         connectors_toml(s) +
         (scene ? "# Its MultiBody shapes draw in the Station's 3D scene.\n[station]\nview = \"scene\"\nobjects = ["
                : "# A model has no geometry of its own: the Station shows its objects as a graph.\n"
                  "[station]\nview = \"graph\"\nobjects = [") +
         "\n  { id = " + toml_string(s.name + "-1") + ", type = " + toml_string(s.name) +
         " },\n]\n\n"
         "# Starter: " +
         (s.pins ? "every input left unwired" : "a step on each input") +
         ", a graph on each output.\n[graph]\nnodes = [\n" + nodes + "]\nedges = [\n" + edges + "]\n";
}

std::string station_toml(const Spec& s, int port) {
  return "[station]\nformat = 0\nname = " + toml_string(s.name) +
         "\nversion = \"0.1.0\"\nengine = \">=" + std::string(s.pin_ports() ? "0.19" : "0.1") +
         "\"\n"
         "language = \"cpp\"\nrun = \"build/paperboat-" +
         s.name + "\"\nport = " + std::to_string(port) + "\ndescriptor = \"descriptor.toml\"\n";
}

std::string readme(const Spec& s, const GenerateResult& r) {
  std::string ins, outs;
  for (const auto& p : s.inputs) ins += (ins.empty() ? "" : ", ") + p.id;
  for (const auto& p : s.outputs) outs += (outs.empty() ? "" : ", ") + p.id;
  return "# " + s.name + "-cpp\n\n" + s.model +
         " (Modelica) as a Paperboat station, generated by\n"
         "`articula generate modelica/" +
         s.label + ".mo --out .` (path: " + r.path +
         ").\n\n"
         "- Station: one `" +
         s.name +
         "` object; its props are the model's parameters and fixed starts.\n"
         "- model.json: the model's numbers, names and picture, which the code in domain/ reads. An export "
         "after "
         "a change of only those compiles nothing.\n"
         "- Flow: its linked block takes " +
         (ins.empty() ? "nothing" : ins) + " and gives " + (outs.empty() ? "nothing" : outs) +
         ".\n\nRegenerate after editing the `.mo`; `descriptor.toml`, `station.toml` and this file are\n"
         "written once and kept.\n";
}

// --- omc ---

// A MultiBody model's shapes (visual_shapes(), crefs left as names): translateModel with -d=visxml writes
// <prefix>_visual.xml, nothing compiled. Empty for a model without MultiBody.
struct Multibody {
  nlohmann::json shapes = nlohmann::json::array();
  Starts starts;  // omc's initial problem, for the closed chains: a 0-length run, made when the first one is asked
};
Multibody multibody_shapes(Omc& omc, const std::string& model, const std::string& label) {
  Multibody m;
  if (parse_value(omc.call("list(" + model + ")")).atom.find("MultiBody") == std::string::npos) return m;
  const std::string prefix = label + "_visual";
  const fs::path file = fs::path(omc.workdir()) / (prefix + "_visual.xml");
  std::error_code ec;
  fs::remove(file, ec);  // an earlier export's
  nlohmann::json set;
  RunFlags flags = own_flags(omc, model, set);
  // The closed chains' starts are read from that run's result: the protected variables too, whatever the model's own
  // filter would leave out of a run.
  std::erase_if(flags.more, [](const std::string& flag) { return flag.starts_with("-variableFilter"); });
  if (std::ranges::find(flags.more, "-emit_protected") == flags.more.end()) flags.more.emplace_back("-emit_protected");
  {
    const auto alone = omc.alone();  // the option is omc's, for every call
    const Omc::Undo option(omc, "setCommandLineOptions(\"-d=-visxml\")");
    omc.call("setCommandLineOptions(\"-d=visxml\")");
    omc.call("translateModel(" + model + ", fileNamePrefix=\"" + prefix + "\")", Omc::kToItsEnd);
    omc.errors();
  }
  m.starts = [&omc, model, prefix, text = flags.text(),
              result = std::optional<std::string>()](const std::string& name) mutable -> std::optional<double> {
    if (name.starts_with("$")) return std::nullopt;  // omc's own, which its result doesn't have
    if (!result) {
      const std::string answer =
          omc.call("simulate(" + model + ", stopTime=0.0, numberOfIntervals=1, fileNamePrefix=\"" + prefix +
                       "\", simflags=" + quote(text) + ")",
                   Omc::kToItsEnd);
      const auto at = answer.find("resultFile = \"");
      result = at == std::string::npos ? "" : answer.substr(at + 14, answer.find('"', at + 14) - at - 14);
      omc.errors();
    }
    if (result->empty()) return std::nullopt;
    const auto value = number(parse_value(omc.call("val(" + name + ", 0.0, \"" + *result + "\")")).atom);
    omc.errors();
    return value;
  };
  if (!fs::is_regular_file(file, ec)) return m;  // none of its parts draws anything
  m.shapes = visual_shapes(read_file(file), [](const std::string& c) { return nlohmann::json(c); });
  // take_meshes() asks a mesh's `extra` as a number: one a variable gives is read at the start
  for (auto& sh : m.shapes)
    if (shape_in(sh["type"]) == ShapeIn::mesh && sh["extra"].is_string())
      if (const auto v = m.starts(sh["extra"].get<std::string>())) sh["extra"] = *v;
  return m;
}

// The meshes among a model's shapes, for the station to have in its own folder: each shape gets its `src` there, whether
// the file has colours (`coloured`), and `as_is` when its `extra` leaves the file's numbers as they are. Answers the
// files by their place in the station. Throws when a mesh isn't there: a station without it would look finished.
struct MeshFile {
  fs::path mesh;     // the one that needs it
  std::string file;  // its name from that one's folder
};
std::map<std::string, MeshFile> take_meshes(Omc& omc, nlohmann::json& shapes, std::vector<std::string>& notices) {
  std::map<std::string, MeshFile> taken;
  std::map<std::string, nlohmann::json> seen;  // an address's `src` and `coloured`: many shapes may be one file
  for (auto& sh : shapes) {
    const std::string shape = sh["ident"], address = sh["type"];
    if (shape.starts_with("world.")) continue;
    const ShapeIn in = shape_in(address);
    if (in == ShapeIn::other_file)
      notices.push_back(
          words("articula.msg.shape-as-box", {{"shape", shape}, {"address", address}, {"why", kOtherFile}}));
    if (in != ShapeIn::mesh) continue;
    nlohmann::json& found = seen[address];
    if (found.empty()) try {
        const fs::path mesh = shape_file(omc, address);
        if (mesh_bytes(mesh, mesh.filename().string()).size() >= kMeshMost)
          throw NotDrawn("it is over 200 MB, the most a view shows");
        std::vector<std::string> files = {mesh.filename().string()};
        std::string lost;
        for (const auto& file : files_beside(mesh)) {
          std::error_code ec;
          if (fs::is_regular_file(mesh.parent_path() / file, ec)) files.push_back(file);
          else lost += (lost.empty() ? "" : ", ") + file;
        }
        // meshes/, or meshes/2/ and so on when another folder's file has a name there already; Arm.stl is arm.stl on a
        // Mac and on Windows, where the station may be unpacked
        const auto same = [](std::string_view a, std::string_view b) {
          const auto small = [](unsigned char c) { return std::tolower(c); };
          return std::ranges::equal(a, b, {}, small, small);
        };
        std::string at;
        for (int n = 1; at.empty(); ++n) {
          const std::string folder = n == 1 ? "meshes/" : "meshes/" + std::to_string(n) + "/";
          const bool free = std::ranges::none_of(taken, [&](const auto& other) {
            return other.second.mesh.parent_path() != mesh.parent_path() &&
                   std::ranges::any_of(files, [&](const auto& file) { return same(other.first, folder + file); });
          });
          if (free) at = folder;
        }
        for (const auto& file : files) taken.try_emplace(at + file, MeshFile{mesh, file});
        if (!lost.empty())
          notices.push_back(
              words("articula.msg.shape-drawn-without", {{"shape", shape}, {"address", address}, {"why", lost}}));
        found = {{"src", at + files.front()}, {"coloured", mesh_has_colours(mesh)}};
      } catch (const std::runtime_error& e) {
        throw say("articula.msg.shape-not-drawn", {{"shape", shape}, {"address", address}, {"why", e.what()}});
      }
    sh.update(found);
    sh["as_is"] = !sh["extra"].is_number() || sh["extra"] == 0.0;  // its sizes still frame the camera
  }
  return taken;
}

std::string ok_call(Omc& omc, const std::string& expr, std::optional<std::chrono::milliseconds> timeout = {}) {
  const auto turn = omc.alone();  // a refusal's reason is read by a second call
  std::string out = timeout ? omc.call(expr, *timeout) : omc.call(expr);
  if (out == "false" || out.empty()) {
    const std::string e = omc.errors();
    throw GenerateError(expr.substr(0, expr.find('(')) + " failed" + (e.empty() ? "" : ": " + e));
  }
  return out;
}

// An external function's annotation as getExternalFunctionSpecification prints it, `annotation(Include = "…",
// Library = {"a", "b"})`: each modifier's string values, unescaped. Values of other kinds are skipped.
std::map<std::string, std::vector<std::string>> annotation_values(std::string_view text) {
  std::map<std::string, std::vector<std::string>> out;
  std::size_t i = text.find("annotation(");
  if (i == std::string_view::npos) return out;
  i += 11;
  const auto space = [&] {
    while (i < text.size() && std::isspace(static_cast<unsigned char>(text[i]))) ++i;
  };
  const auto string = [&] {  // at the opening quote
    std::string s;
    for (++i; i < text.size() && text[i] != '"'; ++i) {
      if (text[i] == '\\' && i + 1 < text.size()) {
        const char c = text[++i];
        s += c == 'n' ? '\n' : c == 't' ? '\t' : c;
      } else {
        s += text[i];
      }
    }
    ++i;
    return s;
  };
  while (i < text.size()) {
    space();
    std::size_t k = i;
    while (k < text.size() && (std::isalnum(static_cast<unsigned char>(text[k])) || text[k] == '_' || text[k] == '.'))
      ++k;
    const std::string key(text.substr(i, k - i));
    i = k;
    space();
    if (key.empty() || i >= text.size() || text[i] != '=') break;
    ++i;
    space();
    std::vector<std::string>& values = out[key];
    int depth = 0;
    for (; i < text.size(); ++i) {  // the value, up to the next modifier
      const char c = text[i];
      if (c == '"') {
        values.push_back(string());
        --i;
        continue;
      }
      if (c == '(' || c == '{' || c == '[') ++depth;
      else if ((c == ')' || c == '}' || c == ']') && depth-- == 0) break;
      else if (c == ',' && depth == 0) break;
    }
    if (i >= text.size() || text[i] == ')') break;
    ++i;
  }
  return out;
}

// The quoted #include in a line of C (`# include "x.h"`), or "".
std::string quoted_include(std::string_view line) {
  std::string l = trim(line);
  if (!l.starts_with("#")) return {};
  l = trim(std::string_view(l).substr(1));
  if (!l.starts_with("include")) return {};
  l = trim(std::string_view(l).substr(7));
  if (!l.starts_with("\"")) return {};
  const std::size_t close = l.find('"', 1);
  return close == std::string::npos ? std::string() : l.substr(1, close - 1);
}

// The MSL's C libraries (Modelica/Resources/C-Sources/readme.txt), each its files there (articula#231). ModelicaIO,
// ModelicaMatIO and zlib (none listed) read and write files: the tables reach them only for a table on a file, which
// kMslPrefix compiles out.
const std::map<std::string, std::vector<std::string>> kMslLibraries = {
    {"ModelicaExternalC", {"ModelicaFFT.c", "ModelicaInternal.c", "ModelicaRandom.c", "ModelicaStrings.c"}},
    {"ModelicaStandardTables", {"ModelicaStandardTables.c", "ModelicaStandardTablesUsertab.c"}},
    {"ModelicaIO", {}},
    {"ModelicaMatIO", {}},
    {"zlib", {}}};

// What each MSL C file is compiled with, its own switches (C-Sources): a station's module has no file system, no
// clock and no process id, and its tables come from the model (usertab() says it has none).
constexpr const char* kMslPrefix =
    "/* Articula (articula#231): a station's module has no file access, no clock and no process id, so the MSL's C is "
    "built\n"
    "   without them, as its own switches allow. */\n"
    "#define NO_FILE_SYSTEM\n#define NO_TIME\n#define NO_PID\n#define DUMMY_FUNCTION_USERTAB\n\n";

// After ModelicaStandardTables.c (articula#258): a CombiTimeTable's event state, which its nextTimeEvent moves and its
// values read, saved and put back by the station's on_event, so a failed event leaves the table as it found it, as
// the run leaves the discrete state. Six doubles each (kTableState); the counters are small integers, exact as doubles.
constexpr const char* kMslTablesSuffix = R"c(
/* Articula (articula#258): a CombiTimeTable's event state (the interval its time events reached, its event counter,
   the time of its last call, its periodic offset and its last row), saved before an event and put back when the event
   fails, so the retried event reads the table as one that never failed. A state saved before the first time event
   frees the intervals that event found, which the next one finds again. */
void Articula_CombiTimeTable_saveState(void* _tableID, double* state);
void Articula_CombiTimeTable_restoreState(void* _tableID, const double* state);

void Articula_CombiTimeTable_saveState(void* _tableID, double* state) {
    const CombiTimeTable* tableID = (const CombiTimeTable*)_tableID;
    if (NULL == tableID) {
        return;
    }
    state[0] = (double)tableID->nEvent;
    state[1] = tableID->preNextTimeEvent;
    state[2] = tableID->preNextTimeEventCalled;
    state[3] = (double)tableID->eventInterval;
    state[4] = tableID->tOffset;
    state[5] = (double)tableID->last;
}

void Articula_CombiTimeTable_restoreState(void* _tableID, const double* state) {
    CombiTimeTable* tableID = (CombiTimeTable*)_tableID;
    if (NULL == tableID) {
        return;
    }
    tableID->nEvent = (size_t)state[0];
    tableID->preNextTimeEvent = state[1];
    tableID->preNextTimeEventCalled = state[2];
    tableID->eventInterval = (size_t)state[3];
    tableID->tOffset = state[4];
    tableID->last = (size_t)state[5];
    if (0 == tableID->nEvent && NULL != tableID->intervals) {
        free(tableID->intervals);
        tableID->intervals = NULL;
    }
}
)c";

// Finds each external "C" function's C through omc (F4, articula#184), which reads every library wherever it lies:
// its Include and each file that includes by a quoted #include, found beside the including file or in its
// IncludeDirectory (default modelica://<top>/Resources/Include); and each Library's <name>.c, in its SourceDirectory
// (default modelica://<top>/Resources/Source, or Resources/C-Sources, where the MSL keeps its own), with what it
// includes. Each file is copied under <top>/include/ or <top>/lib/ in domain/externals/, its includes pointed at the
// copies; an included .c is renamed .c.inc, so only a Library's sources are compiled on their own. A Library with no
// C source is a binary only: its function is refused, naming it. libm ("m") is the C library's own. So is a function
// whose C includes a file that lies outside those folders: the station would build from this computer's file (or not
// at all in the build image), and the module's sources hash wouldn't cover it.
void find_c(Omc& omc, Externals& ex) {
  struct Root {
    std::string dir, prefix;  // as omc sees it; under domain/externals/
  };
  const auto file_of = [&](const std::string& uri) {
    std::string p = parse_value(omc.call("uriToFilename(" + quote(uri) + ")")).atom;
    omc.errors();
    return p;
  };
  const auto exists = [&](const std::string& p) {
    if (p.empty()) return false;
    const bool yes = trim(omc.call("regularFileExists(" + quote(p) + ")")) == "true";
    omc.errors();
    return yes;
  };
  std::map<std::string, std::set<std::string>> needs;      // a copied file → the copies it includes
  std::map<std::string, std::vector<std::string>> strays;  // a copied file → what it includes from outside every root
  std::vector<std::string> stray;  // the same for the text rewrite() is given (each file's own, while it is rewritten)
  // `text` with each quoted #include found pointed at its copy (copied first), from a file in omc's `from` (or none)
  // copied to `at` (a folder under domain/externals/); `deps` gets the copies it includes.
  std::function<std::string(const std::string&, const std::string&, const std::string&, const std::vector<Root>&,
                            std::set<std::string>&)>
      rewrite = [&](const std::string& text, const std::string& from, const std::string& at,
                    const std::vector<Root>& roots, std::set<std::string>& deps) {
        std::string out;
        std::istringstream lines(text);
        for (std::string line; std::getline(lines, line);) {
          const std::string x = quoted_include(line);
          std::string copy;
          if (!x.empty()) {
            std::string outside;  // the first file found that lies in no root
            std::vector<std::pair<std::string, const Root*>> tries;
            if (!from.empty()) tries.emplace_back((fs::path(from) / x).lexically_normal().generic_string(), nullptr);
            for (const auto& r : roots)
              if (!r.dir.empty()) tries.emplace_back((fs::path(r.dir) / x).lexically_normal().generic_string(), &r);
            for (const auto& [p, root] : tries) {
              if (!exists(p)) continue;
              for (const auto& r : roots) {  // the root it lies in, beside the including file too
                if (r.dir.empty()) continue;
                const std::string rel = fs::path(p).lexically_relative(r.dir).generic_string();
                if (rel.empty() || rel.starts_with("..")) continue;
                copy = r.prefix + "/" + rel + (rel.ends_with(".c") ? ".inc" : "");
                break;
              }
              if (copy.empty()) {  // outside every root: refused, unless another try finds it inside one
                if (outside.empty()) outside = p;
                continue;
              }
              if (!ex.files.contains(copy)) {
                ex.files[copy] = "";  // an include loop stops here
                std::set<std::string> mine;
                const std::string text_of = parse_value(omc.call("readFile(" + quote(p) + ")")).atom;
                omc.errors();
                std::vector<std::string> theirs = std::exchange(stray, {});
                ex.files[copy] = rewrite(text_of, fs::path(p).parent_path().generic_string(),
                                         fs::path(copy).parent_path().generic_string(), roots, mine);
                needs[copy] = std::move(mine);
                strays[copy] = std::exchange(stray, std::move(theirs));
              }
              break;
            }
            if (copy.empty() && !outside.empty()) stray.push_back("\"" + x + "\" (" + outside + ")");
            if (copy.empty() && x == "ModelicaUtilities.h") {  // the tool's to give, when the library has none
              copy = "ModelicaUtilities.h";
              ex.files[copy] = kModelicaUtilitiesH;
            }
          }
          if (copy.empty()) {
            out += line + "\n";
            continue;
          }
          deps.insert(copy);
          const std::string to = at.empty() ? copy : fs::path(copy).lexically_relative(at).generic_string();
          const std::size_t open = line.find('"');
          out += line.substr(0, open + 1) + to + line.substr(line.find('"', open + 1)) + "\n";
        }
        return out;
      };
  const auto closure = [&](std::set<std::string> files) {
    for (std::vector<std::string> todo(files.begin(), files.end()); !todo.empty();) {
      const std::string f = todo.back();
      todo.pop_back();
      if (const auto it = needs.find(f); it != needs.end())
        for (const auto& n : it->second)
          if (files.insert(n).second) todo.push_back(n);
    }
    return files;
  };
  for (auto& [name, f] : ex.functions) {
    if (f.why || f.language != "C") continue;
    const OmValue spec = parse_value(omc.call("getExternalFunctionSpecification(" + name + ")"));
    omc.errors();
    auto ann = annotation_values(spec.is_list && spec.size() > 4 ? spec[4].atom : std::string());
    const std::string top = name.substr(0, name.find('.'));
    const auto first = [&](const char* key, const std::string& otherwise) {
      return ann[key].empty() ? otherwise : ann[key].front();
    };
    const std::string include_uri = first("IncludeDirectory", "modelica://" + top + "/Resources/Include");
    std::vector<std::string> source_uris = {"modelica://" + top + "/Resources/Source",
                                            "modelica://" + top + "/Resources/C-Sources"};
    if (!ann["SourceDirectory"].empty()) source_uris.insert(source_uris.begin(), ann["SourceDirectory"].front());
    std::vector<Root> roots = {{file_of(include_uri), top + "/include"}};
    std::vector<std::string> source_dirs;
    for (const auto& uri : source_uris) {
      source_dirs.push_back(file_of(uri));
      roots.push_back({source_dirs.back(), top + "/lib"});
    }
    std::set<std::string> deps;
    stray.clear();
    for (const auto& s : ann["Include"]) f.include += rewrite(s, {}, {}, roots, deps);
    const auto& libs = ann["Library"];
    const bool tables =
        top == "Modelica" && std::find(libs.begin(), libs.end(), "ModelicaStandardTables") != libs.end();
    for (const auto& lib : libs) {
      if (lib == "m") continue;
      // The MSL's libraries (articula#231): several files each, by its C-Sources/readme.txt
      const auto msl = top == "Modelica" ? kMslLibraries.find(lib) : kMslLibraries.end();
      if (msl != kMslLibraries.end() && msl->second.empty()) {  // ModelicaIO, ModelicaMatIO, zlib: the files' own
        if (tables) continue;  // the tables' C reaches them only to read a table from a file, compiled out
        f.why = "its library " + lib + " reads and writes files, and a station's module has no file access";
        break;
      }
      const std::vector<std::string> files =
          msl != kMslLibraries.end() ? msl->second : std::vector<std::string>{lib + ".c"};
      std::string found;
      for (std::size_t k = 0; k < source_dirs.size() && found.empty(); ++k) {
        if (source_dirs[k].empty() || !exists((fs::path(source_dirs[k]) / files.front()).generic_string())) continue;
        for (const auto& file : files) {
          const std::string p = (fs::path(source_dirs[k]) / file).generic_string();
          found = top + "/lib/" + fs::path(p).lexically_relative(source_dirs[k]).generic_string();
          if (!ex.files.contains(found)) {
            ex.files[found] = "";
            std::set<std::string> mine;
            std::vector<std::string> theirs = std::exchange(stray, {});
            const std::string text = parse_value(omc.call("readFile(" + quote(p) + ")")).atom;
            omc.errors();
            if (text.empty()) throw GenerateError("can't read " + p + ", " + lib + "'s C (" + f.name + ")");
            // its own folder's root first, so what it includes beside it lands beside it
            std::vector<Root> its = roots;
            std::rotate(its.begin(), its.begin() + static_cast<std::ptrdiff_t>(1 + k),
                        its.begin() + static_cast<std::ptrdiff_t>(2 + k));
            ex.files[found] =
                (msl != kMslLibraries.end() ? std::string(kMslPrefix) : std::string()) +
                rewrite(text, fs::path(p).parent_path().generic_string(),
                        fs::path(found).parent_path().generic_string(), its, mine) +
                (msl != kMslLibraries.end() && file == "ModelicaStandardTables.c" ? std::string(kMslTablesSuffix)
                                                                                  : std::string());
            needs[found] = std::move(mine);
            strays[found] = std::exchange(stray, std::move(theirs));
          }
          ex.sources.insert(found);
          deps.insert(found);
        }
      }
      if (found.empty()) {
        std::string where;
        for (const auto& uri : source_uris) where += (where.empty() ? "" : ", ") + uri;
        f.why = "its library " + lib + " comes as a binary only (no " + files.front() + " in " + where +
                "), and the ODE path compiles an external function from its C sources";
        break;
      }
    }
    f.files = closure(deps);
    for (const auto& file : f.files)
      if (const auto it = strays.find(file); it != strays.end())
        stray.insert(stray.end(), it->second.begin(), it->second.end());
    if (!f.why && !stray.empty())
      f.why = "its C includes " + stray.front() + ", outside " + top +
              "'s include and source folders, and the station carries only what lies in them";
  }
}

std::set<std::string> class_names(Omc& omc) {
  std::set<std::string> out;
  for (const auto& v : parse_value(omc.call("getClassNames()")).items) out.insert(v.atom);
  return out;
}

// Whether `model` needs the MSL: its top-level class's `uses` names Modelica, or `source` spells a
// Modelica.* name. A model that uses neither checks without it (no library download, no errors).
bool needs_msl(Omc& omc, const fs::path& source, const std::string& model) {
  const OmValue uses = parse_value(omc.call("getUses(" + model.substr(0, model.find('.')) + ")"));
  for (const auto& u : uses.items)
    if (u.is_list && u.size() > 0 && u[0].atom == "Modelica") return true;
  return read_file(source).find("Modelica.") != std::string::npos;
}

// Loads `source` (its package first, when it is in one) and the MSL when the model uses it; returns
// the model to use.
std::string load(Omc& omc, const fs::path& source, const std::string& model) {
  if (!fs::is_regular_file(source)) throw GenerateError("no such file: " + source.string());
  const std::set<std::string> before = class_names(omc);
  try {
    load_class_file(omc, fs::absolute(source));
  } catch (const OmcError& e) {
    throw GenerateError(e.what());
  }
  std::string found = model;
  if (found.empty()) {
    std::vector<std::string> fresh;
    for (const auto& n : class_names(omc))
      if (!before.contains(n)) fresh.push_back(n);
    // In a package the file's class is `Pkg.….Name`, not the fresh top-level `Pkg`.
    if (fs::exists(fs::absolute(source).parent_path() / "package.mo")) found = class_in_file(omc, fs::absolute(source));
    else if (fresh.size() == 1) found = fresh.front();
    if (found.empty()) {
      std::string list;
      for (const auto& n : fresh) list += " " + n;
      throw GenerateError(fresh.empty() ? "no new class in " + source.string() + " (already loaded? pass --model)"
                                        : "pick one with --model:" + list);
    }
  }
  const std::vector<fs::path> beside = load_named(omc);
  const auto uses_msl = [](const fs::path& file) { return read_file(file).find("Modelica.") != std::string::npos; };
  if (!class_names(omc).contains("Modelica") &&
      (needs_msl(omc, source, found) || std::ranges::any_of(beside, uses_msl)))
    ok_call(omc, "loadModel(Modelica)");
  return found;
}

// The top-level components in order, and those marked
// annotation(__paperboat(probe = true)).
std::set<std::string> probes(Omc& omc, const std::string& model, std::vector<std::string>& components) {
  std::set<std::string> out;
  const OmValue comps = parse_value(omc.call("getComponents(" + model + ")"));
  for (const auto& c : comps.items)
    if (c.size() > 1) components.push_back(c[1].atom);
  for (const Declared& c : declared_in(omc, model))
    if (c.annotation.find("__paperboat") != std::string::npos && c.annotation.find("probe=true") != std::string::npos)
      out.insert(c.name);
  return out;
}

// The parameters of the model's parts that the model itself sets, as `motor.R`: in a part's declaration, or in the
// `extends` of a class that it builds on. One left at its class's default isn't among them, nor a `final` one.
void set_on_parts(const nlohmann::json& of, std::set<std::string>& out) {
  const auto take = [&](const std::string& part, const nlohmann::json& modifiers) {
    if (!modifiers.is_object()) return;
    for (const auto& [name, value] : modifiers.items()) {
      // `{"v": {"start": "1"}}` gives v's start and no value
      const bool given = !value.is_object() || (value.contains("$value") && !value.value("final", false));
      if (given && name != "$value") out.insert(part + "." + name);
    }
  };
  for (const auto& e : of.value("elements", nlohmann::json::array())) {
    const std::string kind = e.value("$kind", "");
    const auto modifiers = e.find("modifiers");
    if (kind == "extends") {
      if (const auto base = e.find("baseClass"); base != e.end() && base->is_object()) set_on_parts(*base, out);
      if (modifiers != e.end() && modifiers->is_object())
        for (const auto& [part, inside] : modifiers->items()) take(part, inside);
    } else if (kind == "component" && modifiers != e.end()) {
      take(e.value("name", ""), *modifiers);
    }
  }
}

std::set<std::string> set_on_parts(Omc& omc, const std::string& model) {
  std::set<std::string> out;
  try {
    set_on_parts(nlohmann::json::parse(parse_value(omc.call("getModelInstance(" + model + ")")).atom), out);
  } catch (const nlohmann::json::exception&) {}  // an instance that omc can't give: no part's value is a prop
  omc.errors();
  return out;
}

// A line of the flat model that declares a public parameter with its number, `  parameter Real motor.R(…) = 8.0 "…";`,
// read as part_settings' entry; nothing for any other line, as one that is `final` or `protected`.
std::optional<nlohmann::json> flat_parameter(std::string_view line) {
  constexpr std::string_view lead = "  parameter ";
  if (!line.starts_with(lead)) return std::nullopt;
  line.remove_prefix(lead.size());
  const std::string_view type = line.substr(0, line.find(' '));
  if (type != "Real" && type != "Integer" && type != "Boolean") return std::nullopt;
  line.remove_prefix(std::min(type.size() + 1, line.size()));
  std::size_t end = 0;  // of the name, which a quoted one may hold anything in
  for (bool quoted = false;
       end < line.size() && (quoted || std::string_view("( ;").find(line[end]) == std::string_view::npos); ++end)
    quoted = quoted != (line[end] == '\'');
  std::size_t at = end;  // past its attributes
  if (at < line.size() && line[at] == '(') {
    int depth = 0;
    for (bool quoted = false; at < line.size(); ++at) {
      const char c = line[at];
      if (quoted && c == '\\') ++at;
      else if (c == '"') quoted = !quoted;
      else if (!quoted && c == '(') ++depth;
      else if (!quoted && c == ')' && --depth == 0) break;
    }
    at = std::min(at + 1, line.size());
  }
  const std::string_view attributes = line.substr(end, at - end), rest = line.substr(at);
  if (!rest.starts_with(" = ")) return std::nullopt;
  const auto value = number(rest.substr(3, rest.substr(3).find_first_of(" ;")));
  if (!value) return std::nullopt;
  nlohmann::json out{{"name", std::string(line.substr(0, end))}};
  if (type == "Boolean") out["value"] = *value != 0;
  else out["value"] = *value;
  constexpr std::string_view unit = "unit = \"";  // `displayUnit` has a capital
  if (auto from = attributes.find(unit); from != std::string_view::npos) {
    from += unit.size();
    out["unit"] = std::string(attributes.substr(from, attributes.find('"', from) - from));
  }
  return out;
}

// omc's front end evaluates a parameter that decides the model's structure (an if-equation's condition, as
// LimPID's check of y_start against yMax), with every parameter its binding reads, up to the model's own: the
// flat model has them `final`, their values folded in, and a prop for one would change nothing (#179). A copy
// of the class, `model` = the copy, marks the model's own folded Real parameters annotation(Evaluate = false),
// so omc keeps them parameters and the bindings that read them (`kept`); one it must evaluate all the same (a
// conditional component's condition) stays folded (`fixed`), as do folded Integer and Boolean ones. The model
// itself, in omc and on disk, is left as it is; the copy goes with this object. The export runs on the
// workspace's own omc, so for its length the class's package holds the copy too; ops are handled one at a time,
// so nothing saves the package meanwhile.
struct Unfolded {
  Omc& omc;
  std::string model, copy;
  std::set<std::string> kept, fixed;
  Unfolded(Omc& o, std::string m) : omc(o), model(std::move(m)) {}
  Unfolded(const Unfolded&) = delete;
  Unfolded& operator=(const Unfolded&) = delete;
  // Never throws: it runs while an export that omc stopped (cancelled, timed out, shutting down) unwinds, and a
  // throw there would end the server. An omc that can't answer has lost the copy with its session.
  ~Unfolded() {
    if (copy.empty()) return;
    { const Omc::Undo made(omc, "deleteClass(" + copy + ")"); }
    try {
      omc.errors();
    } catch (const std::exception&) {}
  }
};

// The model's own parameters a flat model has `final`, each with its base type (Real, Integer, Boolean, …).
std::map<std::string, std::string> final_parameters(std::string_view flat,
                                                    const std::map<std::string, std::string>& own) {
  std::map<std::string, std::string> out;
  std::size_t at = 0;
  while (at < flat.size()) {
    std::size_t end = flat.find('\n', at);
    if (end == std::string_view::npos) end = flat.size();
    const std::string line = trim(flat.substr(at, end - at));
    at = end + 1;
    constexpr std::string_view lead = "final parameter ";
    if (!line.starts_with(lead)) continue;
    const std::size_t type_end = line.find(' ', lead.size());
    if (type_end == std::string::npos) continue;
    std::size_t k = type_end + 1;
    while (k < line.size() && (std::isalnum(static_cast<unsigned char>(line[k])) || line[k] == '_')) ++k;
    const std::string name = line.substr(type_end + 1, k - type_end - 1);
    if (own.contains(name)) out[name] = line.substr(lead.size(), type_end - lead.size());
  }
  return out;
}

void unfold(Unfolded& u) {
  Omc& omc = u.omc;
  // The model's own public parameters, not final and not Evaluate = true: their declared types.
  std::map<std::string, std::string> type_of;
  const OmValue comps = parse_value(omc.call("getComponents(" + u.model + ")"));
  for (const OmValue& c : comps.items) {
    if (c.size() < 9 || c[3].atom != "public" || c[4].atom != "false" || c[8].atom != "parameter") continue;
    type_of[c[1].atom] = c[0].atom;
  }
  for (const Declared& c : declared_in(omc, u.model))
    if (c.annotation.find("Evaluate=true") != std::string::npos) type_of.erase(c.name);
  if (type_of.empty()) return;
  const std::string flat = parse_value(omc.call("instantiateModel(" + u.model + ")", std::chrono::minutes(2))).atom;
  omc.errors();
  std::set<std::string> reals;
  for (const auto& [n, type] : final_parameters(flat, type_of)) (type == "Real" ? reals : u.fixed).insert(n);
  if (reals.empty()) return;

  const auto dot = u.model.rfind('.');  // the copy goes beside the class, so its names resolve as they do there
  const std::string name = short_name(u.model) + "__articula_station";
  const std::string copy = dot == std::string::npos ? name : u.model.substr(0, dot) + "." + name;
  const std::string within = dot == std::string::npos ? "" : ", " + u.model.substr(0, dot);  // omc's TopLevel fails
  // A copy with `these` marked; whether omc then keeps every one of them a parameter.
  const auto attempt = [&](const std::set<std::string>& these) {
    omc.call("deleteClass(" + copy + ")");
    if (omc.call("copyClass(" + u.model + ", " + quote(name) + within + ")") != "true") return omc.errors(), false;
    for (const auto& n : these)
      if (omc.call("updateComponent(" + n + ", " + type_of.at(n) + ", " + copy + ", annotate=Evaluate(false))") !=
          "true")
        return omc.errors(), false;
    const std::string text = parse_value(omc.call("instantiateModel(" + copy + ")", std::chrono::minutes(2))).atom;
    omc.errors();
    if (text.empty()) return false;
    const auto still = final_parameters(text, type_of);
    return std::none_of(these.begin(), these.end(), [&](const std::string& n) { return still.contains(n); });
  };
  u.copy = copy;  // deleted with u, whatever happens here
  if (attempt(reals)) u.kept = reals;
  else {
    for (const auto& n : reals) {
      std::set<std::string> more = u.kept;
      more.insert(n);
      if (attempt(more)) u.kept = std::move(more);
    }
    if (!u.kept.empty() && !attempt(u.kept)) u.kept.clear();
  }
  for (const auto& n : reals)
    if (!u.kept.contains(n)) u.fixed.insert(n);
  if (!u.kept.empty()) u.model = copy;
}

}  // namespace

nlohmann::json part_settings(Omc& omc, const std::string& model) {
  nlohmann::json out = nlohmann::json::array();
  const std::set<std::string> of_parts = set_on_parts(omc, model);
  if (of_parts.empty()) return out;
  const std::string flat = parse_value(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2))).atom;
  omc.errors();
  const std::set<std::string> finals = final_part_parameters(flat);
  const auto sections = flat_sections(flat);  // the first is the model's declarations
  if (sections.empty()) return out;
  std::istringstream lines(sections.front().second);
  for (std::string line; std::getline(lines, line);) {
    auto one = flat_parameter(line);
    if (!one) continue;
    const std::string name = (*one)["name"];
    const std::string plain = without_subscripts(name);
    if (!of_parts.contains(plain) || finals.contains(plain) || of_matrix(name)) continue;
    (*one)["part"] = plain.substr(0, plain.find('.'));
    out.push_back(std::move(*one));
  }
  return out;
}

std::string without_native(std::string text) {
  for (auto at = text.find("\nnative = "); at != std::string::npos; at = text.find("\nnative = ")) {
    const auto end = text.find('\n', at + 1);
    text.erase(at + 1, end == std::string::npos ? std::string::npos : end - at);
  }
  return text;
}

std::string station_name(std::string_view model) {
  const std::string n = short_name(model);
  std::string out;
  for (std::size_t i = 0; i < n.size(); ++i) {
    const char c = n[i];
    if (!std::isalnum(static_cast<unsigned char>(c))) {
      if (!out.empty() && out.back() != '-') out += '-';
      continue;
    }
    const bool upper = std::isupper(static_cast<unsigned char>(c));
    const bool after_lower = i && std::islower(static_cast<unsigned char>(n[i - 1]));
    const bool before_lower = i + 1 < n.size() && std::islower(static_cast<unsigned char>(n[i + 1]));
    const bool after_upper = i && std::isupper(static_cast<unsigned char>(n[i - 1]));
    if (upper && !out.empty() && out.back() != '-' && (after_lower || (after_upper && before_lower))) out += '-';
    out += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }
  while (!out.empty() && out.back() == '-') out.pop_back();
  return out.empty() ? "model" : out;
}

std::string to_cpp(std::string_view expr, const std::function<std::string(std::string_view, bool)>& name) {
  return Translator(expr, name).run();
}

namespace {

// Whether the counts of `model` may differ, which omc passes. A connector or a record is none that is simulated. A part
// of a model with fewer equations than variables (`fewer`) has a public connector, its own or inherited, that holds a type
// declaring equalityConstraint (MultiBody's Orientation in a Frame): the rest comes from what it is connected to. One with
// more has an `outer` element, as a composite step of StateGraph has. The window has the same rule (balanceOf,
// src/notch/notch.ts).
bool is_part(Omc& omc, const std::string& model, bool fewer) {
  using nlohmann::json;
  const std::string kind = parse_value(omc.call("getClassRestriction(" + model + ")")).atom;
  if (!kind.empty() && kind != "model" && kind != "block" && kind != "class") return true;
  std::set<std::string> inside;  // the record and type classes in those connectors
  const auto each = [](const json& cls, const std::function<void(const json&, const json&, bool)>& see) {
    for (const json& e : cls.value("elements", json::array())) {
      const bool base = e.value("$kind", "") == "extends";
      if (const auto of = e.find(base ? "baseClass" : "type"); of != e.end() && of->is_object()) see(e, *of, base);
    }
  };
  const std::function<void(const json&, int)> types = [&](const json& cls, int depth) {
    each(cls, [&](const json&, const json& of, bool base) {
      const std::string kind = of.value("restriction", "");
      if (!base && (kind.find("record") != std::string::npos || kind == "type")) inside.insert(of.value("name", ""));
      if (depth < 4) types(of, depth + 1);
    });
  };
  const std::function<void(const json&)> connectors = [&](const json& cls) {
    each(cls, [&](const json& e, const json& of, bool base) {
      if (base) connectors(of);
      else if (of.value("restriction", "").find("connector") != std::string::npos &&
               e.value("prefixes", json::object()).value("public", true))
        types(of, 0);
    });
  };
  const std::function<bool(const json&)> outer = [&](const json& cls) {
    bool found = false;
    each(cls, [&](const json& e, const json& of, bool base) {
      found = found || (base ? outer(of) : e.value("prefixes", json::object()).value("outer", false));
    });
    return found;
  };
  try {
    const json instance = json::parse(parse_value(omc.call("getModelInstance(" + model + ")")).atom);
    if (!fewer) return outer(instance);
    connectors(instance);
    return std::ranges::any_of(inside, [&](const std::string& name) {
      const OmValue names = parse_value(omc.call("getClassNames(" + name + ")"));
      return std::ranges::any_of(names.items, [](const OmValue& one) { return one.atom == "equalityConstraint"; });
    });
  } catch (const std::exception&) {  // an instance that omc can't give excuses nothing
    return false;
  }
}

// Without the lines of omc's look for a newer package index, which it has as it loads a library.
std::string without_index_lookups(const std::string& said) {
  std::string out;
  std::istringstream lines(said);
  for (std::string line; std::getline(lines, line);) {
    const std::vector<OmcMessage> one = parse_messages(line);
    if (one.size() == 1 && index_lookup(one.front())) continue;
    out += (out.empty() ? "" : "\n") + line;
  }
  return out;
}

}  // namespace

CheckResult check(Omc& omc, const fs::path& source, const std::string& model) {
  CheckResult r;
  try {
    r.model = load(omc, source, model);
    {
      const auto turn = omc.alone();  // what omc says of the check is read by a second call
      r.message = trim(parse_value(omc.call("checkModel(" + r.model + ")")).atom);
      r.ok = r.message.find("completed successfully") != std::string::npos;
      if (const std::string e = omc.errors(); !e.empty()) r.message += "\n" + e;
    }
    // omc passes a class with too few equations, or too many, and says how many
    static const std::regex counts(R"((\d+) equation\(s\) and (\d+) variable\(s\))");
    std::smatch m;
    if (r.ok && std::regex_search(r.message, m, counts) && m[1] != m[2] &&
        !is_part(omc, r.model, std::stol(m[1]) < std::stol(m[2]))) {
      r.ok = false;
      r.message = r.model + " can't be simulated: it has " + m[1].str() + " equation(s) for " + m[2].str() +
                  " variable(s)\n" + r.message;
    }
  } catch (const std::exception& e) {
    r.message = e.what();
  }
  // without a network that look fails, and changes nothing where the check passed
  if (r.ok) r.message = without_index_lookups(r.message);
  return r;
}

GenerateResult generate(Omc& omc, const GenerateOptions& o) {
  GenerateResult r;
  r.dry = o.dry;
  const auto progress = [&](std::string_view stage, double fraction) {
    if (o.progress) o.progress(stage, fraction);
  };
  progress("check", 0);
  const bool live =
      o.live && !o.model.empty() && !trim(parse_value(omc.call("getClassRestriction(" + o.model + ")")).atom).empty();
  if (live) {
    r.model = o.model;
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    const std::string said = trim(parse_value(omc.call("checkModel(" + r.model + ")")).atom);
    if (said.find("completed successfully") == std::string::npos)
      throw GenerateError(with_board_hint(said + "\n" + omc.errors()));
  } else {
    r.model = load(omc, o.source, o.model);
    if (const CheckResult c = check(omc, o.source, r.model); !c.ok) throw GenerateError(with_board_hint(c.message));
  }

  progress("flatten", 0.25);
  std::vector<std::string> components;
  const std::set<std::string> probed = probes(omc, r.model, components);
  const std::set<std::string> of_parts = set_on_parts(omc, r.model);
  // The equations of `model`, r.model or its unfolded copy: the same names either way.
  // A MultiBody model's shapes, for either path (F5, articula#185): a build of its own with -d=visxml, turned off again
  // so the equations below are the model's own.
  Multibody mb = multibody_shapes(omc, r.model, short_name(r.model));
  std::vector<std::string> mesh_notices;
  const auto meshes = take_meshes(omc, mb.shapes, mesh_notices);
  const auto equations_now = [&](const std::string& model, const std::set<std::string>& fixed) {
    const auto [dump, flat] = [&] {
      const auto turn = omc.alone();  // a refusal's reason is read by a second call
      OmValue dumped =
          parse_value(ok_call(omc, "dumpXMLDAE(" + model +
                                       ", translationLevel=\"backEnd\", addMathMLCode=false, addSolvingInfo=true, "
                                       "fileNamePrefix=\"" +
                                       station_name(r.model) + "_dae\")"));
      if (!dumped.is_list || dumped.size() < 2 || dumped[0].atom != "true")
        throw GenerateError("dumpXMLDAE failed: " + omc.errors());
      // its initial equations, which the back-end dump leaves out
      std::string initial = parse_value(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2))).atom;
      if (trim(initial).empty())
        throw GenerateError("instantiateModel failed (for the initial equations): " + omc.errors());
      omc.errors();
      return std::pair{std::move(dumped), std::move(initial)};
    }();
    const Dae dae = parse_dae(read_file(dump[1].atom));
    Externals externals = externals_of(dae);  // their C, found through omc (articula#184)
    find_c(omc, externals);
    return build(dae, r.model, components, probed, of_parts, fixed, flat, &externals, mb.shapes, mb.starts);
  };
  // omc writes some parameters' values into the equations: a length a part is also drawn along, as that direction is
  // Evaluate = true. Without that step of its back end they stay in, so a model with such a parameter is taken again.
  const auto equations = [&](const std::string& model, const std::set<std::string>& fixed) {
    Spec spec = equations_now(model, fixed);
    if (spec.ode_blocker || !spec.dead_props) return spec;
    const auto alone = omc.alone();  // the option is omc's, for every call
    // All set again as it was: a step that is only added again goes to the end of omc's list of them.
    std::string as_before = "clearCommandLineOptions()";
    for (const OmValue& set : parse_value(ok_call(omc, "getCommandLineOptions()")).items)
      as_before += "; setCommandLineOptions(" + quote(set.atom) + ")";
    const Omc::Undo options(omc, as_before);
    ok_call(omc, "setCommandLineOptions(\"--preOptModules-=evaluateParameters\")");
    if (Spec again = equations_now(model, fixed); !again.ode_blocker && again.dead_props < spec.dead_props)
      return again;
    return spec;
  };
  Unfolded unfolded(omc, r.model);
  unfold(unfolded);
  // A model with a board is a rig: its station is built from a class that extends it, with a port at each wired pin.
  const Rig rig = rig_of(omc, r.model);
  RigClass wired(omc, rig, r.model);
  // the ports, in the board's order, before the model's own inputs and outputs
  components.insert(components.begin(), rig.variables.begin(), rig.variables.end());
  std::string model = unfolded.model;  // what the station is built from
  Spec spec = equations(wired.around(model), unfolded.fixed);
  if (spec.ode_blocker && model != r.model) {
    // Kept a parameter, a structural if-equation stays one, and the model can't be an ODE: it can as it was,
    // with those parameters fixed.
    std::set<std::string> all = unfolded.fixed;
    all.insert(unfolded.kept.begin(), unfolded.kept.end());
    if (Spec as_was = equations(wired.around(r.model), all); !as_was.ode_blocker)
      spec = std::move(as_was), model = r.model;
  }
  for (auto* ports : {&spec.inputs, &spec.outputs})
    for (Port& port : *ports)
      if (const auto at = rig.pins.find(port.id); at != rig.pins.end()) port.pin = at->second;
  spec.pins = rig.board;
  const OmValue description = parse_value(omc.call("getClassComment(" + r.model + ")"));
  spec.description = trim(description.atom);

  // Import the top-level model's Icon and causal connector ports (§3, §4, §6).
  {
    const ImportedModel imp = import_class(omc, r.model);
    std::map<std::string, const RawPort*> by_id;
    for (const auto& rp : imp.raw_ports) by_id[rp.id] = &rp;

    std::vector<RawPort> causal_raw;
    for (const auto& p : spec.inputs) {
      if (const auto it = by_id.find(p.id); it != by_id.end() && it->second->kind == "input") {
        causal_raw.push_back(*it->second);
        causal_raw.back().class_name = short_name(it->second->class_name);  // the station's signal ports go by it
        if (const auto cit = imp.connectors.find(it->second->class_name); cit != imp.connectors.end())
          spec.connectors[causal_raw.back().class_name] = cit->second;
      } else {
        causal_raw.push_back({.id = p.id, .class_name = "RealInput", .kind = "input"});
        spec.connectors.try_emplace("RealInput",
                                    ConnectorDef{.kind = "input", .handle = "triangle", .size = 8, .weight = 1.2});
      }
    }
    for (const auto& p : spec.outputs) {
      if (const auto it = by_id.find(p.id); it != by_id.end() && it->second->kind == "output") {
        causal_raw.push_back(*it->second);
        causal_raw.back().class_name = short_name(it->second->class_name);  // the station's signal ports go by it
        if (const auto cit = imp.connectors.find(it->second->class_name); cit != imp.connectors.end())
          spec.connectors[causal_raw.back().class_name] = cit->second;
      } else {
        causal_raw.push_back({.id = p.id, .class_name = "RealOutput", .kind = "output"});
        spec.connectors.try_emplace(
            "RealOutput",
            ConnectorDef{.kind = "output", .handle = "circle", .alt = "filled", .size = 8, .weight = 1.2});
      }
    }

    ImportNotice port_notice;
    const std::vector<IconPort> causal_ports = quantise_ports(causal_raw, port_notice, imp.extent);
    spec.icon = imp.icon;
    spec.icon.erase("ports");
    if (spec.pin_ports()) {
      spec.icon = pin_icon(spec.icon, causal_ports, spec);
    } else if (!causal_ports.empty()) {
      nlohmann::json p_arr = nlohmann::json::array();
      for (const auto& p : causal_ports) p_arr.push_back(to_json(p));
      spec.icon["ports"] = std::move(p_arr);
    }

    if (imp.notice.simplified > 0 || !imp.notice.dropped.empty() || !port_notice.moved.empty()) {
      std::string note = "icon:";
      if (imp.notice.simplified > 0) note += " simplified " + std::to_string(imp.notice.simplified);
      if (!imp.notice.dropped.empty()) note += " dropped " + std::to_string(imp.notice.dropped.size());
      if (!port_notice.moved.empty())
        note += " spread " + std::to_string(port_notice.moved.size()) + " colliding port(s)";
      spec.notices.push_back(std::move(note));
    }
  }

  r.name = spec.name;
  r.out = o.out.empty() ? fs::path(spec.name + "-cpp") : o.out;
  r.notices = spec.notices;
  r.notices.insert(r.notices.end(), mesh_notices.begin(), mesh_notices.end());
  // One path, the equations' (F6, articula#186): a station runs as WebAssembly, so a model it can't take yet can't be a
  // station yet, and the export says why.
  if (spec.ode_blocker) throw GenerateError("can't be a station yet: " + *spec.ode_blocker);
  // Events go on the Model's discrete state (articula#183, Simplicial v0.2.0's simplicial#284). A relation inside a
  // nonlinear torn set makes no event there, where omc makes one: said, as the run may differ from omc's.
  std::string unheld;
  for (const auto& text : spec.unheld) unheld += (unheld.empty() ? "" : ", ") + text;
  if (!unheld.empty())
    r.notices.push_back("a relation inside a nonlinear torn set (" + unheld +
                        ") makes no event here, where omc's simulation makes one");
  r.path = "ode";
  r.left_out = spec.no_props;
  // What the model asserts and the station doesn't check: each with its line, where it is in the model's own file
  if (!spec.unchecked.empty()) {
    const fs::path file = live ? fs::path(parse_value(omc.call("getSourceFile(" + r.model + ")")).atom) : o.source;
    std::error_code ec;
    const std::string source = fs::is_regular_file(file, ec) ? read_file(file) : std::string();
    for (const auto& [text, why] : spec.unchecked) {
      const std::size_t line = assert_line(source, text);
      r.left_out.push_back("the station doesn't check " + text +
                           (line ? ", line " + std::to_string(line) + " of " + file.filename().string() : "") + ": " +
                           why);
    }
  }
  r.notices.insert(r.notices.end(), r.left_out.begin(), r.left_out.end());
  const std::string externals = spec.calls.empty() ? "" : "its external functions compiled from their C sources";
  r.reason = spec.events()
                 ? "ODE: its events on the Model's discrete state" + (externals.empty() ? "" : "; " + externals)
             : !externals.empty() ? "ODE: no events; " + externals
                                  : "ODE: no events, no external functions";

  constexpr int port = 51311;  // Simplicial stations: 51301 up, the tutorials hold 51301..51310
  progress("generate", 0.5);
  if (!o.dry) {
    fs::create_directories(r.out);
    fs::remove_all(r.out / "domain" / "externals");  // all generated: a function no longer called leaves nothing
    // A module built from the last sources would be packed with these: drop it (build it again).
    std::error_code ec;
    fs::remove_all(r.out / "build-wasm", ec);
  }
  if (o.linear) linearize(spec, *o.linear);
  const std::string domain = ode_cpp(spec);
  for (const auto& [file, text] : external_files(spec)) write(r, fs::path("domain") / file, text);
  if (!spec.calls.empty()) {
    std::string names;
    for (const auto& n : spec.calls) names += (names.empty() ? "" : ", ") + n;
    r.notices.push_back("external functions " + names + ": their C, copied into domain/externals/, compiled as C");
  }
  if (!o.dry)
    for (const auto& [at, from] : meshes) write(r, at, mesh_bytes(from.mesh, from.file));
  const bool scene = !spec.shapes.empty();
  // the FMU an FMU-path export carried (Articula 0.1 to 0.3), its station exported again (export --from-pst)
  if (!o.dry) {
    std::error_code ec;
    fs::remove_all(r.out / "fmu", ec);
  }

  write(r, "CMakeLists.txt", cmake(spec));
  // Up to Articula 0.12 the two files under domain/ had the station's name: those an export of this station wrote go.
  if (!o.dry) {
    std::string was = spec.name;
    std::ranges::replace(was, '-', '_');
    if (kCppWords.contains(was) || was == "main" || was == "std") was += '_';
    for (const char* extension : {".hpp", ".cpp"}) {
      const fs::path file = r.out / "domain" / (was + extension);
      std::error_code ec;
      if (fs::is_regular_file(file, ec) && read_file(file).starts_with("// Generated by `articula generate`"))
        fs::remove(file, ec);
    }
  }
  write(r, "main.cpp", main_cpp(scene, port));
  write(r, "model.json", model_json(spec));
  write(r, fs::path("domain") / (spec.id + ".hpp"), hpp(scene));
  write(r, fs::path("domain") / (spec.id + ".cpp"), domain);
  const fs::path mo = fs::path("modelica") / (spec.label + ".mo");
  if (live) write(r, mo, parse_value(omc.call("list(" + r.model + ")")).atom + "\n");
  else if (o.dry || !fs::exists(r.out / mo) || !fs::equivalent(r.out / mo, o.source)) write(r, mo, read_file(o.source));
  write(r, "station.toml", station_toml(spec, port), true);
  // a kept station.toml loses the native line an FMU-path export wrote (Articula 0.3), the user's own edits kept
  if (!o.dry && fs::exists(r.out / "station.toml")) {
    const std::string was = read_file(r.out / "station.toml");
    if (const std::string text = without_native(was); text != was) write_file(r.out / "station.toml", text);
  }
  write(r, "descriptor.toml", descriptor(spec, scene), true);
  // A kept descriptor still follows the model gaining or losing shapes: swap the generated
  // [station] lines, leaving the user's own edits alone.
  if (!o.dry && fs::exists(r.out / "descriptor.toml")) {
    const std::string graph =
        "# A model has no geometry of its own: the Station shows its objects as a graph.\n[station]\nview = "
        "\"graph\"\n";
    const std::string shown = "# Its MultiBody shapes draw in the Station's 3D scene.\n[station]\nview = \"scene\"\n";
    std::string text = read_file(r.out / "descriptor.toml");
    const std::string& from = scene ? graph : shown;
    if (const auto at = text.find(from); at != std::string::npos) {
      text.replace(at, from.size(), scene ? shown : graph);
      write_file(r.out / "descriptor.toml", text);
      r.notices.push_back(std::string("descriptor.toml: the Station view is now ") +
                          (scene ? "the 3D scene" : "a graph"));
    }
  }
  // Kept too are its starter's wires: those to a port that the model no longer has are said, for whose file it is.
  if (!o.dry && std::ranges::find(r.written, fs::path("descriptor.toml")) == r.written.end()) {
    const std::string text = read_file(r.out / "descriptor.toml"), end = "[" + toml_string(spec.name + "-1") + ", \"";
    std::string gone;
    std::set<std::string> said;
    for (auto at = text.find(end); at != std::string::npos; at = text.find(end, at)) {
      // an edge goes into an input (`to = […]`) and out of an output; a board's pin is one of the two
      const std::size_t word = at ? text.find_last_not_of(" =", at - 1) : std::string::npos;
      const bool to = word != std::string::npos && word > 0 && text.compare(word - 1, 2, "to") == 0;
      at += end.size();
      const std::string port = text.substr(at, text.find('"', at) - at);
      if (std::ranges::find(to ? spec.inputs : spec.outputs, port, &Port::id) ==
              (to ? spec.inputs : spec.outputs).end() &&
          said.insert(port).second)
        gone += (gone.empty() ? "" : ", ") + port;
    }
    if (spec.pins && text.find("\"pins\"") == std::string::npos)
      r.notices.push_back("descriptor.toml is kept as it was: add \"pins\" to its import, for the board's pin blocks");
    if (!gone.empty())
      r.notices.push_back("descriptor.toml is kept as it was, and wires " + gone +
                          ", which the model no longer has that way: change it there, or delete the file and generate "
                          "again");
  }
  write(r, "README.md", readme(spec, r), true);
  progress("generate", 1);
  return r;
}

}  // namespace articula

namespace articula {
std::string torn_solver_cpp() { return std::string(kTornSolver); }
std::string chain_solver_cpp() { return std::string(kFollow); }

std::string ode_from_dae(std::string_view xml, const std::string& model, std::string_view flat,
                         std::map<std::string, double>* numbers) {
  Spec s = build(parse_dae(xml), model, {}, {}, {}, {}, flat);
  if (s.ode_blocker) throw GenerateError("can't be an ODE: " + *s.ode_blocker);
  if (numbers) *numbers = s.numbers;
  return ode_cpp(s);
}

std::size_t assert_line(std::string_view source, std::string_view text) {
  const auto quoted = [](std::string_view s, std::size_t at) {  // past the String at `at`
    for (++at; at < s.size() && s[at] != '"'; ++at)
      if (s[at] == '\\') ++at;
    return std::min(at + 1, s.size());
  };
  const std::size_t from = text.find('"');
  if (from == std::string_view::npos) return 0;
  const std::string_view message = text.substr(from, quoted(text, from) - from);
  for (std::size_t i = 0; i < source.size();) {
    if (source[i] == '"') i = quoted(source, i);
    else if (source.substr(i, 2) == "//") i = std::min(source.find('\n', i), source.size());
    else if (source.substr(i, 2) == "/*") i = std::min(source.find("*/", i + 2), source.size() - 2) + 2;
    else if (source.substr(i, 6) == "assert" &&
             (i == 0 || !(std::isalnum(static_cast<unsigned char>(source[i - 1])) || source[i - 1] == '_'))) {
      const std::size_t start = i;
      for (i += 6; i < source.size() && source[i] != ';';) {
        if (source[i] != '"') {
          ++i;
          continue;
        }
        const std::size_t end = quoted(source, i);
        if (source.substr(i, end - i) == message)
          return 1 +
                 static_cast<std::size_t>(std::count(source.begin(), source.begin() + static_cast<long>(start), '\n'));
        i = end;
      }
    } else ++i;
  }
  return 0;
}

std::vector<std::string> ode_left_out(std::string_view xml, const std::string& model, std::string_view flat) {
  std::vector<std::string> out;
  for (const auto& [text, why] : build(parse_dae(xml), model, {}, {}, {}, {}, flat).unchecked)
    out.push_back(text + ": " + why);
  return out;
}

std::map<std::string, std::string> ode_externals_from_dae(std::string_view xml, const std::string& model,
                                                          std::string_view flat) {
  Spec s = build(parse_dae(xml), model, {}, {}, {}, {}, flat);
  if (s.ode_blocker) throw GenerateError("can't be an ODE: " + *s.ode_blocker);
  return external_files(s);
}

std::string ode_from_dae_with_shapes(std::string_view xml, const std::string& model, std::string_view shapes,
                                     std::map<std::string, double>* numbers) {
  Spec s = build(parse_dae(xml), model, {}, {}, {}, {}, {}, nullptr, nlohmann::json::parse(shapes));
  if (s.ode_blocker) throw GenerateError("can't be an ODE: " + *s.ode_blocker);
  if (numbers) *numbers = s.numbers;
  return ode_cpp(s);
}
}  // namespace articula
