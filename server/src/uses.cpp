// Uses of a class in the open folder's files (uses.hpp): each file is read into a tree of its classes, with every name
// that its text looks up and where it stands, and each name is then looked up as Modelica does (MLS chapter 5).

#include "articula/uses.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <deque>
#include <memory>
#include <optional>

#include "articula/screen.hpp"
#include "articula/splice.hpp"
#include "articula/write.hpp"

namespace articula::uses {

namespace {

namespace fs = std::filesystem;

constexpr std::size_t kLibrary = static_cast<std::size_t>(-1);  // the file of what a library's text says

// ── Words ───────────────────────────────────────────────────────────────────

struct Word {
  std::string_view text;
  std::size_t at;  // its first byte
  char kind;       // 'i' a name, 'k' a keyword, 's' a string, 'n' a number, 'p' anything else
};

std::optional<std::vector<Word>> words(std::string_view text) {
  const auto lexed = lex(text);
  if (!lexed) return std::nullopt;
  std::vector<Word> out;
  out.reserve(lexed->code.size());
  for (const Token& t : lexed->code) {
    // two characters that are one operator
    if (!out.empty() && out.back().kind == 'p' && out.back().text.size() == 1 && t.text.size() == 1 &&
        out.back().at + 1 == t.at) {
      const std::string_view two = text.substr(out.back().at, 2);
      if (two == ":=" || two == "==" || two == "<=" || two == ">=" || two == "<>" || two == ".*") {
        out.back().text = two;
        continue;
      }
    }
    const auto c = static_cast<unsigned char>(t.text.front());
    const char kind = c == '"'                                    ? 's'
                      : std::isdigit(c)                           ? 'n'
                      : c != '\'' && !std::isalpha(c) && c != '_' ? 'p'
                      : keyword(t.text)                           ? 'k'
                                                                  : 'i';
    out.push_back({t.text, t.at, kind});
  }
  return out;
}

// ── The tree ────────────────────────────────────────────────────────────────

struct Node;

struct Part {
  std::string_view text;
  std::size_t at;  // its first byte
};

// A name that a text looks up.
struct Ref {
  std::size_t file = kLibrary;
  Node* scope = nullptr;  // the class whose text holds it
  std::vector<Part> parts;
  bool global = false;     // from the top: `.A`, an import, `within`, a link
  bool base = false;       // after `extends`: not looked up in what it inherits itself
  bool inherited = false;  // the name a redeclaration declares: of what its class inherits
  bool fixed = false;      // a `for`'s own name there, or a drawing's word of Modelica's: it means nothing of the files
  const Ref* of = nullptr;  // its parts are elements of the class that `of` names: a modification's, `import A.{b}`
};

struct Import {
  std::string_view alias;
  const Ref* path = nullptr;
  bool all = false;  // import A.B.*
};

struct Node {
  std::string name;
  Node* parent = nullptr;  // none at the top
  std::map<std::string, std::unique_ptr<Node>, std::less<>> kids;
  std::map<std::string, const Ref*, std::less<>> components;  // each with its type
  std::vector<const Ref*> bases;
  std::vector<Import> imports;
  bool encapsulated = false;
  bool extends_own = false;                  // `model extends X`
  const Ref* redeclares = nullptr;           // the inherited element it takes the place of
  std::string id;                            // the same for a file's class before and after a rename
  std::size_t file = kLibrary;               // the file that declares it
  std::vector<std::size_t> names;            // the bytes where its own text names it: after its kind, after `end`
  fs::path dir;                              // a library's package that is a folder, read as it is asked
  bool read = false, finding = false;        // of `dir`; of `found`
  std::optional<std::vector<Node*>> found;   // its bases
  bool own = false;                          // declared by the file that is named after it
  std::vector<std::unique_ptr<Node>> twins;  // declarations of a name that another one has

  Node& kid(std::string_view n) {
    auto it = kids.find(n);
    if (it == kids.end()) {
      it = kids.emplace(std::string(n), std::make_unique<Node>()).first;
      it->second->name = std::string(n);
    }
    return *it->second;
  }
};

// ── Reading ─────────────────────────────────────────────────────────────────

// The annotations that hold a drawing (MLS chapter 18).
bool draws(std::string_view element) {
  static constexpr std::array<std::string_view, 7> names = {"Icon", "Diagram", "Placement", "Line",
                                                            "Text", "IconMap", "DiagramMap"};
  return std::ranges::find(names, element) != names.end();
}

// In a drawing, `name` with the words after it: one of its records being made, or a value of one of its enumerations.
bool drawings_word(std::string_view name, std::string_view next, std::string_view after) {
  static constexpr std::array<std::string_view, 7> records = {"Line", "Rectangle", "Ellipse",      "Polygon",
                                                              "Text", "Bitmap",    "DynamicSelect"};
  static const std::map<std::string_view, std::set<std::string_view>> enumerations = {
      {"Arrow", {"None", "Open", "Filled", "Half"}},
      {"BorderPattern", {"None", "Raised", "Sunken", "Engraved"}},
      {"EllipseClosure", {"None", "Chord", "Radial"}},
      {"FillPattern",
       {"None", "Solid", "Horizontal", "Vertical", "Cross", "Forward", "Backward", "CrossDiag", "HorizontalCylinder",
        "VerticalCylinder", "Sphere"}},
      {"LinePattern", {"None", "Solid", "Dash", "Dot", "DashDot", "DashDotDot"}},
      {"Smooth", {"None", "Bezier"}},
      {"TextAlignment", {"Left", "Center", "Right"}},
      {"TextStyle", {"Bold", "Italic", "UnderLine"}}};
  if (next == "(") return std::ranges::find(records, name) != records.end();
  const auto found = enumerations.find(name);
  return next == "." && found != enumerations.end() && found->second.contains(after);
}

// One file's text, as Modelica's grammar has it, as far as names go: what isn't understood is stepped over.
class Reader {
 public:
  // `stem`: what the file is named, a package.mo after its folder.
  Reader(const std::vector<Word>& w, std::size_t file, Node& root, std::deque<Ref>& refs, std::string stem = {})
      : w_(w), file_(file), root_(root), refs_(refs), stem_(std::move(stem)) {}

  std::vector<Node*> made;  // the classes the file declares
  std::vector<Node*> tops;  // those of them at the file's top

  void read() {
    Node* at_ = &root_;
    if (accept("within")) {
      Ref name = ref(root_);
      name.global = true;
      if (dotted(name)) {
        const Ref* within = keep(std::move(name));
        for (const Part& p : within->parts) {
          Node& down = at_->kid(p.text);
          if (at_ != &root_) down.parent = at_;
          if (down.id.empty()) down.id = "within " + (at_ == &root_ ? "" : at_->id) + "." + down.name;
          at_ = &down;
        }
      }
      accept(";");
    }
    while (i_ < w_.size()) {
      accept("final");
      if (class_starts()) {
        tops.push_back(definition(*at_, false, true));
        accept(";");
      } else ++i_;
    }
    links();
  }

 private:
  const std::vector<Word>& w_;
  std::size_t i_ = 0;
  std::size_t file_;
  Node& root_;
  std::deque<Ref>& refs_;
  std::string stem_;
  int depth_ = 0;         // of what nests, so that no text runs the stack out
  bool drawing_ = false;  // inside an annotation that holds a drawing
  // where a `for`'s name is its own, by the words, and the words that declare one
  struct Own {
    std::string_view name;
    std::size_t from, to;
  };
  std::vector<Own> own_;
  std::set<std::size_t> iterators_;

  std::string_view word(std::size_t k = 0) const { return i_ + k < w_.size() ? w_[i_ + k].text : std::string_view(); }
  char kind(std::size_t k = 0) const { return i_ + k < w_.size() ? w_[i_ + k].kind : ' '; }
  bool at(std::string_view s, std::size_t k = 0) const { return word(k) == s; }
  bool accept(std::string_view s) {
    if (!at(s)) return false;
    ++i_;
    return true;
  }

  Ref ref(Node& scope) const {
    Ref r;
    r.file = file_;
    r.scope = &scope;
    return r;
  }
  const Ref* keep(Ref r) {
    refs_.push_back(std::move(r));
    return &refs_.back();
  }
  Part part(std::size_t k) const { return {w_[k].text, w_[k].at}; }

  // `.A.B` or `A.B` into `r`; false where no name stands.
  bool dotted(Ref& r) {
    if (at(".") && kind(1) == 'i') r.global = true, ++i_;
    if (kind() != 'i') return false;
    r.parts.push_back(part(i_++));
    while (at(".") && kind(1) == 'i') r.parts.push_back(part(i_ + 1)), i_ += 2;
    return true;
  }

  // The name at the reading place, kept: the class a declaration or an extends is of.
  const Ref* named(Node& scope) {
    Ref r = ref(scope);
    return dotted(r) ? keep(std::move(r)) : nullptr;
  }

  // Past the bracket that closes the one at the reading place.
  std::size_t past(std::size_t k) const { return std::min(closing(w_, k) + 1, w_.size()); }

  // A "." at `d` that starts a name from the top, not a part of `a.b`, `a[1].b` or `1.e5`.
  bool global_dot(std::size_t d) const {
    if (w_[d].text != ".") return false;
    if (d == 0) return true;
    const Word& before = w_[d - 1];
    if (before.kind == 'i' || before.text == ")" || before.text == "]") return false;
    return before.kind != 'n' || before.at + before.text.size() != w_[d].at;
  }

  static bool opens(std::string_view t) { return t == "(" || t == "[" || t == "{"; }
  static bool shuts(std::string_view t) { return t == ")" || t == "]" || t == "}"; }

  // Whether the `for` at the word `k` is a loop's, not an array's or a reduction's.
  bool loops(std::size_t k) const {
    for (int depth = 0; ++k < w_.size();) {
      const std::string_view t = w_[k].text;
      if (opens(t)) ++depth;
      else if (shuts(t)) {
        if (depth-- == 0) return false;
      } else if (depth == 0 && (t == "loop" || t == ";")) return t == "loop";
    }
    return false;
  }

  // The names that the `for` at the word `k` makes its own, and over which words: a loop's to its `end for`, an
  // array's or a reduction's `… for i in …` within its brackets. Never over its own range, whose names stand outside.
  void iterators(std::size_t k) {
    const bool loop = loops(k);
    std::size_t open = k, close = w_.size(), end = k + 1;
    if (loop) {
      for (int inner = 0; end < w_.size(); ++end) {
        if (w_[end].text == "end" && end + 1 < w_.size() && w_[end + 1].text == "for") {
          if (inner-- == 0) break;
          ++end;
        } else if (w_[end].text == "for" && loops(end)) ++inner;
      }
    } else {
      for (int depth = 0; open > 0;) {
        const std::string_view t = w_[--open].text;
        if (shuts(t)) ++depth;
        else if (opens(t) && depth-- == 0) break;
      }
      close = closing(w_, open);
    }
    for (std::size_t p = k + 1; p < w_.size() && w_[p].kind == 'i';) {
      const std::string_view name = w_[p].text;
      iterators_.insert(p++);
      if (p < w_.size() && w_[p].text == "in")
        for (int depth = 0; ++p < w_.size();) {
          const std::string_view t = w_[p].text;
          if (opens(t)) ++depth;
          else if (shuts(t)) {
            if (depth-- == 0) break;
          } else if (depth == 0 && (t == "," || t == "loop" || t == ";")) break;
        }
      if (loop) {
        own_.push_back({name, p, end});
      } else {
        own_.push_back({name, open + 1, k});  // the expression before `for`
        own_.push_back({name, p, close});
      }
      if (p >= w_.size() || w_[p].text != ",") break;
      ++p;
    }
  }

  // The names that the words from `from` to `to` look up: an expression's, equations', statements'.
  void names(std::size_t from, std::size_t to, Node& scope) {
    to = std::min(to, w_.size());
    for (std::size_t k = from; k < to; ++k)
      if (w_[k].text == "for" && !(k > 0 && w_[k - 1].text == "end")) iterators(k);
    const std::size_t was = i_;
    for (std::size_t k = from; k < to; ++k) {
      if (w_[k].kind != 'i' || (k > 0 && w_[k - 1].text == "." && !global_dot(k - 1))) continue;
      const std::size_t start = k > 0 && w_[k - 1].text == "." ? k - 1 : k;
      i_ = start;
      Ref r = ref(scope);
      dotted(r);
      const std::string_view name = r.parts.front().text;
      // `f(a = 1)` names what f takes, `for i` its loop
      const bool argument = start > 0 && (w_[start - 1].text == "(" || w_[start - 1].text == ",") && at("=");
      r.fixed = (!r.global &&
                 std::ranges::any_of(own_, [&](const Own& o) { return o.name == name && o.from <= k && k < o.to; })) ||
                (drawing_ && drawings_word(name, k + 1 < w_.size() ? w_[k + 1].text : std::string_view(),
                                           k + 2 < w_.size() ? w_[k + 2].text : std::string_view()));
      if (!argument && !iterators_.contains(k)) keep(std::move(r));
      k = i_ - 1;
    }
    i_ = was;
  }

  // An expression, up to what ends it in its place.
  void expression(Node& scope) {
    const std::size_t from = i_;
    for (int depth = 0; i_ < w_.size(); ++i_) {
      const std::string_view t = word();
      if (t == "(" || t == "[" || t == "{") ++depth;
      else if (t == ")" || t == "]" || t == "}") {
        if (depth == 0) break;
        --depth;
      } else if (depth == 0 && (t == "," || t == ";" || t == "annotation" || t == "constrainedby")) break;
    }
    names(from, i_, scope);
  }

  void subscripts(Node& scope) {
    if (!at("[")) return;
    const std::size_t end = past(i_);
    names(i_ + 1, end - 1, scope);
    i_ = end;
  }

  void description() {
    while (kind() == 's') {
      ++i_;
      if (at("+") && kind(1) == 's') ++i_;
    }
  }

  void annotation(Node& scope) {
    ++i_;
    if (at("(")) arguments(scope, nullptr, true);
  }

  void constrained(Node& scope) {
    ++i_;  // constrainedby
    const Ref* base = named(scope);
    if (at("(")) arguments(scope, base, false);
  }

  // What may follow a declaration: its description, `constrainedby`, its annotation.
  void trailing(Node& scope) {
    description();
    if (at("constrainedby")) constrained(scope), description();
    if (at("annotation")) annotation(scope);
  }

  // `( … )`: a modification of the class that `of` names, or an annotation, whose elements are its own words.
  void arguments(Node& scope, const Ref* of, bool annotating) {
    if (++depth_ > 200) {
      i_ = past(i_), --depth_;
      return;
    }
    ++i_;
    while (i_ < w_.size() && !at(")") && !at(";")) {
      const std::size_t before = i_;
      argument(scope, of, annotating);
      if (!accept(",") && !at(")"))  // not understood: on to the next one
        for (int depth = 0; i_ < w_.size() && !(depth == 0 && (at(",") || at(")") || at(";"))); ++i_) {
          if (at("(") || at("[") || at("{")) ++depth;
          if (at(")") || at("]") || at("}")) --depth;
        }
      if (i_ == before) ++i_;
    }
    accept(")");
    --depth_;
  }

  void argument(Node& scope, const Ref* of, bool annotating) {
    while (accept("each") || accept("final")) {}
    const bool redeclared = accept("redeclare");
    while (accept("each") || accept("final")) {}
    const bool replaceable = accept("replaceable");
    // the element of the modified class that the name at `k` is
    const auto element = [&](std::size_t k) {
      if (annotating || !of) return;
      Ref r = ref(scope);
      r.of = of;
      r.parts.push_back(part(k));
      keep(std::move(r));
    };
    if (redeclared || replaceable) {
      if (class_starts()) {  // `redeclare model Pump = X(…)`
        prefixes();
        accept("extends");
        if (kind() != 'i') return;
        element(i_++);
        if (accept("=")) short_body(scope, nullptr);
      } else {  // `redeclare X x(…)`
        type_prefixes();
        const Ref* type = named(scope);
        subscripts(scope);
        if (kind() != 'i') return;
        element(i_++);
        subscripts(scope);
        if (at("(")) arguments(scope, type, annotating);
        if (accept("=") || accept(":=")) expression(scope);
      }
      trailing(scope);
      return;
    }
    Ref path = ref(scope);
    path.of = of;
    if (!dotted(path)) return;
    const bool drew = drawing_;
    drawing_ = drawing_ || (annotating && draws(path.parts.front().text));
    const Ref* kept = !annotating && of ? keep(std::move(path)) : nullptr;
    subscripts(scope);
    if (at("(")) arguments(scope, kept, annotating);
    if (accept("=") || accept(":=")) expression(scope);
    description();
    drawing_ = drew;
  }

  void type_prefixes() {
    while (accept("flow") || accept("stream") || accept("discrete") || accept("parameter") || accept("constant") ||
           accept("input") || accept("output")) {}
  }

  // `X x(…), y;` in the class `scope`.
  void component(Node& scope) {
    type_prefixes();
    const Ref* type = named(scope);
    if (!type) return;
    subscripts(scope);
    while (kind() == 'i') {
      scope.components.emplace(std::string(word()), type);
      ++i_;
      subscripts(scope);
      if (at("(")) arguments(scope, type, false);
      if (accept("=") || accept(":=")) expression(scope);
      if (accept("if")) expression(scope);
      description();
      if (at("annotation")) annotation(scope);
      if (!accept(",")) break;
    }
  }

  bool class_starts() const {
    std::size_t k = i_;
    while (k < w_.size() && class_prefix(w_[k].text)) ++k;
    return k < w_.size() && opens_a_class(w_[k].text);
  }

  // Past the words before a class's name; true when `encapsulated` is one of them.
  bool prefixes() {
    bool encapsulated = false;
    for (; i_ < w_.size() && !opens_a_class(word()); ++i_) encapsulated = encapsulated || at("encapsulated");
    if (at("operator") && (at("record", 1) || at("function", 1))) ++i_;
    ++i_;
    return encapsulated;
  }

  // What follows `=` of a short class: its base and how it modifies it. The new class is `into`, if any.
  void short_body(Node& scope, Node* into) {
    if (accept("enumeration")) {
      if (at("(")) i_ = past(i_);
      return;
    }
    if (accept("der")) {
      if (!at("(")) return;
      const std::size_t end = past(i_);
      names(i_ + 1, end - 1, scope);
      i_ = end;
      return;
    }
    accept("input") || accept("output");
    const Ref* base = named(scope);
    if (!base) return;
    if (into) into->bases.push_back(base);
    subscripts(scope);
    if (at("(")) arguments(scope, base, false);
  }

  // The class `name` of `parent`. Two files may declare one, as what the trash put beside a newcomer, "Tank
  // (restored).mo", does: the name then means the one of the file named after it, and the other stands aside.
  Node& declared(Node& parent, std::string_view name, bool top) {
    Node& node = parent.kid(name);
    const bool own = top && stem_ == name;
    if (!top || file_ == kLibrary || node.file == kLibrary || node.file == file_) {
      node.own = node.own || own;
      return node;
    }
    auto other = std::make_unique<Node>();
    other->name = node.name;
    other->own = own;
    Node& made_now = *other;
    if (own && !node.own) {
      auto& slot = parent.kids.find(name)->second;
      std::swap(slot, other);
    }
    parent.twins.push_back(std::move(other));
    return made_now;
  }

  Node* definition(Node& parent, bool redeclared, bool top = false) {
    const bool encapsulated = prefixes();
    const bool extending = accept("extends");
    if (kind() != 'i') return nullptr;
    const std::size_t name = i_++;
    Node& node = declared(parent, w_[name].text, top);
    node.parent = &parent == &root_ ? nullptr : &parent;
    node.file = file_;
    node.id = (file_ == kLibrary ? "library " + parent.id + "." + node.name
                                 : "file " + std::to_string(file_) + ":" + std::to_string(name));
    node.encapsulated = encapsulated;
    node.extends_own = extending;
    node.names.push_back(w_[name].at);
    made.push_back(&node);
    if (redeclared || extending) {
      Ref r = ref(parent);
      r.inherited = true;
      r.parts.push_back(part(name));
      node.redeclares = keep(std::move(r));
    }
    if (!extending && accept("=")) {
      short_body(parent, &node);
      trailing(parent);
      return &node;
    }
    if (++depth_ > 200) {  // no class is that deep
      i_ = w_.size();
      return &node;
    }
    if (extending && at("(")) arguments(node, node.redeclares, false);
    description();
    composition(node, w_[name].text);
    if (at("end") && word(1) == w_[name].text) {
      node.names.push_back(w_[i_ + 1].at);
      i_ += 2;
    }
    --depth_;
    return &node;
  }

  bool section() const {
    return at("public") || at("protected") || at("equation") || at("algorithm") || at("external") ||
           (at("initial") && (at("equation", 1) || at("algorithm", 1)));
  }
  bool ends(std::string_view name) const { return at("end") && word(1) == name && at(";", 2); }

  void composition(Node& node, std::string_view name) {
    while (i_ < w_.size() && !ends(name)) {
      if (accept("public") || accept("protected")) continue;
      if (at("external")) {
        external(node);
      } else if (section()) {
        code(node, name);
      } else if (at("annotation")) {
        annotation(node);
        accept(";");
      } else {
        const std::size_t before = i_;
        element(node);
        if (i_ == before) ++i_;
      }
    }
  }

  // `external "C" y = f(a, b) annotation(…);`: f is the other language's, what stands around it the function's names.
  void external(Node& node) {
    ++i_;  // external
    if (kind() == 's') ++i_;
    std::size_t from = i_;
    while (i_ < w_.size() && !at(";") && !at("annotation") && !at("(")) ++i_;
    if (at("(")) {
      names(from, i_ - 1, node);
      const std::size_t end = past(i_);
      names(i_ + 1, end - 1, node);
      i_ = end;
    }
    while (i_ < w_.size() && !at(";"))
      if (at("annotation")) annotation(node);
      else ++i_;
    accept(";");
  }

  // Equations or statements, up to the next section.
  void code(Node& node, std::string_view name) {
    accept("initial");
    ++i_;
    std::size_t from = i_;
    while (i_ < w_.size() && !section() && !ends(name)) {
      if (at("annotation") && at("(", 1)) {
        names(from, i_, node);
        annotation(node);
        from = i_;
      } else ++i_;
    }
    names(from, i_, node);
  }

  void element(Node& node) {
    if (accept("import")) {
      import(node);
    } else if (accept("extends")) {
      Ref base = ref(node);
      base.base = true;
      if (dotted(base)) {
        const Ref* kept = keep(std::move(base));
        node.bases.push_back(kept);
        if (at("(")) arguments(node, kept, false);
        trailing(node);
      }
    } else {
      bool redeclared = false;
      while (at("redeclare") || at("final") || at("inner") || at("outer")) redeclared |= word() == "redeclare", ++i_;
      accept("replaceable");
      if (class_starts()) definition(node, redeclared);
      else component(node);
      if (at("constrainedby")) constrained(node), trailing(node);
    }
    accept(";");
  }

  void import(Node& node) {
    std::string_view alias;
    if (kind() == 'i' && at("=", 1)) alias = word(), i_ += 2;
    Ref name = ref(node);
    name.global = true;
    if (!dotted(name)) return;
    const Ref* path = keep(std::move(name));
    if (!alias.empty()) {
      node.imports.push_back({alias, path, false});
    } else if (accept(".*")) {
      node.imports.push_back({{}, path, true});
    } else if (at(".") && at("*", 1)) {
      node.imports.push_back({{}, path, true});
      i_ += 2;
    } else if (at(".") && at("{", 1)) {
      for (i_ += 2; i_ < w_.size() && !at("}") && !at(";"); ++i_) {
        if (kind() != 'i') continue;
        Ref one = ref(node);
        one.of = path;
        one.parts.push_back(part(i_));
        node.imports.push_back({word(), keep(std::move(one)), false});
      }
      accept("}");
    } else {
      node.imports.push_back({path->parts.back().text, path, false});
    }
    trailing(node);
  }

  // `modelica://A.B/…` in a string: a full name.
  void links() {
    static constexpr std::string_view scheme = "modelica://";
    const auto same = [](char a, char b) { return std::tolower(static_cast<unsigned char>(a)) == b; };
    for (const Word& w : w_) {
      if (w.kind != 's') continue;
      const std::string_view s = w.text;
      for (auto found = std::ranges::search(s, scheme, same); !found.empty();
           found = std::ranges::search(std::ranges::subrange(found.end(), s.end()), scheme, same)) {
        Ref r = ref(root_);
        r.global = true;
        std::size_t k = static_cast<std::size_t>(found.end() - s.begin());
        while (k < s.size() && (std::isalpha(static_cast<unsigned char>(s[k])) || s[k] == '_')) {
          const std::size_t from = k;
          while (k < s.size() && word_byte(s[k])) ++k;
          r.parts.push_back({s.substr(from, k - from), w.at + from});
          if (k + 1 >= s.size() || s[k] != '.') break;
          ++k;
        }
        if (!r.parts.empty()) keep(std::move(r));
      }
    }
  }
};

// ── Lookup ──────────────────────────────────────────────────────────────────

// What a name is: a class, or a component of `owner`, of the type `type`.
struct Member {
  Node* cls = nullptr;
  Node* owner = nullptr;
  const Ref* type = nullptr;
  std::string_view component = {};

  explicit operator bool() const { return cls || owner; }
  std::string id() const {
    if (cls) return cls->id;
    return owner ? owner->id + "#" + std::string(component) : std::string();
  }
};

// The files' classes, and the libraries' as they are asked for.
class Tree {
 public:
  Tree(const std::vector<Source>& files, const Libraries& libraries) : files_(files), libraries_(libraries) {
    for (std::size_t f = 0; f < files.size(); ++f) {
      words_.push_back(words(files[f].text));
      tops.emplace_back();
      if (!words_.back()) {
        unread.insert(f);
        continue;
      }
      const fs::path& file = files[f].file;
      Reader reader(*words_.back(), f, roots_[files[f].place], refs,
                    (file.filename() == "package.mo" ? file.parent_path().filename() : file.stem()).string());
      reader.read();
      tops.back() = std::move(reader.tops);
      made.insert(made.end(), reader.made.begin(), reader.made.end());
    }
  }

  std::deque<Ref> refs;  // the files', in the order they are read
  std::vector<Node*> made;
  std::vector<std::vector<Node*>> tops;
  std::set<std::size_t> unread;

  // What each part of `r` names, as far as it can be told.
  std::vector<Member> resolve(const Ref& r) {
    std::vector<Member> out;
    if (r.fixed) return out;
    if (++depth_ > 64) {  // a name that leads back to itself
      --depth_;
      return out;
    }
    Member got;
    std::size_t k = 0;
    if (r.of) {
      const std::vector<Member> of = resolve(*r.of);
      if (!of.empty() && of.size() == r.of->parts.size())
        if (Node* cls = class_of(of.back())) got = member(*cls, r.parts.front().text);
    } else if (r.inherited) {
      for (Node* base : bases(*r.scope))
        if ((got = member(*base, r.parts.front().text))) break;
    } else if (r.global) {
      got = top(r.parts.front().text, r.file);
    } else if (r.base) {
      got = base_lookup(r.parts.front().text, *r.scope, r.file);
    } else {
      got = lookup(r.parts.front().text, r.scope, r.file);
    }
    while (got) {
      out.push_back(got);
      if (++k >= r.parts.size()) break;
      Node* cls = class_of(got);
      got = cls ? member(*cls, r.parts[k].text) : Member{};
    }
    --depth_;
    return out;
  }

  // `name` in `c`, its own or inherited.
  Member member(Node& c, std::string_view name) {
    open(c);
    if (const auto kid = c.kids.find(name); kid != c.kids.end()) return {kid->second.get()};
    if (const auto part = c.components.find(name); part != c.components.end())
      return {nullptr, &c, part->second, part->first};
    if (!c.dir.empty())
      if (Node* found = in_folder(c, name)) return {found};
    for (Node* base : bases(c))
      if (const Member m = member(*base, name)) return m;
    return {};
  }

  // What declares at the top of the place of the file `f`, else of the one other that has it, else a library.
  Member top(std::string_view name, std::size_t f) {
    if (f != kLibrary) {
      Node& near = roots_[files_[f].place];
      if (const auto it = near.kids.find(name); it != near.kids.end()) return {it->second.get()};
      // every place's, listed once: a folder of thousands of plain folders is not gone through for each name
      if (anywhere_.empty())
        for (const auto& [place, root] : roots_)
          for (const auto& [kid, node] : root.kids) anywhere_[kid].push_back(node.get());
      if (const auto it = anywhere_.find(name); it != anywhere_.end())
        return it->second.size() == 1 ? Member{it->second.front()} : Member{};
    }
    if (Node* library = installed(name)) return {library};
    return {};
  }

 private:
  const std::vector<Source>& files_;
  const Libraries& libraries_;
  std::optional<std::vector<fs::path>> dirs_;
  std::vector<std::optional<std::vector<Word>>> words_;
  std::map<fs::path, Node> roots_;                                   // by place
  std::map<std::string, std::vector<Node*>, std::less<>> anywhere_;  // every place's top classes, by name
  std::set<std::string, std::less<>> absent_;                        // the names that no library has
  Node library_;                                                     // the installed libraries' top
  std::deque<Ref> library_refs_;
  std::deque<std::string> library_texts_;
  std::deque<std::vector<Word>> library_words_;
  std::set<fs::path> opened_;
  int depth_ = 0;

  // A library's file into the libraries' tree.
  void read(const fs::path& file) {
    if (!opened_.insert(file).second) return;
    try {
      library_texts_.push_back(read_whole(file));
    } catch (const std::exception&) {  // not readable: it says nothing
      return;
    }
    auto w = words(library_texts_.back());
    if (!w) return;
    library_words_.push_back(std::move(*w));
    Reader(library_words_.back(), kLibrary, library_, library_refs_).read();
  }

  // Reads a library's package.mo the first time the package is asked.
  void open(Node& c) {
    if (c.dir.empty() || c.read) return;
    c.read = true;
    read(c.dir / "package.mo");
  }

  // A class of a library's package that is a file or a folder of its own.
  Node* in_folder(Node& c, std::string_view name) {
    std::error_code ec;
    const fs::path file = c.dir / (std::string(name) + ".mo"), folder = c.dir / std::string(name);
    if (fs::is_regular_file(file, ec)) {
      read(file);
    } else if (fs::is_regular_file(folder / "package.mo", ec)) {
      Node& kid = c.kid(name);
      kid.parent = &c;
      kid.id = "library " + c.id + "." + kid.name;
      kid.dir = folder;
    }
    const auto it = c.kids.find(name);
    return it == c.kids.end() ? nullptr : it->second.get();
  }

  // The library `name`, its newest where folders hold several ("Modelica 4.0.0").
  Node* installed(std::string_view name) {
    if (const auto it = library_.kids.find(name); it != library_.kids.end()) return it->second.get();
    if (screen::builtin(name) || absent_.contains(name)) return nullptr;
    if (!dirs_) dirs_ = libraries_ ? libraries_() : std::vector<fs::path>{};
    const std::string versioned = std::string(name) + " ";
    for (const fs::path& dir : *dirs_) {
      std::vector<fs::path> found;
      std::error_code ec;
      for (const auto& e : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
        const std::string held = e.path().filename().string();
        const std::string stem = held.ends_with(".mo") ? held.substr(0, held.size() - 3) : held;
        if (stem == name || stem.starts_with(versioned)) found.push_back(e.path());
      }
      if (found.empty()) continue;
      const fs::path& newest = *std::ranges::max_element(found);
      if (newest.extension() == ".mo") {
        read(newest);
      } else if (fs::is_regular_file(newest / "package.mo", ec)) {
        Node& kid = library_.kid(name);
        kid.id = "library ." + kid.name;
        kid.dir = newest;
      }
      if (const auto it = library_.kids.find(name); it != library_.kids.end()) return it->second.get();
    }
    absent_.emplace(name);
    return nullptr;
  }

  const std::vector<Node*>& bases(Node& c) {
    static const std::vector<Node*> none;
    open(c);
    if (c.found) return *c.found;
    if (c.finding) return none;  // a class that extends itself by some way round
    c.finding = true;
    std::vector<Node*> out;
    if (c.extends_own && c.redeclares) {
      for (Node* above : c.parent ? bases(*c.parent) : none)
        if (const Member m = member(*above, c.name); m.cls && m.cls != &c) out.push_back(m.cls);
    }
    for (const Ref* base : c.bases) {
      const std::vector<Member> got = resolve(*base);
      if (got.size() == base->parts.size() && got.back().cls && got.back().cls != &c) out.push_back(got.back().cls);
    }
    c.finding = false;
    c.found = std::move(out);
    return *c.found;
  }

  Member imported(Node& scope, std::string_view name) {
    for (const Import& i : scope.imports)
      if (!i.all && i.alias == name) {
        const std::vector<Member> got = resolve(*i.path);
        // an import of what isn't here (a library that isn't installed) still is what the name means
        return got.size() == i.path->parts.size() ? got.back() : Member{&nothing_};
      }
    for (const Import& i : scope.imports) {
      if (!i.all) continue;
      const std::vector<Member> got = resolve(*i.path);
      if (got.size() != i.path->parts.size()) continue;
      if (Node* package = class_of(got.back()))
        if (const Member m = member(*package, name)) return m;
    }
    return {};
  }

  // A name as written in `scope`: outwards, class by class, then the top.
  Member lookup(std::string_view name, Node* scope, std::size_t f) {
    for (Node* s = scope; s; s = s->parent) {
      if (const Member m = member(*s, name)) return m;
      if (const Member m = imported(*s, name)) return m;
      if (s->encapsulated) return {};
    }
    return top(name, f);
  }

  // The name after `extends`: what the class inherits plays no part in it.
  Member base_lookup(std::string_view name, Node& scope, std::size_t f) {
    if (const auto kid = scope.kids.find(name); kid != scope.kids.end()) return {kid->second.get()};
    if (const Member m = imported(scope, name)) return m;
    if (scope.encapsulated) return {};
    return lookup(name, scope.parent, f);
  }

  Node* class_of(const Member& m) {
    if (m.cls) return m.cls;
    if (!m.type) return nullptr;
    const std::vector<Member> got = resolve(*m.type);
    return got.size() == m.type->parts.size() ? got.back().cls : nullptr;
  }

  Node nothing_;  // what an import that leads nowhere names
};

// The classes that go by the renamed one's name: it, and what redeclares it in a class that inherits it.
std::set<std::string> same_name(Tree& tree, const Node& target) {
  std::set<std::string> ids{target.id};
  for (bool grew = true; grew;) {
    grew = false;
    for (const Node* n : tree.made) {
      if (!n->redeclares || n->name != target.name || ids.contains(n->id)) continue;
      const std::vector<Member> got = tree.resolve(*n->redeclares);
      if (!got.empty() && ids.contains(got.back().id())) grew = ids.insert(n->id).second;
    }
  }
  return ids;
}

}  // namespace

Found rename(const std::vector<Source>& files, std::size_t target, std::string_view name, std::string_view new_name,
             const Libraries& libraries, const std::set<std::size_t>& left) {
  Found out;
  Tree tree(files, libraries);
  out.unread = tree.unread;
  const Node* cls = nullptr;
  for (const Node* top : tree.tops.at(target))
    if (top && top->name == name && !cls) cls = top;
  if (!cls) return out;

  const std::set<std::string> ids = same_name(tree, *cls);
  std::map<std::size_t, std::set<std::size_t>> at;  // by file, the bytes where the name stands
  for (const Node* n : tree.made)
    if (ids.contains(n->id))
      for (const std::size_t byte : n->names) at[n->file].insert(byte);
  // only a name that says the old or the new name somewhere can change, or change what it means
  const auto concerns = [&](const Ref& r) {
    return std::ranges::any_of(r.parts, [&](const Part& p) { return p.text == name || p.text == new_name; });
  };
  std::vector<std::vector<std::string>> meant;  // what each name's parts were, before
  meant.reserve(tree.refs.size());
  for (const Ref& r : tree.refs) {
    std::vector<std::string>& was = meant.emplace_back();
    if (!concerns(r)) continue;
    const std::vector<Member> got = tree.resolve(r);
    for (std::size_t k = 0; k < got.size(); ++k) {
      was.push_back(got[k].id());
      if (r.parts[k].text == name && ids.contains(was[k])) at[r.file].insert(r.parts[k].at);
    }
  }

  std::vector<Source> after = files;
  for (const auto& [f, bytes] : at) {
    std::string& text = after[f].text;
    for (auto byte = bytes.rbegin(); byte != bytes.rend(); ++byte) text.replace(*byte, name.size(), new_name);
    out.texts[f] = text;
  }
  if (new_name == name) return out;

  // the new name may be there already, or be found before the class is, or make another name find the class
  Node* const above = cls->parent;
  if (above ? static_cast<bool>(tree.member(*above, new_name))
            : std::ranges::any_of(tree.tops, [&](const std::vector<Node*>& tops) {
                return std::ranges::any_of(tops, [&](const Node* t) {
                  return t && !t->parent && t->name == new_name && files[t->file].place == files[target].place;
                });
              }))
    out.taken.insert(target);
  Tree then(after, libraries);
  for (std::size_t i = 0; i < meant.size() && i < then.refs.size(); ++i) {
    const Ref &before = tree.refs[i], &r = then.refs[i];
    if (!concerns(before)) continue;
    const std::vector<std::string>& was = meant[i];
    const std::vector<Member> got = then.resolve(r);
    for (std::size_t k = 0; k < before.parts.size(); ++k) {
      const std::string now = k < got.size() ? got[k].id() : std::string();
      // what a name meant, it means still
      const bool lost = k < was.size() && !was[k].empty() && now != was[k];
      // the new name, said already, would find the class from now on, and the rename back would take it along
      const bool gained = before.parts[k].text == new_name && ids.contains(now) && !left.contains(r.file);
      if (lost || gained) out.taken.insert(r.file);
    }
  }
  return out;
}

}  // namespace articula::uses
