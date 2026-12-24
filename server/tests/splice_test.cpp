#include <catch2/catch_test_macros.hpp>
#include <string>
#include <vector>

#include "articula/draw.hpp"
#include "articula/said.hpp"
#include "articula/splice.hpp"

namespace mo = articula;

namespace {

std::string put_in(const std::string& file, const std::string& saved, const std::string& model) {
  return mo::with_class(file, saved, model, "/ws/f.mo");
}

// The id the splice refuses with, or nothing.
std::string refusal(const std::string& file, const std::string& saved, const std::string& model) {
  try {
    put_in(file, saved, model);
  } catch (const mo::Said& e) {
    return e.id;
  }
  return "";
}

}  // namespace

TEST_CASE("a save replaces one class and keeps every other byte (#414)", "[articula]") {
  const std::string head = "\xEF\xBB\xBFwithin Pkg;\n\n// the file's words\n";
  const std::string tank = "model Tank \"end Tank;\"\n  // end Tank;\n  Real k = 1;\nend Tank;";
  const std::string rest = " // after\n\n/* between */\nmodel Pipe\n  Real q;\nend Pipe;\n// the end\n";
  // omc's text for the class alone, with the comments it carries around it
  const std::string saved = "// the file's words\nmodel Tank\n  Real k = 3;\nend Tank;\n/* between */// after\n";
  CHECK(put_in(head + tank + rest, saved, "Pkg.Tank") == head + "model Tank\n  Real k = 3;\nend Tank;" + rest);
  CHECK(put_in(head + tank + rest, "model Pipe\n  Real q = 2;\nend Pipe;\n", "Pipe") ==
        head + tank + " // after\n\n/* between */\nmodel Pipe\n  Real q = 2;\nend Pipe;\n// the end\n");
}

TEST_CASE("a save finds where each kind of class ends (#414)", "[articula]") {
  const std::string file =
      "final model A end A; type T = Real(unit = \"m;\") \"t;\";\n"
      "operator record Op\nend Op;\n"
      "function F = G(a = {1; 2}, b = 1);\n"
      "package Same\n  model Same\n    Real x[2] = {1, 2};\n    Real y = x[end];\n  end Same;\nend Same;\n"
      "model E extends B;\n  redeclare model extends E\n  end E;\nend E;\n"
      "model 'two words'\nend 'two words';\n";
  const auto after = [&](const std::string& name, const std::string& text) {
    const std::string out = put_in(file, text, name);
    CHECK(out.find(text) != std::string::npos);
    return out.size() - text.size();
  };
  // each replaced by itself leaves the file as it was: its span is the whole class and nothing else
  for (const auto& [name, text] : {std::pair<std::string, std::string>{"A", "final model A end A;"},
                                   {"T", "type T = Real(unit = \"m;\") \"t;\";"},
                                   {"Op", "operator record Op\nend Op;"},
                                   {"F", "function F = G(a = {1; 2}, b = 1);"},
                                   {"Same",
                                    "package Same\n  model Same\n    Real x[2] = {1, 2};\n    Real y = x[end];\n"
                                    "  end Same;\nend Same;"},
                                   {"E", "model E extends B;\n  redeclare model extends E\n  end E;\nend E;"},
                                   {"'two words'", "model 'two words'\nend 'two words';"}}) {
    INFO(name);
    CHECK(put_in(file, text, name) == file);
    CHECK(after(name, text) == file.size() - text.size());
  }
}

TEST_CASE("a save keeps the file's CRLF (#414)", "[articula]") {
  CHECK(put_in("// h\r\nmodel A\r\n  Real x = 1;\r\nend A;\r\nmodel B\r\nend B;\r\n",
               "model A\n  Real x = 2;\nend A;\n",
               "A") == "// h\r\nmodel A\r\n  Real x = 2;\r\nend A;\r\nmodel B\r\nend B;\r\n");
}

TEST_CASE("a save that would lose something is refused (#414)", "[articula]") {
  const std::string saved = "model A\nend A;\n";
  // the class isn't in the file any more, or is there twice
  CHECK(refusal("model B\nend B;\n", saved, "A") == "articula.msg.save-unplaced");
  CHECK(refusal("model A\nend A;\nmodel A\nend A;\n", saved, "A") == "articula.msg.save-unplaced");
  // the file can't be read through: unfinished class, comment or string, or words that are no class
  CHECK(refusal("model A\nend A;\nmodel B\n", saved, "A") == "articula.msg.save-unplaced");
  CHECK(refusal("model A\nend A;\n/* open", saved, "A") == "articula.msg.save-unplaced");
  CHECK(refusal("model A\n  String s = \"open;\nend A;\n", saved, "A") == "articula.msg.save-unplaced");
  CHECK(refusal("notes\nmodel A\nend A;\n", saved, "A") == "articula.msg.save-unplaced");
  CHECK(refusal("model xA\nend xA;\n", saved, "A") == "articula.msg.save-unplaced");
  // omc put a comment of the class after it, where the file's own text stays
  const std::string file = "model A\n  /* mine */ Real x;\nend A;\nmodel B\nend B;\n";
  CHECK(refusal(file, "model A\n  Real x;\nend A;\n/* mine */", "A") == "articula.msg.save-comment");
  // one the edit took away with what it was about is the edit's
  CHECK(refusal(file, "model A\nend A;\n", "A").empty());
}

namespace {

// `text`, the class `name`, with its Icon's items in the order `from`, or what stands in the way.
std::string turned(const std::string& text, const std::vector<std::size_t>& from, const std::string& name = "M") {
  const auto list = mo::noted_at(text, name, {"Icon", "graphics"});
  if (!list) return "no graphics";
  const auto items = mo::list_items(text, list->first);
  REQUIRE(items->size() == from.size());
  return mo::reordered(text, *items, from);
}

}  // namespace

TEST_CASE("an icon's items change places with their comments, and every other byte stays (#424)", "[articula]") {
  const auto cls = [](const std::string& graphics) {
    return "model M \"a, {b}\"\n  Real x; // Rectangle()\n  annotation(\n    Icon(coordinateSystem(preserveAspectRatio "
           "= "
           "false), graphics = {" +
           graphics + "}),\n    experiment(StopTime = 1));\nend M;";
  };
  CHECK(turned(cls("\n      // a frame\n      Rectangle(extent = {{-1, 1}, {1, -1}}), // round all\n"
                   "      /* a, mark */ Line(points = {{0, 0}, {1, 1}}),\n      Text(textString = \"%name, }\")"),
               {1, 0, 2}) ==
        cls("\n      /* a, mark */ Line(points = {{0, 0}, {1, 1}}),\n      // a frame\n"
            "      Rectangle(extent = {{-1, 1}, {1, -1}}), // round all\n      Text(textString = \"%name, }\")"));
  // a line's comment goes with its item, to the last place too, on a line of its own there
  CHECK(turned(cls("\n      A(), // a\n      B()"), {1, 0}) == cls("\n      B(),\n      A() // a\n      "));
  CHECK(turned(cls("\n      A(),\n      B() // b\n    "), {1, 0}) == cls("\n      B(), // b\n      A()\n    "));
  // the comment on the list's own line stays with the list
  CHECK(turned(cls(" // the parts\n      A(),\n      B()"), {1, 0}) == cls(" // the parts\n      B(),\n      A()"));
  CHECK(turned(cls("A(), B(), C()"), {2, 0, 1}) == cls("C(), A(), B()"));
  // a `//` comment that would take the code after it along gets a line break
  CHECK(turned(cls("\n      A(), // a\n      B(), C()"), {1, 0, 2}) == cls("\n      B(),\n      A(), // a\n      C()"));
}

TEST_CASE("an icon's items are those of the class's own annotation (#424)", "[articula]") {
  const std::string inner = "  model M\n    annotation(Icon(graphics = {A()}));\n  end M;\n";
  CHECK(turned("package M\n" + inner + "  annotation(Icon(graphics = {B(), C()}));\nend M;\n", {1, 0}) ==
        "package M\n" + inner + "  annotation(Icon(graphics = {C(), B()}));\nend M;\n");
  CHECK(turned("model M\n  Real x annotation(Icon(graphics = {A()}));\nend M;\n", {}) == "no graphics");
  CHECK(turned("model M\n  annotation(Diagram(graphics = {A()}));\nend M;\n", {}) == "no graphics");
  CHECK(turned("model M\r\n  annotation(Icon(graphics = {\r\n    A(), // a\r\n    B()}));\r\nend M;\r\n", {1, 0}) ==
        "model M\r\n  annotation(Icon(graphics = {\r\n    B(),\r\n    A() // a\r\n    }));\r\nend M;\r\n");
}
