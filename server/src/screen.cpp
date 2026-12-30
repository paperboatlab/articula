// What the code omc has loaded would do if omc read it (screen.hpp). The installed libraries' classes are read from
// their files into a tree, each name they use looked up as Modelica looks it up, and what reaches an external function
// that runs or writes something is followed back through its users.

#include "articula/screen.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <fstream>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>

#include "articula/splice.hpp"

namespace articula::screen {

namespace {

namespace fs = std::filesystem;

// The external symbols of the Standard Library (3.2 to 4.1) that only compute or read. Every other symbol, another
// library's included, counts as one that runs or writes.
const std::set<std::string_view>& quiet_symbols() {
  static const std::set<std::string_view> symbols = {"ModelicaError",
                                                     "ModelicaFFT_kiss_fftr",
                                                     "ModelicaIO_readMatrixSizes",
                                                     "ModelicaIO_readRealMatrix",
                                                     "ModelicaInternal_countLines",
                                                     "ModelicaInternal_fullPathName",
                                                     "ModelicaInternal_getNumberOfFiles",
                                                     "ModelicaInternal_getTime",
                                                     "ModelicaInternal_getcwd",
                                                     "ModelicaInternal_getenv",
                                                     "ModelicaInternal_getpid",
                                                     "ModelicaInternal_readDirectory",
                                                     "ModelicaInternal_readFile",
                                                     "ModelicaInternal_readLine",
                                                     "ModelicaInternal_stat",
                                                     "ModelicaRandom_automaticGlobalSeed",
                                                     "ModelicaRandom_impureRandom_xorshift1024star",
                                                     "ModelicaRandom_setInternalState_xorshift1024star",
                                                     "ModelicaRandom_xorshift1024star",
                                                     "ModelicaRandom_xorshift128plus",
                                                     "ModelicaRandom_xorshift64star",
                                                     "ModelicaStandardTables_CombiTable1D_close",
                                                     "ModelicaStandardTables_CombiTable1D_getDer2Value",
                                                     "ModelicaStandardTables_CombiTable1D_getDerValue",
                                                     "ModelicaStandardTables_CombiTable1D_getValue",
                                                     "ModelicaStandardTables_CombiTable1D_init",
                                                     "ModelicaStandardTables_CombiTable1D_init2",
                                                     "ModelicaStandardTables_CombiTable1D_init3",
                                                     "ModelicaStandardTables_CombiTable1D_maximumAbscissa",
                                                     "ModelicaStandardTables_CombiTable1D_minimumAbscissa",
                                                     "ModelicaStandardTables_CombiTable2D_close",
                                                     "ModelicaStandardTables_CombiTable2D_getDer2Value",
                                                     "ModelicaStandardTables_CombiTable2D_getDerValue",
                                                     "ModelicaStandardTables_CombiTable2D_getValue",
                                                     "ModelicaStandardTables_CombiTable2D_init",
                                                     "ModelicaStandardTables_CombiTable2D_init2",
                                                     "ModelicaStandardTables_CombiTable2D_init3",
                                                     "ModelicaStandardTables_CombiTable2D_maximumAbscissa",
                                                     "ModelicaStandardTables_CombiTable2D_minimumAbscissa",
                                                     "ModelicaStandardTables_CombiTimeTable_close",
                                                     "ModelicaStandardTables_CombiTimeTable_getDer2Value",
                                                     "ModelicaStandardTables_CombiTimeTable_getDerValue",
                                                     "ModelicaStandardTables_CombiTimeTable_getValue",
                                                     "ModelicaStandardTables_CombiTimeTable_init",
                                                     "ModelicaStandardTables_CombiTimeTable_init2",
                                                     "ModelicaStandardTables_CombiTimeTable_init3",
                                                     "ModelicaStandardTables_CombiTimeTable_maximumTime",
                                                     "ModelicaStandardTables_CombiTimeTable_minimumTime",
                                                     "ModelicaStandardTables_CombiTimeTable_nextTimeEvent",
                                                     "ModelicaStreams_closeFile",
                                                     "ModelicaStrings_compare",
                                                     "ModelicaStrings_hashString",
                                                     "ModelicaStrings_length",
                                                     "ModelicaStrings_scanIdentifier",
                                                     "ModelicaStrings_scanInteger",
                                                     "ModelicaStrings_scanReal",
                                                     "ModelicaStrings_scanString",
                                                     "ModelicaStrings_skipWhiteSpace",
                                                     "ModelicaStrings_substring",
                                                     "ModelicaTables_CombiTable1D_init",
                                                     "ModelicaTables_CombiTable1D_interpolate",
                                                     "ModelicaTables_CombiTable2D_init",
                                                     "ModelicaTables_CombiTable2D_interpolate",
                                                     "ModelicaTables_CombiTimeTable_init",
                                                     "ModelicaTables_CombiTimeTable_interpolate",
                                                     "ModelicaTables_CombiTimeTable_maximumTime",
                                                     "ModelicaTables_CombiTimeTable_minimumTime",
                                                     "acos",
                                                     "asin",
                                                     "atan",
                                                     "atan2",
                                                     "c_inter_dgees",
                                                     "cos",
                                                     "cosh",
                                                     "dgbsv",
                                                     "dgecon",
                                                     "dgees",
                                                     "dgeev",
                                                     "dgeevx",
                                                     "dgegv",
                                                     "dgehrd",
                                                     "dgels",
                                                     "dgelsx",
                                                     "dgelsy",
                                                     "dgeqp3",
                                                     "dgeqpf",
                                                     "dgeqrf",
                                                     "dgesdd",
                                                     "dgesv",
                                                     "dgesvd",
                                                     "dgesvx",
                                                     "dgetrf",
                                                     "dgetri",
                                                     "dgetrs",
                                                     "dggev",
                                                     "dggevx",
                                                     "dgglse",
                                                     "dgtsv",
                                                     "dhgeqz",
                                                     "dhseqr",
                                                     "dlange",
                                                     "dlange2",
                                                     "dorghr",
                                                     "dorgqr",
                                                     "dormhr",
                                                     "dormqr",
                                                     "dpotrf",
                                                     "dtrevc",
                                                     "dtrsen",
                                                     "dtrsm",
                                                     "dtrsyl",
                                                     "exp",
                                                     "log",
                                                     "log10",
                                                     "sin",
                                                     "sinh",
                                                     "tan",
                                                     "tanh"};
  return symbols;
}

// The quiet symbols that read this computer's files or environment.
const std::set<std::string_view>& reading_symbols() {
  static const std::set<std::string_view> symbols = {
      "ModelicaIO_readMatrixSizes",    "ModelicaIO_readRealMatrix",         "ModelicaInternal_countLines",
      "ModelicaInternal_fullPathName", "ModelicaInternal_getNumberOfFiles", "ModelicaInternal_getcwd",
      "ModelicaInternal_getenv",       "ModelicaInternal_getpid",           "ModelicaInternal_readDirectory",
      "ModelicaInternal_readFile",     "ModelicaInternal_readLine",         "ModelicaInternal_stat"};
  return symbols;
}

// ── Tokens ──────────────────────────────────────────────────────────────────

struct Token {
  char kind;  // 'i' a name, 's' a string, 'n' a number, 'p' anything else
  std::string_view text;
};

bool name_start(char c) { return std::isalpha(static_cast<unsigned char>(c)) || c == '_'; }
bool name_part(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

// `src` as tokens, comments left out; nullopt where a comment, a string or a quoted name doesn't end.
std::optional<std::vector<Token>> tokens(std::string_view src) {
  std::vector<Token> out;
  if (src.starts_with("\xEF\xBB\xBF")) src.remove_prefix(3);
  const std::size_t n = src.size();
  for (std::size_t i = 0; i < n;) {
    const char c = src[i];
    const char next = i + 1 < n ? src[i + 1] : '\0';
    const std::size_t start = i;
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
    } else if (c == '/' && next == '/') {
      while (i < n && src[i] != '\n' && src[i] != '\r') ++i;
    } else if (c == '/' && next == '*') {
      const std::size_t end = src.find("*/", i + 2);
      if (end == std::string_view::npos) return std::nullopt;
      i = end + 2;
    } else if (c == '"' || c == '\'') {
      for (++i; i < n && src[i] != c; ++i)
        if (src[i] == '\\') ++i;
      if (i >= n) return std::nullopt;
      ++i;
      out.push_back({c == '"' ? 's' : 'i', src.substr(start, i - start)});
    } else if (name_start(c)) {
      while (i < n && name_part(src[i])) ++i;
      out.push_back({'i', src.substr(start, i - start)});
    } else if (std::isdigit(static_cast<unsigned char>(c))) {
      while (i < n && (name_part(src[i]) ||
                       (src[i] == '.' && i + 1 < n && std::isdigit(static_cast<unsigned char>(src[i + 1])))))
        ++i;
      out.push_back({'n', src.substr(start, i - start)});
    } else {
      static constexpr std::array<std::string_view, 6> pairs = {":=", "==", "<>", "<=", ">=", ".*"};
      const std::string_view two = src.substr(i, 2);
      i += std::ranges::find(pairs, two) != pairs.end() ? 2U : 1U;
      out.push_back({'p', src.substr(start, i - start)});
    }
  }
  return out;
}

// A name without the quotes it may be written in: in doubt it counts as the plain one too.
std::string_view bare(std::string_view t) { return t.size() > 1 && t.front() == '\'' ? t.substr(1, t.size() - 2) : t; }

// The Standard Library's tables as external objects: made with a file's name, one reads that file. The library's table
// blocks give it none unless their `tableOnFile` says so.
bool table_object(std::string_view t) {
  t = bare(t);
  return t == "ExternalCombiTimeTable" || t == "ExternalCombiTable1D" || t == "ExternalCombiTable2D";
}

// Whether the name at `i` is `tableOnFile` given anything but a plain `false`.
bool from_file(const std::vector<Token>& t, std::size_t i) {
  const auto is = [&](std::size_t k, std::string_view s) { return k < t.size() && t[k].text == s; };
  if (bare(t[i].text) != "tableOnFile") return false;
  if (is(i + 1, "(") || is(i + 1, ":=")) return true;
  if (!is(i + 1, "=")) return false;  // read, not given
  const std::size_t after = i + 3;
  const bool ends = after >= t.size() || t[after].kind == 's' || is(after, ";") || is(after, ",") || is(after, ")") ||
                    is(after, "annotation");
  return !(is(i + 2, "false") && ends);
}

bool class_kind(std::string_view t) {
  return t == "model" || t == "block" || t == "function" || t == "record" || t == "package" || t == "connector" ||
         t == "type" || t == "class" || t == "operator" || t == "optimization";
}

// What may stand between `(` or `,` and the class kind of a class redeclared in a modification.
bool class_prefix(std::string_view t) {
  return t == "redeclare" || t == "each" || t == "final" || t == "replaceable" || t == "partial" ||
         t == "encapsulated" || t == "expandable" || t == "pure" || t == "impure" || t == "inner" || t == "outer";
}

// omc's own scripting functions: a folder that names them counts.
constexpr std::string_view omc_package = "OpenModelica";

}  // namespace

// What Modelica itself defines: a name no lookup answers, not a class of some library.
bool builtin(std::string_view t) {
  static const std::set<std::string_view> names = {"abs",
                                                   "acos",
                                                   "actualStream",
                                                   "array",
                                                   "asin",
                                                   "assert",
                                                   "atan",
                                                   "atan2",
                                                   "backSample",
                                                   "Boolean",
                                                   "cardinality",
                                                   "cat",
                                                   "ceil",
                                                   "change",
                                                   "classDirectory",
                                                   "Clock",
                                                   "cos",
                                                   "cosh",
                                                   "cross",
                                                   "delay",
                                                   "der",
                                                   "diagonal",
                                                   "div",
                                                   "edge",
                                                   "exp",
                                                   "ExternalObject",
                                                   "fill",
                                                   "firstTick",
                                                   "floor",
                                                   "getInstanceName",
                                                   "hold",
                                                   "homotopy",
                                                   "identity",
                                                   "initial",
                                                   "inStream",
                                                   "Integer",
                                                   "integer",
                                                   "interval",
                                                   "linspace",
                                                   "log",
                                                   "log10",
                                                   "matrix",
                                                   "max",
                                                   "min",
                                                   "mod",
                                                   "ndims",
                                                   "noClock",
                                                   "noEvent",
                                                   "ones",
                                                   "outerProduct",
                                                   "pre",
                                                   "previous",
                                                   "product",
                                                   "Real",
                                                   "reinit",
                                                   "rem",
                                                   "rooted",
                                                   "sample",
                                                   "scalar",
                                                   "semiLinear",
                                                   "shiftSample",
                                                   "sign",
                                                   "sin",
                                                   "sinh",
                                                   "size",
                                                   "skew",
                                                   "smooth",
                                                   "spatialDistribution",
                                                   "sqrt",
                                                   "String",
                                                   "subSample",
                                                   "sum",
                                                   "superSample",
                                                   "symmetric",
                                                   "tan",
                                                   "tanh",
                                                   "terminal",
                                                   "terminate",
                                                   "transpose",
                                                   "vector",
                                                   "zeros"};
  return names.contains(t);
}

namespace {

// Whether the token at `i` is one that runs or writes something when evaluated, or may be; with `reading`, one that
// reads this computer's files too.
bool counts(const std::vector<Token>& read, std::size_t i, const std::set<std::string>& acting, bool reading) {
  const Token& t = read[i];
  if (t.kind != 'i') return false;
  if (t.text == "external" || t.text == omc_package) return true;
  // a quoted name is another name than the plain one; counted as it too, in doubt
  if (acting.contains(std::string(t.text)) || acting.contains(std::string(bare(t.text)))) return true;
  return reading && (table_object(t.text) || from_file(read, i));
}

// ── The classes ─────────────────────────────────────────────────────────────

using Name = std::vector<std::string>;  // a dotted name; a leading "" says it starts at the top

struct Import {
  std::string alias;
  Name path;
  bool all = false;  // import A.B.*
};

struct Class {
  std::string name;
  Class* parent = nullptr;
  std::map<std::string, std::unique_ptr<Class>> kids;
  std::set<std::string> components;
  std::vector<Name> uses, bases;
  std::vector<Name> notes;  // names in annotations, most of them the annotations' own
  std::vector<Name> given;  // what it redeclares something to be: its members are then called by the other's names
  std::vector<Import> imports;
  std::string kind, says;        // as `listed` says them: "" where only a `within` names it
  std::vector<Name> types;       // what its components are of
  std::size_t file = 0;          // of `listed`'s files, the one that declares it
  std::string external;          // the symbol its external clause calls
  bool hidden = false;           // it is declared in a `protected` section
  bool shut = false;             // the text being read is in its `protected` section
  bool extends_own = false;      // `model extends X`: it extends the inherited class of its own name
  bool doubtful = false;         // its file couldn't be read for sure
  bool from_file = false;        // it has a table read a file
  bool switches = false;         // it names the switch of a table's file, `tableOnFile`
  bool makes_table = false;      // it names a table's external object other than as the type of something
  std::size_t from = 0, to = 0;  // its tokens in the file last read

  Class& kid(const std::string& n) {
    auto& slot = kids[n];
    if (!slot) slot = std::make_unique<Class>(), slot->name = n, slot->parent = this;
    return *slot;
  }
};

// One file's classes, into the tree. False when its classes don't close as they open.
class Reader {
 public:
  explicit Reader(const std::vector<Token>& t) : t_(t) {}

  std::vector<Class*> made;  // the classes the file declares

  bool into(Class& at) {
    std::size_t i = 0;
    Class* top = &at;
    if (is(0, "within")) {
      for (i = 1; i < t_.size() && !is(i, ";"); ++i)
        if (t_[i].kind == 'i') top = &top->kid(std::string(t_[i].text));
      ++i;
    }
    std::vector<Class*> open{top};
    top->shut = false;  // a file of a package of its own, whatever that package's text ended in
    while (i < t_.size()) {
      Class& here = *open.back();
      const std::size_t next = step(i, open);
      tables(i, next, here);
      i = next;
    }
    for (std::size_t k = 1; k < open.size(); ++k) open[k]->to = t_.size();  // never closed
    return open.size() == 1;
  }

 private:
  const std::vector<Token>& t_;

  bool is(std::size_t i, std::string_view s) const { return i < t_.size() && t_[i].text == s; }
  bool is_name(std::size_t i) const { return i < t_.size() && t_[i].kind == 'i' && !keyword(t_[i].text); }
  std::string text(std::size_t i) const { return std::string(t_[i].text); }

  // A "." at `i` that starts a name from the top: `.Modelica.Math`, not a part of `a.b` or `a[1].b`.
  bool global_dot(std::size_t i) const {
    if (!is(i, ".") || !is_name(i + 1)) return false;
    return i == 0 || ((t_[i - 1].kind != 'i' || keyword(t_[i - 1].text)) && !is(i - 1, ")") && !is(i - 1, "]"));
  }

  bool starts_name(std::size_t i) const { return is_name(i) && (i == 0 || !is(i - 1, ".") || global_dot(i - 1)); }

  // Whether the name at `i` names what is modified, `(unit = "V")`.
  bool modifier(std::size_t i, std::size_t after) const {
    return is(after, "=") && i > 0 && (is(i - 1, "(") || is(i - 1, ","));
  }

  // What the tokens from `i` to `end` have `c` do with tables.
  void tables(std::size_t i, std::size_t end, Class& c) const {
    for (; i < end && i < t_.size(); ++i) {
      if (t_[i].kind != 'i') continue;
      if (bare(t_[i].text) == "tableOnFile") {
        c.switches = true;
        c.from_file = c.from_file || screen::from_file(t_, i);
      } else if (table_object(t_[i].text) && !(i > 0 && (is(i - 1, "end") || is(i - 1, "class")))) {
        c.makes_table = c.makes_table || (i + 1 < t_.size() && t_[i + 1].kind != 'i' && t_[i + 1].kind != 's');
      }
    }
  }

  // Whether the class declared at `i` is written in a modification, `(redeclare package Medium = X)`.
  bool in_modification(std::size_t i) const {
    while (i > 0 && class_prefix(t_[i - 1].text)) --i;
    return i > 0 && (is(i - 1, "(") || is(i - 1, ","));
  }

  // The dotted name at `i`, from the top when a "." stands before it, and the token after it.
  Name dotted(std::size_t& i) const {
    Name out;
    if (i > 0 && global_dot(i - 1)) out.emplace_back();
    out.push_back(text(i));
    ++i;
    while (is(i, ".") && is_name(i + 1)) out.push_back(text(i + 1)), i += 2;
    return out;
  }

  // The token after the bracket that closes the one at `i`.
  std::size_t past_brackets(std::size_t i) const {
    for (int depth = 0; i < t_.size(); ++i) {
      if (is(i, "(") || is(i, "[") || is(i, "{")) ++depth;
      if (is(i, ")") || is(i, "]") || is(i, "}")) --depth;
      if (depth == 0) return i + 1;
    }
    return i;
  }

  std::size_t step(std::size_t i, std::vector<Class*>& open) {
    Class& here = *open.back();
    const std::string_view word = t_[i].text;
    if (word == "protected" || word == "public") {
      here.shut = word == "protected";
      return i + 1;
    }
    if (t_[i].kind == 'i' && class_kind(word) && (i == 0 || !is(i - 1, "."))) return declaration(i, open);
    if (word == "end" && open.size() > 1 && is(i + 1, here.name)) {
      here.to = i + 1;
      open.pop_back();
      return i + 2;
    }
    if (word == "external") return external(i, here);
    if (word == "annotation" && is(i + 1, "(")) return annotation(i + 1, here);
    if (word == "import") return import(i + 1, here);
    if (word == "extends") {
      std::size_t k = i + 1;
      if (global_dot(k)) ++k;
      if (!is_name(k)) return i + 1;
      here.bases.push_back(dotted(k));
      return k;
    }
    if (starts_name(i)) return use(i, here);
    return i + 1;
  }

  // The names in the annotation whose "(" is at `i`.
  std::size_t annotation(std::size_t i, Class& here) const {
    const std::size_t end = past_brackets(i);
    for (std::size_t k = i; k < end; ++k)
      if (starts_name(k)) {
        std::size_t after = k;
        Name name = dotted(after);
        if (!modifier(k, after)) here.notes.push_back(std::move(name));
        k = after - 1;
      }
    return end;
  }

  // The symbol an external clause calls: the class's own name where the clause names none.
  std::size_t external(std::size_t i, Class& here) const {
    std::size_t k = i + 1;
    if (k < t_.size() && t_[k].kind == 's') ++k;  // "C", "FORTRAN 77", "builtin"
    std::string symbol = here.name;
    for (; k < t_.size() && !is(k, ";") && !is(k, "annotation"); ++k)
      if (is(k, "(")) {
        if (is_name(k - 1)) symbol = text(k - 1);
        break;
      }
    here.external = symbol;
    return std::max(k, i + 1);
  }

  // A name used at `i`: kept unless it names a modifier; a name right after it is a component declared of that type.
  std::size_t use(std::size_t i, Class& here) {
    std::size_t k = i;
    Name name = dotted(k);
    const std::size_t m = is(k, "[") ? past_brackets(k) : k;
    const bool declares = is_name(m);
    if (declares) here.types.push_back(name);
    if (!modifier(i, k)) here.uses.push_back(std::move(name));
    if (declares) {
      here.components.insert(text(m));
      return m + 1;
    }
    return k;
  }

  // The string at `i`, and those added to it, as it reads; "" where none stands there.
  std::string said(std::size_t i) const {
    std::string out;
    while (i < t_.size() && t_[i].kind == 's') {
      const std::string_view quoted = t_[i].text;
      for (std::size_t k = 1; k + 1 < quoted.size(); ++k) {
        if (quoted[k] != '\\') {
          out += quoted[k];
          continue;
        }
        const char c = quoted[++k];
        out += c == 'n' || c == 't' || c == 'r' ? ' ' : c;
      }
      i += is(i + 1, "+") ? 2U : 1U;
    }
    return out;
  }

  std::size_t declaration(std::size_t i, std::vector<Class*>& open) {
    std::size_t j = i + 1;
    while (is(j, "function") || is(j, "record")) ++j;  // operator function, operator record
    const std::string kind = text(j - 1);
    const bool extending = is(j, "extends");
    if (extending) ++j;
    // `function Name(…)` or `function A.b(…)` in an expression passes a function: a use, not a declaration
    if (!is_name(j) || (!extending && (is(j + 1, ".") || is(j + 1, "(")))) return i + 1;
    Class& here = *open.back();
    std::size_t k = j + 1;
    while (k < t_.size() && t_[k].kind == 's') ++k;
    // redeclared in a modification: what it names is used here, and it is no class of this one
    const bool modified = in_modification(i);
    Class& into = modified ? here : here.kid(text(j));
    if (!modified) {
      made.push_back(&into), into.from = i, into.to = i, into.kind = kind, into.says = said(j + 1);
      into.hidden = here.shut, into.shut = false;
    }
    if (extending && !modified) into.extends_own = true;
    if (!is(k, "=")) {
      if (!modified) open.push_back(&into);
      return j + 1;
    }
    ++k;
    if (is(k, "enumeration")) return std::max(past_brackets(k + 1), i + 1);
    // a short class, `type T = Base(…)`: its first name is its base, the rest it uses
    int depth = 0;
    bool first = true;
    for (; k < t_.size(); ++k) {
      if ((is(k, ";") || is(k, ",")) && depth == 0) break;
      if (depth == 0 && t_[k].kind == 's' && !modified && into.says.empty()) into.says = said(k);
      if (is(k, "annotation") && is(k + 1, "(")) {
        k = annotation(k + 1, into) - 1;
        continue;
      }
      if (is(k, "(") || is(k, "[") || is(k, "{")) ++depth;
      if (is(k, ")") || is(k, "]") || is(k, "}")) {
        if (depth == 0) break;
        --depth;
      }
      if (starts_name(k)) {
        std::size_t after = k;
        Name name = dotted(after);
        if (!modifier(k, after)) {
          if (first && modified) into.given.push_back(name);
          (first && !modified ? into.bases : into.uses).push_back(std::move(name));
          first = false;
        }
        k = after - 1;
      }
    }
    if (!modified) into.to = k;
    tables(i, k, into);
    return std::max(k, i + 1);
  }

  std::size_t import(std::size_t k, Class& here) {
    if (!is_name(k)) return k;
    Name path = dotted(k);
    std::string alias;
    if (is(k, "=") && is_name(k + 1)) {
      alias = path.front();
      ++k;
      path = dotted(k);
    }
    bool all = false;
    if (is(k, ".*")) {
      all = true, ++k;
    } else if (is(k, ".") && is(k + 1, "*")) {
      all = true, k += 2;
    } else if (is(k, ".") && is(k + 1, "{")) {
      for (k += 2; k < t_.size() && !is(k, "}"); ++k)
        if (is_name(k)) {
          Name one = path;
          one.push_back(text(k));
          here.imports.push_back({text(k), std::move(one), false});
        }
      return k + 1;
    }
    here.imports.push_back({alias.empty() ? path.back() : alias, std::move(path), all});
    return k;
  }
};

// ── Lookup ──────────────────────────────────────────────────────────────────

struct Found {
  Class* cls = nullptr;
  bool component = false;  // the name is a component of `cls`
  bool partial = false;    // only the first parts of the name were found
  explicit operator bool() const { return cls != nullptr; }
};

class Lookup {
 public:
  explicit Lookup(Class& root) : root_(root) {}

  const std::vector<Class*>& bases(Class& c) {
    if (const auto it = bases_.find(&c); it != bases_.end()) return it->second;
    bases_[&c];  // a class that extends itself by some way round finds nothing more
    ++pending_;
    std::vector<Class*> out;
    if (c.extends_own && c.parent)
      for (Class* above : bases(*c.parent))
        if (const Found f = member(*above, c.name); f && !f.component && f.cls != &c) out.push_back(f.cls);
    for (const Name& base : c.bases)
      if (const Found f = find(base, c.parent ? *c.parent : c); f && !f.component && f.cls != &c) out.push_back(f.cls);
    --pending_;
    return bases_[&c] = std::move(out);
  }

  // `name` in `c`, its own or inherited.
  Found member(Class& c, const std::string& name) {
    const auto key = std::make_pair(&c, name);
    if (const auto it = members_.find(key); it != members_.end()) return it->second;
    members_[key] = {};
    Found found;
    if (const auto kid = c.kids.find(name); kid != c.kids.end()) {
      found = {kid->second.get()};
    } else if (c.components.contains(name)) {
      found = {&c, true};
    } else {
      for (Class* base : bases(c))
        if ((found = member(*base, name))) break;
    }
    // "not here" said while some class's bases are still being looked up may not last
    if (!found && pending_ > 0) members_.erase(key);
    else members_[key] = found;
    return found;
  }

  // What a name written in `scope` means: the class, or the class holding the component; its first part looked up
  // outwards, imports included, the rest inwards.
  Found find(const Name& name, Class& scope) {
    const auto key = std::make_pair(&scope, name);
    if (const auto it = found_.find(key); it != found_.end()) return it->second;
    found_[key] = {};
    Found got;
    std::size_t p = 1;
    if (name.front().empty()) {
      got = {&root_};
    } else {
      const std::string& first = name.front();
      for (Class* s = &scope; s && !got; s = s->parent) {
        got = member(*s, first);
        if (got) break;
        for (const Import& i : s->imports)
          if (!i.all && i.alias == first) {
            got = find(absolute(i.path), root_);
            break;
          }
        for (const Import& i : s->imports) {
          if (got || !i.all) continue;
          if (const Found package = find(absolute(i.path), root_)) got = member(*package.cls, first);
        }
      }
    }
    for (; p < name.size() && got && !got.component; ++p) {
      const Found next = member(*got.cls, name[p]);
      if (!next) break;  // the deepest class the name reaches
      got = next;
    }
    if (p < name.size() && got) got.partial = true;
    if (!got && pending_ > 0) found_.erase(key);
    else found_[key] = got;
    return got;
  }

 private:
  static Name absolute(const Name& path) {
    Name out{""};
    if (!path.empty() && path.front().empty()) out.clear();
    out.insert(out.end(), path.begin(), path.end());
    return out;
  }

  Class& root_;
  int pending_ = 0;
  std::map<Class*, std::vector<Class*>> bases_;
  std::map<std::pair<Class*, std::string>, Found> members_;
  std::map<std::pair<Class*, Name>, Found> found_;
};

// ── Reach ───────────────────────────────────────────────────────────────────

void all_of(Class& c, std::vector<Class*>& out) {
  for (auto& [name, kid] : c.kids) {
    out.push_back(kid.get());
    all_of(*kid, out);
  }
}

// Whether one of the classes in `c`, its own or inherited, is in `marked`.
bool holds(Class& c, const std::set<Class*>& marked, Lookup& lookup, std::set<Class*>& seen) {
  if (!seen.insert(&c).second) return false;
  for (auto& [name, kid] : c.kids)
    if (marked.contains(kid.get()) || holds(*kid, marked, lookup, seen)) return true;
  return std::ranges::any_of(lookup.bases(c), [&](Class* base) { return holds(*base, marked, lookup, seen); });
}

// The classes that are part of their parent without being named: an external object's constructor and destructor, an
// operator record's functions.
bool part_of_parent(const Class& c) {
  return c.parent && c.parent->parent &&
         (c.name == "constructor" || c.name == "destructor" || c.name.starts_with('\'') ||
          c.parent->name.starts_with('\''));
}

std::set<std::string> reach(Class& root, bool reading) {
  std::vector<Class*> classes;
  all_of(root, classes);  // a class before those in it: its bases are what their names are looked up in
  Lookup lookup(root);
  std::map<Class*, std::vector<Class*>> users;
  std::vector<std::pair<Class*, const Name*>> unsure;  // names no lookup answered whole
  std::set<Class*> marked;
  std::vector<Class*> todo;
  const auto mark = [&](Class* c) {
    if (marked.insert(c).second) todo.push_back(c);
  };
  for (Class* c : classes) {
    for (Class* base : lookup.bases(*c)) users[base].push_back(c);
    const auto note_use = [&](const Name& name, bool annotated) {
      const Found f = lookup.find(name, *c);
      const bool own = name.size() == (name.front().empty() ? 2U : 1U) && builtin(name.back());
      if ((!f || f.partial) && !annotated && !own) unsure.emplace_back(c, &name);
      if (f && f.cls != c) users[f.cls].push_back(c);
    };
    for (const Name& name : c->uses) note_use(name, false);
    for (const Name& name : c->notes) note_use(name, true);
    for (const Name& name : c->bases) note_use(name, false);
    if (part_of_parent(*c)) users[c].push_back(c->parent);
    const bool external = !c->external.empty() && (!quiet_symbols().contains(c->external) ||
                                                   (reading && reading_symbols().contains(c->external)));
    const bool table = reading && (c->from_file || (c->makes_table && !c->switches));
    if (c->doubtful || external || table) mark(c);
  }
  std::set<std::string> names;
  while (!todo.empty()) {
    while (!todo.empty()) {
      Class* c = todo.back();
      todo.pop_back();
      names.insert(c->name);
      for (Class* user : users[c]) mark(user);
    }
    for (const auto& [c, name] : unsure)  // in doubt: a name nothing answered that reads like a marked class's
      if (names.contains(name->back())) mark(c);
    // a package or a class given in a redeclaration brings what is in it, whatever names it is called by
    for (Class* c : classes) {
      if (marked.contains(c)) continue;
      for (const Name& name : c->given) {
        const Found f = lookup.find(name, *c);
        std::set<Class*> seen;
        if (f && !f.component && holds(*f.cls, marked, lookup, seen)) mark(c);
      }
    }
  }
  return names;
}

std::string slurp(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  if (!in) throw std::runtime_error("cannot read " + file.string());
  return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

// The libraries' Modelica files and the files that say how they are encoded, in a fixed order. Throws where a folder
// can't be listed.
std::vector<fs::path> library_files(const std::vector<fs::path>& dirs) {
  std::vector<fs::path> files;
  for (const fs::path& dir : dirs) {
    if (!fs::is_directory(dir)) continue;
    // a linked library is one of them; a link that leads back up ends at the depth
    for (auto it = fs::recursive_directory_iterator(
             dir, fs::directory_options::follow_directory_symlink | fs::directory_options::skip_permission_denied);
         it != fs::recursive_directory_iterator(); ++it) {
      if (it.depth() > 24) it.disable_recursion_pending();
      if ((it->path().extension() == ".mo" || it->path().filename() == "package.encoding") && it->is_regular_file())
        files.push_back(it->path());
    }
  }
  std::ranges::sort(files);
  return files;
}

// The folders whose files omc reads in another encoding than the one they are read in here.
std::vector<std::string> foreign_folders(const std::vector<fs::path>& files) {
  std::vector<std::string> out;
  for (const fs::path& file : files) {
    if (file.filename() != "package.encoding") continue;
    std::string said = slurp(file);
    std::erase_if(said, [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == '-'; });
    std::ranges::transform(said, said.begin(), [](char c) { return static_cast<char>(std::toupper(c)); });
    if (said != "UTF8") out.push_back((file.parent_path() / "").string());
  }
  return out;
}

// The class a file is, by its name: what stands for its classes when its text can't be read.
std::string class_of(const fs::path& file) {
  const fs::path named = file.stem() == "package" ? file.parent_path().filename() : file.stem();
  const std::string name = named.string();
  return name.substr(0, name.find(' '));  // "Modelica 4.1.0"
}

std::set<std::string> build(const std::vector<fs::path>& files, bool reading) {
  Class root;
  const std::vector<std::string> foreign = foreign_folders(files);
  for (const fs::path& file : files) {
    if (file.extension() != ".mo") continue;
    const std::string text = slurp(file);
    const auto read = tokens(text);
    if (!read) {
      root.kid(class_of(file)).doubtful = true;
      continue;
    }
    Reader reader(*read);
    const bool whole = reader.into(root);
    const bool encoded =
        std::ranges::any_of(foreign, [&](const std::string& dir) { return file.string().starts_with(dir); });
    if (whole && !encoded) continue;
    // in doubt: every class this file may hold counts
    root.kid(class_of(file)).doubtful = true;
    for (Class* c : reader.made) c->doubtful = true;
  }
  return reach(root, reading);
}

// What says the files are the ones a kept list was made from: each one's path, size and time.
std::string fingerprint(const std::vector<fs::path>& files) {
  std::string out;
  for (const fs::path& file : files)
    out += file.string() + '\n' + std::to_string(fs::file_size(file)) + ' ' +
           std::to_string(static_cast<long long>(fs::last_write_time(file).time_since_epoch().count())) + '\n';
  return out;
}

}  // namespace

bool files_act(const fs::path& path, const std::set<std::string>& acting, bool reading) {
  const bool folder = fs::is_directory(path);
  const std::vector<fs::path> files =
      folder ? library_files({path}) : std::vector<fs::path>{path, path.parent_path() / "package.encoding"};
  std::vector<fs::path> there;
  std::ranges::copy_if(files, std::back_inserter(there), [](const fs::path& f) { return fs::exists(f); });
  if (!foreign_folders(there).empty()) return true;  // read in another encoding than here: in doubt
  return std::ranges::any_of(
      there, [&](const fs::path& f) { return f.extension() == ".mo" && acts(slurp(f), acting, reading); });
}

std::set<std::string> acting_names(const std::vector<fs::path>& dirs, bool reading) {
  static std::mutex mutex;
  // each way apart: a shared hub's people are judged both ways, in turns
  static std::array<std::string, 2> made_from;
  static std::array<std::set<std::string>, 2> made;
  const std::lock_guard lock(mutex);
  const std::vector<fs::path> files = library_files(dirs);
  if (std::string now = '\n' + fingerprint(files); now != made_from[reading]) {
    made[reading] = build(files, reading);
    made_from[reading] = std::move(now);
  }
  return made[reading];
}

bool acts(std::string_view code, const std::set<std::string>& acting, bool reading) {
  const auto read = tokens(code);
  if (!read) return true;
  for (std::size_t i = 0; i < read->size(); ++i)
    if (counts(*read, i, acting, reading)) return true;
  return false;
}

std::optional<Holder> holder(std::string_view code, const std::set<std::string>& acting, bool reading) {
  const auto read = tokens(code);
  if (!read) return std::nullopt;
  auto hit = std::ranges::find_if(*read, [](const Token& t) { return t.kind == 'i' && t.text == "external"; });
  const bool external = hit != read->end();
  auto at = static_cast<std::size_t>(hit - read->begin());
  if (!external) {
    for (at = 0; at < read->size() && !counts(*read, at, acting, reading); ++at) {}
    if (at == read->size()) return std::nullopt;
  }
  Class root;
  Reader reader(*read);
  reader.into(root);
  const Class* inner = nullptr;
  for (const Class* c : reader.made)
    if (c->from <= at && at <= c->to && (!inner || c->from > inner->from)) inner = c;
  std::string name;
  for (; inner && inner->parent; inner = inner->parent) name = name.empty() ? inner->name : inner->name + "." + name;
  const auto line = std::count(code.data(), (*read)[at].text.data(), '\n') + 1;
  return Holder{std::move(name), external, static_cast<int>(line)};
}

Tops tops(std::string_view code) {
  Tops out;
  const auto read = tokens(code);
  if (!read) return out;
  Class root;
  Reader reader(*read);
  reader.into(root);
  const auto first = [&](const Name& name) {
    const std::string& one = name.front().empty() && name.size() > 1 ? name[1] : name.front();
    if (!builtin(one)) out.named.insert(one);
  };
  for (const Class* c : reader.made) {
    if (c->parent == &root) out.declared.insert(c->name);
    for (const auto* names : {&c->uses, &c->bases, &c->given}) std::ranges::for_each(*names, first);
    for (const Import& i : c->imports) first(i.path);
  }
  return out;
}

std::vector<Listed> listed(const std::vector<fs::path>& files) {
  Class root;
  for (std::size_t n = 0; n < files.size(); ++n) {
    std::ifstream in(files[n], std::ios::binary);
    if (!in) continue;
    const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
    const auto read = tokens(text);
    if (!read) continue;
    Reader reader(*read);
    reader.into(root);
    for (Class* c : reader.made) c->file = n;
  }
  const auto full = [&](const Class* c) {
    std::string out;
    for (; c && c != &root; c = c->parent) out = out.empty() ? c->name : c->name + "." + out;
    return out;
  };
  Lookup lookup(root);
  // a name outside these files is said as it is written
  const auto meant = [&](const Name& name, Class& scope) {
    if (const Found f = lookup.find(name, scope); f && !f.component && !f.partial) return full(f.cls);
    std::string out;
    for (const std::string& part : name)
      if (!part.empty()) out += (out.empty() ? "" : ".") + part;
    return out;
  };
  std::vector<Listed> out;
  std::vector<Class*> todo{&root};
  while (!todo.empty()) {
    Class& c = *todo.back();
    todo.pop_back();
    for (auto kid = c.kids.rbegin(); kid != c.kids.rend(); ++kid) todo.push_back(kid->second.get());
    if (c.kind.empty()) continue;
    const bool top = c.parent == &root;
    bool hidden = false;
    for (const Class* at = &c; at != &root; at = at->parent) hidden = hidden || at->hidden;
    // a package that only a `within` names is declared elsewhere
    const bool packaged = !top && (c.parent->kind.empty() || c.parent->kind == "package");
    Listed one{full(&c), c.kind, c.says, files[c.file], top, packaged, hidden, {}, {}};
    for (const Name& base : c.bases) one.bases.push_back(meant(base, *c.parent));
    for (const Name& type : c.types) one.types.push_back(meant(type, c));
    out.push_back(std::move(one));
  }
  return out;
}

}  // namespace articula::screen
