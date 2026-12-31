// Extend… on each kind of class that the Library shows: what it writes is checked by OpenModelica, and where Modelica
// takes nothing over it isn't offered. Needs the built page and server, omc and Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { derivation } from "../src/library/extend.ts";
import { extension } from "../src/shell/newClass.ts";
import { omcFrom, opFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("extendKinds.test.ts", { omc: true });

/** A kind of class in the Library, one of its classes, how it is taken over, and a model that uses the new class `n`
 *  (none: the new class is checked itself). */
type Case = [kind: string, cls: string, by: "extends" | "short" | null, uses?: (n: string) => string];

const connector = (n: string) => `  ${n} p;\n`;
const variable = (n: string) => `  ${n} v;\n`;

const CASES: Case[] = [
  ["model", "Modelica.Electrical.Analog.Basic.Resistor", "extends"],
  ["partial model", "Modelica.Electrical.Analog.Interfaces.OnePort", "extends"],
  ["block", "Modelica.Blocks.Continuous.Integrator", "extends"],
  ["partial block", "Modelica.Blocks.Interfaces.SISO", "extends"],
  ["connector", "Modelica.Electrical.Analog.Interfaces.PositivePin", "extends", connector],
  ["partial connector", "Modelica.Thermal.HeatTransfer.Interfaces.HeatPort", "extends", connector],
  // connector RealInput = input Real
  ["signal connector", "Modelica.Blocks.Interfaces.RealInput", "short", connector],
  ["complex signal connector", "Modelica.ComplexBlocks.Interfaces.ComplexInput", "short", connector],
  ["expandable connector", "Modelica.Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus", "extends", connector],
  ["record", "Modelica.Electrical.Batteries.ParameterRecords.CellData", "extends", (n) => `  parameter ${n} data;\n`],
  ["type", "Modelica.Units.SI.Angle", "short", variable],
  ["type that is an array", "Modelica.Mechanics.MultiBody.Frames.Quaternions.Orientation", "short", variable],
  ["enumeration", "Modelica.Blocks.Types.Smoothness", "short", variable],
  [
    "operator record",
    "Modelica.Units.SI.ComplexCurrent",
    "short",
    (n) => `  ${n} a = ${n}(1, 2);\n  ${n} b = a + a;\n`,
  ],
  ["function", "Modelica.Math.atan3", "extends", (n) => `  Real y = ${n}(1.0, 1.0);\n`],
  ["pure function", "Modelica.Math.Matrices.LU", "extends", (n) => `  Real y[2, 2] = ${n}([1, 0; 0, 1]);\n`],
  // one that only reads: the server runs nothing that writes, Streams.print's heirs included
  [
    "impure function",
    "Modelica.Utilities.System.getPid",
    "extends",
    (n) => `  Integer pid;\nalgorithm\n  when initial() then\n    pid := ${n}();\n  end when;\n`,
  ],
  ["partial function", "Modelica.Mechanics.MultiBody.Interfaces.partialGravityAcceleration", "extends"],
  ["class", "Modelica.Fluid.Examples.AST_BatchPlant.BaseClasses.ControllerUtilities.BlockMain", "extends"],
  // the Library offers nothing on a package's row; an empty one is among the cards
  ["package", "Modelica.Media.Water.ConstantPropertyLiquidWater", "extends"],
  ["external object", "Modelica.Blocks.Types.ExternalCombiTable1D", null],
  // what a package leaves to its heirs to replace: nothing extends it, whatever its kind (specification 7.1.4)
  ["replaceable function", "Modelica.Media.Interfaces.PartialMedium.density", null],
  ["replaceable record", "Modelica.Media.Interfaces.PartialMedium.ThermodynamicState", null],
  ["replaceable model", "Modelica.Media.Air.MoistAir.BaseProperties", null],
  ["model inside a replaceable package", "Lib.Parts.Tank", null],
];

test("Extend of each kind of library class writes what OpenModelica checks, or isn't offered", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-extend-kinds-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  // in the open folder, as omc sees no other
  const lib = path.join(work, "Lib.mo");
  fs.writeFileSync(
    lib,
    `package Lib
  replaceable package Parts
    model Tank end Tank;
  end Parts;
  package 'My.parts'
    model Tank end Tank;
  end 'My.parts';
end Lib;
`,
  );
  const { page, port, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    const omc = omcFrom(page, port);
    const op = opFrom(page, port);
    await omc("loadModel(Modelica)");
    assert.match(String(await omc(`loadFile(${JSON.stringify(lib)})`)), /true/);
    // a dot inside a quoted name parts nothing
    assert.equal((await derivation({ call: omc } as never, "Lib.'My.parts'.Tank")).by, "extends");
    for (const [i, [kind, cls, by, uses]] of CASES.entries()) {
      const from = await derivation({ call: omc } as never, cls);
      assert.equal(from.by, by, `${kind}: how ${cls} (omc's "${from.kind}") is taken over`);
      if (!from.by) continue;
      const name = `My${i}`;
      const file = path.join(work, `${name}.mo`);
      const short = from.by === "short";
      await op("create_class", {
        file,
        name,
        kind: from.kind,
        within: "",
        base: cls,
        comment: kind,
        bare: true,
        short,
      });
      const written = extension(from.kind, short, name, "", cls, kind);
      assert.equal(fs.readFileSync(file, "utf8"), written, `${kind}: as the dialog shows it`);
      await omc(`loadFile(${JSON.stringify(file)})`);
      let checked = name;
      if (uses) {
        checked = `Use${name}`;
        const user = path.join(work, `${checked}.mo`);
        const body = uses(name);
        fs.writeFileSync(user, `model ${checked}\n${body}end ${checked};\n`);
        await omc(`loadFile(${JSON.stringify(user)})`);
      }
      const reply = await omc(`checkModel(${checked})`);
      assert.match(reply, /completed successfully/, `${kind} (${cls}):\n${written}${await omc("getErrorString()")}`);
    }
  } finally {
    await close();
  }
});

test("Extend of a type from the Library writes a type; an external object offers no Extend", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-extend-type-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  const { page, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    page.setDefaultTimeout(180_000);
    await page.getByRole("main", { name: "Start" }).waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    const search = page.getByLabel("Search components");
    const card = (cls: string) => page.locator(`.library-card[data-f1-class="${cls}"]`);
    const extend = page.getByRole("menuitem", { name: "Extend into a new model…" });

    await search.fill("Units.SI.Angle");
    await card("Modelica.Units.SI.Angle").click({ button: "right" });
    await extend.click();
    const dialog = page.getByRole("dialog", { name: "Extend Angle" });
    const preview = dialog.getByLabel("The class it writes");
    await preview.filter({ hasText: "type MyAngle = Modelica.Units.SI.Angle" }).waitFor();
    assert.match((await dialog.textContent()) ?? "", /a type of yours that extends Angle/);
    await shot(page, "library-extend-type");
    await dialog.getByRole("button", { name: "Extend", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      fs.readFileSync(path.join(work, "MyAngle.mo"), "utf8"),
      'type MyAngle = Modelica.Units.SI.Angle\n  "Angle, extended";\n',
    );
    await page.getByRole("tab", { name: /MyAngle/, selected: true }).waitFor();

    // a package's row has no menu
    await page.getByRole("tab", { name: "Library" }).click();
    await search.fill("");
    await page.getByRole("treeitem").filter({ hasText: "Modelica" }).first().click({ button: "right" });
    assert.equal(await page.getByRole("menu").count(), 0);

    // an external object: no Extend in its card's menu, on its read-only view, nor beside Duplicate
    await search.fill("ExternalCombiTable1D");
    const table = card("Modelica.Blocks.Types.ExternalCombiTable1D");
    await table.click({ button: "right" });
    const menu = page.getByRole("menu", { name: "ExternalCombiTable1D" });
    await menu.waitFor();
    await extend.waitFor({ state: "hidden" });
    assert.deepEqual(
      (await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
      ["Open (read-only) double-click", "Duplicate into the workspace…", "Documentation", "Copy name"],
    );
    await menu.getByRole("menuitem", { name: "Open (read-only)" }).click();
    const banner = page.getByRole("note", { name: /ExternalCombiTable1D: a library class/ });
    await banner.getByRole("button", { name: "Extend…" }).waitFor({ state: "hidden" });
    await banner.getByRole("button", { name: "Duplicate…" }).click();
    const duplicate = page.getByRole("dialog", { name: "Duplicate ExternalCombiTable1D" });
    await duplicate.waitFor();
    await duplicate.getByRole("radiogroup", { name: "As" }).waitFor({ state: "hidden" });
    assert.equal(await duplicate.getByRole("button", { name: "Duplicate", exact: true }).count(), 1);
    await shot(page, "library-duplicate-external-object");
  } finally {
    await close();
  }
});
