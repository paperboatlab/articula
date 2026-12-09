import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicateText, qualify } from "../src/library/duplicate.ts";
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

test("Duplicate makes each relative name full: a sibling, a named import, an import X.* (gap 08)", async () => {
  const omc = {
    call: async (e: string) => {
      if (!(e in ANSWERS)) throw new Error(`unexpected ${e}`);
      return ANSWERS[e];
    },
    op: async () => ({}),
  } as never;
  assert.equal(
    await duplicateText(omc, "Lib.Pkg.C", "D"),
    'model D "a class"\n  Lib.Pkg.Bar b "a sibling";\n  Modelica.Units.SI.Angle a;\n  Other.Baz z;\n  String s = "Bar";\nend D;',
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
