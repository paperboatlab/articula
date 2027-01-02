// The store: which omc expression each action sends, what the model looks like read back,
// the splice, undo's replay, and the validity words. No omc, no DOM: canned answers in, text out.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Ground, Resistor, connectors } from "./fixtures/icons.ts";
import type { ComponentInst, Placement, StudioModel } from "../src/model/types.ts";
import type { OmcCalls } from "../src/omc/omc.ts";
import { chip } from "../src/omc/omc.ts";
import { parseValue } from "@paperboatlab/ui/modelica";
import { createFileQueue } from "../src/store/queue.ts";
import {
  asWritten,
  goBack,
  keepPlaces,
  isAnew,
  restoreExprs,
  withTheirs,
  type Edited,
  type Graph,
  type ParamSnap,
} from "../src/store/diff.ts";
import * as x from "../src/store/exprs.ts";
import {
  addVariableExprs,
  arrayEnd,
  removeVariableExprs,
  renameVariableExprs,
  usesOf,
  connectExprs,
  wholeVectors,
  entryExprs,
  freeSpot,
  iconPortExprs,
  newNames,
  removeEntryExprs,
  removeExprs,
  setParamExprs,
} from "../src/store/plans.ts";
import type { Change } from "../src/store/journal.ts";
import { classLook } from "../src/store/looks.ts";
import { forgetClasses, lineOf, placedBack, placementOf, readByCalls, readModel } from "../src/store/read.ts";
import { freshName, splicePlan, throughPorts, wireRun } from "../src/store/splice.ts";
import { nameIn, signalsIn } from "../src/store/bus.ts";
import { wireError, without } from "../src/store/wires.ts";

const part = (name: string, cls: string, icon: ComponentInst["icon"], px: number, py = 0): ComponentInst => ({
  name,
  class: cls,
  params: {},
  placement: { x: px, y: py, rotation: 0 },
  icon,
  ports: icon?.ports ?? [],
});
const RIN = { g: [], ports: [{ id: "u", class: "RealInput", side: "left" as const, at: 50 }] };
const ROUT = { g: [], ports: [{ id: "y", class: "RealOutput", side: "right" as const, at: 50 }] };

/** R1 - L1 wired n to p; V1.p on R1.p; Ground G; a signal S1.y into V1.v. */
const model = (): StudioModel => ({
  name: "Circuit",
  file: "/tmp/Circuit.mo",
  components: [
    part("R1", "Modelica.Electrical.Analog.Basic.Resistor", Resistor, 200),
    part("L1", "Modelica.Electrical.Analog.Basic.Inductor", Resistor, 400),
    part("G", "Modelica.Electrical.Analog.Basic.Ground", Ground, 200, 200),
    part("S1", "Modelica.Blocks.Sources.Constant", ROUT, 0, 100),
    part("V1", "Modelica.Blocks.Math.Gain", RIN, 100, 100),
  ],
  connections: [{ a: "R1.n", b: "L1.p" }],
  params: [{ id: "k", type: "number", default: 2 }],
  entries: [],
  connectors,
});

test("each action is one omc expression on the allow-list's calls", () => {
  const at = { x: 160, y: -80, rotation: 90 as const };
  assert.equal(
    x.addComponent("Circuit", "Modelica.Electrical.Analog.Basic.Resistor", "R2", at),
    "addComponent(R2, Modelica.Electrical.Analog.Basic.Resistor, Circuit, annotate=Placement(visible=true, transformation=transformation(origin={80, 40}, extent={{-10, -10}, {10, 10}}, rotation=90.0)))",
  );
  assert.equal(x.deleteComponent("Circuit", "R2"), "deleteComponent(R2, Circuit)");
  assert.equal(x.addConnection("Circuit", "R1.n", "L1.p"), "addConnection(R1.n, L1.p, Circuit)");
  assert.equal(x.deleteConnection("Circuit", "R1.n", "L1.p"), "deleteConnection(R1.n, L1.p, Circuit)");
  assert.equal(x.setModifier("Circuit", "R1.R", "10"), "setComponentModifierValue(Circuit, R1.R, $Code(=10))");
  assert.equal(x.setParameter("Circuit", "k", "3"), "setElementModifierValue(Circuit, k, $Code(=3))");
  assert.match(
    x.updateComponent("Circuit", "Modelica.A.B", "R1", at),
    /^updateComponent\(R1, Modelica\.A\.B, Circuit, annotate=Placement/,
  );
  assert.match(
    x.addConnection("Circuit", "a.p", "b.n", [
      [0, 0],
      [20, 0],
    ]),
    /annotate=Line\(points=\{\{0, 0\}, \{10, 0\}\}\)/,
  );
});

test("a part brings its values in its own call, so it never comes without them", () => {
  const at = { x: 0, y: 0, rotation: 0 as const };
  assert.match(
    x.addComponent("M", "Modelica.Blocks.Continuous.StateSpace", "s", at, {
      mods: { A: "[0, 1; -2, -3]", B: "[0; 1]" },
    }),
    /^addComponent\(s, Modelica\.Blocks\.Continuous\.StateSpace, M, modification=\$Code\(\(A = \[0, 1; -2, -3\], B = \[0; 1\]\)\), annotate=Placement\(/,
  );
  assert.throws(() => x.addComponent("M", "A.B", "s", at, { mods: { "k)": "1" } }), /not a parameter/);
});

test("a value with a bracket or a quote left open is named, not sent", () => {
  const set = (value: string) => x.setModifier("M", "s.A", value);
  for (const value of ["[0, 1; -2, -3]", "f({1, 2}, [3])", '"a ) string ["', "'a ] name'.x", "2 /* ( */ + 1", '"\\"("'])
    assert.equal(set(value), `setComponentModifierValue(M, s.A, $Code(=${value}))`);
  for (const value of ["[0, 1; -2, -3", "[1, 2)", "1)", "{1, [2}]", '"text', "'name", "[1] /* ] */ ]"]) {
    const said = (e: Error) => e.message === `Nothing changed: a bracket or a quote isn't closed in ${value}`;
    assert.throws(() => set(value), said, value);
    assert.throws(() => x.setParameter("M", "k", value), said, value);
    assert.throws(() => x.setElementModifier("M", "s", value), said, value);
  }
});

test("a name that is not a name never reaches omc", () => {
  assert.throws(
    () => x.addComponent("Circuit", "Modelica.R", 'R1; system("ls")', { x: 0, y: 0, rotation: 0 }),
    /not a component name/,
  );
  assert.throws(() => x.addConnection("Circuit", "R1.p", "x)", undefined), /not a connector/);
  assert.throws(() => x.deleteComponent("Circuit; x", "R1"), /not a model name/);
});

test("setParam: a dotted path is a modifier, a bare one a top-level parameter, made when missing", () => {
  const m = model();
  assert.deepEqual(setParamExprs(m, "R1.R", "10"), ["setComponentModifierValue(Circuit, R1.R, $Code(=10))"]);
  assert.deepEqual(setParamExprs(m, "k", "3"), ["setElementModifierValue(Circuit, k, $Code(=3))"]);
  assert.deepEqual(setParamExprs(m, "J", "0.5"), [
    "addComponent(J, Real, Circuit)",
    'setComponentProperties(Circuit, J, {false, false, false, false, false}, {"parameter"}, {false, false}, {""})',
    "setElementModifierValue(Circuit, J, $Code(=0.5))",
  ]);
});

test("variables: private is protected; a new name is one call; remove is refused while read", () => {
  const m = model(); // k = 2, public
  assert.match(addVariableExprs(m, "h", "3", true)[1], /\{false, false, false, true, false\}/);
  assert.throws(() => addVariableExprs(m, "k", "1", false), /taken/);
  assert.throws(() => addVariableExprs(m, "2x", "1", false), /isn't a Modelica name/);
  m.components[0].params = { R: "k*2", T: "k_other" };
  assert.deepEqual(usesOf(m, "k"), ["R1.R"]);
  assert.deepEqual(renameVariableExprs(m, "k", "gain"), ["renameComponentInClass(Circuit, k, gain)"]);
  assert.deepEqual(renameVariableExprs(m, "k", "k"), []);
  assert.throws(() => renameVariableExprs(m, "k", "R1"), /R1 is taken/);
  assert.throws(() => renameVariableExprs(m, "k", "2x"), /isn't a Modelica name/);
  assert.throws(() => removeVariableExprs(m, "k"), /R1\.R reads k/);
  m.components[0].params = {};
  assert.deepEqual(removeVariableExprs(m, "k"), ["deleteComponent(k, Circuit)"]);
});

test("a wire to an array port picks its element, or a new one with its size in the same edit (gap 05)", () => {
  const m = model();
  const sum = {
    name: "sum",
    class: "Modelica.Blocks.Math.MultiSum",
    params: { nu: "2" },
    placement: { x: 0, y: 0, rotation: 0 as const },
    icon: { g: [], ports: [{ id: "u", class: "RealInput", side: "left" as const, at: 50, array: "nu" }] },
    ports: [{ id: "u", class: "RealInput", side: "left" as const, at: 50, array: "nu" }],
  };
  m.components.push(sum);
  m.connections.push({ a: "S1.y", b: "sum.u[1]" });
  assert.deepEqual(arrayEnd(m, "sum.u"), { part: "sum", param: "nu", n: 2, taken: { 1: "S1.y" } });
  assert.equal(arrayEnd(m, "sum.u[2]"), null, "an element is named: no picker");
  assert.equal(arrayEnd(m, "V1.u"), null);
  // a size given as an expression: from the model's parameter, at least the highest element wired, not to grow
  m.params.push({ id: "nIn", type: "number", default: 2 });
  sum.params.nu = "nIn";
  assert.deepEqual(arrayEnd(m, "sum.u"), { part: "sum", param: "nu", n: 2, taken: { 1: "S1.y" }, sizedBy: "nIn" });
  sum.params.nu = "nOther";
  assert.equal(arrayEnd(m, "sum.u")!.n, 1, "unknown: the highest wired");
  sum.params.nu = "2";
  assert.deepEqual(connectExprs(m, "S1.y", "sum.u[3]", [{ part: "sum", param: "nu", n: 3 }]), {
    exprs: ["setComponentModifierValue(Circuit, sum.nu, $Code(=3))", "addConnection(S1.y, sum.u[3], Circuit)"],
  });
});

test("an array port whose size is final offers what is there; a wire to the whole array takes it all (#683)", () => {
  const m = model();
  const port = { id: "u", class: "RealInput", side: "left" as const, at: 50, array: "nin" };
  m.components.push({
    name: "plant",
    class: "Modelica.Blocks.Continuous.StateSpace",
    params: {},
    held: { nin: 2 },
    placement: { x: 0, y: 0, rotation: 0 as const },
    icon: { g: [], ports: [port] },
    ports: [port],
  });
  assert.deepEqual(arrayEnd(m, "plant.u"), { part: "plant", param: "nin", n: 2, taken: {}, held: true });
  m.connections.push({ a: "table.y", b: "plant.u" });
  const taken = { 1: "table.y", 2: "table.y" };
  assert.deepEqual(arrayEnd(m, "plant.u"), { part: "plant", param: "nin", n: 2, taken, held: true, whole: true });
});

/** A fluid part with `n` of its array ports `ports`, or `y` outputs. */
const withArray = (name: string, id: string, cls: string, param: string, n: number) => {
  const port = { id, class: cls, side: "left" as const, at: 50, array: param };
  return {
    name,
    class: `Modelica.Fluid.${name}`,
    params: { [param]: String(n) },
    placement: { x: 0, y: 0, rotation: 0 as const },
    icon: { g: [], ports: [port] },
    ports: [port],
  };
};

test("two arrays with no element are not wired whole, and each may be grown in the one edit (#683)", () => {
  const m = model();
  m.connectors.VesselFluidPorts_b = { kind: "acausal", handle: "circle", size: 8, weight: 1.2 };
  const vessel = (name: string, n: number) => withArray(name, "ports", "VesselFluidPorts_b", "nPorts", n);
  m.components.push(vessel("source", 0), vessel("tank", 0), vessel("two", 2), vessel("other", 2));
  const end = (name: string) => arrayEnd(m, `${name}.ports`);
  assert.equal(wholeVectors(end("source"), end("tank")), false);
  assert.equal(wholeVectors(end("two"), end("other")), true);
  const grow = (part: string) => ({ part, param: "nPorts", n: 1 });
  assert.deepEqual(connectExprs(m, "source.ports[1]", "tank.ports[1]", [grow("source"), grow("tank")]), {
    exprs: [
      "setComponentModifierValue(Circuit, source.nPorts, $Code(=1))",
      "setComponentModifierValue(Circuit, tank.nPorts, $Code(=1))",
      "addConnection(source.ports[1], tank.ports[1], Circuit)",
    ],
  });
});

test("the wire whose end is moved holds nothing: not an element, not the whole array, not its own ends", () => {
  const m = model();
  m.components.push(withArray("vo", "u", "RealOutput", "nout", 2), withArray("vi", "u", "RealInput", "nin", 2));
  const whole = { a: "vo.u", b: "vi.u" };
  m.connections.push(whole);
  assert.equal(wholeVectors(arrayEnd(m, "vo.u"), arrayEnd(m, "vi.u")), false, "the wire is in the way of a second");
  const moving = without(m, whole);
  assert.deepEqual(arrayEnd(moving, "vo.u"), { part: "vo", param: "nout", n: 2, taken: {}, feeds: true });
  assert.deepEqual(arrayEnd(moving, "vi.u"), { part: "vi", param: "nin", n: 2, taken: {} });
  assert.equal(wholeVectors(arrayEnd(moving, "vo.u"), arrayEnd(moving, "vi.u")), true);
  // one element's wire: it is free for that wire, the others stay taken
  const one = { a: "S1.y", b: "vi.u[1]" };
  m.connections.splice(m.connections.indexOf(whole), 1, one, { a: "S2.y", b: "vi.u[2]" });
  assert.deepEqual(arrayEnd(without(m, one), "vi.u")!.taken, { 2: "S2.y" });
  assert.equal(without(m), m, "no wire is moved: the model as it is");
});

test("an output's element says what it feeds and takes another wire; an input's does not (#683)", () => {
  const m = model();
  m.components.push(
    withArray("table", "y", "RealOutput", "nout", 2),
    withArray("sum", "u", "RealInput", "nu", 2),
    withArray("tank", "ports", "VesselFluidPorts_b", "nPorts", 1),
  );
  m.connections.push({ a: "table.y[1]", b: "G1.u" }, { a: "table.y[1]", b: "sum.u[1]" });
  const table = arrayEnd(m, "table.y")!;
  assert.equal(table.feeds, true);
  assert.equal(table.taken[1], "G1.u, sum.u[1]");
  assert.equal(arrayEnd(m, "sum.u")!.feeds, undefined);
  m.connectors.VesselFluidPorts_b = { kind: "acausal", handle: "circle", size: 8, weight: 1.2 };
  assert.equal(arrayEnd(m, "tank.ports")!.feeds, undefined);
});

test("connect: the §4 rules answer in words, a good wire is one addConnection", () => {
  const m = model();
  assert.deepEqual(connectExprs(m, "R1.p", "G.p"), { exprs: ["addConnection(R1.p, G.p, Circuit)"] });
  assert.match((connectExprs(m, "R1.n", "L1.p") as { error: string }).error, /already wired/);
  assert.match((connectExprs(m, "R1.p", "V1.u") as { error: string }).error, /acausal|joins only/);
  assert.equal(wireError(m, "S1.y", "V1.u"), null); // output to input
  assert.equal(wireError(m, "V1.u", "S1.y"), "wire from the output to the input");
  assert.equal(wireError(m, "R1.p", "R1.p"), "a port does not join itself");
  assert.match(wireError(m, "R1.zz", "G.p") ?? "", /no port R1\.zz/);
  const two = model();
  two.components.push(part("S2", "Modelica.Blocks.Sources.Constant", ROUT, 0, 200));
  assert.equal(wireError(two, "S1.y", "S2.y"), "an output does not join an output");
});

test("a connector of the model itself connects through: an input u feeds an inner input", () => {
  const m = model();
  m.components.push(
    part(
      "u",
      "Modelica.Blocks.Interfaces.RealInput",
      { g: [], ports: [{ id: "u", class: "RealInput", side: "right", at: 50 }] },
      -100,
      100,
    ),
  );
  assert.equal(wireError(m, "u", "V1.u"), null);
});

test("+ Input and + Probe: a RealInput or RealOutput wired to the port; refused on a variable", () => {
  const m = model();
  const input = entryExprs(m, "input", "V1.u");
  assert.match(input[0], /^addComponent\(u, Modelica\.Blocks\.Interfaces\.RealInput, Circuit/);
  assert.equal(input[1], "addConnection(u, V1.u, Circuit)");
  const probe = entryExprs(m, "output", "S1.y");
  assert.match(probe[0], /^addComponent\(y, Modelica\.Blocks\.Interfaces\.RealOutput, Circuit/);
  assert.equal(probe[1], "addConnection(S1.y, y, Circuit)");
  assert.throws(() => entryExprs(m, "output", "R1"), /needs a port/);
  // a pin is not a signal: a RealOutput on R1.p is a type error omc refuses (simulate and export fail)
  assert.throws(() => entryExprs(m, "output", "R1.p"), /not a signal output/);
  assert.throws(() => entryExprs(m, "input", "S1.y"), /not a signal input/);
  // a probe is named for its port; a second one on the same port name gets a number, never a duplicate
  m.components.push(part("y", "Modelica.Blocks.Interfaces.RealOutput", ROUT, 300));
  assert.match(entryExprs(m, "output", "S1.y")[0], /^addComponent\(y1, /);
  m.connections.push({ a: "u", b: "V1.u" });
  assert.deepEqual(removeEntryExprs(m, "u"), ["deleteConnection(u, V1.u, Circuit)", "deleteComponent(u, Circuit)"]);
});

test("deleting a part cuts its wires first, each once", () => {
  const m = model();
  m.connections.push({ a: "G.p", b: "R1.p" });
  assert.deepEqual(removeExprs(m, ["R1"], []), [
    "deleteConnection(R1.n, L1.p, Circuit)",
    "deleteConnection(G.p, R1.p, Circuit)",
    "deleteComponent(R1, Circuit)",
  ]);
  assert.deepEqual(removeExprs(m, [], [{ a: "R1.n", b: "L1.p" }]), ["deleteConnection(R1.n, L1.p, Circuit)"]);
});

test("a wire with a loop's index goes with its part and is refused by itself, and one in two branches goes once (#565)", () => {
  const m = model();
  m.connections.push({ a: "plug.pin[[object Object]]", b: "R1.p" }, { a: "R1.n", b: "L1.p" });
  const cut = ["deleteConnection(R1.n, L1.p, Circuit)", "deleteComponent(R1, Circuit)"];
  assert.deepEqual(removeExprs(m, ["R1"], []), cut);
  assert.deepEqual(removeEntryExprs(m, "R1"), cut);
  assert.throws(
    () => removeExprs(m, [], [m.connections.at(-2)!]),
    /^Error: The wire from plug to R1 has an index that is no number, as in a loop: delete it in the Text view$/,
  );
  // undone and made again
  const R1 = { class: "A.Res", params: {}, placement: { x: 0, y: 0, rotation: 0 as const } };
  const had: Graph = { parts: { R1 }, wires: m.connections.filter((w) => w.a !== "G.p"), params: {} };
  const [now, then] = [had, { parts: {}, wires: [], params: {} }];
  assert.deepEqual(restoreExprs("Circuit", now, then), cut);
  const gone: Edited = { was: "", after: "", had, sent: [], took: [], anew: false };
  assert.deepEqual(restoreExprs("Circuit", then, now, [gone]), [
    { of: gone, changes: [gone], parts: ["R1"], wires: had.wires.filter((w) => w.a === "R1.n").map((w) => [w.a, w.b]) },
  ]);
});

test("splice: delete the wire, add the part, two wires through it, in that order", () => {
  const m = model();
  const through = throughPorts(Resistor.ports!, connectors, "NegativePin");
  assert.deepEqual(through, { into: "p", out: "n" });
  const plan = splicePlan(
    "Circuit",
    m.connections[0],
    "Modelica.Electrical.Analog.Basic.Resistor",
    "R2",
    through as { into: string; out: string },
    [300, 0],
  );
  assert.equal(plan.line, "Insert R2: R1.n -> p, n -> L1.p");
  assert.equal(plan.exprs.length, 4);
  assert.match(plan.exprs[0], /^deleteConnection\(R1\.n, L1\.p, Circuit\)$/);
  assert.match(
    plan.exprs[1],
    /^addComponent\(R2, Modelica\.Electrical\.Analog\.Basic\.Resistor, Circuit, annotate=Placement/,
  );
  assert.equal(plan.exprs[2], "addConnection(R1.n, R2.p, Circuit)");
  assert.equal(plan.exprs[3], "addConnection(R2.n, L1.p, Circuit)");
  // stored the other way round, a reversed plan reads the same left to right
  const back = splicePlan(
    "Circuit",
    { a: "L1.p", b: "R1.n" },
    "Modelica.Electrical.Analog.Basic.Resistor",
    "R2",
    through as { into: string; out: string },
    [300, 0],
    true,
  );
  assert.equal(back.line, "Insert R2: R1.n -> p, n -> L1.p");
});

// the direction is that of the signal as the model's inside sees it: its own input gives it, its own output takes it
test("a part goes into a signal wire the way the signal runs, whichever way the wire is written", () => {
  const BUS = { g: [], ports: [{ id: "bus", class: "Bus", side: "left" as const, at: 50 }] };
  const own = (name: string, cls: string, px: number) =>
    part(name, `Lab.${cls}`, { g: [], ports: [{ id: name, class: cls, side: "left" as const, at: 50 }] }, px);
  const block = (name: string, px: number) =>
    part(name, "Lab.Block", { g: [], ports: [...RIN.ports, ...ROUT.ports] }, px);
  const m: StudioModel = {
    ...model(),
    connectors: { ...connectors, Bus: { kind: "expandable", handle: "square", size: 8, weight: 1.2 } },
    components: [
      own("in", "RealInput", -100),
      own("out", "RealOutput", 100),
      own("bus", "Bus", 0),
      own("bus2", "Bus", 40),
      own("pin", "PositivePin", 100),
      block("k", -20),
      block("f", 20),
      part("car", "Lab.Car", BUS, 60),
      part("R1", "Lib.Resistor", Resistor, -60),
    ],
  };
  // each wire with the end that the signal comes from first: written either way round, the part is entered there
  const signals: [from: string, to: string][] = [
    ["in", "f.u"], // the model's own input into a part
    ["k.y", "out"], // a part's output to the model's own output
    ["k.y", "f.u"], // a part's output to a part's input
    ["in", "out"], // own input straight to own output
    ["bus.speed", "f.u"], // out of a bus, into a part's input
    ["bus.speed", "out"], // out of a bus, to the model's own output
    ["k.y", "bus.speed"], // a part's output into a bus
    ["in", "bus.speed"], // the model's own input into a bus
    ["car.bus.speed", "f.u"], // out of a part's bus
    ["k.y", "car.bus.speed"], // into a part's bus
  ];
  for (const [from, to] of signals) {
    const written = wireRun(m, { a: from, b: to });
    const turned = wireRun(m, { a: to, b: from });
    assert.ok(written && "reversed" in written && turned && "reversed" in turned, `${from} - ${to}`);
    assert.deepEqual([written.reversed, turned.reversed], [false, true], `${from} - ${to}`);
    assert.match(written.cls, /^Real(Input|Output)$/, `${from} - ${to}: the signal's class, not the bus's`);
  }
  // the reported case, as the line under the search says it
  const run = wireRun(m, { a: "f.u", b: "in" });
  assert.ok(run && "reversed" in run);
  const plan = splicePlan(
    m.name,
    { a: "f.u", b: "in" },
    "Lab.Block",
    "F1",
    { into: "u", out: "y" },
    [0, 0],
    run.reversed,
  );
  assert.equal(plan.line, "Insert F1: in -> u, y -> f.u");
  // a physical wire has no direction: left to right, also with the model's own connector at one end, or through a bus
  assert.deepEqual(wireRun(m, { a: "pin", b: "R1.p" }), { cls: "PositivePin", reversed: true });
  assert.deepEqual(wireRun(m, { a: "R1.n", b: "pin" }), { cls: "NegativePin", reversed: false });
  assert.deepEqual(wireRun(m, { a: "bus.wire", b: "R1.p" }), { cls: "PositivePin", reversed: true });
  // a bus to a bus carries no signal of its own to run through a part
  assert.deepEqual(wireRun(m, { a: "bus", b: "bus2" }), {
    why: "it joins one bus to another, with no signal for a part to take",
  });
  assert.equal(wireRun(m, { a: "gone.y", b: "f.u" }), null);
});

test("splice into a signal wire needs an input and an output on the part, and says so", () => {
  const through = throughPorts(Resistor.ports!, connectors, "RealOutput");
  assert.match((through as { why: string }).why, /input and an output/);
  const gain = [
    { id: "u", class: "RealInput", side: "left" as const, at: 50 },
    { id: "y", class: "RealOutput", side: "right" as const, at: 50 },
  ];
  assert.deepEqual(throughPorts(gain, connectors, "RealOutput"), { into: "u", out: "y" });
  assert.match(
    (throughPorts(Ground.ports!, connectors, "PositivePin") as { why: string }).why,
    /fewer than two Pin ports/,
  );
});

test("names: R1, R2 for resistors, L for inductors, the first free number", () => {
  assert.equal(freshName("Modelica.Electrical.Analog.Basic.Resistor", ["R1", "G1"]), "R2");
  assert.equal(freshName("Modelica.Electrical.Analog.Basic.Inductor", []), "L1");
  assert.equal(freshName("Modelica.Mechanics.Rotational.Components.Inertia", ["I1", "I2"]), "I3");
  // the name others look for it by, while it is free (#643)
  assert.equal(freshName("Modelica.Mechanics.MultiBody.World", ["W1"], "world"), "world");
  assert.equal(freshName("Modelica.Mechanics.MultiBody.World", ["world"], "world"), "W1");
  assert.equal(freshName("Lab.Sky", [], ""), "S1");
  assert.equal(freshName("Lab.Sky", [], "the sky"), "S1");
});

test("undo replays the difference: wires out, parts, wires in; a splice undoes as one step", () => {
  const part = (cls: string, x0: number) => ({
    class: cls,
    params: {},
    placement: { x: x0, y: 0, rotation: 0 as const },
  });
  const before: Graph = {
    parts: { R1: part("A.Res", 0), L1: part("A.Ind", 200) },
    wires: [{ a: "R1.n", b: "L1.p" }],
    params: {},
  };
  const after: Graph = {
    parts: { ...before.parts, R2: part("A.Res", 100) },
    wires: [
      { a: "R1.n", b: "R2.p" },
      { a: "R2.n", b: "L1.p" },
    ],
    params: {},
  };
  assert.deepEqual(restoreExprs("M", after, before), [
    "deleteConnection(R1.n, R2.p, M)",
    "deleteConnection(R2.n, L1.p, M)",
    "deleteComponent(R2, M)",
    "addConnection(R1.n, L1.p, M)",
  ]);
  assert.deepEqual(restoreExprs("M", before, after), [
    "deleteConnection(R1.n, L1.p, M)",
    "addComponent(R2, A.Res, M, annotate=Placement(visible=true, transformation=transformation(origin={50, 0}, extent={{-10, -10}, {10, 10}})))",
    "addConnection(R1.n, R2.p, M)",
    "addConnection(R2.n, L1.p, M)",
  ]);
  // a moved part and an edited param
  const edited: Graph = {
    parts: {
      ...before.parts,
      R1: { ...before.parts.R1, placement: { x: 40, y: 0, rotation: 0 as const }, params: { R: "5" } },
    },
    wires: before.wires,
    params: {},
  };
  const move = (to: Placement) => ({ part: "R1", class: "A.Res", to, as: undefined });
  assert.deepEqual(restoreExprs("M", before, edited), [
    move(edited.parts.R1!.placement),
    "setComponentModifierValue(M, R1.R, $Code(=5))",
  ]);
  assert.deepEqual(restoreExprs("M", edited, before), [
    move(before.parts.R1!.placement),
    "setComponentModifierValue(M, R1.R, $Code(()))",
  ]);
  assert.deepEqual(restoreExprs("M", before, before), []);
});

test("a wire that was only drawn another way is drawn back through its old points, not deleted and added", () => {
  const graph = (line?: [number, number][]): Graph => ({
    parts: {},
    wires: [{ a: "R1.n", b: "R2.p", ...(line ? { line } : {}) }],
    params: {},
  });
  const [was, is] = [
    graph([
      [0, 0],
      [40, 0],
      [40, -40],
    ]),
    graph([
      [0, 0],
      [60, 0],
      [60, -40],
    ]),
  ];
  assert.deepEqual(restoreExprs("M", is, was), [
    'updateConnection(M, "R1.n", "R2.p", annotate=Line(points={{0, 0}, {20, 0}, {20, 20}}))',
  ]);
  // the undo of it puts the class's text back as it was, the Line's own spacing and all
  assert.ok(isAnew(restoreExprs("M", is, was)[0]!));
  // one that had no Line to draw it through: taken out and put in again, as before
  assert.deepEqual(restoreExprs("M", is, graph()), ["deleteConnection(R1.n, R2.p, M)", "addConnection(R1.n, R2.p, M)"]);
});

test("a step of the undo keeps what somebody else has changed since (#566)", () => {
  const part = (x: number, params: Record<string, string> = {}, each?: string[]) => ({
    ...{ class: "A.Gain", params, placement: { x, y: 0, rotation: 0 as const } },
    ...(each ? { each } : {}),
  });
  const wire = (a: string, b: string, ...points: [number, number][]) => ({
    a,
    b,
    ...(points.length ? { points } : {}),
  });
  const step: Graph = { parts: { a: part(0, { k: "1" }), b: part(100) }, wires: [wire("a.y", "b.u")], params: {} };
  // this window has since moved `a` and added `c`: what others then found and left
  const from: Graph = { parts: { a: part(50, { k: "1" }), b: part(100), c: part(200) }, wires: step.wires, params: {} };
  const after = (to: Graph) => withTheirs(step, [{ from, to }]);
  const but = (parts: Graph["parts"], wires = from.wires): Graph => ({
    parts: { ...from.parts, ...parts },
    wires,
    params: {},
  });
  assert.deepEqual(after(from), step, "nothing of theirs");

  // a value set, dropped, or made `each`; the place is this window's
  assert.deepEqual(after(but({ a: part(50, { k: "7" }) })).parts.a, part(0, { k: "7" }));
  assert.deepEqual(after(but({ a: part(50) })).parts.a, part(0));
  assert.deepEqual(after(but({ a: part(50, { k: "1" }, ["k"]) })).parts.a, part(0, { k: "1" }, ["k"]));
  // a place; another class
  assert.deepEqual(after(but({ a: part(80, { k: "1" }) })).parts.a, part(80, { k: "1" }));
  const other = { ...part(50), class: "A.Sum" };
  assert.deepEqual(after(but({ a: other })).parts.a, other);

  // a part deleted takes its wires; one added comes with its own
  const { b: _gone, ...left } = from.parts;
  assert.deepEqual(after({ parts: left, wires: [], params: {} }), {
    parts: { a: step.parts.a },
    wires: [],
    params: {},
  });
  const added = after(but({ d: part(300) }, [...from.wires, wire("d.y", "a.u")]));
  assert.deepEqual(added.parts.d, part(300));
  assert.deepEqual(added.wires, [wire("a.y", "b.u"), wire("d.y", "a.u")]);
  // a wire deleted, and one bent
  assert.deepEqual(after(but({}, [])).wires, []);
  const bent = [wire("a.y", "b.u", [0, 0], [0, 40], [100, 40])];
  assert.deepEqual(after(but({}, bent)).wires, bent);

  // the part this window has added stays once somebody else has wired it or set it
  assert.deepEqual(after(but({}, [...from.wires, wire("b.y", "c.u")])).parts.c, part(200));
  assert.deepEqual(after(but({ c: part(200, { k: "5" }) })).parts.c, part(200, { k: "5" }));
  assert.equal(after(but({ a: part(50) })).parts.c, undefined);

  // two of theirs, with a change of this window's between: the last word on each
  const [one, two] = [but({ a: part(50, { k: "7" }) }), but({ a: part(50, { k: "8" }) })];
  assert.deepEqual(
    withTheirs(step, [
      { from, to: one },
      { from: one, to: two },
    ]).parts.a,
    part(0, { k: "8" }),
  );
});

test("undo and redo put the diagram's own graphics back by their words, and leave those of others", () => {
  const graph = (...drawn: string[]): Graph => ({ parts: {}, wires: [], params: {}, drawn });
  const change = (at: number, was: string | null, now: string | null) => ({ graphic: { at, was, now } });
  const back = (now: string[], then: string[]) => restoreExprs("M", graph(...now), graph(...then));
  assert.deepEqual(back(["a", "b"], ["a", "b"]), []);
  // moved or reworded: in its place
  assert.deepEqual(back(["a", "b", "c"], ["a", "x", "c"]), [change(1, "b", "x")]);
  // drawn, and two deleted: the last one goes first, and the first one comes first
  assert.deepEqual(back(["a", "b", "c", "d"], ["a", "c"]), [change(3, "d", null), change(1, "b", null)]);
  assert.deepEqual(back(["a", "c"], ["a", "b", "c", "d"]), [change(1, null, "b"), change(3, null, "d")]);
  assert.deepEqual(back(["a", "a"], ["a"]), [change(1, "a", null)]);

  // a step with what others did since this window's change of "b" to "B"
  const after = (step: string[], from: string[], to: string[]) =>
    withTheirs(graph(...step), [{ from: graph(...from), to: graph(...to) }]).drawn;
  assert.deepEqual(after(["a", "b"], ["a", "B"], ["a", "B"]), ["a", "b"]);
  assert.deepEqual(after(["a", "b"], ["a", "B"], ["A", "B"]), ["A", "b"]);
  assert.deepEqual(after(["a", "b"], ["a", "B"], ["a", "theirs"]), ["a", "theirs"]);
  assert.deepEqual(after(["a", "b"], ["a", "B"], ["new", "a", "B"]), ["new", "a", "b"]);
  assert.deepEqual(after(["a", "b"], ["a", "B"], ["B"]), ["b"]);
  // this window has drawn "c" since: gone with its step, but once they have changed it
  assert.deepEqual(after(["a"], ["a", "c"], ["a", "c", "d"]), ["a", "d"]);
  assert.deepEqual(after(["a"], ["a", "c"], ["a", "C"]), ["a", "C"]);
  assert.equal(withTheirs(own({}), [{ from: own({}), to: own({}) }]).drawn, undefined);

  // the class's text comes back as it was, but for one that is only taken away again
  const did = (was: string, after: string, had: Graph): Edited => ({
    was,
    after,
    had,
    sent: [],
    took: [],
    anew: false,
  });
  const whole = (of: Edited, now: string) => [{ of: { ...of, after: now }, changes: [of], parts: [], wires: [] }];
  const drew = did("before", "after", graph("a"));
  assert.deepEqual(goBack("M", graph("a", "b"), graph("a"), "after", [drew]), [change(1, "b", null)]);
  const reworded = did("before", "after", graph("a", "b"));
  assert.deepEqual(goBack("M", graph("a", "x"), graph("a", "b"), "after", [reworded]), whole(reworded, "after"));
  const gone = did("before", "after", graph("a", "b"));
  assert.deepEqual(goBack("M", graph("b"), graph("a", "b"), "after", [gone]), whole(gone, "after"));
});

const own = (params: Graph["params"]): Graph => ({ parts: {}, wires: [], params });
const real = (value: string, more: Partial<ParamSnap> = {}): ParamSnap => ({
  ...{ class: "Real", value, private: false },
  ...more,
});

test("undo sets, adds and removes the model's own parameters (#583)", () => {
  const back = (now: Graph["params"], then: Graph["params"]) => restoreExprs("M", own(now), own(then));
  assert.deepEqual(back({ k: real("6.5") }, { k: real("1.50") }), ["setElementModifierValue(M, k, $Code(=1.50))"]);
  assert.deepEqual(back({ k: real("1"), v: real("0") }, { k: real("1") }), ["deleteComponent(v, M)"]);
  assert.deepEqual(back({}, { k: real("2", { private: true }) }), [
    x.addPlain("M", "Real", "k"),
    x.setVariable("M", "k", true),
    x.setParameter("M", "k", "2"),
  ]);
  // omc takes the unit with a value, and the `final` with `protected`: such a one goes, and comes back from the edit
  const had = own({ k: real("") });
  const of: Edited = { was: "1", after: "2", had, sent: [], took: [], anew: true };
  assert.deepEqual(restoreExprs("M", own({ k: real("3") }), had, [of]), [
    "deleteComponent(k, M)",
    { of, changes: [of], parts: ["k"], wires: [] },
  ]);
});

test("undo of a new name gives the old one back wherever the class reads it, whatever changed since (#592)", () => {
  const g = (k: string) => ({ class: "A.Gain", params: { k }, placement: { x: 0, y: 0, rotation: 0 as const } });
  const graph = (name: string, i = "1"): Graph => ({
    ...{ parts: { g: g(`${name}*2`) }, wires: [] },
    params: { [name]: real("1.50"), i: real(i), j: real(`2*${name}`) },
  });
  const sent = [{ expr: x.rename("M", "k", "gain") }];
  const edited: Edited[] = [{ was: "a", after: "b", had: graph("k"), sent, took: [], anew: true }];
  // somebody else has set i: theirs stays, and the equations, which no step holds, follow the name
  assert.deepEqual(goBack("M", graph("gain", "8"), graph("k", "8"), "c", edited), [x.rename("M", "gain", "k")]);
  assert.deepEqual(goBack("M", graph("k", "8"), graph("gain", "8"), "d", edited), [x.rename("M", "k", "gain")]);
  assert.deepEqual(goBack("M", graph("gain", "8"), graph("k"), "c", edited), [
    x.rename("M", "gain", "k"),
    x.setParameter("M", "i", "1"),
  ]);
});

test("undo puts the class's text back while only this window has changed it (#583)", () => {
  const [one, two, three] = ["1", "2", "3"].map((v) => own({ k: real(v) })) as [Graph, Graph, Graph];
  const edit = (was: string, after: string, had: Graph, anew = true): Edited => ({
    ...{ was, after, had, anew },
    sent: [{ expr: after }],
    took: [],
  });
  const [first, second] = [edit("a", "b", one), edit("b", "c", two)];
  const whole = (of: Edited, ...changes: Edited[]) => [{ of, changes, parts: [], wires: [] }];
  assert.deepEqual(goBack("M", three, two, "c", [second, first]), whole({ ...second, after: "c" }, second));
  assert.deepEqual(
    goBack("M", three, one, "c", [second, first]),
    whole({ ...first, after: "c" }, second, first),
    "two steps at once",
  );
  // somebody else's text lies between: the value alone
  const alone = ["setElementModifierValue(M, k, $Code(=2))"];
  assert.deepEqual(goBack("M", three, two, "d", [second, first]), alone);
  assert.deepEqual(goBack("M", three, one, "c", [second, { ...first, after: "x" }]), [
    "setElementModifierValue(M, k, $Code(=1))",
  ]);
  assert.deepEqual(goBack("M", two, two, "b", [first]), []);
  // this window kept the simulation setup in the model since then: no step has it, and it stays
  const setup = edit("c", "e", three);
  assert.deepEqual(goBack("M", three, two, "e", [setup, second, first]), alone);

  // the first wire: omc's call leaves an empty `equation` (#415)
  const wired = { ...one, wires: [{ a: "a.y", b: "b.u" }] };
  assert.deepEqual(goBack("M", wired, one, "b", [first]), whole(first, first));
  // a Delete writes nothing anew: its undo keeps the file's own text
  const cut = edit("b", "c", wired, false);
  assert.deepEqual(goBack("M", one, wired, "c", [cut]), restoreExprs("M", one, wired, [cut]));
});

test("a step of the undo keeps what somebody else has done to a parameter (#583)", () => {
  const step = own({ k: real("1"), j: real("2") });
  // this window has since set k, and added v
  const from = own({ k: real("5"), j: real("2"), v: real("0") });
  const after = (to: Graph) => withTheirs(step, [{ from, to }]).params;
  const but = (params: Graph["params"]) => own({ ...from.params, ...params });
  assert.deepEqual(after(from), step.params, "nothing of theirs");
  assert.deepEqual(after(but({ k: real("9") })), { ...step.params, k: real("9") });
  assert.deepEqual(after(but({ k: real("5", { private: true }) })).k, real("1", { private: true }));
  assert.deepEqual(after(but({ w: real("7") })), { ...step.params, w: real("7") });
  const { j: _gone, ...left } = from.params;
  assert.deepEqual(after(own(left)), { k: real("1") });
  // theirs reads the one this window added: it stays, with what it reads itself
  assert.deepEqual(after(but({ j: real("v*2"), v: real("w"), w: real("3") })), {
    ...{ k: real("1"), j: real("v*2") },
    ...{ v: real("w"), w: real("3") },
  });
  const g = { class: "A.Gain", params: { k: "v" }, placement: { x: 0, y: 0, rotation: 0 as const } };
  assert.deepEqual(after({ ...from, parts: { g } }), { ...step.params, v: real("0") });
});

test("undo puts a moved part's Placement back as its class had it (#415)", () => {
  const placement = {
    transformation: {
      extent: [
        [-20.5, 0],
        [20, 40],
      ],
      rotation: 90,
    },
    iconTransformation: {
      origin: [0, 100],
      extent: [
        [-10, -10],
        [10, 10],
      ],
    },
  };
  const at = { x: 0, y: -40, rotation: 90 as const };
  asWritten.set(at, x.placementText(placement)!);
  const then: Graph = { parts: { u: { class: "A.In", params: {}, placement: at } }, wires: [], params: {} };
  const now: Graph = {
    parts: { u: { class: "A.In", params: {}, placement: { ...at, x: 40 } } },
    wires: [],
    params: {},
  };
  const place = "transformation(extent={{-20.5, 0}, {20, 40}}, rotation=90)";
  assert.deepEqual(restoreExprs("M", now, then), [
    { part: "u", class: "A.In", to: at, as: x.placementText(placement) },
  ]);
  // a move back gives the place alone: the server keeps the rest as it is
  assert.equal(placedBack("", undefined, at, x.placementText(placement)), `Placement(${place})`);
  assert.deepEqual(restoreExprs("M", { parts: {}, wires: [], params: {} }, then), [
    `addComponent(u, A.In, M, annotate=Placement(transformation=${place}, iconTransformation=iconTransformation(origin={0, 100}, extent={{-10, -10}, {10, 10}})))`,
  ]);
  // it had no Placement: none is left
  asWritten.set(at, "");
  assert.equal(placedBack("", undefined, at, ""), "Placement()");
  // a placement written here says 90.0, and one that is no plain value isn't written back
  assert.match(x.placementText({ visible: true, transformation: { rotation: 90 } })!, /visible=true.*rotation=90\.0/);
  assert.equal(x.placementText({ visible: { $kind: "call" }, transformation: {} }), undefined);
});

test("undo puts back the Placement of its own step, though the part stood there twice", () => {
  const graph = (placement: Placement): Graph => ({
    parts: { u: { class: "A.In", params: {}, placement } },
    wires: [],
    params: {},
  });
  const [first, turned, again] = [0, 90, 0].map((rotation) => ({ x: 0, y: 0, rotation }) as Placement);
  asWritten.set(first!, "Placement(transformation(extent={{-60,-20},{-20,20}}))");
  asWritten.set(again!, "Placement(transformation(extent={{-20,-20},{20,20}}, origin={-40, 0}, rotation=0.0))");
  assert.deepEqual(restoreExprs("M", graph(turned!), graph(first!)), [
    { part: "u", class: "A.In", to: first, as: "Placement(transformation(extent={{-60,-20},{-20,20}}))" },
  ]);
  // read again where it stayed: the step's own Placement, with the text it has now
  const read = { x: 0, y: 0, rotation: 0 } as Placement;
  asWritten.set(read, "Placement(transformation(extent={{-60,-20},{-20,20}}), iconTransformation(origin={0,100}))");
  const now = { components: [{ name: "u", placement: read }] };
  keepPlaces({ components: [{ name: "u", placement: first! }] }, now);
  assert.equal(now.components[0]!.placement, first);
  assert.match(asWritten.get(first!)!, /iconTransformation/);
  // and read again after an undo, that of the step gone back to
  const back = { components: [{ name: "u", placement: { ...read } }] };
  keepPlaces({ components: [{ name: "u", placement: turned! }] }, back, graph(again!));
  assert.equal(back.components[0]!.placement, again);
});

test("undo of a move keeps a size that was changed after it (#540)", () => {
  const place = (extent: string) => `Placement(transformation(extent=${extent}))`;
  const [first, dragged, typed] = ["{{-60,-20},{-20,20}}", "{{-20, -20}, {20, 20}}", "{{-40,-40},{40,40}}"].map(place);
  const from = placementOf(place("{{-20,-20},{20,20}}"))!;
  const to = { ...from, x: -80 };
  assert.equal(placedBack(dragged!, from, to, first), first);
  assert.equal(placedBack(typed!, from, to, first), place("{{-80, -40}, {0, 40}}"));
  // moved too, by another window; and how it was written there isn't known
  assert.equal(placedBack(place("{{100,0},{140,40}}"), from, to, first), place("{{-60, -20}, {-20, 20}}"));
  assert.equal(placedBack(dragged!, from, to, undefined), place("{{-60, -20}, {-20, 20}}"));
  // it stood there with no Placement, and has one of another size since it was dragged
  assert.equal(placedBack(dragged!, from, to, ""), "Placement()");
  assert.equal(placedBack(typed!, from, to, ""), place("{{-80, -40}, {0, 40}}"));
  assert.throws(() => placedBack(place("{{-a,-a},{a,a}}"), from, to, first), /Text view/);
  // off the grid: getModelInstance says 46.6666, and the text all of it
  const off = placementOf(place("{{46.6666,-46},{93.3333,0.6667}}"))!;
  assert.equal(placedBack(place("{{46.66665, -46}, {93.33335, 0.6667}}"), off, to, first), first);
});

test("undo of a Delete names the records of a Placement, as omc's addComponent wants them", () => {
  const at = { x: -80, y: 0, rotation: 0 as const };
  const then: Graph = { parts: { u: { class: "A.In", params: {}, placement: at } }, wires: [], params: {} };
  const [place, icon] = ["transformation(extent={{-60,-20},{-20,20}})", "iconTransformation(origin={0,100})"];
  const named = `visible=true, transformation=${place}, iconTransformation=${icon}`;
  for (const written of [`Placement(visible=true, ${place}, ${icon})`, `Placement(${named})`]) {
    asWritten.set(at, written);
    assert.deepEqual(restoreExprs("M", { parts: {}, wires: [], params: {} }, then), [
      `addComponent(u, A.In, M, annotate=Placement(${named}))`,
    ]);
  }
});

test("undo of a Delete puts back what it took as it was, and sets what the step says otherwise (#538)", () => {
  const at = (px: number) => ({ x: px, y: 0, rotation: 0 as const });
  const gain = (px: number, k = "1") => ({ class: "B.Gain", params: { k }, placement: at(px) });
  const then: Graph = {
    parts: { a: gain(0), b: gain(100), c: gain(200) },
    wires: [
      { a: "a.y", b: "b.u" },
      { a: "b.y", b: "c.u" },
    ],
    params: {},
  };
  const change: Change = { sent: [], took: [] };
  // a went first and b after it, moved and with another value by then
  const first: Edited = { was: "1", after: "2", had: then, ...change, anew: false };
  const had = { parts: { b: { ...gain(140, "5") }, c: gain(200) }, wires: [{ a: "b.y", b: "c.u" }], params: {} };
  const last: Edited = { was: "2", after: "3", had, ...change, anew: false };
  assert.deepEqual(restoreExprs("M", { parts: { c: gain(200) }, wires: [], params: {} }, then, [last, first]), [
    { of: last, changes: [last], parts: ["b"], wires: [["b.y", "c.u"]] },
    { of: first, changes: [first], parts: ["a"], wires: [["a.y", "b.u"]] },
    { part: "b", class: "B.Gain", to: at(100), as: undefined },
    "setComponentModifierValue(M, b.k, $Code(=1))",
  ]);
  // a wire with other bends than it had, and a part no Delete here took, are made anew
  const bent: Graph = {
    parts: { c: then.parts.c!, d: gain(300) },
    wires: [{ a: "c.y", b: "d.u", points: [[0, 0]] }],
    params: {},
  };
  const straight = { ...first, had: { parts: { c: then.parts.c! }, wires: [{ a: "c.y", b: "d.u" }], params: {} } };
  assert.deepEqual(
    restoreExprs("M", { parts: { c: then.parts.c! }, wires: [], params: {} }, bent, [straight]).map(
      (e) => String(e).split("(")[0],
    ),
    ["addComponent", "setComponentModifierValue", "addConnection"],
  );
});

test("undo and redo write an array variable's fixed back as `each fixed` (gap 02)", () => {
  const at = { x: 0, y: 0, rotation: 0 as const };
  const fixed: Graph = {
    parts: { b: { class: "A.Body", params: { "r_0.fixed": "true" }, placement: at, each: ["r_0.fixed"] } },
    wires: [],
    params: {},
  };
  const none: Graph = { parts: { b: { ...fixed.parts.b, params: {}, each: [] } }, wires: [], params: {} };
  assert.deepEqual(restoreExprs("M", none, fixed), ["setElementModifierValue(M, b.r_0, $Code((each fixed = true)))"]);
  assert.deepEqual(restoreExprs("M", fixed, none), ["setComponentModifierValue(M, b.r_0.fixed, $Code(()))"]);
});

test("an array's parameters: each, or per element; undo writes `each` back as it was (gap 05)", () => {
  const m = {
    name: "Mixer",
    components: [
      { name: "R", class: "A.Res", dims: ["3"], params: {}, placement: { x: 0, y: 0, rotation: 0 }, ports: [] },
    ],
    connections: [],
    params: [],
    entries: [],
    connectors: {},
  } as unknown as StudioModel;
  assert.deepEqual(setParamExprs(m, "R.R", "5"), ["setElementModifierValue(Mixer, R, $Code((each R = 5)))"]);
  assert.deepEqual(setParamExprs(m, "R.R", "{10, 10, 22}"), [
    "setElementModifierValue(Mixer, R, $Code((R = {10, 10, 22})))",
  ]);
  const at = { x: 0, y: 0, rotation: 0 as const };
  const each: Graph = {
    parts: { R: { class: "A.Res", params: { R: "10" }, placement: at, each: ["R"] } },
    wires: [],
    params: {},
  };
  const per: Graph = {
    parts: { R: { class: "A.Res", params: { R: "{10, 10, 22}" }, placement: at } },
    wires: [],
    params: {},
  };
  assert.deepEqual(restoreExprs("Mixer", per, each), ["setElementModifierValue(Mixer, R, $Code((each R = 10)))"]);
  assert.deepEqual(restoreExprs("Mixer", each, per), ["setElementModifierValue(Mixer, R, $Code((R = {10, 10, 22})))"]);
  // an array variable's fixed (gap 02): each, at its parent
  const fixed: Graph = {
    parts: { b: { class: "A.Body", params: { "r_0.fixed": "true" }, placement: at, each: ["r_0.fixed"] } },
    wires: [],
    params: {},
  };
  assert.deepEqual(
    restoreExprs("M", { parts: { b: { ...fixed.parts.b, params: {}, each: [] } }, wires: [], params: {} }, fixed),
    ["setElementModifierValue(M, b.r_0, $Code((each fixed = true)))"],
  );
});

test("a placement's flipped extent: right to left is a mirror, top to bottom a mirror turned half round, both a half turn", () => {
  const at = (extent: string, rotation = 0) =>
    placementOf(`(Placement(transformation(extent=${extent},rotation=${rotation})))`);
  assert.deepEqual(at("{{10,-10},{-10,10}}"), { x: 0, y: 0, rotation: 0, mirror: true });
  assert.deepEqual(at("{{-10,10},{10,-10}}"), { x: 0, y: 0, rotation: 180, mirror: true });
  assert.deepEqual(at("{{10,10},{-10,-10}}"), { x: 0, y: 0, rotation: 180 });
  // flipped first, then turned (Modelica's order): a top-to-bottom flip turned 90 is a mirror turned 270
  assert.deepEqual(at("{{-10,10},{10,-10}}", 90), { x: 0, y: 0, rotation: 270, mirror: true });
  assert.deepEqual(at("{{10,-10},{-10,10}}", 90), { x: 0, y: 0, rotation: 90, mirror: true });
});

test("omc's answers read as data, and a placement as the plate's centre", () => {
  assert.deepEqual(parseValue('{{A.B, R1, "c, d", "public", false}, {}}'), [
    ["A.B", "R1", "c, d", "public", "false"],
    [],
  ]);
  assert.deepEqual(parseValue("{Placement(true,40.0,-20.0,-10.0,-10.0,10.0,10.0,90.0,-,-)}"), [
    "Placement(true,40.0,-20.0,-10.0,-10.0,10.0,10.0,90.0,-,-)",
  ]);
  const at = (says: string) => placementOf(`(Dialog(group="x"),Placement(visible=true,transformation(${says})))`);
  const plain = "extent={{-10,-10},{10,10}}";
  assert.deepEqual(at(`origin={40,-20},${plain},rotation=90`), { x: 80, y: 40, rotation: 90 });
  assert.deepEqual(at("extent={{10,-10},{-10,10}}"), { x: 0, y: 0, rotation: 0, mirror: true });
  assert.deepEqual(at("extent={{-60,30},{-40,50}}"), at(`origin={-50,40},${plain}`));
  for (const none of ["", '(Dialog(group="x"))', "(Placement(iconTransformation(extent={{-1,-1},{1,1}})))"])
    assert.equal(placementOf(none), null);
  assert.equal(at("extent={{-w,-w},{w,w}}"), null); // more than numbers: it stands where one with no Placement does
  const points = "{{0, 0}, {20, 0}, {20, 20}, {41, 20}}";
  const wire = (origin: string) => lineOf(`{Line(true, ${origin}, 0, ${points}, {0, 0, 0}, LinePattern.Solid)}`);
  const corners = [
    [40, 0],
    [40, -40],
  ];
  // the corners on the canvas's grid, and the whole line as it is written
  assert.deepEqual(wire("{0.0, 0.0}"), {
    points: corners,
    line: [
      [0, 0],
      [40, 0],
      [40, -40],
      [82, -40],
    ],
  });
  // an origin moves what its points say: there is no line to draw it again by
  assert.deepEqual(wire("{10, 0}"), { points: corners });
  assert.deepEqual(lineOf("false"), {});
});

/** The answers omc would give for a two-part model: R1 placed, a resistor wired to a ground. */
function fake(): OmcCalls {
  const answers: [RegExp, string][] = [
    [
      /^getComponents\(/,
      '{{Modelica.Electrical.Analog.Basic.Resistor, R1, "", "public", false}, {Modelica.Electrical.Analog.Basic.Ground, G, "", "public", false}, {Real, k, "", "public", false}, {Real, h, "", "protected", false}}',
    ],
    [/^getConnectionCount\(/, "1"],
    [/^getNthConnection\(M, 1\)/, '{"R1.p", "G.p", ""}'],
    [/^getNthConnectionAnnotation\(/, "false"],
    [/^getComponentModifierNames\(M, "R1"\)/, '{"R"}'],
    [/^getComponentModifierNames\(/, "{}"],
    [/^getComponentModifierValue\(M, R1\.R\)/, '"10"'],
    [/^getClassRestriction\(/, '"model"'],
    [/^getParameterNames\(/, '{"k", "h"}'],
    [/^getParameterValue\(M, "h"\)/, '"3"'],
    [/^getParameterValue\(M, "k"\)/, '"2.5"'],
    [/^getSimulationOptions\(M\)/, "{0.0, 3.0, 1e-06, 500, 0.006}"],
  ];
  return {
    async call(expr: string) {
      const hit = answers.find(([re]) => re.test(expr));
      if (!hit) throw new Error(`unexpected omc call: ${expr}`);
      return hit[1];
    },
    async op<T>(name: string, args: Record<string, unknown> = {}) {
      if (name === "components") {
        const place = '(Dialog(group="x"),Placement(transformation(origin={40,-20},extent={{-10,-10},{10,10}})))';
        return ["R1", "G", "k", "h"].map((n) => ({ name: n, condition: "", annotation: n === "R1" ? place : "" })) as T;
      }
      assert.equal(name, "icon");
      const cls = String(args.class);
      return {
        icon: cls.endsWith("Resistor") ? Resistor : cls.endsWith("Ground") ? Ground : { g: [] },
        connectors,
      } as T;
    },
  } as OmcCalls;
}

test("reading a model: parts with place, modifiers and ports, wires, top-level parameters", async () => {
  const m = await readModel(fake(), "M", "/tmp/M.mo", new Map());
  assert.equal(m.name, "M");
  assert.equal(m.file, "/tmp/M.mo");
  assert.deepEqual(
    m.components.map((c) => c.name),
    ["R1", "G"],
  ); // `Real k` is a parameter, not a part
  assert.deepEqual(m.components[0].placement, { x: 80, y: 40, rotation: 0 });
  assert.deepEqual(m.components[0].params, { R: "10" });
  assert.deepEqual(
    m.components[0].ports.map((p) => p.id),
    ["p", "n"],
  );
  assert.equal(m.components[1].placement.x % 20, 0); // placed on the grid when the file has no Placement
  assert.deepEqual(m.connections, [{ a: "R1.p", b: "G.p" }]);
  assert.deepEqual(m.params, [
    { id: "k", type: "number", default: 2.5, modelica: "Real" },
    { id: "h", type: "number", default: 3, modelica: "Real", private: true },
  ]);
  assert.ok(m.connectors.PositivePin);
  assert.equal(m.undrawn, undefined); // everything the canvas drew is declared as written
  assert.equal(m.stopTime, 3); // experiment(StopTime = 3), what Simulate starts from (#32)
});

test("an outer part is read once, though omc's instance has an inner one it made for it", async () => {
  const omc = fake();
  const outer = { $kind: "component", name: "R1", type: "Modelica.Electrical.Analog.Basic.Resistor" };
  const inst = { name: "M", elements: [outer, { ...outer, prefixes: { inner: true }, generated: true }] };
  const call = async (expr: string) =>
    expr.startsWith("getModelInstance") ? JSON.stringify(JSON.stringify(inst)) : omc.call(expr);
  const m = await readModel({ ...omc, call }, "M", "/tmp/M.mo", new Map());
  assert.deepEqual(
    m.components.map((c) => c.name),
    ["R1"],
  );
});

test("a bus has the signals its class declares, and those the part it is on wires inside", async () => {
  const omc = fake();
  // as omc 1.27.1 says it: each part with its class whole, and that one's own wires in it, from the model down
  const part = (name: string, type: object | string) => ({ $kind: "component", name, type });
  const cref = (path: string) => ({ parts: path.split(".").map((name) => ({ name })) });
  const wire = (a: string, b: string) => ({ lhs: cref(a), rhs: cref(b) });
  const signal = (direction: string) => ({
    ...{ name: `Lab.${direction}`, restriction: "connector", prefixes: { direction } },
    elements: [{ $kind: "extends", baseClass: "Real" }],
  });
  const block = (name: string, elements: object[], ...connections: object[]) => ({
    ...{ name: `Lab.${name}`, restriction: "block", elements },
    ...(connections.length ? { connections } : {}),
  });
  const bus = (...elements: object[]) => ({ name: "Lab.Bus", restriction: "expandable connector", elements });
  const base = { $kind: "extends", baseClass: bus(part("torque", "Real")) };
  const probe = block("Probe", [part("bus", bus(base)), part("y", signal("output"))], wire("s.p.bus.speed", "s.p.y"));
  const sensor = block(
    "Sensor",
    [
      ...[part("bus", bus(base)), part("far", bus()), part("p", probe), part("u", signal("input"))],
      ...[
        part("hot", block("Src", [part("y", signal("output"))])),
        part("g", block("Snk", [part("u", signal("input"))])),
      ],
    ],
    ...[wire("s.bus.heat", "s.g.u"), wire("s.hot.y", "s.bus.heat"), wire("s.bus.sub.x", "s.g.u")],
    ...[wire("s.p.bus", "s.bus"), wire("s.far", "s.bus"), wire("s.bus", "s.far"), wire("s.u", "s.far.level")],
  );
  const elements = [part("bus", bus(base, part("sub", bus()))), part("s", sensor), part("k", "Lab.Src")];
  const inst = { name: "Rig", elements, connections: [wire("s.bus", "bus"), wire("bus.own", "k.y")] };
  const call = async (expr: string) =>
    expr.startsWith("getModelInstance") ? JSON.stringify(JSON.stringify(inst)) : omc.call(expr);
  const port = (id: string, cls: string) => ({ id, class: cls, side: "right", at: 50 });
  const op = async (name: string, args: { class?: string }) => {
    if (name !== "icon") return omc.op(name, args);
    const look = { size: 8, weight: 1.2 };
    const connectors = {
      Bus: { kind: "expandable", handle: "square", ...look },
      Out: { kind: "output", handle: "circle", ...look },
      In: { kind: "input", handle: "triangle", ...look },
    };
    const ports = args.class === "Lab.Sensor" ? [port("bus", "Bus")] : [port("y", "Out"), port("u", "In")];
    return { icon: { w: 1, h: 1, g: [], ports }, connectors };
  };
  const m = await readModel({ ...omc, call, op } as OmcCalls, "Rig", "/tmp/Rig.mo", new Map());
  assert.deepEqual(m.buses, {
    bus: { torque: {}, sub: { bus: true } },
    "s.bus": {
      ...{ torque: {}, heat: { end: "s.hot.y", gives: true }, sub: { end: "s.g.u", bus: true } },
      ...{ speed: { end: "s.p.y" }, level: { end: "s.u", gives: true } },
    },
  });
  assert.deepEqual([...signalsIn(m, "bus").keys()], ["own", "sub", "torque", "heat", "speed", "level"]);
  const is = (signal: string, name: string) => nameIn(m, signal, "bus", name);
  assert.deepEqual(is("k.y", "heat"), { why: "heat comes from s.hot.y already" });
  assert.deepEqual(is("k.u", "heat"), { joins: ["s.hot.y"] });
  assert.deepEqual(is("k.y", "torque"), { joins: [] }, "declared, and nothing is wired to it");
  assert.match(is("k.u", "sub").why!, /is a bus/);
});

test("inherited variables and constants are listed with their values, as the extends says them", async () => {
  const omc = fake();
  const v = (name: string, variability: string, value?: string) => ({
    $kind: "component",
    name,
    type: "Real",
    prefixes: { variability },
    ...(value ? { modifiers: value } : {}),
  });
  const base = { name: "P.Base", elements: [v("k", "parameter", "1"), v("c2", "constant", "4"), v("x", "")] };
  const inst = {
    name: "M",
    elements: [v("c", "constant", "3"), { $kind: "extends", modifiers: { k: "2" }, baseClass: base }],
  };
  const call = async (expr: string) =>
    expr.startsWith("getModelInstance") ? JSON.stringify(JSON.stringify(inst)) : omc.call(expr);
  const m = await readModel({ ...omc, call }, "M", "/tmp/M.mo", new Map());
  assert.deepEqual(
    m.vars?.map(({ name, value, inherited }) => [name, value, inherited]),
    [
      ["c", "3", undefined],
      ["k", "2", "Base"],
      ["c2", "4", "Base"],
      ["x", undefined, "Base"],
    ],
  );
});

test("parts from the classes a model extends aren't drawn, and are counted", async () => {
  const omc = fake();
  const R = "Modelica.Electrical.Analog.Basic.Resistor";
  const part = (name: string, more = {}) => ({ $kind: "component", name, type: R, ...more });
  const value = part("gain", { type: "Real", prefixes: { variability: "parameter" } });
  const extended = (...elements: object[]) => ({ $kind: "extends", baseClass: { name: "Base", elements } });
  // its own R1; from the base, R2 and a parameter; from the base's base, a protected R3
  const inst = {
    name: "M",
    elements: [part("R1"), extended(part("R2"), value, extended(part("R3", { prefixes: { public: false } })))],
  };
  const call = async (expr: string) =>
    expr.startsWith("getModelInstance") ? JSON.stringify(JSON.stringify(inst)) : omc.call(expr);
  const m = await readModel({ ...omc, call }, "M", "/tmp/M.mo", new Map());
  assert.deepEqual(
    m.components.map((c) => c.name),
    ["R1"],
  );
  assert.deepEqual(m.undrawn, { hidden: 0, inherited: 2 });
});

test("reading a model says how many of its components are read, as it goes (#97)", async () => {
  const said: [number, number][] = [];
  await readModel(fake(), "M", "/tmp/M.mo", new Map(), (done, of) => said.push([done, of]));
  assert.deepEqual(said, [
    [0, 4],
    [1, 4],
    [2, 4],
    [3, 4],
  ]);
});

test("drawn as declared: an array keeps its size, a conditional its condition, each its place; a protected part is counted hidden", async () => {
  const answers: [RegExp, string][] = [
    [
      /^getComponents\(/,
      '{{A.Resistor, R1, "", "public", false, false, false, false, "unspecified", "none", "unspecified", {3}}, ' +
        '{A.Ground, G, "", "public", false, false, false, false, "unspecified", "none", "unspecified", {}}, ' +
        '{A.Ground, Gp, "", "protected", false, false, false, false, "unspecified", "none", "unspecified", {}}, ' +
        '{Real, k, "", "public", false, false, false, false, "parameter", "none", "unspecified", {}}, ' +
        '{A.Ground, G, "", "public", false, false, false, false, "unspecified", "none", "unspecified", {}}}',
    ],
    [/^getConnectionCount\(/, "0"],
    [/^getComponentModifierNames\(/, "{}"],
    [/^getClassRestriction\(/, '"model"'],
    [/^getParameterNames\(/, "{}"],
  ];
  const omc = {
    async call(expr: string) {
      const hit = answers.find(([re]) => re.test(expr));
      if (!hit) throw new Error(`unexpected omc call: ${expr}`);
      return hit[1];
    },
    async op<T>(name: string, args: Record<string, unknown> = {}) {
      if (name === "components")
        return [
          { name: "k", condition: "", annotation: "" },
          { name: "G", condition: "", annotation: "(Placement(transformation(extent={{10,-10},{30,10}})))" },
          { name: "R1", condition: "useR", annotation: "(Placement(transformation(extent={{-30,-10},{-10,10}})))" },
          { name: "G", condition: "", annotation: "(Placement(transformation(extent={{50,-10},{70,10}})))" },
        ] as T;
      assert.equal(name, "icon");
      return { icon: String(args.class).endsWith("Ground") ? Ground : Resistor, connectors } as T;
    },
  } as OmcCalls;
  const m = await readModel(omc, "X", undefined, new Map());
  assert.deepEqual(
    m.components.map((c) => c.name),
    ["R1", "G", "G"],
  );
  assert.deepEqual([m.components[0].dims, m.components[0].condition], [["3"], { text: "useR", on: true }]);
  assert.deepEqual([m.components[1].dims, m.components[1].condition], [undefined, undefined]);
  // each by its name, in whatever order they come; one declared twice has both its places (#575)
  assert.deepEqual(
    m.components.map((c) => c.placement.x),
    [-40, 40, 120],
  );
  assert.deepEqual(m.undrawn, { hidden: 1 });
});

test("a connector standing in a model has one port, its own: a bus (an expandable connector) too", async () => {
  const omc = {
    call: async (expr: string) => (expr.includes("Bus") ? '"expandable connector"' : '"model"'),
    op: async () => ({ icon: { g: [] }, connectors: {} }),
  } as unknown as OmcCalls;
  const bus = await classLook(omc, new Map(), "Lab.Bus", "bus");
  assert.deepEqual(bus.icon?.ports, [{ id: "bus", class: "Lab.Bus", side: "right", at: 50 }]);
  assert.equal(bus.connectors["Lab.Bus"]?.kind, "expandable");
  assert.equal((await classLook(omc, new Map(), "Lab.Tank", "tank")).icon?.ports, undefined);
});

test("the top bar's chip says the omc version and state", () => {
  assert.equal(chip({ state: "ready", version: "OpenModelica 1.27.0~dev-5-g5f1d2c5" }), "omc 1.27.0 · ready");
  assert.equal(chip({ state: "checking", version: "" }), "omc · checking");
  assert.equal(chip({ state: "failed", version: "OpenModelica 1.27.0" }), "omc 1.27.0 · failed");
  assert.equal(chip({ state: "ready", version: "OpenModelica 1.27.1", mode: "podman" }), "omc 1.27.1 · ready · podman");
});

test("a part dropped on another goes to the next free spot, on the grid", () => {
  const m = model(); // R1 at 200,0
  assert.deepEqual(freeSpot(m, { x: 1000, y: 1000 }), { x: 1000, y: 1000, rotation: 0 });
  assert.deepEqual(freeSpot(m, { x: 203, y: 4 }), { x: 620, y: 0, rotation: 0 }); // R1 and L1 are in the way, so along
  assert.equal(freeSpot(m).x % 20, 0);
  // dropped close to R1 it stays there, and on R1 it goes along as well
  assert.deepEqual(freeSpot(m, { x: 200, y: 60 }, true), { x: 200, y: 60, rotation: 0 });
  assert.deepEqual(freeSpot(m, { x: 203, y: 4 }, true), { x: 620, y: 0, rotation: 0 });
});

test("a move changes the origin or the extent's position, a turn and a flip the way it faces, and never the size (#533)", async () => {
  const { movedPlace } = await import("../src/store/read.ts");
  const at = (px: number, py: number, rotation: 0 | 90 | 180 | 270 = 0, mirror = false) => ({
    ...{ x: px, y: py, rotation },
    ...(mirror ? { mirror } : {}),
  });
  const moved = (was: string, to: ReturnType<typeof at>) =>
    movedPlace(`Placement(visible = false, transformation(${was}), iconTransformation(origin = {0, 100}))`, to);
  const says = (now: string) => `Placement(transformation(${now}))`;
  // no origin, as MSL writes it: the extent moves, by the axis that was dragged alone (its centre is -38, 0)
  const wide = "extent = {{-60, -20}, {-16, 20}}";
  assert.equal(moved(wide, at(-40, 0)), says("extent={{-42, -20}, {2, 20}}"));
  assert.equal(moved(wide, at(-80, -20)), says("extent={{-60, -10}, {-16, 30}}"));
  // a turn, a flip: it stays where it is, off the grid or not
  assert.equal(moved(wide, at(-80, 0, 90)), says("extent={{-22, -20}, {22, 20}}, origin={-38, 0}, rotation=90.0"));
  assert.equal(moved(wide, at(-80, 0, 0, true)), says("extent={{-16, -20}, {-60, 20}}"));
  // with an origin only that moves, and a number that stays is as it was written
  const own = "origin = {-40, 1.50}, extent = {{-14, -10.0}, {14, 10}}, rotation = 90";
  assert.equal(moved(own, at(40, 0, 90)), says("origin={20, 1.5}, extent={{-14, -10.0}, {14, 10}}, rotation=90"));
  assert.equal(
    moved(own, at(-80, 0, 180)),
    says("origin={-40, 1.50}, extent={{-14, -10.0}, {14, 10}}, rotation=180.0"),
  );
  assert.equal(
    moved("extent = {{10, 10}, {-10, -10}}, rotation = -90", at(0, 0, 180)),
    says("extent={{10, 10}, {-10, -10}}, rotation=0.0"),
  );
  // a comment says no number
  assert.equal(
    moved("extent = {{-10, /* why (here */ -10}, {10, 10}}, // the middle, x = 1\n  origin = {0, 0}", at(40, 0)),
    says("extent={{-10,  -10}, {10, 10}}, origin={20, 0}"),
  );
  // no place yet
  assert.equal(movedPlace("", at(20, 0)), says("origin={10, 0}, extent={{-10, -10}, {10, 10}}"));
  assert.throws(() => moved("extent = {{-a, -a}, {a, a}}", at(0, 0)), /Text view/);
  assert.equal(
    x.recordIn('Dialog(group = "Placement("), Placement(iconTransformation(origin = {0, 1}))', "transformation"),
    "",
  );
});

test("a save of the icon writes the connectors moved there, their place on the icon alone (#535)", async () => {
  const m = model();
  const RealInput = "Modelica.Blocks.Interfaces.RealInput";
  m.components.push(part("v", RealInput, RIN, -100, 100), part("top", RealInput, RIN, -100, 200));
  m.entries.push({ name: "v", kind: "input", target: "V1.u" });
  const port = (id: string, side: "left" | "top" | "bottom", at: number) => ({ id, class: "RealInput", side, at });
  m.icon = { w: 1, h: 1, g: [], ports: [port("v", "left", 50), port("top", "top", 50)] };
  const placement: Record<string, string> = {
    v: "Placement(transformation(extent = {{-140, -20}, {-100, 20}}))",
    top: "Placement(transformation(extent = {{-20, 60}, {20, 100}}), iconTransformation(origin = {0, 110.0}, extent = {{-15, -15}, {15, 15}}, rotation = 270))",
  };
  const saved = (icon: Partial<typeof m.icon>) =>
    iconPortExprs(m, { ...m.icon!, ...icon }, async (name) => placement[name] ?? "");
  const call = (name: string, place: string) =>
    `updateComponent(${name}, ${RealInput}, Circuit, annotate=Placement(iconTransformation(${place})))`;

  // the drawing alone: no connector is written
  assert.deepEqual(await saved({ g: [{ t: "rect", x: 0, y: 0, w: 50, h: 50 }] }), []);
  // the one that moved: as large as it was, and as far out of the block; along its side, turned as it was
  assert.deepEqual(await saved({ ports: [port("v", "left", 50), port("top", "top", 25)] }), [
    call("top", "origin={-50, 110}, extent={{-15, -15}, {15, 15}}, rotation=270"),
  ]);
  assert.deepEqual(await saved({ ports: [port("v", "bottom", 75), port("top", "top", 50), port("gone", "top", 5)] }), [
    // on the icon it stood as on the diagram; on another side it still points into the block
    call("v", "extent={{-20, -20}, {20, 20}}, origin={50, -120}, rotation=90.0"),
  ]);
  assert.deepEqual(await saved({ ports: [port("v", "left", 50), port("top", "left", 50)] }), [
    call("top", "origin={-110, 0}, extent={{-15, -15}, {15, 15}}, rotation=0.0"),
  ]);
  // with no Placement: one of the usual size, on the edge
  delete placement.v;
  assert.deepEqual(await saved({ ports: [port("v", "left", 25), port("top", "top", 50)] }), [
    call("v", "origin={-100, 50}, extent={{-10, -10}, {10, 10}}"),
  ]);
  assert.deepEqual(await saved({ ports: [port("v", "top", 25), port("top", "top", 50)] }), [
    call("v", "origin={-50, 100}, extent={{-10, -10}, {10, 10}}, rotation=270.0"),
  ]);
  // a wider block: they all move; the top's middle stays
  assert.deepEqual(await saved({ w: 2 }), [call("v", "origin={-200, 0}, extent={{-10, -10}, {10, 10}}")]);
  // an icon written in coordinates of its own keeps them (#433)
  m.iconExtent = [-150, -120, 150, 120];
  assert.deepEqual(await saved({}), []);
  assert.deepEqual(await saved({ ports: [port("v", "left", 25), port("top", "top", 50)] }), [
    call("v", "origin={-150, 60}, extent={{-10, -10}, {10, 10}}"),
  ]);
});

test("class defaults: a parameter's value, else its start: a number or a String, others dropped", async () => {
  const { classDefaults } = await import("../src/store/read.ts");
  const answers: Record<string, string> = {
    "getParameterNames(X.Cap)": '{"C", "T", "sel", "pin"}',
    'getParameterValue(X.Cap, "pin")': '"\\"D2\\""',
    'getParameterValue(X.Cap, "C")': '""',
    "getComponentModifierValue(X.Cap, C.start)": '"1"',
    'getParameterValue(X.Cap, "T")': '"300.15"',
    'getParameterValue(X.Cap, "sel")': '"StateSelect.default"',
  };
  const omc = { call: async (e: string) => answers[e] ?? '""', op: async () => ({}) } as never;
  assert.deepEqual(await classDefaults(omc, "X.Cap"), { C: "1", T: "300.15", pin: '"D2"' });
});

// omc's own answers (1.27.1, MSL 4.1.0) for three models, recorded both ways: getModelInstance's (documentation and
// graphics trimmed: nothing reads them) and every call the old reader made (#97).
import oddRead from "./fixtures/read/Odd.json";
import chuaRead from "./fixtures/read/Chua.json";
import brokenRead from "./fixtures/read/Broken.json";

// Odd: 9, one of them `components` for G's condition's text (gap 05: drawn with it)
for (const [fx, most] of [
  [oddRead, 9],
  [chuaRead, 2],
  [brokenRead, 5],
] as const) {
  test(`one getModelInstance reads ${fx.model} as the calls did, in ${most} calls at most (#97)`, async () => {
    const answers = fx.answers as Record<string, unknown>;
    let calls = 0;
    const answer = (key: string) => {
      calls++;
      if (!(key in answers)) throw new Error(`not recorded: ${key}`);
      const a = answers[key] as { error?: string };
      if (a && typeof a === "object" && "error" in a) throw new Error(a.error);
      return a;
    };
    const omc = {
      call: async (expr: string) => answer(`omc ${expr}`),
      op: async (op: string, args = {}) => answer(`${op} ${JSON.stringify(args)}`),
    } as unknown as OmcCalls;
    const file = (fx.read as { file: string }).file;
    forgetClasses();
    const byCalls = await readByCalls(omc, fx.model, file, new Map());
    forgetClasses();
    calls = 0;
    const said: [number, number][] = [];
    const read = await readModel(omc, fx.model, file, new Map(), (done, of) => said.push([done, of]));
    // the calls can't see a modifier's `each` (gap 05) or what a formula comes to, nor count the parts that are
    // inherited; the instance can
    const { undrawn, components: parts, ...rest } = read;
    assert.deepEqual(
      {
        ...rest,
        ...(undrawn?.hidden ? { undrawn: { hidden: undrawn.hidden } } : {}),
        components: parts.map(({ each: _, worth: __, ...c }) => c),
      },
      byCalls,
    );
    // the open's progress streams from the one read too: each component, in order
    assert.deepEqual(
      said,
      said.map((_, i) => [i, said.length]),
    );
    assert.ok(said.length >= read.components.length && (read.components.length === 0 || said.length > 0));
    assert.deepEqual(read, fx.read);
    assert.ok(calls <= most, `${calls} calls`);
    // an omc that can't instantiate it: read call by call, the same
    forgetClasses();
    const refusing = {
      ...omc,
      call: (expr: string) => (expr.startsWith("getModelInstance(") ? Promise.reject(new Error("no")) : omc.call(expr)),
    } as OmcCalls;
    assert.deepEqual(await readModel(refusing, fx.model, file, new Map()), byCalls);
  });
}

test("a parameter with another name is known by its place among the others", () => {
  const has = (...ids: string[]) => ({ ...model(), params: ids.map((id) => ({ id, default: 1 })) }) as StudioModel;
  assert.deepEqual([...newNames(has("k", "j"), has("gain", "j"))], [["k", "gain"]]);
  for (const now of [has("j", "k"), has("k", "j", "i"), has("j"), has("k", "j")])
    assert.equal(newNames(has("k", "j"), now).size, 0);
});

test("an early save never drops a wait on a later queued file-changing job (#597)", async () => {
  const q = createFileQueue();
  let finishChange = () => {};
  let savedEarly = () => {};
  let finishLater = () => {};
  let resolveEarly: (written: boolean) => void = () => {};
  const changeDone = new Promise<void>((done) => (finishChange = done));
  const earlyRead = new Promise<void>((done) => (savedEarly = done));
  const earlyWritten = new Promise<boolean>((done) => (resolveEarly = done));
  const laterDone = new Promise<void>((done) => (finishLater = done));

  void q.change(() => changeDone, earlyRead);
  let laterRan = false;
  void q.enqueue(async () => {
    laterRan = true;
    await laterDone;
  });
  void q.fallback(async () => {}, earlyWritten);

  let waited = false;
  const reading = q.waitChanges().then(() => (waited = true));
  savedEarly();
  resolveEarly(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(waited, false, "waitChanges must still wait for the later queued job");
  assert.equal(laterRan, false, "the later job still waits behind the running change");

  finishChange();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(laterRan, true);
  assert.equal(waited, false, "waitChanges must wait until the later job finishes");

  finishLater();
  await reading;
  assert.equal(waited, true);

  // when an early save falls back (false), waitChanges waits for the fallback save too
  let finishSlow = () => {};
  let finishFallback = () => {};
  let resolveFallback: (written: boolean) => void = () => {};
  const slowDone = new Promise<void>((done) => (finishSlow = done));
  const fallbackDone = new Promise<void>((done) => (finishFallback = done));
  void q.change(() => slowDone, new Promise<void>(() => {}));
  const fb = new Promise<boolean>((done) => (resolveFallback = done));
  let fbDone = false;
  void q.fallback(async () => {
    await fallbackDone;
    fbDone = true;
  }, fb);
  let waitedFb = false;
  const readingFb = q.waitChanges().then(() => (waitedFb = true));
  resolveFallback(false);
  finishSlow();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(waitedFb, false);
  assert.equal(fbDone, false);
  finishFallback();
  await readingFb;
  assert.equal(waitedFb, true);
  assert.equal(fbDone, true);
});
