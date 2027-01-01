import assert from "node:assert/strict";
import { test } from "node:test";
import { KNOWN_METADATA } from "@paperboatlab/ui/modelica";
import {
  categoriesOf,
  domainOf,
  makeComponentItem,
  searchComponents,
  packageCounts,
  isPart,
  flat,
  toOpen,
  opensOnly,
  treeCounts,
  type ComponentCardItem,
} from "../src/library/classes.ts";

test("library: domainOf maps Modelica class paths to domain categories", () => {
  assert.equal(domainOf("Modelica.Electrical.Analog.Basic.Resistor"), "Electrical");
  assert.equal(domainOf("Modelica.Mechanics.Rotational.Components.Inertia"), "Mechanics");
  assert.equal(domainOf("Modelica.Thermal.HeatTransfer.Components.HeatCapacitor"), "Thermal");
  assert.equal(domainOf("Modelica.Fluid.Pipes.StaticPipe"), "Fluid");
  assert.equal(domainOf("Modelica.Blocks.Continuous.Integrator"), "Blocks");
  assert.equal(domainOf("Modelica.Blocks.Math.Add"), "Math");
  assert.equal(domainOf("Modelica.Blocks.Sources.Sine"), "Sources");
  assert.equal(domainOf("Modelica.Electrical.Analog.Sources.ConstantVoltage"), "Sources");
  assert.equal(domainOf("CustomPackage.MyModel"), "CustomPackage");
});

test("library: categoriesOf includes secondary categories and multi-domain tags", () => {
  const resistorCats = categoriesOf("Modelica.Electrical.Analog.Basic.Resistor");
  assert.ok(resistorCats.includes("Electrical"));

  const sineCats = categoriesOf("Modelica.Blocks.Sources.Sine");
  assert.ok(sineCats.includes("Sources"));
  assert.ok(sineCats.includes("Blocks"));

  const mathCats = categoriesOf("Modelica.Blocks.Math.Add");
  assert.ok(mathCats.includes("Math"));
  assert.ok(mathCats.includes("Blocks"));
});

test("library: makeComponentItem populates rich metadata, ports, and docstring", () => {
  const item = makeComponentItem("Modelica.Electrical.Analog.Basic.Resistor");
  assert.equal(item.name, "Resistor");
  assert.equal(item.category, "Electrical");
  assert.equal(item.subpackage, "Analog.Basic");
  assert.ok(item.comment.includes("resistor"));
  assert.ok(item.ports && item.ports.length >= 2);
  assert.deepEqual(
    item.ports?.map((p) => p.id),
    ["p", "n"],
  );

  const inertia = makeComponentItem("Modelica.Mechanics.Rotational.Components.Inertia");
  assert.equal(inertia.name, "Inertia");
  assert.equal(inertia.category, "Mechanics");
  assert.ok(inertia.ports && inertia.ports.some((p) => p.id === "flange_a"));
});

test("library: two classes of the same name say which package each is in (#170)", () => {
  const where = (full: string) => makeComponentItem(full).subpackage;
  assert.equal(where("Modelica.Mechanics.MultiBody.Joints.Revolute"), "MultiBody.Joints");
  assert.equal(where("Modelica.Mechanics.MultiBody.Joints.Constraints.Revolute"), "Joints.Constraints");
  assert.equal(where("Modelica.Blocks.Sources.Sine"), "Blocks.Sources");
  assert.equal(where("Modelica.Fluid.System"), "Fluid");
});

test("library: searchComponents ranks exact short name first, then prefix, words, and full path", () => {
  const items: ComponentCardItem[] = [
    makeComponentItem("Modelica.Electrical.Analog.Basic.Resistor"),
    makeComponentItem("Modelica.Electrical.Analog.Basic.VariableResistor"),
    makeComponentItem("Modelica.Electrical.Analog.Basic.Ground"),
    makeComponentItem("Modelica.Mechanics.Rotational.Components.Inertia"),
    makeComponentItem("Modelica.Blocks.Math.Gain"),
    makeComponentItem("Modelica.Blocks.Sources.Sine"),
  ];

  // Exact match
  const resHits = searchComponents(items, "Resistor");
  assert.equal(resHits[0].name, "Resistor");
  assert.equal(resHits[1].name, "VariableResistor");

  // Prefix match
  const gainHits = searchComponents(items, "gai");
  assert.equal(gainHits.length, 1);
  assert.equal(gainHits[0].name, "Gain");

  // Domain search
  const mechHits = searchComponents(items, "Mechanics");
  assert.ok(mechHits.some((h) => h.name === "Inertia"));

  // Docstring / comment search
  const groundHits = searchComponents(items, "potential");
  assert.ok(groundHits.some((h) => h.name === "Ground"));

  // Port search
  const flangeHits = searchComponents(items, "flange_a");
  assert.ok(flangeHits.some((h) => h.name === "Inertia"));
});

test("library: parts with one name stand in the tree's order, so a path typed whole finds its own", () => {
  const joint = "Modelica.Mechanics.MultiBody.Joints.Revolute";
  const first = (typed: string, ...names: string[]) => {
    const items = names.map((name) => makeComponentItem(name));
    return searchComponents(items, typed)[0].full;
  };
  for (const typed of ["Revolute", "Joints.Revolute", joint])
    assert.equal(first(typed, "Modelica.Mechanics.MultiBody.Joints.Constraints.Revolute", joint), joint);
  // the part, not the type of its value
  const mass = "Modelica.Mechanics.Translational.Components.Mass";
  assert.equal(first("mass", "Modelica.Units.SI.Mass", mass), mass);
});

test("library: searchComponents respects category filter", () => {
  const items: ComponentCardItem[] = Object.keys(KNOWN_METADATA).map((cls) => makeComponentItem(cls));

  const electricalOnly = searchComponents(items, "", "Electrical");
  assert.ok(electricalOnly.length > 0);
  for (const it of electricalOnly) {
    const cats = categoriesOf(it.full);
    assert.ok(cats.includes("Electrical") || it.category === "Electrical");
  }

  const mechanicsOnly = searchComponents(items, "", "Mechanics");
  assert.ok(mechanicsOnly.length > 0);
  assert.ok(mechanicsOnly.some((it) => it.name === "Inertia"));
  assert.ok(!mechanicsOnly.some((it) => it.name === "Resistor"));

  // Combined search within category
  const filtered = searchComponents(items, "source", "Electrical");
  assert.ok(filtered.some((it) => it.name === "ConstantVoltage"));
  assert.ok(!filtered.some((it) => it.category === "Mechanics"));

  const fluidOnly = searchComponents(items, "", "Fluid");
  assert.ok(fluidOnly.length > 0);
  assert.ok(fluidOnly.some((it) => it.name === "StaticPipe"));
  assert.ok(fluidOnly.some((it) => it.name === "ValveLinear"));
});

test("library: packageCounts counts parts under every enclosing package", () => {
  const c = packageCounts([
    "Modelica.Electrical.Analog.Basic.Resistor",
    "Modelica.Electrical.Analog.Basic.Capacitor",
    "Modelica.Blocks.Math.Add",
    "Top",
  ]);
  assert.equal(c.get("Modelica"), 3);
  assert.equal(c.get("Modelica.Electrical.Analog.Basic"), 2);
  assert.equal(c.get("Modelica.Blocks"), 1);
  assert.equal(c.has("Top"), false);
});

test("library: the Standard Library's examples, interfaces and types are opened, never placed (#170)", () => {
  const opened = [
    "Modelica.Electrical.Analog.Examples.ChuaCircuit",
    "Modelica.Electrical.Analog.Examples.OpAmps.Adder",
    "Modelica.Electrical.Analog.Interfaces.TwoPin",
    "Modelica.Blocks.Interfaces.RealInput",
    "Modelica.Blocks.Interfaces.partialBooleanSISO",
    "Modelica.Blocks.Types.Init",
  ];
  for (const cls of opened) assert.deepEqual([isPart(cls), opensOnly(cls)], [false, true], cls);
  const neither = [
    "Modelica.Mechanics.MultiBody.Examples.Loops.Utilities.Cylinder",
    "Modelica.Icons.Example",
    "Modelica.UsersGuide.Contact",
    "Buildings.Fluid.Examples.Test", // another library's stay out
    "Rig.Examples.Test", // and the folder's
    "PaperboatHardware.Kind", // what a pin does: a type that a board's card writes
  ];
  for (const cls of neither) assert.deepEqual([isPart(cls), opensOnly(cls)], [false, false], cls);
  assert.deepEqual(
    [isPart("Modelica.Blocks.Math.Add"), opensOnly("Modelica.Blocks.Math.Add")],
    [true, false],
    "a part stays one",
  );
});

test("library: the connectors of an Interfaces package are parts, where the server names them", async () => {
  const names = [
    "Modelica.Mechanics.Rotational.Interfaces.Flange_a",
    "Modelica.Mechanics.Rotational.Interfaces.PartialTwoFlanges",
    "Modelica.Mechanics.Rotational.Components.Spring",
    "Modelica.Icons.SignalBus",
  ];
  const omc = {
    call: async () => "",
    op: async <T>() => ({ names, connectors: [names[0]!, names[3]!] }) as T,
  };
  assert.deepEqual(await flat(omc, "Modelica"), [names[0], names[2]], "a hidden one stays hidden");
  assert.deepEqual(await toOpen(omc), [names[1]]);
});

test("library: the tree's numbers count parts, and what is opened from its own package down (#170)", () => {
  const counts = treeCounts([
    "Modelica.Blocks.Math.Add",
    "Modelica.Blocks.Math.Gain",
    "Modelica.Blocks.Examples.PID_Controller",
    "Modelica.Blocks.Examples.Noise.Densities",
  ]);
  assert.equal(counts.get("Modelica"), 2);
  assert.equal(counts.get("Modelica.Blocks"), 2);
  assert.equal(counts.get("Modelica.Blocks.Examples"), 2);
  assert.equal(counts.get("Modelica.Blocks.Examples.Noise"), 1);
});
