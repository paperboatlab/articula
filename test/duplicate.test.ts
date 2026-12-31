import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicateText, qualify, renamed } from "../src/library/duplicate.ts";
import { freeName } from "../src/library/LibraryClass.tsx";

// a class in Lib.Pkg, whose names come from a sibling class, a named import and an unqualified one (import Other.*)
const ANSWERS: Record<string, string> = {
  "list(Lib.Pkg.C)": JSON.stringify(
    'model C "a class"\n  Bar b "a sibling";\n  SI.Angle a;\n  Baz z;\n  String s = "Bar";\nend C;',
  ),
  "getModelInstance(Lib.Pkg.C)": JSON.stringify(
    JSON.stringify({
      name: "Lib.Pkg.C",
      elements: [
        { $kind: "component", name: "b" },
        { $kind: "component", name: "a" },
        { $kind: "component", name: "z" },
        { $kind: "component", name: "s" },
      ],
    }),
  ),
  "getClassNames(Lib.Pkg.C)": "{}",
  "getClassNames(Lib.Pkg)": "{C, Bar}",
  "getClassNames(Lib)": "{Pkg}",
  "getClassNames(Other)": "{Baz}",
  "getImportCount(Lib.Pkg.C)": "0",
  "getImportCount(Lib.Pkg)": "2",
  "getImportCount(Lib)": "0",
  "getNthImport(Lib.Pkg, 1)": '{"Modelica.Units.SI", "SI", "named"}',
  "getNthImport(Lib.Pkg, 2)": '{"Other", "", "unqualified"}',
};

/** omc that knows these answers and no other. */
const omcOf = (answers: Record<string, string>) =>
  ({
    call: async (e: string) => {
      if (!(e in answers)) throw new Error(`unexpected ${e}`);
      return answers[e];
    },
    op: async () => ({}),
  }) as never;

test("Duplicate makes each relative name full: a sibling, a named import, an import X.* (gap 08)", async () => {
  assert.equal(
    await duplicateText(omcOf(ANSWERS), "Lib.Pkg.C", "D"),
    'model D "a class"\n  Lib.Pkg.Bar b "a sibling";\n  Modelica.Units.SI.Angle a;\n  Other.Baz z;\n  String s = "Bar";\nend D;',
  );
});

test("Duplicate leaves an import as it is: the name it declares, made full, can't be parsed", async () => {
  const omc = omcOf({
    "list(C)": JSON.stringify('model C\n  import S = Lib.Sub "short";\n  S.Part p;\nend C;'),
    "getModelInstance(C)": JSON.stringify(JSON.stringify({ name: "C", elements: [{ $kind: "component", name: "p" }] })),
    "getClassNames(C)": "{}",
    "getImportCount(C)": "1",
    "getNthImport(C, 1)": '{"Lib.Sub", "S", "named"}',
  });
  assert.equal(await duplicateText(omc, "C", "D"), 'model D\n  import S = Lib.Sub "short";\n  Lib.Sub.Part p;\nend D;');
});

test("Duplicate looks for no name inside a quoted one: the literal 'L' stays beside a class L", async () => {
  const omc = omcOf({
    "list(P.C)": JSON.stringify("model C\n  Level x = Level.'L';\nend C;"),
    "getModelInstance(P.C)": JSON.stringify(
      JSON.stringify({ name: "P.C", elements: [{ $kind: "component", name: "x" }] }),
    ),
    "getClassNames(P.C)": "{}",
    "getClassNames(P)": "{C, L, Level}",
    "getImportCount(P.C)": "0",
    "getImportCount(P)": "0",
  });
  assert.equal(await duplicateText(omc, "P.C", "D"), "model D\n  P.Level x = P.Level.'L';\nend D;");
});

test("Duplicate leaves an enumeration's literals: one that is called like an import stays (Fluid.Types.CvTypes)", async () => {
  const omc = omcOf({
    "list(P.T)": JSON.stringify('type T = enumeration(Av "as is", Cv "not the import") "what Cv = means";'),
    "getModelInstance(P.T)": JSON.stringify(JSON.stringify({ name: "P.T" })),
    "getClassNames(P.T)": "{}",
    "getClassNames(P)": "{T}",
    "getImportCount(P.T)": "0",
    "getImportCount(P)": "1",
    "getNthImport(P, 1)": '{"Modelica.Units.Conversions", "Cv", "named"}',
  });
  assert.equal(
    await duplicateText(omc, "P.T", "D"),
    'type D = enumeration(Av "as is", Cv "not the import") "what Cv = means";',
  );
});

// omc builds no instance of some classes (two records of Modelica.Media), and answers nothing at all (#504)
test("Duplicate of a class omc has no instance of: its names and its base's are asked for one by one", async () => {
  const omc = omcOf({
    "list(P.C)": JSON.stringify("record C\n  extends Base;\n  Level p(min = LOW);\n  Level q = x + y + n.z;\nend C;"),
    "getModelInstance(P.C)": "",
    "getComponents(P.C)": '{{Level, p, "", "public"}, {Level, q, "", "public"}}',
    "getClassNames(P.C, showProtected=true)": "{n}",
    "getInheritedClasses(P.C)": "{P.Base}",
    "getComponents(P.Base)": '{{Real, x, "", "public"}, {Real, y, "", "public"}}',
    "getClassNames(P.Base, showProtected=true)": "{}",
    "getInheritedClasses(P.Base)": "{}",
    "getClassNames(P)": "{C, Base, Level, LOW, x, y, n, p, q}",
    "getImportCount(P.C)": "0",
    "getImportCount(P)": "0",
  });
  assert.equal(
    await duplicateText(omc, "P.C", "D"),
    "record D\n  extends P.Base;\n  P.Level p(min = P.LOW);\n  P.Level q = x + y + n.z;\nend D;",
  );
});

// a package's members are its own and what it inherits, of its parts the constants (#1001)
test("Duplicate makes full what an enclosing package inherits, and its constants (#1001)", async () => {
  const part = (name: string, variability: string) =>
    `{Real, ${name}, "", "public", false, false, false, false, "${variability}", "none", "unspecified", {}}`;
  const omc = omcOf({
    "list(Lib.Pkg.C)": JSON.stringify(
      'function C\n  input Real h(quantity = "q." + mediumName);\n  output Density d(mediumName = scale);\n' +
        "protected\n  function g\n    input Real mediumName;\n  algorithm\n    d := mediumName;\n  end g;\n" +
        "algorithm\n  for nX in 1:2 loop d := nX * h + mediumName; end for;\n" +
        "  annotation(derivative(noDerivative = h) = C_der, inverse(h = inv(d)), Icon(graphics = {Text(extent = {{-1, -1}, {1, 1}})}));\nend C;",
    ),
    "getModelInstance(Lib.Pkg.C)": JSON.stringify(
      JSON.stringify({ name: "Lib.Pkg.C", elements: ["h", "d"].map((name) => ({ $kind: "component", name })) }),
    ),
    "getImportCount(Lib.Pkg.C)": "0",
    "getImportCount(Lib.Pkg)": "0",
    "getImportCount(Lib)": "0",
    "getClassNames(Lib.Pkg)": "{C, C_der}",
    "getInheritedClasses(Lib.Pkg)": "{Lib.Base}",
    "getComponents(Lib.Base)": `{${part("mediumName", "constant")}, ${part("nX", "constant")}, ${part("scale", "parameter")}}`,
    "getClassNames(Lib.Base)": "{Density, inv, Text}",
    "getClassNames(Lib.Pkg.C, showProtected=true)": "{g}",
    "getComponents(Lib.Pkg.C.g)": `{${part("mediumName", "unspecified")}}`,
    "getClassNames(Lib.Pkg.C.g, showProtected=true)": "{}",
    "getInheritedClasses(Lib.Pkg.C.g)": "{}",
  });
  // left short: a modifier's name, what a `for` counts with, a part that is no constant, what a class inside declares
  // for itself, and an annotation's own names
  assert.equal(
    await duplicateText(omc, "Lib.Pkg.C", "D"),
    'function D\n  input Real h(quantity = "q." + Lib.Pkg.mediumName);\n  output Lib.Pkg.Density d(mediumName = scale);\n' +
      "protected\n  function g\n    input Real mediumName;\n  algorithm\n    d := mediumName;\n  end g;\n" +
      "algorithm\n  for nX in 1:2 loop d := nX * h + Lib.Pkg.mediumName; end for;\n" +
      "  annotation(derivative(noDerivative = h) = Lib.Pkg.C_der, inverse(h = Lib.Pkg.inv(d)), Icon(graphics = {Text(extent = {{-1, -1}, {1, 1}})}));\nend D;",
  );
});

test("Duplicate's default name is one no class of the workspace has", () => {
  assert.equal(freeName("MyRevolute", ["Pendulum"]), "MyRevolute");
  assert.equal(freeName("MyRevolute", ["MyRevolute", "MyRevolute2"]), "MyRevolute3");
});

test("Duplicate leaves an annotation's names as they are: its graphics are records, not the package's classes (#148)", () => {
  const text =
    'model A\n  Rectangle r;\n  annotation(Icon(graphics = {Rectangle(extent = {{-1, -1}, {1, 1}}, textString = ")"), Polygon(points = {{0, 0}})}));\nend A;';
  const full = new Map([
    ["Rectangle", "Modelica.Mechanics.MultiBody.Visualizers.Rectangle"],
    ["Polygon", "X.Polygon"],
  ]);
  assert.equal(
    qualify(text, full),
    text.replace("  Rectangle r", "  Modelica.Mechanics.MultiBody.Visualizers.Rectangle r"),
  );
});

test("Duplicate says why there is no copy of a class written `extends Name` (#1000)", async () => {
  for (const head of [
    "model extends Base(",
    "redeclare replaceable partial model extends Base(",
    "function extends Base",
  ]) {
    // nothing else is asked of omc: the fake throws at any other call
    const omc = omcOf({ "list(Lib.Pkg.Base)": JSON.stringify(`${head}\nend Base;`) });
    await assert.rejects(
      duplicateText(omc, "Lib.Pkg.Base", "D"),
      /^Error: Base can't be duplicated\. It is written “extends/,
    );
  }
});

// an external object names itself in its constructor and destructor (#1002)
test("Duplicate renames a class where it names itself inside its own text (#1002)", async () => {
  const src =
    'class ExternalCombiTable1D "External object"\n' +
    "  extends ExternalObject;\n" +
    "  function constructor\n" +
    '    output ExternalCombiTable1D tableID "ExternalCombiTable1D";\n' +
    "  end constructor;\n" +
    "  function destructor\n" +
    "    input ExternalCombiTable1D tableID;\n" +
    "    input Lib.ExternalCombiTable1D other;\n" +
    "  end destructor;\n" +
    "end ExternalCombiTable1D;";
  const expected =
    'class MyTable "External object"\n' +
    "  extends ExternalObject;\n" +
    "  function constructor\n" +
    '    output MyTable tableID "ExternalCombiTable1D";\n' +
    "  end constructor;\n" +
    "  function destructor\n" +
    "    input MyTable tableID;\n" +
    "    input Lib.ExternalCombiTable1D other;\n" +
    "  end destructor;\n" +
    "end MyTable;";
  const omc = omcOf({
    "list(Lib.Types.ExternalCombiTable1D)": JSON.stringify(src),
    "getModelInstance(Lib.Types.ExternalCombiTable1D)": "",
    "getComponents(Lib.Types.ExternalCombiTable1D)": "{}",
    "getClassNames(Lib.Types.ExternalCombiTable1D, showProtected=true)": "{constructor, destructor}",
    "getInheritedClasses(Lib.Types.ExternalCombiTable1D)": "{ExternalObject}",
    "getComponents(ExternalObject)": "{}",
    "getClassNames(ExternalObject, showProtected=true)": "{}",
    "getInheritedClasses(ExternalObject)": "{}",
    "getComponents(Lib.Types.ExternalCombiTable1D.constructor)": '{{ExternalCombiTable1D, tableID, "", "public"}}',
    "getClassNames(Lib.Types.ExternalCombiTable1D.constructor, showProtected=true)": "{}",
    "getInheritedClasses(Lib.Types.ExternalCombiTable1D.constructor)": "{}",
    "getComponents(Lib.Types.ExternalCombiTable1D.destructor)": '{{ExternalCombiTable1D, tableID, "", "public"}}',
    "getClassNames(Lib.Types.ExternalCombiTable1D.destructor, showProtected=true)": "{}",
    "getInheritedClasses(Lib.Types.ExternalCombiTable1D.destructor)": "{}",
    "getClassNames(Lib.Types)": "{ExternalCombiTable1D}",
    "getClassNames(Lib)": "{Types}",
    "getImportCount(Lib.Types.ExternalCombiTable1D)": "0",
    "getImportCount(Lib.Types)": "0",
    "getImportCount(Lib)": "0",
  });
  assert.equal(await duplicateText(omc, "Lib.Types.ExternalCombiTable1D", "MyTable"), expected);
  // LibraryClass renames the already-qualified text as the user types a new name
  assert.equal(renamed(src, "ExternalCombiTable1D", "MyTable"), expected);
});
