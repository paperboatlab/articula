// A diagram change written into a file's own text (draw.hpp): every byte outside what a call names stays, and the
// result is the model omc's own call makes.
#include "articula/draw.hpp"
#include "support.hpp"

namespace {

// comments in awkward places, several declarations in one statement, an annotation over lines, a nested class
const std::string tank = R"(// a tank
model Tank "level; end Tank;" // end Tank;
  connector Pin Real v; flow Real i; end Pin;
  model R Pin p; parameter Real R = 1; end R;
  Real   h(start = 0.1), // the level
         q "flow, in" ;
  /* the drain */ R drain(R = 2) "d" annotation (
    Dialog(group = "x"),
    Placement(
      transformation(extent = {{-80, 20}, {-60, 40}}), // old place
      iconTransformation(extent = {{1, 1}, {2, 2}})));
  R fill, spare /* kept for later */, last annotation(Dialog(tab = "y"));
  parameter Real J = if true then 1 else 2 "j" ;  // trailing
protected
  Real z;
equation
  if h > 0 then  // inner
    der(h) = if q > 0 then -q else 0;
  else
    der(h) = 0;
  end if;
  connect(drain.p, fill.p);
  annotation(Documentation(info = "end Tank;"));
end Tank;
)";

const std::string at =
    "annotate=Placement(visible=true, transformation=transformation(origin={20, -30}, extent={{-10, -10}, {10, 10}}, "
    "rotation=90.0))";
const std::string placed = "transformation(origin = {20, -30}, extent = {{-10, -10}, {10, 10}}, rotation = 90.0)";

std::string moving(const std::string& name) { return "updateComponent(" + name + ", R, Tank, " + at + ")"; }

// `text` with `old`, which stands in it once, as `now`
std::string but(std::string text, const std::string& old, const std::string& now) {
  const auto found = text.find(old);
  REQUIRE(found != std::string::npos);
  REQUIRE(text.find(old, found + 1) == std::string::npos);
  return text.replace(found, old.size(), now);
}

std::string refusal(const std::string& text, const std::string& model, const std::string& call) {
  try {
    mo::drawn(text, model, {call});
  } catch (const mo::Said& e) {
    return e.id;
  }
  return "";
}

std::string in_tank(const std::string& call) { return mo::drawn(tank, "Tank", {call}); }

}  // namespace

TEST_CASE("a move changes a component's place and nothing else", "[draw]") {
  // the Dialog, the icon's own place and the comment stay
  CHECK(in_tank(moving("drain")) ==
        but(tank, "transformation(extent = {{-80, 20}, {-60, 40}})",
            "transformation(extent = {{-10, -10}, {10, 10}}, origin = {20, -30}, rotation = 90.0)"));
  // one of several in a statement, with no annotation yet
  CHECK(in_tank(moving("fill")) ==
        but(tank, "R fill,", "R fill annotation(\n    Placement(visible = true, " + placed + ")),"));
  // an annotation that has no Placement yet
  CHECK(in_tank(moving("last")) ==
        but(tank, "Dialog(tab = \"y\")", "Dialog(tab = \"y\"), Placement(visible = true, " + placed + ")"));
}

TEST_CASE("a move writes only the numbers that change, and an undo puts them back (#533)", "[draw]") {
  const auto place = [](const std::string& given) {
    return "updateComponent(u, R, Tank, annotate=Placement(" + given + "))";
  };
  // omc's copy of the class: the annotation as getElementAnnotation gives it
  const std::string was =
      "(Dialog(group = \"a, (b\"), Placement(visible = false, transformation(extent = {{-60, -20}, {-20, 20}}, "
      "rotation = "
      "90), iconTransformation(origin = {0, 100}), iconVisible = true))";
  const std::string now = mo::placed(was, place("transformation(extent={{-60, -20}, {-20, 20}}, rotation=90, "
                                                "origin={10, 0})"));
  CHECK(now == but(was, "rotation = 90)", "rotation = 90, origin = {10, 0})"));
  CHECK(mo::placed(now, place("transformation(extent={{-60, -20}, {-20, 20}}, rotation=90)")) == was);
  // a part with no Placement gets one, and loses it again
  for (const std::string bare :
       {"()", "(Dialog(group = \"x\"))", "(Placement(iconTransformation(origin = {0, 100})))"}) {
    INFO(bare);
    const std::string there = mo::placed(bare, place("transformation(origin={1, 2})"));
    CHECK(there.find("transformation(origin = {1, 2})") != std::string::npos);
    CHECK(mo::placed(there, place("")) == bare);
  }
  // the same in a file, which keeps the way its numbers are written
  const std::string file =
      "model Tank\n  R u  annotation (Placement(transformation(extent={{-60,-20},{-20,20}},  // size\n    "
      "origin={5,0}))), v;\nend Tank;\n";
  const auto drawn = [&](const std::string& text, const std::string& call) { return mo::drawn(text, "Tank", {call}); };
  const std::string there = drawn(file, place("transformation(extent={{-60, -20}, {-20, 20}}, origin={-15, 0})"));
  CHECK(there == but(file, "{5,0}", "{-15,0}"));
  CHECK(drawn(there, place("transformation(extent={{-60, -20}, {-20, 20}}, origin={5, 0})")) == file);
  const std::string v = "updateComponent(v, R, Tank, annotate=Placement(";
  CHECK(drawn(drawn(file, v + "transformation(origin={1, 2})))"), v + "))") == file);
}

TEST_CASE("a move changes the Placement that stands after constrainedby (#539)", "[draw]") {
  const std::string file =
      "within Lab;\nmodel Tank\n"
      "  inner replaceable R a(k=2) if b constrainedby S(y(start = 1)) \"why\"\n    annotation (Dialog(group=\"x\"), "
      "Placement(transformation(extent={{-60,-20},{-20,20}}))); // a\n"
      "  replaceable R b annotation(Placement(transformation(extent={{1,1},{2,2}}))) constrainedby S "
      "annotation(Placement(transformation(extent={{3,3},{4,4}})));\n"
      "  replaceable R c constrainedby S annotation(choicesAllMatching=true);\n"
      "  replaceable R d, e constrainedby S annotation(Placement(transformation(extent={{5,5},{6,6}})));\n"
      "end Tank;\n";
  const auto moved = [&](const std::string& part) {
    return mo::drawn(
        file, "Lab.Tank",
        {"updateComponent(" + part + ", R, Lab.Tank, annotate=Placement(transformation(extent={{0, 0}, {40, 40}})))"});
  };
  const auto place = [&](const std::string& part) { return mo::place_after(file, "Lab.Tank", part); };
  CHECK(moved("a") == but(file, "{{-60,-20},{-20,20}}", "{{0,0},{40,40}}"));
  CHECK(place("a") == "(Dialog(group=\"x\"), Placement(transformation(extent={{-60,-20},{-20,20}})))");
  // the part's own is the one that counts, and a constraint's other notes give no place
  const std::string own = " annotation(\n    Placement(transformation(extent = {{0, 0}, {40, 40}})))";
  CHECK(moved("b") == but(file, "{{1,1},{2,2}}", "{{0,0},{40,40}}"));
  CHECK(place("b") == "");
  CHECK(moved("c") == but(file, "R c", "R c" + own));
  CHECK(place("c") == "");
  // of several parts, the one that moves gets its own
  CHECK(moved("d") == but(file, "R d", "R d" + own));
  CHECK(place("e") == "(Placement(transformation(extent={{5,5},{6,6}})))");
}

TEST_CASE("a new component goes after the last public element", "[draw]") {
  CHECK(in_tank("addComponent(R2, R, Tank, " + at + ")") ==
        but(tank, "// trailing", "// trailing\n  R R2 annotation(\n    Placement(visible = true, " + placed + "));"));
  // with its values in the same call (Import ▸), a matrix by its rows
  const std::string space = "modification=$Code((A = [0, 1; -2, -3], B = [0; 1]))";
  CHECK(mo::drawn("model E end E;", "E", {"addComponent(s, S.Space, E, " + space + ")"}) ==
        "model E S.Space s(A = [0, 1; -2, -3], B = [0; 1]); end E;");
  CHECK(in_tank("addComponent(R2, R, Tank, modification=$Code((R = 2)), " + at + ")") ==
        but(in_tank("addComponent(R2, R, Tank, " + at + ")"), "R R2 ", "R R2(R = 2) "));
  CHECK(mo::drawn("model E \"d\"\nend E;\n", "E", {"addComponent(x, Real, E)"}) ==
        "model E \"d\"\n  Real x;\nend E;\n");
  CHECK(mo::drawn("model E end E;", "E", {"addComponent(x, Real, E)"}) == "model E Real x; end E;");
  CHECK(mo::drawn("model P\nprotected\n  Real z;\nend P;\n", "P", {"addComponent(x, Real, P)"}) ==
        "model P\n  Real x;\nprotected\n  Real z;\nend P;\n");
}

TEST_CASE("a change in a package.mo finds its nested class and keeps CRLF and the BOM", "[draw]") {
  const std::string file =
      "\xEF\xBB\xBFwithin Lab;\r\npackage Parts\r\n  extends Icons.Package;\r\n  model Rig // the rig\r\n"
      "    Real a; // kept\r\n  equation\r\n    a = 1;\r\n  end Rig;\r\n"
      "  annotation(uses(Modelica(version = \"4.0.0\")));\r\nend Parts;\r\n";
  CHECK(mo::drawn(file, "Lab.Parts.Rig", {"addComponent(b, Real, Lab.Parts.Rig)"}) ==
        but(file, "// kept", "// kept\r\n    Real b;"));
  CHECK(mo::drawn(file, "Lab.Parts.Rig", {"deleteComponent(a, Lab.Parts.Rig)"}) ==
        but(file, "Real a; // kept", "// kept"));
  CHECK(refusal(file, "Parts.Rig", "deleteComponent(a, Parts.Rig)") == "articula.msg.draw-gone");
}

TEST_CASE("a delete takes the declaration and keeps every comment", "[draw]") {
  const auto gone = [](const std::string& name) { return in_tank("deleteComponent(" + name + ", Tank)"); };
  CHECK(gone("h") == but(tank, "h(start = 0.1), // the level\n         q", "// the level\n  q"));
  CHECK(gone("q") ==
        but(tank, "h(start = 0.1), // the level\n         q \"flow, in\" ;", "h(start = 0.1) // the level\n   ;"));
  CHECK(gone("spare") == but(tank, "spare /* kept for later */, last", "/* kept for later */ last"));
  CHECK(gone("last") ==
        but(tank, "/* kept for later */, last annotation(Dialog(tab = \"y\"));", "/* kept for later */;"));
  CHECK(gone("J") == but(tank, "parameter Real J = if true then 1 else 2 \"j\" ;  // trailing", "// trailing"));
  CHECK(gone("z") == but(tank, "  Real z;\n", ""));
  CHECK(gone("drain") == but(but(tank, tank.substr(tank.find("R drain"), tank.find("  R fill") - tank.find("R drain")),
                                 "// old place\n"),
                             "  connect(drain.p, fill.p);\n", ""));
}

TEST_CASE("a change that can't be made in place is refused, and says why", "[draw]") {
  CHECK(refusal(tank, "Tank", "addComponent(h, Real, Tank)") == "articula.msg.draw-refused");
  CHECK(refusal(tank, "Tank", "addComponent(R, Real, Tank)") == "articula.msg.draw-refused");
  // a value is one value, whatever it holds: no second statement behind a `;`, no bracket more or less
  for (const std::string& value : {"[0, 1; 2, 3]; Real y", "[0, 1; 2, 3]) annotation(x = (1)", "[1; 2)]", "[1; 2",
                                   "1; 2", "[1; 2] /* ; */", "[1; 2], q = 3"}) {
    INFO(value);
    CHECK(refusal(tank, "Tank", "setComponentModifierValue(Tank, drain.R, $Code(=" + value + "))") != "");
    CHECK(refusal(tank, "Tank", "addComponent(s, S, Tank, modification=$Code(=" + value + "))") != "");
  }
  CHECK(refusal(tank, "Tank", "addComponent(s, S, Tank, " + at + ", modification=$Code((A = 1)))") != "");
  CHECK(refusal(tank, "Tank", "deleteComponent(nothing, Tank)") == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", moving("nothing")) == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", "deleteComponent(h, Other)") == "articula.msg.draw-refused");
  CHECK(refusal(tank, "Other", "deleteComponent(h, Other)") == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", "addClassAnnotation(Tank, annotate=Icon(graphics={}))") == "articula.msg.draw-refused");
  CHECK(refusal("model E\n  extends B;\nend E;\n", "E", "deleteComponent(x, E)") == "articula.msg.draw-refused");
  for (const std::string broken : {"model A\n  Real x(start = 1;\nend A;\n", "model A\n  Real x;\n",
                                   "model A\n  Real x;\nend B;\n", "model A \"open\nend A;\n"}) {
    INFO(broken);
    CHECK(refusal(broken, "A", "deleteComponent(x, A)") == "articula.msg.does-not-parse");
  }
}

TEST_CASE("classes, statements or names nested past any model are refused, not followed", "[draw]") {
  const auto times = [](const std::string& words) {
    std::string out;
    for (int n = 0; n < 100000; ++n) out += words;
    return out;
  };
  const std::string classes = times("model A ") + times("end A; ");
  const std::string statements = "model A\nequation\n" + times("if true then ") + times("end if; ") + "end A;\n";
  for (const std::string& text : {classes, statements})
    CHECK(refusal(text, "A", "deleteComponent(x, A)") == "articula.msg.does-not-parse");
  CHECK(refusal("model A\nend A;\n", "A", "addComponent(x, a" + times(".a") + ", A)") == "articula.msg.does-not-parse");
}

TEST_CASE("an undo of a Delete puts each statement back where it stood (#538)", "[draw]") {
  using Wires = std::vector<std::pair<std::string, std::string>>;
  // as omc lists a class: a statement a line, comments on lines of their own
  const std::string was = R"(model Rig "a rig"
  // first
  Gain a[3](k = {1, /* tuned */2, 3}) if useA "the first gains" annotation(
    Dialog(group = "x"));
  // over b
  replaceable Gain b(k = 2) constrainedby SISO "swap me";
  // under b
  Gain c;
protected
  // over p
  inner Gain p;
  Real q;
equation
  // wires
  connect(a[1].y, b.u) "a wire" annotation(
    Line(points = {{0, 0}, {1, 1}}, color = {255, 0, 0}));
  // under it
  q = 1;
  connect(b.y, c.u);
end Rig;)";
  const std::string a = was.substr(was.find("  Gain a["), was.find("  // over b") - was.find("  Gain a["));
  const std::string b = "  replaceable Gain b(k = 2) constrainedby SISO \"swap me\";\n";
  const std::string p = "  inner Gain p;\n", q = "  Real q;\n";
  const std::string ab = was.substr(was.find("  connect(a["), was.find("  // under it") - was.find("  connect(a["));
  const std::string bc = "  connect(b.y, c.u);\n";
  const auto back = [&](const std::string& now, const std::vector<std::string>& parts, const Wires& wires) {
    return mo::put_back(now, was, "Rig", parts, wires);
  };
  CHECK(back(but(but(was, a, ""), ab, ""), {"a"}, {{"b.u", "a[1].y"}}) == was);
  CHECK(back(but(but(but(was, b, ""), ab, ""), bc, ""), {"b"}, {{"a[1].y", "b.u"}, {"b.y", "c.u"}}) == was);
  CHECK(back(but(but(was, a, ""), b, ""), {"b", "a"}, {}) == was);
  CHECK(back(but(but(was, p, ""), q, ""), {"p", "q"}, {}) == was);
  CHECK(back(but(was, "  Gain c;\n", ""), {"c"}, {}) ==
        but(but(was, "  Gain c;\n", ""), "  // under b\n", "  // under b\n  Gain c;\n"));

  // what changed meanwhile stays: another part, a value, a comment
  const std::string later =
      but(but(was, "Gain c;", "Gain c(k = 7);\n  parameter Real v = 3;"), "// first", "// the first");
  CHECK(back(but(later, b, ""), {"b"}, {}) == later);
  // with the one before it gone too, it goes after the nearest that is there, under its own comment
  const std::string without = but(but(was, a, ""), ab, "");
  CHECK(back(but(without, b, ""), {"b"}, {}) == without);
  CHECK(back("model Rig\n  Gain b, c;\nend Rig;", {}, {{"b.y", "c.u"}}) ==
        "model Rig\n  Gain b, c;\nequation\n  connect(b.y, c.u);\nend Rig;");
  CHECK(back(was, {}, {{"b.y", "c.u"}}) == was);  // there again already

  const auto refused = [&](const std::string& now, const std::vector<std::string>& parts, const Wires& wires) {
    try {
      back(now, parts, wires);
    } catch (const mo::Said& e) {
      return e.id;
    }
    return std::string();
  };
  CHECK(refused(was, {"a"}, {}) == "articula.msg.draw-refused");
  CHECK(refused(but(was, a, ""), {"nothing"}, {}) == "articula.msg.draw-gone");
  CHECK(refused("model Rig\n  Real z;\nend Rig;", {"p"}, {}) == "articula.msg.draw-gone");  // no `protected` for it
  CHECK(refused("model Rig\n  Gain c;\nend Rig;", {}, {{"b.y", "c.u"}}) == "articula.msg.draw-gone");
  CHECK(refused(was, {}, {{"a[2].y", "b.u"}}) == "articula.msg.draw-gone");
}

TEST_CASE("an undo of a Delete puts one of several names back among the others of its statement (#564)", "[draw]") {
  // as omc lists a class
  const std::string was =
      "model Rig\n  // three\n  final Gain a(k = 1) \"one\", b[2](each k = 2) if on annotation(\n    Dialog(tab = "
      "\"x\")), c;\n  // after\n  Real q;\nequation\n  q = 1;\nend Rig;";
  const std::string a = "a(k = 1) \"one\"", b = "b[2](each k = 2) if on annotation(\n    Dialog(tab = \"x\"))";
  const auto without = [&](const std::vector<std::string>& names) {
    std::string out = was;
    for (const std::string& name : names) out = mo::drawn(out, "Rig", {"deleteComponent(" + name + ", Rig)"});
    return out;
  };
  const auto back = [&](const std::string& now, const std::vector<std::string>& parts) {
    return mo::put_back(now, was, "Rig", parts, {});
  };
  for (const std::vector<std::string>& names :
       {std::vector<std::string>{"a"}, {"b"}, {"c"}, {"a", "b"}, {"c", "a"}, {"b", "c"}, {"a", "b", "c"}}) {
    INFO(names.size() << " " << names[0]);
    CHECK(without(names).find("Gain " + names[0]) == std::string::npos);
    CHECK(back(without(names), names) == was);
  }
  // the others went meanwhile, or are declared another way: a statement of its own, where that one stood
  const std::string alone = "  // three\n  final Gain " + b + ";\n  // after\n";
  CHECK(back("model Rig\n  // three\n  // after\n  Real q;\nend Rig;", {"b"}) ==
        "model Rig\n" + alone + "  Real q;\nend Rig;");
  CHECK(back("model Rig\n  // three\n  // after\n  Real q;\n  Gain a, c;\nend Rig;", {"b"}) ==
        "model Rig\n" + alone + "  Real q;\n  Gain a, c;\nend Rig;");
  CHECK_THROWS_AS(back(was, {"b"}), mo::Said);  // the name is taken
  // what stood after the statement finds it, though its first name is gone
  CHECK(back(but(without({"a"}), "  // after\n  Real q;\n", "  // after\n"), {"q"}) == without({"a"}));

  // into the file's own text, further in and with its line endings; and the first of a section
  const std::string file =
      "within Lab;\r\npackage P\r\n    model Rig\r\n      final  Gain a(k=1), c; // three\r\n"
      "    protected\r\n    equation\r\n    end Rig;\r\nend P;\r\n";
  CHECK(mo::put_back(file, "within Lab.P;\n" + was, "Lab.P.Rig", {"b"}, {}) ==
        but(file, "a(k=1), c", "a(k=1), b[2](each k = 2) if on annotation(\r\n        Dialog(tab = \"x\")), c"));
  const std::string hidden = "within Lab.P;\nmodel Rig\nprotected\n  Gain z annotation(\n    Dialog());\nend Rig;";
  CHECK(mo::put_back(file, hidden, "Lab.P.Rig", {"z"}, {}) ==
        but(file, "protected", "protected\r\n      Gain z annotation(\r\n        Dialog());"));
}

TEST_CASE("an undo of what was saved leaves what somebody else wrote since (#624)", "[draw]") {
  const std::string was = "a = 1;\r\nb = 2;\r\nc = 3;\r\n", saved = but(was, "b = 2", "b = 20");
  CHECK(mo::carried(saved, saved, was) == was);
  CHECK(mo::carried("// first\r\n" + saved, saved, was) == "// first\r\n" + was);
  CHECK(mo::carried(saved + "// last\r\n", saved, was) == was + "// last\r\n");
  CHECK(mo::carried(but(saved, "c = 3;\r\n", ""), saved, was) == but(was, "c = 3;\r\n", ""));
  CHECK(mo::carried(saved, saved, saved) == saved);
  // the same place, or one inside the other
  for (const std::string& theirs :
       {but(saved, "b = 20", "b = 21"), but(saved, "b = 20;\r\n", ""), but(saved, "b = 20", ""), std::string()})
    CHECK_THROWS_AS(mo::carried(theirs, saved, was), mo::Said);
}

TEST_CASE("two texts of a class are the same wherever their comments stand (#625)", "[draw]") {
  const std::string one = "model A\n  parameter Real a = 1;\n  // both, of  two\n  Real b \"// no\";\nend A;\n",
                    other = "model A\r\n  parameter Real a=1; Real b \"// no\"; // both, of two\r\nend A;";
  CHECK(mo::same_but_comments(one, other));
  CHECK_FALSE(mo::same_but_comments(one, but(other, "both", "all")));
  CHECK_FALSE(mo::same_but_comments(one, but(other, "// both, of two", "")));
  CHECK_FALSE(mo::same_but_comments(one, but(other, "// no", "// yes")));
  CHECK_FALSE(mo::same_but_comments(one, but(other, "a=1", "a=2")));
  CHECK_FALSE(mo::same_but_comments(one, "model A \"never closed"));
}

TEST_CASE("a class is taken out of its file with its words on the lines they have", "[draw]") {
  const std::string file =
      "\xEF\xBB\xBFwithin Lab;\n// over A\nmodel A\n  Real x;\nend A; // after A\n// over P\npackage P\n"
      "  // over B\n  replaceable partial model B \"b\"\n    Real y;\n  end B constrainedby A;\nend P;\n";
  CHECK(mo::alone(file, "Lab.A") ==
        "\xEF\xBB\xBFwithin Lab;\n// over A\nmodel A\n  Real x;\nend A; // after A\n// over P\n");
  CHECK(mo::alone(file, "Lab.P.B") ==
        "within Lab.P;" + std::string(8, '\n') + "  partial model B \"b\"\n    Real y;\n  end B;");
  CHECK(mo::alone(file, "Lab.P") == "within Lab;" + std::string(6, '\n') + file.substr(file.find("package P")));
  CHECK(mo::alone("model A end A;", "A") == "model A end A;");
}

// one, two and three components in a statement, with and without an annotation, a modifier, an array, a condition
const std::string shelf = R"(model Shelf
  parameter Boolean on = true, off = false annotation(Evaluate = true);
  Gain a annotation(Placement(transformation(extent = {{1, 1}, {2, 2}})));
  Gain b annotation(Placement(transformation(extent = {{3, 1}, {4, 2}}))), c;
  Gain d(k = 2) if on, e[2](each k = 3) if on and not off "two" annotation(Dialog(group = "x, y"), Placement(
    transformation(origin = {-5, 0}, extent = {{-1, -1}, {1, 1}}, rotation = -90), iconVisible = true)), f = g;
protected
  Gain g, h if (if on then off else on) annotation(Placement(visible = false));
public
  replaceable Gain i annotation(Placement(transformation(extent = {{5, 1}, {6, 2}}))), j constrainedby Gain
    annotation(Dialog(tab = "t"));
  Gain k annotation(), l;
end Shelf;
)";

TEST_CASE("each component has the annotation and the condition its class declares it with (#575)", "[draw]") {
  std::map<std::string, std::pair<std::string, std::string>> says;
  for (const mo::Declared& c : mo::declared(shelf, "Shelf")) says[c.name] = {c.condition, c.annotation};
  const auto at = [](const char* extent) { return "(Placement(transformation(extent=" + std::string(extent) + ")))"; };
  const std::map<std::string, std::pair<std::string, std::string>> want = {
      {"on", {"", ""}},
      {"off", {"", "(Evaluate=true)"}},
      {"a", {"", at("{{1,1},{2,2}}")}},
      {"b", {"", at("{{3,1},{4,2}}")}},
      {"c", {"", ""}},
      {"d", {"on", ""}},
      {"e",
       {"on and not off",
        "(Dialog(group=\"x, y\"),Placement(transformation(origin={-5,0},extent={{-1,-1},{1,1}},rotation=-90),"
        "iconVisible=true))"}},
      {"f", {"", ""}},
      {"g", {"", ""}},
      {"h", {"(if on then off else on)", "(Placement(visible=false))"}},
      {"i", {"", "(Placement(transformation(extent={{5,1},{6,2}})),Dialog(tab=\"t\"))"}},
      {"j", {"", "(Dialog(tab=\"t\"))"}},
      {"k", {"", ""}},
      {"l", {"", ""}},
  };
  CHECK(says == want);
  // of a class in another, in a file with Windows line endings, a comment in the annotation
  std::string lab =
      "within Lab;\npackage P\n  model Q\n    Gain a, /* the second */ b if on /* always */\n"
      "      annotation(Placement(/* old */ visible = true));\n  end Q;\nend P;\n";
  for (std::size_t n = 0; (n = lab.find('\n', n)) != std::string::npos; n += 2) lab.replace(n, 1, "\r\n");
  const auto both = mo::declared(lab, "Lab.P.Q");
  REQUIRE(both.size() == 2);
  CHECK(both[0].annotation.empty());
  CHECK(both[1].condition == "on");
  CHECK(both[1].annotation == "(Placement(visible=true))");
}

// omc's own answer by name, whatever the order of its lists
TEST_CASE("a component's annotation is the one omc has under its name (#575)", "[omc][draw]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadString(" + mo::quote(shelf) + ", \"Shelf.mo\")") == "true");
  const auto plain = [](std::string s) {
    std::erase_if(s, [](char c) { return c == ' ' || c == '\n'; });
    return s;
  };
  std::vector<std::string> names;
  for (const mo::Declared& c : mo::declared_in(omc, "Shelf")) {
    INFO(c.name);
    names.push_back(c.name);
    if (c.name == "i" || c.name == "j") continue;  // omc has what stands after `constrainedby` as the constraint's
    const std::string by_name = mo::parse_value(omc.call("getElementAnnotation(Shelf." + c.name + ")")).atom;
    CHECK(plain(c.annotation.empty() ? "()" : c.annotation) == plain(by_name));
  }
  std::vector<std::string> listed;
  for (const mo::OmValue& c : mo::parse_value(omc.call("getComponents(Shelf)")).items) listed.push_back(c[1].atom);
  std::ranges::sort(names);
  std::ranges::sort(listed);
  CHECK(names == listed);
}

TEST_CASE("the changed text is the model omc's own call makes", "[omc][draw]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const auto read = [&](const std::string& text, const std::string& call) {
    REQUIRE(omc.call("loadString(" + mo::quote(text) + ", \"Tank.mo\")") == "true");
    if (!call.empty()) REQUIRE(omc.call(call) == "true");
    const std::string flat = omc.call("instantiateModel(Tank)");
    REQUIRE(flat.find("der(h)") != std::string::npos);
    return flat + omc.call("getComponents(Tank)") + omc.call("getComponentAnnotations(Tank)");
  };
  // omc's own calls are compared on text they can take. omc 1.27.1's getComponentAnnotations fails on a comment in an
  // annotation or between the names of a statement, and its updateComponent drops a Dialog and an iconTransformation,
  // which the text keeps.
  const std::string plain =
      but(but(but(tank, "Dialog(group = \"x\"),", ""),
              "// old place\n      iconTransformation(extent = {{1, 1}, {2, 2}})", "visible = true"),
          " /* kept for later */", "");
  for (const std::string& call : {moving("drain"), moving("fill"), "addComponent(R2, R, Tank, " + at + ")",
                                  "addComponent(R2, R, Tank, modification=$Code((R = 2)), " + at + ")",
                                  std::string("addComponent(x, Real, Tank)"), std::string("deleteComponent(J, Tank)"),
                                  std::string("deleteComponent(z, Tank)")}) {
    INFO(call);
    const std::string there = read(plain, call);
    REQUIRE(there.find("error evaluating") == std::string::npos);
    CHECK(read(mo::drawn(plain, "Tank", {call}), "") == there);
  }
  // a kept simulation setup: what the new one doesn't say goes, as omc has it
  const std::string timed =
      but(plain, "Documentation(info", "experiment(StopTime = 3, Tolerance = 1e-3), Documentation(info");
  const std::string setup = "addClassAnnotation(Tank, annotate=experiment(StartTime=0, StopTime=5, Interval=0.01))";
  const auto kept = [&](const std::string& text, const std::string& call) {
    read(text, call);
    return omc.call("getSimulationOptions(Tank)") + omc.call("getAnnotationNamedModifiers(Tank, \"experiment\")");
  };
  CHECK(kept(mo::drawn(timed, "Tank", {setup}), "") == kept(timed, setup));
  // omc's deleteComponent does nothing to one of several names in a statement: here omc only reads what is left
  for (const std::string name : {"spare", "last"}) {
    INFO(name);
    const std::string left = read(mo::drawn(plain, "Tank", {"deleteComponent(" + name + ", Tank)"}), "");
    CHECK(left.find(name + ".R") == std::string::npos);
    CHECK(left.find("fill.R") != std::string::npos);
  }
}

namespace {

const std::string rig = R"(model Rig
  connector Pin Real v; flow Real i; end Pin;
  model R
    Pin p, n;
    parameter Real R = 1;
    parameter Real T = 2;
    Real phi(start = 0);
  end R;
  R a(phi(start = 1, fixed = true) = 2, R = 3) "a";
  R b(phi(start = 1, fixed = true), // held
      R = 3), c, d(phi.start = 1), f[3](each R = 2);
  parameter Real J(min = 0) = 0.1, K = 1;
  parameter Real L = 2; // alone
equation
  a.p.v = 0;
  connect(a.p, b.n) annotation(
    Line(points = {{0, 0}, {1, 1}}));  // first
  connect(b.p, a.n);
  for k in 1:3 loop
    connect(f[k].p, c.n);
  end for;
end Rig;
)";

std::string setting(const std::string& path, const std::string& code) {
  return "setComponentModifierValue(Rig, " + path + ", $Code(" + code + "))";
}
std::string merging(const std::string& path, const std::string& code) {
  return "setElementModifierValue(Rig, " + path + ", $Code(" + code + "))";
}
std::string in_rig(const std::string& call) { return mo::drawn(rig, "Rig", {call}); }

const std::string wire = "addConnection(c.p, d.n, Rig, annotate=Line(points={{1, 2}, {3, 4}}))";
const std::string hidden = "{false, false, false, true, false}, {\"parameter\"}, {false, false}, {\"\"})";
// the Variables sheet's private variable, as the page sends it
const std::vector<std::string> variable = {"addComponent(q, Real, Rig)", "setComponentProperties(Rig, q, " + hidden,
                                           "setParameterValue(Rig, q, 3)"};

}  // namespace

TEST_CASE("a new connection goes at the end of the equations, a deleted one takes its statement alone", "[draw]") {
  CHECK(in_rig(wire) == but(rig, "  end for;\n",
                            "  end for;\n  connect(c.p, d.n) annotation(\n    Line(points = {{1, 2}, {3, 4}}));\n"));
  CHECK(in_rig("addConnection(a.n, b.p, Rig)") == rig);  // there already, either way round
  CHECK(mo::drawn("model E\n  R x;\nend E;\n", "E", {"addConnection(x.p, x.n, E)"}) ==
        "model E\n  R x;\nequation\n  connect(x.p, x.n);\nend E;\n");
  CHECK(mo::drawn("model E\n  R x;\nequation\n  annotation(a = 1);\nend E;\n", "E", {"addConnection(x.p, x.n, E)"}) ==
        "model E\n  R x;\nequation\n  connect(x.p, x.n);\n  annotation(a = 1);\nend E;\n");
  // a signal of a bus that has to be a new one: refused where any connection has it already
  const auto named = [](const std::string& text, const std::string& name) {
    return mo::drawn(text, "E", {"addConnection(k.y, bus." + name + ", E)"}, {"bus." + name});
  };
  const std::string bus =
      "model E\n  Src k;\n  Bus bus;\nequation\n  connect(bus.speed, g.u);\n  connect(bus.r[2], h.u);\nend E;\n";
  CHECK(named(bus, "spee") == but(bus, "end E;", "  connect(k.y, bus.spee);\nend E;"));
  for (const std::string name : {"speed", "r"})
    CHECK_THROWS_WITH(named(bus, name), Catch::Matchers::EndsWith("bus." + name + " is taken"));
  CHECK(in_rig("deleteConnection(b.n, a.p, Rig)") ==
        but(rig, "connect(a.p, b.n) annotation(\n    Line(points = {{0, 0}, {1, 1}}));  // first", "// first"));
  CHECK(in_rig("deleteConnection(b.p, a.n, Rig)") == but(rig, "  connect(b.p, a.n);\n", ""));
  CHECK(refusal(tank, "Tank", "deleteConnection(drain.p, last.p, Tank)") == "articula.msg.draw-gone");
  CHECK(refusal(rig, "Rig", "addConnection(z.p, a.n, Rig)") == "articula.msg.draw-gone");
}

TEST_CASE("a connection's end moves to another port where its statement stands, without its Line", "[draw]") {
  const auto moved = [](const std::string& ends) { return in_rig("updateConnectionNames(Rig, " + ends + ")"); };
  // the end that stays where the statement has it, with its comment; the Line to the port left goes
  CHECK(moved(R"("a.p", "b.n", "a.p", "d.n")") ==
        but(rig, "connect(a.p, b.n) annotation(\n    Line(points = {{0, 0}, {1, 1}}));  // first",
            "connect(a.p, d.n);  // first"));
  // asked the other way round than the statement has them
  CHECK(moved(R"("a.n", "b.p", "d.n", "b.p")") == but(rig, "connect(b.p, a.n)", "connect(b.p, d.n)"));
  CHECK(moved(R"("b.p", "a.n", "f[2].p", "a.n")") == but(rig, "connect(b.p, a.n)", "connect(f[2].p, a.n)"));
  CHECK(moved(R"("b.p", "a.n", "a.n", "b.p")") == rig);
  // where that wire is there already, the old one only goes
  CHECK(moved(R"("b.p", "a.n", "b.n", "a.p")") == but(rig, "  connect(b.p, a.n);\n", ""));
  // what else is said of it stays, in every branch that has it
  const std::string other =
      "model E\n  R x, y, z;\nequation\n  if on then\n    connect(x.p, y.n) \"note\" annotation(Line(points = {{0, 0}, "
      "{1, 1}}), Text(string = \"k\"));\n  else\n    connect(y.n, x.p);\n  end if;\nend E;\n";
  CHECK(
      mo::drawn(other, "E", {R"(updateConnectionNames(E, "x.p", "y.n", "x.p", "z.n"))"}) ==
      but(but(other, "y.n) \"note\" annotation(Line(points = {{0, 0}, {1, 1}}), Text", "z.n) \"note\" annotation(Text"),
          "connect(y.n, x.p)", "connect(z.n, x.p)"));
  CHECK(refusal(rig, "Rig", R"(updateConnectionNames(Rig, "a.p", "d.n", "a.p", "c.n"))") == "articula.msg.draw-gone");
  CHECK(refusal(rig, "Rig", R"(updateConnectionNames(Rig, "a.p", "b.n", "a.p", "z.n"))") == "articula.msg.draw-gone");
  CHECK(refusal(rig, "Rig", R"(updateConnectionNames(Rig, "a.p", "b.n", "a.p", "d.n) x = (1"))") ==
        "articula.msg.draw-refused");
}

TEST_CASE("a connection's corners are written into its Line, and all else it says stays", "[draw]") {
  const std::string own =
      "model E\n  R x, y, z;\nequation\n  connect(x.p, y.n) \"note\" annotation(\n    Line(points = {{0, 0}, {1, 1}}, "
      "color = {0, 0, 127}, thickness = 0.5), Text(string = \"k\"));  // why\n  connect(y.p, z.n) /* kept */;\n"
      "  if on then\n    connect(z.p, x.n) annotation(Line(color = {1, 2, 3}));\n  else\n    connect(x.n, z.p);\n"
      "  end if;\nend E;\n";
  const auto routed = [&](const std::string& ends, const std::string& points) {
    return mo::drawn(own, "E", {"updateConnection(E, " + ends + ", annotate=Line(points=" + points + "))"});
  };
  // a half unit and an exponent are numbers too
  CHECK(routed(R"("x.p", "y.n")", "{{0, 0}, {-2.5, 0}, {4e+1, 6}}") ==
        but(own, "{{0, 0}, {1, 1}}", "{{0, 0}, {-2.5, 0}, {4e+1, 6}}"));
  // asked the other way round than the statement has them
  CHECK(routed(R"("y.n", "x.p")", "{{9, 9}, {7, 7}}") == but(own, "{{0, 0}, {1, 1}}", "{{7, 7}, {9, 9}}"));
  CHECK(routed(R"("y.p", "z.n")", "{{1, 2}, {3, 4}}") ==
        but(own, "connect(y.p, z.n) /* kept */;",
            "connect(y.p, z.n) annotation(\n    Line(points = {{1, 2}, {3, 4}})) /* kept */;"));
  // every branch that has it, each in its own order
  CHECK(routed(R"("z.p", "x.n")", "{{1, 2}, {3, 4}}") ==
        but(but(own, "Line(color = {1, 2, 3})", "Line(color = {1, 2, 3}, points = {{1, 2}, {3, 4}})"),
            "connect(x.n, z.p);", "connect(x.n, z.p) annotation(\n      Line(points = {{3, 4}, {1, 2}}));"));
  CHECK(refusal(own, "E", R"(updateConnection(E, "x.p", "z.n", annotate=Line(points={{0, 0}})))") ==
        "articula.msg.draw-gone");
  CHECK(refusal(own, "E", R"(updateConnection(E, "x.p", "y.n", annotate=Line(points={{f(1), 0}})))") ==
        "articula.msg.draw-refused");
  CHECK(refusal(own, "E", R"(updateConnection(E, "x.p", "y.n", annotate=Line(color={0, 0, 0})))") ==
        "articula.msg.draw-refused");
}

TEST_CASE("a connection inside an `if` or a loop goes, and what is left empty with it (#565)", "[draw]") {
  const std::string on = "  if on then // the switch\n    connect(a.y, b.u) \"on\";\n  end if;\n";
  const std::string both =
      "  if on then\n    connect(b.y, c.u);\n  elseif off then\n    connect(a.y,c.u); // other\n"
      "  else\n    connect(b.y, c.u);\n    x = 1;\n  end if;\n";
  const std::string deep =
      "  for i in 1:2 loop\n    if i > 1 then if on then connect(e[i].y, c.u); end if; end if;\n  end for;\n";
  const std::string loop = "  for i in 1:2 loop\n    connect(e[i].y, a.v[i]);\n    x[i] = 2;\n  end for;\n";
  const std::string text = "model Rig\n  Gain a;\n  Gain b, c;\n  Gain e[2];\nequation\n  connect(c.y, a.u);\n" + on +
                           both + deep + loop + "end Rig;\n";
  const auto rig_without = [&](const std::string& call) { return mo::drawn(text, "Rig", {call}); };
  CHECK(rig_without("deleteConnection(b.u, a.y, Rig)") == but(text, on, "  // the switch\n"));
  // a branch that is left empty stays, for the others to hold when they did; every branch that has it loses it
  CHECK(rig_without("deleteConnection(a.y, c.u, Rig)") == but(text, "connect(a.y,c.u); // other", "// other"));
  const std::string one = "    connect(b.y, c.u);\n";
  const std::string neither = but(but(text, one + "  elseif", "  elseif"), one + "    x = 1", "    x = 1");
  CHECK(rig_without("deleteConnection(b.y, c.u, Rig)") == neither);
  // each block that is left empty, and no other
  CHECK(rig_without("deleteConnection(e[i].y, c.u, Rig)") == but(text, deep, ""));
  CHECK(rig_without("deleteConnection(e[i].y, a.v[i], Rig)") == but(text, "    connect(e[i].y, a.v[i]);\n", ""));
  CHECK(refusal(text, "Rig", "deleteConnection(a.y, e.u, Rig)") == "articula.msg.draw-gone");
  // a part takes the connections at it along, wherever they stand
  const std::string no_e = but(but(but(text, "  Gain e[2];\n", ""), deep, ""), "    connect(e[i].y, a.v[i]);\n", "");
  CHECK(rig_without("deleteComponent(e, Rig)") == no_e);
  CHECK(rig_without("deleteComponent(b, Rig)") == but(but(neither, on, "  // the switch\n"), "Gain b, c", "Gain c"));

  for (const auto& [call, in_text] : {std::pair<std::string, bool>{"deleteConnection(c.y, a.u, Rig)", false},
                                      {"deleteConnection(b.u, a.y, Rig)", true},
                                      {"deleteConnection(a.y, e.u, Rig)", false},
                                      {"deleteComponent(e, Rig)", true},
                                      {"deleteComponent(c, Rig)", true},
                                      {"deleteComponent(z, Rig)", false}}) {
    INFO(call);
    CHECK(mo::goes_in_text(text, "Rig", call) == in_text);
  }
  CHECK_FALSE(mo::goes_in_text("model E\n  R x;\n  R y;\nend E;", "E", "deleteComponent(x, E)"));

  // an undo: an `if` that went comes back with its comments, and one that stayed gets what it had
  using Wires = std::vector<std::pair<std::string, std::string>>;
  const auto back = [&](const std::string& now, const std::vector<std::string>& parts, const Wires& wires) {
    return mo::put_back(now, text, "Rig", parts, wires);
  };
  CHECK(back(but(text, on, "  // the switch\n"), {}, {{"a.y", "b.u"}}) == text);
  CHECK(back(but(text, deep, ""), {}, {{"e[i].y", "c.u"}}) == text);
  CHECK(back(but(but(text, on, "  // the switch\n"), "Gain b, c", "Gain b, c, d"), {}, {{"a.y", "b.u"}}) ==
        but(text, "Gain b, c", "Gain b, c, d"));
  CHECK(back(neither, {}, {{"b.y", "c.u"}}) == text);
  CHECK(back(no_e, {"e"}, {}) == text);
  CHECK(back(mo::drawn(neither, "Rig", {"deleteConnection(c.y, a.u, Rig)"}), {}, {{"b.y", "c.u"}}) ==
        but(text, "  connect(c.y, a.u);\n", ""));
  // omc lists no empty `else`
  const std::string last =
      "model E\n  R a, b;\nequation\n  if on then\n    x = 1;\n  else\n    connect(a.p, b.p);\n"
      "  end if;\nend E;";
  CHECK(mo::put_back(but(last, "  else\n    connect(a.p, b.p);\n", ""), last, "E", {}, {{"a.p", "b.p"}}) == last);
  // not where it says something else by now, or another comment
  CHECK_THROWS_AS(back(but(neither, "    x = 1;", "    x = 2;"), {}, {{"b.y", "c.u"}}), mo::Said);
  CHECK_THROWS_AS(back(but(neither, "// other", "// another"), {}, {{"b.y", "c.u"}}), mo::Said);
}

TEST_CASE("a modifier changes where it stands, else is added where it belongs", "[draw]") {
  CHECK(in_rig(setting("b.R", "=5")) == but(rig, "R = 3), c,", "R = 5), c,"));
  CHECK(in_rig(setting("a.phi", "=9")) == but(rig, "fixed = true) = 2,", "fixed = true) = 9,"));
  CHECK(in_rig(setting("c.phi.start", "=2")) == but(rig, "), c, d", "), c(phi(start = 2)), d"));
  CHECK(in_rig(setting("d.phi.start", "=3")) == but(rig, "phi.start = 1", "phi.start = 3"));
  CHECK(in_rig(setting("d.R", "=4")) == but(rig, "phi.start = 1)", "phi.start = 1, R = 4)"));
  CHECK(in_rig("setParameterValue(Rig, J, 0.2)") == but(rig, "= 0.1", "= 0.2"));
  CHECK(in_rig(setting("J", "=0.2")) == but(rig, "= 0.1", "= 0.2"));  // a parameter, as the app sends it
  CHECK(in_rig(setting("a.phi.start", "()")) == but(rig, "start = 1, fixed = true) = 2", "fixed = true) = 2"));
  CHECK(in_rig(setting("a.R", "()")) == but(rig, "= 2, R = 3)", "= 2)"));
  CHECK(in_rig(setting("d.phi.start", "()")) == but(rig, "d(phi.start = 1)", "d"));
  CHECK(in_rig(setting("b.phi", "()")) ==
        but(rig, "b(phi(start = 1, fixed = true), // held\n      R = 3)", "b( // held\n  R = 3)"));
  CHECK(in_rig(setting("c.R", "()")) == rig);  // cleared already
  CHECK(in_rig(merging("a.phi", "(nominal = 5, fixed = false)")) ==
        but(rig, "fixed = true) = 2", "fixed = false, nominal = 5) = 2"));
  CHECK(in_rig(merging("f.R", "= 7")) == but(rig, "each R = 2", "each R = 7"));
  CHECK(in_rig(merging("f", "(R = {4, 5, 6})")) == but(rig, "each R = 2", "R = {4, 5, 6}"));
  CHECK(in_rig(merging("c.phi", "(each start = 4)")) == but(rig, "), c, d", "), c(phi(each start = 4)), d"));
}

TEST_CASE("a variable is added and hidden as the Variables sheet asks", "[draw]") {
  CHECK(mo::drawn(rig, "Rig", variable) == but(rig, "// alone\n", "// alone\nprotected\n  parameter Real q = 3;\n"));
  CHECK(in_rig("setComponentProperties(Rig, L, " + hidden) ==
        but(rig, "  parameter Real L = 2; // alone\n", "protected\n  parameter Real L = 2; // alone\n"));
  // one of several in a statement goes alone, with what it says itself (#591)
  CHECK(in_rig("setComponentProperties(Rig, J, " + hidden) ==
        but(but(rig, "J(min = 0) = 0.1, K", "K"), "// alone\n",
            "// alone\nprotected\n  parameter Real J(min = 0) = 0.1;\n"));
}

TEST_CASE("a part that others look for by its name is added as `inner` (#643)", "[draw]") {
  const std::string world =
      "addComponent(world, Modelica.Mechanics.MultiBody.World, Rig, annotate=Placement(visible=true))";
  const auto inner = [](const std::string& name) {
    return "setComponentProperties(Rig, " + name +
           ", {false, false, false, false, false}, {\"\"}, {true, false}, {\"\"})";
  };
  const std::string with = mo::drawn(rig, "Rig", {world, inner("world")});
  CHECK(with == but(mo::drawn(rig, "Rig", {world}), "Modelica.Mechanics.MultiBody.World world",
                    "inner Modelica.Mechanics.MultiBody.World world"));
  CHECK(mo::drawn(with, "Rig", {inner("world")}) == with);  // said already, as omc's listing has it
  // in a package file, beside other classes, with Windows line endings
  const std::string lab =
      "package Lab\r\n  model Drop\r\n    Real x;\r\n  end Drop;\r\n\r\n  model Rest end Rest;\r\nend Lab;\r\n";
  const std::string add = "addComponent(world, M.World, Lab.Drop, annotate=Placement(visible=true))";
  const std::string say =
      "setComponentProperties(Lab.Drop, world, {false, false, false, false, false}, {\"\"}, {true, false}, {\"\"})";
  CHECK(mo::drawn(lab, "Lab.Drop", {add, say}) ==
        but(mo::drawn(lab, "Lab.Drop", {add}), "M.World world", "inner M.World world"));
  CHECK(refusal(rig, "Rig", inner("J")) == "articula.msg.draw-refused");
  CHECK(refusal(rig, "Rig", inner("nobody")) == "articula.msg.draw-gone");
}

TEST_CASE("a parameter made private keeps its prefixes, and leaves the others of its statement (#591)", "[draw]") {
  const std::string text = R"(model M "hidden ones"
  final parameter Real r = 2 "ratio"; // fixed
  inner parameter Modelica.Units.SI.Temperature T0 = 293 annotation(Dialog(group = "x"));
  parameter /* counts */ Integer n = 3 "how many", // of the first
                                 m(min = 1) = 4 annotation(
                                   Dialog(tab = "y")), /* both */ l = 5; // of the last
  replaceable parameter Real a = 1, b = 2 constrainedby Real(min = 0);
  constant Real c = 1;
  Real x;
equation
  x = r*n;
end M;
)";
  const auto making = [](const std::string& name, bool hide) {
    return "setComponentProperties(M, " + name + ", {false, false, false, " + (hide ? "true" : "false") +
           ", false}, {\"parameter\"}, {false, false}, {\"\"})";
  };
  const auto hide = [&](const std::string& name) { return mo::drawn(text, "M", {making(name, true)}); };
  const auto as = [&](const std::string& old, const std::string& now, const std::string& statement) {
    return but(but(text, old, now), "  Real x;\n", "  Real x;\nprotected\n  " + statement + "\n");
  };
  const std::string fixed = "final parameter Real r = 2 \"ratio\"; // fixed";
  CHECK(hide("r") == as("  " + fixed + "\n", "", fixed));
  const std::string inner = "inner parameter Modelica.Units.SI.Temperature T0 = 293 annotation(Dialog(group = \"x\"));";
  CHECK(hide("T0") == as("  " + inner + "\n", "", inner));
  // the comment on its line goes with the name that has the line to itself, any other stays
  CHECK(hide("n") == as("n = 3 \"how many\", // of the first\n                                 m", "m",
                        "parameter Integer n = 3 \"how many\"; // of the first"));
  CHECK(hide("m") == as("m(min = 1) = 4 annotation(\n                                   Dialog(tab = \"y\")), ", "",
                        "parameter Integer m(min = 1) = 4 annotation(\n"
                        "                                   Dialog(tab = \"y\"));"));
  CHECK(hide("l") == as(", /* both */ l = 5;", "; /* both */", "parameter Integer l = 5;"));
  for (const std::string name : {"b", "c"})
    CHECK(refusal(text, "M", making(name, true)) == "articula.msg.draw-refused");

  // and back: a `protected` with nothing else under it goes, else it stays
  CHECK(mo::drawn(hide("r"), "M", {making("r", false)}) ==
        but(but(text, "  " + fixed + "\n", ""), "  Real x;\n", "  Real x;\n  " + fixed + "\n"));
  CHECK(mo::drawn(text, "M", {making("r", true), making("n", true), making("r", false)})
            .find("protected\n  parameter Integer n = 3") != std::string::npos);

  // on lines of their own, with Windows line endings
  const std::string lines = "model M\r\n  parameter Real a = 1, // one\r\n    b = 2; // two\r\nend M;\r\n";
  CHECK(mo::drawn(lines, "M", {making("a", true)}) ==
        "model M\r\n  parameter Real b = 2; // two\r\nprotected\r\n  parameter Real a = 1; // one\r\nend M;\r\n");
  CHECK(mo::drawn(lines, "M", {making("b", true)}) ==
        "model M\r\n  parameter Real a = 1; // one\r\nprotected\r\n  parameter Real b = 2; // two\r\nend M;\r\n");
  // what goes on after it on its new line isn't in its comment
  const std::string tight = "model M\n  parameter Real a; // one\n  Real x; equation x = a;\nend M;\n";
  CHECK(mo::drawn(tight, "M", {making("a", true)}) ==
        "model M\n  Real x; protected parameter Real a; // one \n  equation x = a;\nend M;\n");
}

TEST_CASE("a new name of a parameter is written wherever its class reads it, and nowhere else (#592)", "[draw]") {
  // each `@` is the name; every other k is somebody else's
  const std::string marked = R"(within Lab;
model M "k of M"
  import k2 = Lab.k;
  extends Base(k = @, gain(k = 2*@));
  type State = enumeration(k, on "k");
  function f
    input Real k;
    output Real y = k;
  end f;
  // k: the gain
  parameter Real j = 1, @(unit="1/s", min = 0) = 1.50 "the k"  annotation (Dialog(group="k", enable = @ > 0));
  Lab.k g(k=@*2, y(start = @), redeclare Real k = @, final k = if (@ == 1) then @ else -@) if @ > 0;
  Real x[integer(@)](each start=@, each k = 1), z = f(k = @) + a.k + g.y /* k */;
  replaceable Gain h constrainedby Gain(k = @);
initial equation
  x = {@ for i in 1:3};
equation
  if @ > 1 then
    der(z) = -@*z + f(@) + @^2 + M.State.k;
  end if;
  for i in 1:integer(@) loop
    (x[i], z) = f(@, i);
  end for;
  annotation(Icon(graphics={Text(textString="%@, %{@}, %k2, %%k, %name", visible = @ > 0), Text(textString = "k")}),
    experiment(StopTime = @), Documentation(info = "%k k"));
end M;
)";
  const auto named = [&](const std::string& name) {
    std::string out = marked;
    for (std::size_t at = 0; (at = out.find('@', at)) != std::string::npos;) out.replace(at, 1, name);
    return out;
  };
  const auto to = [](const std::string& name) { return "renameComponentInClass(Lab.M, k, " + name + ")"; };
  CHECK(mo::drawn(named("k"), "Lab.M", {to("rate")}) == named("rate"));
  CHECK(mo::drawn(named("k"), "Lab.M", {to("rate"), "renameComponentInClass(Lab.M, rate, k)"}) == named("k"));
  // a name that means something in the class already, or is none
  for (const std::string name : {"j", "x", "f", "State", "k2", "i", "Gain", "Base", "integer", "equation", "a.b"}) {
    INFO(name);
    CHECK(refusal(named("k"), "Lab.M", to(name)) == "articula.msg.draw-refused");
  }
  // its own, where that isn't the class's alone
  const auto refused = [](const std::string& text) {
    return refusal(text, "M", "renameComponentInClass(M, k, rate)") == "articula.msg.draw-refused";
  };
  CHECK(refused("model M\n  parameter Real k = 1;\n  Real x[2] = {k for k in 1:2};\nend M;\n"));
  CHECK(refused("model M\n  parameter Real k = 1;\nequation\n  for k in 1:2 loop\n  end for;\nend M;\n"));
  CHECK(refused("model M\n  inner parameter Real k = 1;\nend M;\n"));
  CHECK(refused("model M\n  extends B;\nend M;\n"));
  // the file's other classes, and its line endings
  const std::string two =
      "package Lab\r\n  model A\r\n    parameter Real k = 1;\r\n    Real y = k;\r\n  end A;\r\n"
      "  model M\r\n    parameter Real k=1.50; // k\r\n    A a(k=k);\r\n  end M;\r\nend Lab;\r\n";
  CHECK(mo::drawn(two, "Lab.M", {to("rate")}) == but(but(two, "Real k=1.50", "Real rate=1.50"), "a(k=k)", "a(k=rate)"));
}

TEST_CASE("a modifier that can't be written as asked is refused", "[draw]") {
  for (const std::string& call :
       {setting("a.R", "=1, T = 2"), setting("a.R", "=1) , z(q = 1"), setting("a.R", "=1 // x\n"), setting("a.R", "x"),
        merging("a.phi", "(start = 1) x"), merging("d.phi", "(start = 2)"), setting("f[1].R", "=1"),
        std::string("setParameterValue(Rig, J, 1; K = 2)")}) {
    INFO(call);
    CHECK(refusal(rig, "Rig", call) == "articula.msg.draw-refused");
  }
  CHECK(refusal(rig, "Rig", setting("z.R", "=1")) == "articula.msg.draw-gone");
}

TEST_CASE("changed connections and modifiers are the model omc's own calls make", "[omc][draw]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const auto read = [&](const std::string& text, const std::vector<std::string>& calls) {
    REQUIRE(omc.call("loadString(" + mo::quote(text) + ", \"Rig.mo\")") == "true");
    for (const std::string& call : calls) REQUIRE(omc.call(call) == "true");
    std::string out = omc.call("instantiateModel(Rig)");
    REQUIRE(out.find("a.p.v = 0.0") != std::string::npos);
    const int wires = std::stoi(omc.call("getConnectionCount(Rig)"));
    for (int n = 1; n <= wires; ++n)
      out += omc.call("getNthConnection(Rig, " + std::to_string(n) + ")") +
             omc.call("getNthConnectionAnnotation(Rig, " + std::to_string(n) + ")");
    return out;
  };
  std::vector<std::vector<std::string>> edits = {{wire},
                                                 {"addConnection(c.p, d.n, Rig)"},
                                                 {"deleteConnection(a.p, b.n, Rig)"},
                                                 {"setParameterValue(Rig, J, 0.2)"},
                                                 variable};
  for (const auto& call :
       {setting("b.R", "=5"), setting("a.phi", "=9"), setting("c.phi.start", "=2"), setting("d.R", "=4"),
        setting("a.phi.start", "()"), setting("a.R", "()"), setting("d.phi.start", "()"), setting("b.phi", "()"),
        merging("a.phi", "(nominal = 5, fixed = false)"), merging("f.R", "= 7"), merging("f", "(R = {4, 5, 6})"),
        merging("c.phi", "(start = 4)")})
    edits.push_back({call});
  // omc 1.27.1's setComponentModifierValue answers false on a part with a comment among its modifiers: its calls are
  // compared on text without that one, and omc reads what is written into the text that has it
  const std::string plain = but(rig, " // held\n     ", "");
  for (const auto& calls : edits) {
    INFO(calls.front());
    const std::string there = read(plain, calls);
    CHECK(read(mo::drawn(plain, "Rig", calls), {}) == there);
  }
  CHECK(read(mo::drawn(rig, "Rig", {setting("b.R", "=5")}), {}).find("b.R = 5.0") != std::string::npos);
}

namespace {

const std::string low_pass = R"(// Filters
package Lab
  connector In = input Real;
  model LowPass   "First order"
    parameter Real T=0.1;   // seconds
  equation
    annotation (experiment(StopTime=1, __Lab_note = "a, b"), // a run
      Icon(coordinateSystem(preserveAspectRatio=false), graphics={
        Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,127}, radius = 10), // the frame
        // the axes
        Line(points={{-60.5,60},{-60.5,-55},{65,-55}}, color={28,108,200},
             arrow = {Arrow.Filled, Arrow.None}),
        Text(extent={{-100,-82},{100,-100}}, textString="%name"),
        Ellipse(origin={10,20}, rotation=90, extent={{-20,15},{10,-15}}, fillPattern=FillPattern.Sphere, fillColor={255,0,0}) // decays
      }));
  end LowPass;
  model Pump end Pump;
end Lab;
)";

// what the page has of it: %name draws nothing there
const json shapes = json::parse(R"([
  {"t": "rect", "x": 10, "y": 10, "w": 80, "h": 80, "corner": "md", "stroke": "translational"},
  {"t": "line", "p": [[20, 20], [20, 80], [85, 80]], "stroke": "fluid"},
  {"t": "ellipse", "x": 50, "y": 35, "w": 15, "h": 15, "fill": "thermal"}
])");

// The icon as it is drawn on from `was`: each shape knows which one it was
json begun(const json& was) {
  json now = {{"g", was}};
  for (std::size_t i = 0; i < was.size(); ++i) now["g"][i]["from"] = i;
  return now;
}

std::string with(const json& now, const std::string& text = low_pass, const std::string& model = "Lab.LowPass",
                 const json& was = shapes) {
  return mo::with_icon(text, model, {.was = {{"g", was}}, .now = now});
}

const std::string rect = R"(Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,127}, radius = 10), // the frame)";
const std::string line = R"(        // the axes
        Line(points={{-60.5,60},{-60.5,-55},{65,-55}}, color={28,108,200},
             arrow = {Arrow.Filled, Arrow.None}),
)";
const std::string ellipse =
    R"(        Ellipse(origin={10,20}, rotation=90, extent={{-20,15},{10,-15}}, fillPattern=FillPattern.Sphere, fillColor={255,0,0}))";
const json square = {{"t", "rect"}, {"x", 40}, {"y", 40}, {"w", 20}, {"h", 20}, {"fill", "raised"}};
const std::string squared =
    "Rectangle(extent = {{-20, -20}, {20, 20}}, lineColor = {0, 0, 0}, fillColor = {255, 255, 255}, pattern = "
    "LinePattern.Solid, fillPattern = FillPattern.Solid, lineThickness = 0.25, radius = 0)";

}  // namespace

TEST_CASE("a change of an icon's shape writes what changed of it and nothing else (#433)", "[draw]") {
  json now = begun(shapes);
  CHECK(with(now) == low_pass);

  now["g"][0]["stroke"] = "thermal";
  now["g"][0]["weight"] = "wire";
  now["g"][2]["fill"] = "ink";  // a fill keeps its pattern
  CHECK(with(now) == but(but(low_pass, "lineColor={0,0,127}, radius = 10",
                             "lineColor={185, 28, 28}, radius = 10, lineThickness = 0.5"),
                         "fillColor={255,0,0}", "fillColor={0, 0, 0}"));

  // moved: by as much as on the page, with its origin where it has one
  now = begun(shapes);
  now["g"][1]["p"] = {{25, 20}, {25, 80}, {90, 80}};
  now["g"][2]["y"] = 40;
  CHECK(with(now) == but(but(low_pass, "{{-60.5,60},{-60.5,-55},{65,-55}}", "{{-50.5,60},{-50.5,-55},{75,-55}}"),
                         "origin={10,20}", "origin={10,10}"));
  // one corner, one point
  now = begun(shapes);
  now["g"][0]["w"] = 70;
  now["g"][1]["p"][2] = {85, 50};
  CHECK(with(now) == but(but(low_pass, "{{-80,80},{80,-80}}", "{{-80,80},{60,-80}}"), "{65,-55}", "{65,5}"));

  now = begun(shapes);
  now["g"][2]["fill"] = "none";
  CHECK(with(now) == but(low_pass, "FillPattern.Sphere", "FillPattern.None"));

  // an argument more is written as the others are, whatever the words of its text
  const std::string said =
      "model M\n  annotation(Icon(graphics={Text(extent={{-40,60},{40,40}}, textString=\"k = %k\")}));\nend M;\n";
  const json its = {{{"t", "text"}, {"x", 50}, {"y", 25}, {"s", "k = {k}"}, {"font", "mono"}}};
  now = begun(its);
  now["g"][0]["stroke"] = "thermal";
  CHECK(with(now, said, "M", its) == but(said, "%k\"", "%k\", textColor={185, 28, 28}"));
}

TEST_CASE("an icon's shape comes, goes and changes places in its text (#433)", "[draw]") {
  json now = begun(shapes);
  now["g"].push_back(square);
  CHECK(with(now) == but(low_pass, "fillColor={255,0,0}) // decays\n",
                         "fillColor={255,0,0}), // decays\n        " + squared + "\n"));
  now = begun(shapes);
  now["g"].insert(now["g"].begin() + 1, square);
  CHECK(with(now) == but(low_pass, line, "        " + squared + ",\n" + line));

  now = begun(shapes);
  now["g"].erase(2);
  CHECK(with(now) == but(but(low_pass, "\"%name\"),", "\"%name\")"), ellipse + " // decays", "        // decays"));
  now = begun(shapes);
  now["g"].erase(0);
  CHECK(with(now) == but(low_pass, rect, "// the frame"));

  now = begun(shapes);
  std::swap(now["g"][0], now["g"][1]);
  const std::string both = "        " + rect + "\n" + line;
  CHECK(with(now) == but(low_pass, both, line + "        " + rect + "\n"));

  // a copy is one more
  now = begun(shapes);
  now["g"].push_back(now["g"][0]);
  CHECK(with(now).find("Rectangle", with(now).find("// decays")) != std::string::npos);

  // one drawn at the end and deleted again leaves the text as it was, wherever the list's brace stands (#622)
  const std::string axis = "Line(points = {{0, 0}, {50, 0}})";
  const json was = {{{"t", "line"}, {"p", {{50, 50}, {75, 50}}}}}, both_were = {was[0], square};
  json more = begun(was);
  more["g"].push_back(square);
  for (const std::string nl : {"\n", "\r\n"})
    for (const std::string& lead : {nl + "    ", std::string()})
      for (const std::string& rest : {std::string("}"), std::string(" }"), nl + "  }", " // its axis" + nl + "  }",
                                      std::string(" /* its axis */}")}) {
        const std::string text =
            "model M" + nl + "  annotation(Icon(graphics = {" + lead + axis + rest + "));" + nl + "end M;" + nl;
        INFO(text);
        CHECK(with(begun(was), with(more, text, "M", was), "M", both_were) == text);
      }
  // a comment before it stays, and the brace stays out of it
  const std::string noted =
      "model M\n  annotation(Icon(graphics = {\n    " + axis + ", // its axis\n    " + squared + "}));\nend M;\n";
  CHECK(with(begun(was), noted, "M", both_were) == but(noted, ", // its axis\n    " + squared, " // its axis\n    "));

  // the first of two on one line: it has none before it
  const std::string pair = "model M\n  annotation(Icon(graphics = {\n    " + axis + ", " + squared + "}));\nend M;\n";
  json second = {{"g", {square}}};
  second["g"][0]["from"] = 1u;
  CHECK(with(second, pair, "M", both_were) == but(pair, axis + ", ", ""));

  // all of them: what draws nothing stays, and `graphics` goes with the last
  now = {{"g", json::array()}};
  CHECK(with(now) == but(but(but(low_pass, rect, "// the frame"), line, "        // the axes\n"),
                         "\"%name\"),\n" + ellipse + " //", "\"%name\")\n        //"));
  const std::string one =
      "model M\n  Real x;\n  annotation(Icon(graphics = {Line(points = {{0, 0}, {50, 0}})}));\nend M;\n";
  const json its = {{{"t", "line"}, {"p", {{50, 50}, {75, 50}}}}};
  CHECK(with(now, one, "M", its) == "model M\n  Real x;\nend M;\n");
}

TEST_CASE("an icon is drawn in a class that has none, and in one of one line (#433)", "[draw]") {
  const json now = {{"g", {square}}};
  const std::string icon = "Icon(graphics = {" + squared + "})";
  CHECK(with(now, "model M\r\n  Real x;\r\nend M;\r\n", "M", json::array()) ==
        "model M\r\n  Real x;\r\n  annotation(" + icon + ");\r\nend M;\r\n");
  CHECK(with(now, low_pass, "Lab.In", json::array()) ==
        but(low_pass, "input Real;", "input Real annotation(" + icon + ");"));
  CHECK(with(now, "model M annotation(Icon(), experiment(StopTime = 1)); end M;", "M", json::array()) ==
        "model M annotation(" + icon + ", experiment(StopTime = 1)); end M;");
  const std::string crlf =
      "model M\r\n  annotation(Icon(graphics = {\r\n    Line(points = {{0, 0}, {50, 0}})}));\r\nend M;\r\n";
  json more = begun({{{"t", "line"}, {"p", {{50, 50}, {75, 50}}}}});
  more["g"].push_back(square);
  CHECK(with(more, crlf, "M", {{{"t", "line"}, {"p", {{50, 50}, {75, 50}}}}}) ==
        but(crlf, "{50, 0}})}", "{50, 0}}),\r\n    " + squared + "}"));
}

TEST_CASE("an icon on a wider plate keeps its shapes where they are on it (#433)", "[draw]") {
  json now = begun(shapes);
  now["w"] = 2;
  const std::string wide = with(now);
  CHECK(wide.find("coordinateSystem(preserveAspectRatio=false, extent = {{-200, -100}, {200, 100}})") !=
        std::string::npos);
  CHECK(wide.find("Rectangle(extent={{-160,80},{160,-80}}, lineColor={0,0,127}, radius = 24") != std::string::npos);
  now = begun(shapes);
  CHECK(mo::with_icon(wide, "Lab.LowPass", {.was = {{"w", 2}, {"g", shapes}}, .now = {{"w", 2}, {"g", now["g"]}}}) ==
        wide);
}

TEST_CASE("a change of an icon leaves what somebody else changed of it (#433)", "[draw]") {
  // another person drew a shape and moved the ellipse since the page read the icon
  const std::string theirs = but(but(low_pass, "        Text(", "        Line(points={{0,0},{0,50}}),\n        Text("),
                                 "origin={10,20}", "origin={30,20}");
  json now = begun(shapes);
  now["g"][0]["stroke"] = "thermal";
  CHECK(with(now, theirs) == but(theirs, "{0,0,127}", "{185, 28, 28}"));
  for (const bool gone : {false, true}) {
    now = begun(shapes);
    if (gone) now["g"].erase(2);
    else now["g"][2]["fill"] = "ink";
    try {
      with(now, theirs);
      FAIL("it changed another shape");
    } catch (const mo::Said& e) {
      CHECK(e.id == "articula.msg.draw-gone");
    }
  }
  // a base's shapes come first, and stay its own; one that is changed is written here, in its own colours
  json with_base = shapes;
  with_base.insert(with_base.begin(),
                   json({{"t", "text"}, {"x", 50}, {"y", 50}, {"s", "u"}, {"stroke", "electrical"}}));
  now = begun(with_base);
  const auto drawn = [&] {
    return mo::with_icon(low_pass, "Lab.LowPass",
                         {.was = {{"g", with_base}}, .now = now, .bases = {{{"stroke", {0, 0, 255}}}}});
  };
  CHECK(drawn() == low_pass);
  now["g"][0]["x"] = 60;
  CHECK(drawn() == but(low_pass, rect,
                       "Text(extent = {{-60, -20}, {100, 20}}, textString = \"u\", fontSize = 12, textColor = {0, 0, "
                       "255}, fontName = \"Arial\"),\n        " +
                           rect));
}

TEST_CASE("a shape brought back to what it was is written as it was (#433)", "[draw]") {
  std::vector<std::string> old;  // as the page keeps them, from save to save
  const auto next = [&](const std::string& text, const json& was, const json& now, const std::string& model) {
    json gone = json::array();
    const std::string out = mo::with_icon(text, model, {.was = {{"g", was}}, .now = now, .old = old}, &gone);
    for (const json& one : gone) old.push_back(one);
    return out;
  };
  // one thing after the other: moved, dashed, solid again, in another colour, back, and to its place
  std::string text = low_pass;
  json was = shapes;
  const auto change = [&](std::size_t at, const json& with) {
    json now = begun(was);
    now["g"][at].update(with);
    text = next(text, was, now, "Lab.LowPass");
    was[at].update(with);
  };
  change(1, {{"p", {{25, 25}, {25, 85}, {90, 85}}}});
  CHECK(text == but(low_pass, "{-60.5,60},{-60.5,-55},{65,-55}", "{-50.5,50},{-50.5,-65},{75,-65}"));
  change(1, {{"dash", "dash"}});
  change(1, {{"stroke", "thermal"}});
  change(1, {{"dash", "solid"}});
  CHECK(text.find("pattern = LinePattern.Solid") != std::string::npos);
  change(1, {{"stroke", "fluid"}});
  change(1, {{"p", shapes[1]["p"]}});
  CHECK(text == low_pass);
  // taken away, and drawn again
  json now = begun(was);
  now["g"].erase(0);
  text = next(text, was, now, "Lab.LowPass");
  CHECK(text == but(low_pass, rect.substr(0, rect.find(" // the frame")) + " ", ""));
  was.erase(0);
  now = begun(was);
  now["g"].insert(now["g"].begin(), shapes[0]);
  text = next(text, was, now, "Lab.LowPass");
  CHECK(text.find("Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,127}, radius = 10),") != std::string::npos);

  // another shape in the place it had doesn't get its words
  const std::string two =
      "model M\n  annotation(Icon(graphics={\n    Rectangle(extent={{-80,80},{-40,40}}, "
      "lineColor={0,0,127}),\n    Rectangle(extent={{0,80},{40,40}}, lineColor={0,0,130})}));\nend M;\n";
  old.clear();
  was = {{{"t", "rect"}, {"x", 10}, {"y", 10}, {"w", 20}, {"h", 20}, {"stroke", "translational"}},
         {{"t", "rect"}, {"x", 50}, {"y", 10}, {"w", 20}, {"h", 20}, {"stroke", "translational"}}};
  text = two;
  const auto move = [&](std::size_t at, int x, int y) {
    now = begun(was);
    now["g"][at]["x"] = x, now["g"][at]["y"] = y;
    text = next(text, was, now, "M");
    was[at]["x"] = x, was[at]["y"] = y;
  };
  move(0, 10, 60);
  move(1, 10, 10);
  CHECK(text == but(but(two, "{{0,80},{40,40}}", "{{-80,80},{-40,40}}"), "{{-80,80},{-40,40}}, lineColor={0,0,127}",
                    "{{-80,-20},{-40,-60}}, lineColor={0,0,127}"));
  // and words that are no graphic are nobody's
  old = {"Line(", "", "Rectangle(extent={{-80,80},{-40,40}}), Evil()", "Rectangle(extent={{-80,80},{-40,40}}) // x"};
  now = begun(was);
  now["g"].push_back({{"t", "rect"}, {"x", 10}, {"y", 10}, {"w", 20}, {"h", 20}});
  CHECK(next(text, was, now, "M").find("Evil") == std::string::npos);
}

TEST_CASE("a graphic of the diagram is moved, reshaped, reworded and taken away in its text", "[draw]") {
  const std::string text = R"(model M
  annotation(
    Icon(graphics={Text(extent={{-60,40},{60,0}}, textString="plant")}),
    Diagram(graphics={
      Rectangle(extent={{-100, 60}, {-20, -.5e1}}, lineColor={0,0,255}), // the plant
      Text(extent={{-60,40},{60,0}}, textString="plant"),
      Line(points={{0,0},{40,0}}, origin={10,1.50}) /* the shaft */,
      Text(extent={{-60,40},{60,0}}, textString="plant"),
      Rectangle(extent={{-w,40},{w,0}}),
      Text(extent={{0,0},{40,-10}}, textString="k = " + String(k), rotation=90)
    }));
end M;
)";
  const std::vector<std::string> words = mo::diagram_words(text, "M");
  REQUIRE(words.size() == 6);
  CHECK(words[1] == R"(Text(extent={{-60,40},{60,0}}, textString="plant"))");
  const auto with = [&](std::size_t at, json change, const std::string& in) {
    change["at"] = at;
    if (!change.contains("was")) change["was"] = words.at(at);
    return mo::with_drawing(in, "M", change);
  };
  const auto refused = [&](std::size_t at, const json& change) -> std::string {
    try {
      with(at, change, text);
    } catch (const mo::Said& e) {
      return e.id;
    }
    return "";
  };
  const auto shape = [&](std::size_t at, const json& change) { return with(at, change, text); };
  const auto next = [&](const std::string& old, const std::string& now) { return but(text, old, now); };

  // moved: its numbers, its origin where it has one, and one where it can't be told by numbers
  CHECK(shape(0, {{"by", {10, -5}}}) == next("{{-100, 60}, {-20, -.5e1}}", "{{-90, 55}, {-10, -10}}"));
  CHECK(shape(0, {{"by", {10, 0}}}) == next("{{-100, 60}, {-20, -.5e1}}", "{{-90, 60}, {-10, -.5e1}}"));
  CHECK(shape(2, {{"by", {0, 5}}}) == next("origin={10,1.50}", "origin={10,6.5}"));
  CHECK(shape(4, {{"by", {5, 5}}}) == next("{{-w,40},{w,0}})", "{{-w,40},{w,0}}, origin={5, 5})"));
  CHECK(shape(5, {{"by", {5, 5}}}) == next("rotation=90)", "rotation=90, origin={5, 5})"));
  // the last of the two that say the same
  CHECK(shape(3, {{"by", {0, -40}}}) == [&] {
    std::string out = text;
    const std::string was = "{{-60,40},{60,0}}";
    return out.replace(out.rfind(was), was.size(), "{{-60,0},{60,-40}}");
  }());

  // another size and other points
  CHECK(shape(0, {{"points", {{-100, 60}, {0, -40}}}}) == next("{-20, -.5e1}", "{0, -40}"));
  CHECK(shape(2, {{"points", {{0, 0}, {40, 20}}}}) == next("{{0,0},{40,0}}", "{{0,0},{40,20}}"));
  CHECK(refused(4, {{"points", {{0, 0}, {40, 20}}}}) == "articula.msg.draw-refused");
  CHECK(refused(0, {{"points", {{0, 0}}}}) == "articula.msg.bad-request");

  // other words, and no expression goes for them
  CHECK(with(1, {{"text", "the \"plant\""}}, text).find(R"("the \"plant\""), // )") == std::string::npos);
  CHECK(mo::diagram_words(shape(1, {{"text", R"(a "b")"}}), "M")[1] ==
        R"(Text(extent={{-60,40},{60,0}}, textString="a \"b\""))");
  CHECK(refused(5, {{"text", "k"}}) == "articula.msg.draw-refused");

  // taken away, and put in again where it was
  const std::string less = shape(2, {{"now", nullptr}});
  CHECK(mo::diagram_words(less, "M").size() == 5);
  CHECK(less.find("Line(") == std::string::npos);
  CHECK(less.find("// the plant") != std::string::npos);
  CHECK(mo::diagram_words(with(2, {{"was", nullptr}, {"now", words[2]}}, less), "M") == words);
  CHECK(mo::with_drawing("model M\n  Real x;\n  annotation(Diagram(graphics={Line()}));\nend M;\n", "M",
                         {{"at", 0}, {"was", "Line()"}, {"now", nullptr}}) == "model M\n  Real x;\nend M;\n");

  // back to what it was, as omc lists it: what is the same stays as it is written
  const std::string moved = shape(0, {{"by", {10, 0}}});
  CHECK(with(0,
             {{"was", "Rectangle(extent = {{-90, 60}, {-10, -5}}, lineColor = {0, 0, 255})"},
              {"now", "Rectangle(extent = {{-100, 60}, {-10, -5}}, lineColor = {0, 0, 255})"}},
             moved) == but(moved, "{{-90, 60}, {-10, -.5e1}}", "{{-100, 60}, {-10, -5}}"));

  // somebody else has put one before it since, or changed it
  const std::string more = next("Diagram(graphics={", "Diagram(graphics={Line(points={{1,1},{2,2}}),");
  CHECK(with(0, {{"by", {10, 0}}}, more) == but(more, "{{-100, 60}, {-20, -.5e1}}", "{{-90, 60}, {-10, -.5e1}}"));
  CHECK(refused(0, {{"was", "Rectangle(extent={{-1,1},{1,-1}})"}, {"now", nullptr}}) == "articula.msg.draw-gone");
  // a graphic, and nothing else, comes in
  for (const char* evil : {"Text(), Evil()", "Evil()", "Line(", "Line()})); equation x = 1", ""})
    CHECK(refused(0, {{"was", nullptr}, {"now", evil}}) == "articula.msg.bad-request");
}

TEST_CASE("a graphic is added to the diagram's, and a setup is kept, where the class says them (#517)", "[draw]") {
  const std::string note = "Text(extent = {{0, 0}, {60, -10}}, textString = \"A note\")";
  const auto noted = [&](const std::string& text, const std::string& model) {
    return mo::with_graphic(text, model, "Diagram", note);
  };
  CHECK(noted("model M\n  Real x;\nend M;\n", "M") ==
        "model M\n  Real x;\n  annotation(Diagram(graphics = {" + note + "}));\nend M;\n");
  const std::string has =
      "model M\n  annotation(Diagram(graphics={\n    Line(points={{0,0},{1,1}}) // a wire\n  }));\nend M;\n";
  CHECK(noted(has, "M") == but(has, "{1,1}}) // a wire", "{1,1}}), // a wire\n    " + note));
  CHECK(noted(low_pass, "Lab.LowPass").find("}), Diagram(graphics = {" + note + "}));") != std::string::npos);

  const auto kept = [](const std::string& text, const std::string& model, const std::string& what) {
    return mo::drawn(text, model, {"addClassAnnotation(" + model + ", annotate=" + what + ")"});
  };
  CHECK(kept(low_pass, "Lab.LowPass", "experiment(StartTime=0, StopTime=1, Tolerance=1e-6, Interval=0.002)") ==
        but(low_pass, "experiment(StopTime=1, __Lab_note = \"a, b\")",
            "experiment(StopTime=1, StartTime = 0, Tolerance = 1e-6, Interval = 0.002)"));
  CHECK(kept("model M\nend M;\n", "M", "__OpenModelica_simulationFlags(s=\"dassl\", lv=\"LOG_STATS\")") ==
        "model M\n  annotation(__OpenModelica_simulationFlags(s = \"dassl\", lv = \"LOG_STATS\"));\nend M;\n");
  CHECK(refusal("model M\nend M;\n", "M", "addClassAnnotation(M, annotate=Icon(graphics={}))") ==
        "articula.msg.draw-refused");
}
