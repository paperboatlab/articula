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
  CHECK(in_tank(moving("drain")) == but(tank, "transformation(extent = {{-80, 20}, {-60, 40}})", placed));
  // one of several in a statement, with no annotation yet
  CHECK(in_tank(moving("fill")) ==
        but(tank, "R fill,", "R fill annotation(\n    Placement(visible = true, " + placed + ")),"));
  // an annotation that has no Placement yet
  CHECK(in_tank(moving("last")) ==
        but(tank, "Dialog(tab = \"y\")", "Dialog(tab = \"y\"), Placement(visible = true, " + placed + ")"));
}

TEST_CASE("a new component goes after the last public element", "[draw]") {
  CHECK(in_tank("addComponent(R2, R, Tank, " + at + ")") ==
        but(tank, "// trailing", "// trailing\n  R R2 annotation(\n    Placement(visible = true, " + placed + "));"));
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
  CHECK(gone("drain") ==
        but(tank, tank.substr(tank.find("R drain"), tank.find("  R fill") - tank.find("R drain")), "// old place\n"));
}

TEST_CASE("a change that can't be made in place is refused, and says why", "[draw]") {
  CHECK(refusal(tank, "Tank", "addComponent(h, Real, Tank)") == "articula.msg.draw-refused");
  CHECK(refusal(tank, "Tank", "addComponent(R, Real, Tank)") == "articula.msg.draw-refused");
  CHECK(refusal(tank, "Tank", "deleteComponent(nothing, Tank)") == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", moving("nothing")) == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", "deleteComponent(h, Other)") == "articula.msg.draw-refused");
  CHECK(refusal(tank, "Other", "deleteComponent(h, Other)") == "articula.msg.draw-gone");
  CHECK(refusal(tank, "Tank", "addClassAnnotation(Tank, annotate=experiment(StopTime=1))") ==
        "articula.msg.draw-refused");
  CHECK(refusal("model E\n  extends B;\nend E;\n", "E", "deleteComponent(x, E)") == "articula.msg.draw-refused");
  for (const std::string broken : {"model A\n  Real x(start = 1;\nend A;\n", "model A\n  Real x;\n",
                                   "model A\n  Real x;\nend B;\n", "model A \"open\nend A;\n"}) {
    INFO(broken);
    CHECK(refusal(broken, "A", "deleteComponent(x, A)") == "articula.msg.does-not-parse");
  }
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
                                  std::string("addComponent(x, Real, Tank)"), std::string("deleteComponent(J, Tank)"),
                                  std::string("deleteComponent(z, Tank)")}) {
    INFO(call);
    const std::string there = read(plain, call);
    REQUIRE(there.find("error evaluating") == std::string::npos);
    CHECK(read(mo::drawn(plain, "Tank", {call}), "") == there);
  }
  // omc's deleteComponent does nothing to one of several names in a statement: here omc only reads what is left
  for (const std::string name : {"spare", "last"}) {
    INFO(name);
    const std::string left = read(mo::drawn(plain, "Tank", {"deleteComponent(" + name + ", Tank)"}), "");
    CHECK(left.find(name + ".R") == std::string::npos);
    CHECK(left.find("fill.R") != std::string::npos);
  }
}
