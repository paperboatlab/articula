import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dialogRows,
  elementNames,
  elementTree,
  enabled,
  layout,
  modifierExample,
  modifierParts,
  parseModifiers,
  scalarNames,
  shownUnit,
  type Inst,
  unitsOf,
  arrayValued,
} from "@paperboatlab/ui/modelica";
import { classRows } from "../src/component/dialog.ts";
import { modifierExprs, setParamExprs } from "../src/store/plans.ts";

// The shapes omc 1.27.1's getModelInstance gives for MSL 4.1.0's Revolute, cut to what the dialog reads
const SI = (name: string, unit: string) => ({
  name,
  restriction: "type",
  elements: [{ $kind: "extends", modifiers: { unit: { final: true, $value: `"${unit}"` } }, baseClass: "Real" }],
});
const animated = {
  tab: "Animation",
  group: "if animation = true",
  enable: { $kind: "cref", parts: [{ name: "animation" }] },
};
const REVOLUTE = {
  name: "Modelica.Mechanics.MultiBody.Joints.Revolute",
  elements: [
    {
      $kind: "component",
      name: "frame_a",
      type: { name: "Modelica.Mechanics.MultiBody.Interfaces.Frame_a", restriction: "connector" },
    },
    {
      $kind: "component",
      name: "useAxisFlange",
      type: "Boolean",
      modifiers: "false",
      prefixes: { variability: "parameter" },
      comment: "= true, if axis flange is enabled",
    },
    {
      $kind: "component",
      name: "animation",
      type: "Boolean",
      modifiers: "true",
      prefixes: { variability: "parameter" },
    },
    {
      $kind: "component",
      name: "n",
      type: {
        name: "Modelica.Mechanics.MultiBody.Types.Axis",
        restriction: "type",
        elements: [{ $kind: "extends", modifiers: { unit: '"1"' }, baseClass: "Real" }],
      },
      modifiers: "{0, 0, 1}",
      prefixes: { variability: "parameter" },
    },
    {
      $kind: "component",
      name: "cylinderLength",
      type: SI("Modelica.Units.SI.Distance", "m"),
      modifiers: "world.defaultJointLength",
      value: { binding: {}, value: 0.1 },
      prefixes: { variability: "parameter" },
      annotation: { Dialog: animated },
    },
    {
      $kind: "component",
      name: "cylinderColor",
      type: { name: "Modelica.Mechanics.MultiBody.Types.Color", restriction: "type" },
      modifiers: "Modelica.Mechanics.MultiBody.Types.Defaults.JointColor",
      value: { binding: {}, value: [255, 0, 0] },
      prefixes: { direction: "input" },
      annotation: { Dialog: { ...animated, colorSelector: true } },
    },
    {
      $kind: "component",
      name: "stateSelect",
      type: {
        name: "StateSelect",
        restriction: "type",
        elements: [
          { $kind: "extends", baseClass: "enumeration" },
          { $kind: "component", name: "never" },
          { $kind: "component", name: "prefer" },
        ],
      },
      modifiers: "StateSelect.prefer",
      prefixes: { variability: "parameter" },
      annotation: { Dialog: { tab: "Advanced" } },
    },
    { $kind: "component", name: "phi", type: SI("Modelica.Units.SI.Angle", "rad"), modifiers: { start: "0" } },
    { $kind: "component", name: "e", type: "Real", prefixes: { public: false, variability: "parameter" } },
    { $kind: "component", name: "I", type: "Real", prefixes: { final: true, variability: "parameter" } },
    { $kind: "component", name: "world", type: "Modelica.Mechanics.MultiBody.World", prefixes: { outer: true } },
  ],
} as Inst;

test("a parameter's unit is what its class declares, inherited too: the dialog's and the popover's (#677)", () => {
  const base = {
    name: "Base",
    elements: [{ $kind: "component", name: "c", type: SI("RotationalSpringConstant", "N.m/rad") }],
  };
  const units = unitsOf({
    name: "Spring",
    elements: [
      { $kind: "extends", baseClass: base },
      { $kind: "component", name: "area", type: "Real", modifiers: { unit: '"m2"' } },
      { $kind: "component", name: "k", type: "Real", modifiers: { unit: '"1"' } },
      { $kind: "component", name: "x", type: "Real" },
    ],
  });
  assert.deepEqual(units, { c: "N.m/rad", area: "m2", k: "1", x: "" });
  assert.equal(shownUnit(units.k), "", "Modelica's 1 is no unit");
});

test("the component dialog: a class's rows as its Dialog annotations lay them out (gap 01)", () => {
  const rows = dialogRows(REVOLUTE);
  // no connector, no plain variable, nothing protected, final or outer
  assert.deepEqual(
    rows.map((r) => r.name),
    ["useAxisFlange", "animation", "n", "cylinderLength", "cylinderColor", "stateSelect"],
  );
  const at = (n: string) => rows.find((r) => r.name === n)!;
  assert.deepEqual(
    [at("useAxisFlange").kind, at("n").kind, at("cylinderColor").kind, at("stateSelect").kind],
    ["bool", "expr", "color", "enum"],
  );
  assert.deepEqual(at("stateSelect").options, ["StateSelect.never", "StateSelect.prefer"]);
  assert.deepEqual(
    [
      at("cylinderLength").tab,
      at("cylinderLength").group,
      at("cylinderLength").unit,
      at("cylinderLength").dflt,
      at("cylinderLength").value,
    ],
    ["Animation", "if animation = true", "m", "world.defaultJointLength", "0.1"],
  );
  assert.equal(at("cylinderColor").value, "{255, 0, 0}");
  assert.deepEqual([at("n").tab, at("n").group, at("n").unit], ["General", "Parameters", "1"]);
  assert.deepEqual(
    layout(rows).map((t) => t.tab),
    ["General", "Animation", "Advanced"],
  );

  // untick animation: the Animation group greys (enable = animation)
  const value = (part: Record<string, string>) => (n: string) => part[n] ?? "";
  assert.equal(enabled(at("cylinderLength"), rows, value({})), true, "the class's animation = true");
  assert.equal(enabled(at("cylinderLength"), rows, value({ animation: "false" })), false);
  assert.equal(
    enabled(
      { ...at("n"), enable: { text: "not animation", expr: { $kind: "unary_op", op: "not", exp: animated.enable } } },
      rows,
      value({ animation: "false" }),
    ),
    true,
  );
});

test("the component dialog: OK writes each changed modifier, × goes back to the class's, the live line merges", () => {
  const now = { n: "{-1, 0, 0}", useAxisFlange: "true", "phi.fixed": "true", "phi.start": "alpha0" };
  const edits = { animation: "false", n: "", useAxisFlange: "true", "phi.start": "0.1" };
  assert.deepEqual(modifierExprs("Pendulum", "pivot", now, edits), [
    "setComponentModifierValue(Pendulum, pivot.animation, $Code(=false))",
    "setComponentModifierValue(Pendulum, pivot.n, $Code(()))",
    "setComponentModifierValue(Pendulum, pivot.phi.start, $Code(=0.1))",
  ]);
  assert.deepEqual(modifierParts(now, edits), [
    // n is gone: the class's again
    { text: "useAxisFlange = true", changed: false },
    { text: "phi(fixed = true, start = 0.1)", changed: true },
    { text: "animation = false", changed: true },
  ]);
});

test("the component dialog reads an MSL class once a session, a class of the workspace each time it opens", async () => {
  let reads = 0;
  const omc = {
    call: async () => (reads++, JSON.stringify(JSON.stringify({ name: "X", elements: [] }))),
    op: async () => ({}),
  } as never;
  await classRows(omc, "Modelica.Blocks.Math.Gain");
  await classRows(omc, "Modelica.Blocks.Math.Gain");
  assert.equal(reads, 1);
  await classRows(omc, "Arm");
  await classRows(omc, "Arm"); // the user gave Arm a parameter in between: it shows
  assert.equal(reads, 3);
});

// Body's and Inertia's start variables, as omc 1.27.1 gives them: Dialog(showStartAttribute = true), Body's an array
const BODY = {
  name: "Modelica.Mechanics.MultiBody.Parts.Body",
  elements: [
    {
      $kind: "component",
      name: "m",
      type: SI("Modelica.Units.SI.Mass", "kg"),
      modifiers: { min: "0", start: "1" },
      prefixes: { variability: "parameter" },
    },
    {
      $kind: "component",
      name: "r_0",
      type: SI("Modelica.Units.SI.Position", "m"),
      dims: { absyn: ["3"], typed: ["3"] },
      modifiers: { start: "{0, 0, 0}" },
      annotation: { Dialog: { tab: "Initialization", showStartAttribute: true } },
    },
    {
      $kind: "component",
      name: "angles_fixed",
      type: "Boolean",
      modifiers: "false",
      prefixes: { variability: "parameter" },
      annotation: { Dialog: { tab: "Initialization" } },
    },
    {
      $kind: "component",
      name: "w_a",
      type: SI("Modelica.Units.SI.AngularVelocity", "rad/s"),
      modifiers: { start: "Frames.resolve2(R_start, w_0_start)" },
    },
  ],
} as Inst;
const INERTIA = {
  name: "Modelica.Mechanics.Rotational.Components.Inertia",
  elements: [
    {
      $kind: "component",
      name: "J",
      type: SI("Modelica.Units.SI.Inertia", "kg.m2"),
      modifiers: { min: "0", start: "1" },
      prefixes: { variability: "parameter" },
    },
    {
      $kind: "component",
      name: "phi",
      type: SI("Modelica.Units.SI.Angle", "rad"),
      modifiers: { stateSelect: "stateSelect" },
      annotation: { Dialog: { group: "Initialization", showStartAttribute: true } },
    },
  ],
} as Inst;

test("the component dialog: start and fixed rows by OMEdit's rule, showStartAttribute only (gap 02)", () => {
  const body = dialogRows(BODY);
  // w_a has a start but no showStartAttribute: no row, as in OMEdit; Revolute's phi, w, a likewise (REVOLUTE above)
  assert.deepEqual(
    body.map((r) => [r.name, r.kind]),
    [
      ["m", "expr"],
      ["r_0", "start"],
      ["angles_fixed", "bool"],
    ],
  );
  const r0 = body.find((r) => r.name === "r_0")!;
  assert.deepEqual(
    [r0.tab, r0.group, r0.unit, r0.dflt, r0.vec],
    ["Initialization", "Parameters", "m", "{0, 0, 0}", true],
  );
  assert.deepEqual(
    layout(body).map((t) => [t.tab, t.groups[0].rows.map((r) => r.name)]),
    [
      ["General", ["m"]],
      ["Initialization", ["r_0", "angles_fixed"]],
    ],
  );
  assert.equal(
    dialogRows(REVOLUTE).some((r) => r.kind === "start"),
    false,
    "Revolute: no Initialization",
  );
  const hub = dialogRows(INERTIA);
  assert.deepEqual(
    hub.map((r) => [r.name, r.kind, r.tab, r.group, r.dflt]),
    [
      ["J", "expr", "General", "Parameters", ""],
      ["phi", "start", "General", "Initialization", ""],
    ],
  );
  assert.equal(hub[1].vec, undefined);

  // an array's fixed is `each fixed`, merged into its modifier; a scalar's a plain modifier
  const edits = { "r_0.start": "{0, 0.1, 0}", "r_0.fixed": "true" };
  assert.deepEqual(modifierExprs("Pendulum", "pendulum", { m: "mp" }, edits, ["r_0"]), [
    "setElementModifierValue(Pendulum, pendulum.r_0, $Code((start = {0, 0.1, 0})))",
    "setElementModifierValue(Pendulum, pendulum.r_0, $Code((each fixed = true)))",
  ]);
  assert.deepEqual(modifierExprs("Pendulum", "hub", {}, { "phi.fixed": "true" }), [
    "setComponentModifierValue(Pendulum, hub.phi.fixed, $Code(=true))",
  ]);
  assert.deepEqual(
    modifierParts({ m: "mp" }, edits, ["r_0"]).map((p) => p.text),
    ["m = mp", "r_0(start = {0, 0.1, 0}, each fixed = true)"],
  );
});

test("the component dialog on an array part (R[3]) writes each, as the popover does; {…} is per element (#149)", () => {
  const now = { R: "{10, 2*R0, 22}", "T.start": "300" };
  assert.deepEqual(modifierExprs("Mixer", "R", now, { R: "5", "T.start": "310" }, [], [], true), [
    "setElementModifierValue(Mixer, R, $Code((each R = 5)))",
    "setElementModifierValue(Mixer, R.T, $Code((each start = 310)))",
  ]);
  assert.deepEqual(modifierExprs("Mixer", "R", now, { R: "{1, 2, 3}" }, [], [], true), [
    "setElementModifierValue(Mixer, R, $Code((R = {1, 2, 3})))",
  ]);
  assert.deepEqual(
    modifierParts(now, { R: "5" }, [], true).map((p) => p.text),
    ["each R = 5", "T(each start = 300)"],
  );
  assert.deepEqual(
    modifierParts(now, {}, [], true).map((p) => p.text),
    ["R = {10, 2*R0, 22}", "T(each start = 300)"],
  );
});

test("a value that is an array itself has no each: the name of one, or what builds one", () => {
  const arrays = new Set(["gains"]);
  for (const v of ["{1, 2, 3}", "[1; 2]", "gains", "2*gains", "-gains", "fill(1, 3)", "zeros(3)"])
    assert.equal(arrayValued(v, arrays), true, v);
  for (const v of ["5", "k", "gains[2]", "sum(gains)", "size(gains, 1)", "a.gains", "Modelica.Constants.pi"])
    assert.equal(arrayValued(v, arrays), false, v);
  const array = [true, arrays] as const;
  assert.deepEqual(modifierExprs("Mixer", "R", {}, { R: "gains" }, [], [], ...array), [
    "setElementModifierValue(Mixer, R, $Code((R = gains)))",
  ]);
  assert.deepEqual(
    modifierParts({}, { R: "gains", "T.start": "300" }, [], ...array).map((p) => p.text),
    ["R = gains", "T(each start = 300)"],
  );
  const mixer = { name: "Mixer", components: [{ name: "R", dims: ["3"] }], vars: [{ name: "gains", array: true }] };
  assert.deepEqual(setParamExprs(mixer as never, "R.R", "gains"), [
    "setElementModifierValue(Mixer, R, $Code((R = gains)))",
  ]);
});

test("a value is checked as it was typed: an open bracket is named without the parameter, and no other one is set", () => {
  const mixer = { name: "Mixer", components: [{ name: "R", dims: ["3"] }, { name: "S" }] } as never;
  const dialog = (array: boolean) => (v: string) => modifierExprs("Mixer", "R", {}, { R: v }, [], [], array);
  for (const v of ["[0, 1; -2, -3", "2*(3", "{1}), (S = {2}", "1), (S = 2"])
    for (const set of [dialog(true), dialog(false), (v: string) => setParamExprs(mixer, "R.R", v)])
      assert.throws(() => set(v), { message: `Nothing changed: a bracket or a quote isn't closed in ${v}` }, v);
});

test("the Modifiers field: a Real's attributes are checked; final, each, redeclare and a dotted path are Modelica (#150)", () => {
  const names = elementNames(REVOLUTE),
    scalars = elementTree(REVOLUTE);
  assert.deepEqual(
    scalarNames(REVOLUTE),
    ["useAxisFlange", "animation", "n", "cylinderLength", "cylinderColor", "stateSelect", "phi"],
    "not frame_a, a connector",
  );
  assert.equal(
    parseModifiers("phi(nominall = 1)", names, "Revolute", scalars).error,
    "Error: nominall is not an attribute of phi: one of quantity, unit, displayUnit, min, max, start, fixed, nominal, unbounded, stateSelect.",
  );
  assert.equal(parseModifiers("phi(each nominal = 1, final min = 0)", names, "Revolute", scalars).error, undefined);
  // the attribute after a dot too: phi.nominall = 1 would be written broken
  assert.equal(
    parseModifiers("phi.nominall = 1", names, "Revolute", scalars).error,
    "Error: nominall is not an attribute of phi: one of quantity, unit, displayUnit, min, max, start, fixed, nominal, unbounded, stateSelect.",
  );
  assert.deepEqual(parseModifiers("phi.nominal = 1", names, "Revolute", scalars).items, [
    { head: "phi.nominal", code: "= 1" },
  ]);
  assert.match(
    parseModifiers("phi.start.x = 1", names, "Revolute", scalars).error!,
    /start\.x is not an attribute of phi/,
  );
  assert.match(
    parseModifiers("phi.nominal(x = 1)", names, "Revolute", scalars).error!,
    /nominal\(…\) is not a modifier of phi/,
  );
  // through a connector, each name is checked against its class: frame_a.foo, frame_a.r_0(nominall = 1) refused
  const frame = {
    name: "Modelica.Mechanics.MultiBody.Interfaces.Frame_a",
    restriction: "connector",
    elements: [
      { $kind: "component", name: "r_0", type: SI("Modelica.Units.SI.Position", "m"), dims: { absyn: ["3"] } },
      { $kind: "component", name: "f", type: SI("Modelica.Units.SI.Force", "N"), prefixes: { variability: "flow" } },
    ],
  };
  const rev = {
    ...REVOLUTE,
    elements: REVOLUTE.elements!.map((e) => (e.name === "frame_a" ? { ...e, type: frame } : e)),
  } as Inst;
  const tree = elementTree(rev),
    on = (t: string) => parseModifiers(t, names, "Revolute", tree);
  assert.equal(on("frame_a.foo = 1").error, "Error: Modified element foo not found in class frame_a.");
  assert.equal(on("frame_a(foo = 1)").error, "Error: Modified element foo not found in class frame_a.");
  assert.equal(
    on("frame_a.r_0(nominall = 1)").error,
    "Error: nominall is not an attribute of frame_a.r_0: one of quantity, unit, displayUnit, min, max, start, fixed, nominal, unbounded, stateSelect.",
  );
  assert.equal(
    on("frame_a.r_0.nominall = 1").error,
    "Error: nominall is not an attribute of frame_a.r_0: one of quantity, unit, displayUnit, min, max, start, fixed, nominal, unbounded, stateSelect.",
  );
  assert.deepEqual(
    on("frame_a.r_0(start = {0, 0, 0}), frame_a.r_0.fixed = true, frame_a.f(nominal = 1)").items.map((i) => i.head),
    ["frame_a.r_0", "frame_a.r_0.fixed", "frame_a.f"],
  );
  const m = parseModifiers(
    "final animation = false, each n = {0, 1, 0}, frame_a.r_0(start = {0, 0, 0}), frame_a.r_0.fixed = true, redeclare package Medium = Modelica.Media.Water.StandardWater",
    names,
    "Revolute",
    scalars,
  );
  assert.equal(m.error, undefined);
  assert.deepEqual(m.items, [
    { head: "", code: "(final animation = false)" },
    { head: "", code: "(each n = {0, 1, 0})" },
    { head: "frame_a.r_0", code: "(start = {0, 0, 0})" },
    { head: "frame_a.r_0.fixed", code: "= true" },
    { head: "", code: "(redeclare package Medium = Modelica.Media.Water.StandardWater)" },
  ]);
  assert.deepEqual(
    modifierParts({}, m.shown).map((p) => p.text),
    [
      "final animation = false",
      "each n = {0, 1, 0}",
      "frame_a(r_0.start = {0, 0, 0}, r_0.fixed = true)",
      "redeclare package Medium = Modelica.Media.Water.StandardWater",
    ],
  );
  // with a call in the value too
  assert.deepEqual(parseModifiers("final phi = 2*sqrt(2), phi(start = sqrt(2))", names, "Revolute", scalars).items, [
    { head: "", code: "(final phi = 2*sqrt(2))" },
    { head: "phi", code: "(start = sqrt(2))" },
  ]);
  assert.deepEqual(modifierExprs("Pendulum", "pivot", {}, {}, [], m.items.slice(0, 1)), [
    "setElementModifierValue(Pendulum, pivot, $Code((final animation = false)))",
  ]);
  assert.equal(
    parseModifiers("foo.x = 1", names, "Revolute", scalars).error,
    "Error: Modified element foo not found in class Revolute.",
  );
});

test("the component dialog evaluates enable = controllerType == …PD or …PID, over enumeration literals and Booleans (#151)", () => {
  const is = (lit: string, index: number) => ({
    $kind: "binary_op",
    lhs: { $kind: "cref", parts: [{ name: "controllerType" }] },
    op: "==",
    rhs: { $kind: "enum", name: `Modelica.Blocks.Types.SimpleController.${lit}`, index },
  });
  const pid = {
    name: "Modelica.Blocks.Continuous.LimPID",
    elements: [
      {
        $kind: "component",
        name: "controllerType",
        type: {
          name: "Modelica.Blocks.Types.SimpleController",
          restriction: "type",
          elements: [
            { $kind: "extends", baseClass: "enumeration" },
            { $kind: "component", name: "PI" },
            { $kind: "component", name: "PD" },
            { $kind: "component", name: "PID" },
          ],
        },
        modifiers: "Modelica.Blocks.Types.SimpleController.PID",
        prefixes: { variability: "parameter" },
      },
      {
        $kind: "component",
        name: "Td",
        type: "Real",
        modifiers: "0.1",
        prefixes: { variability: "parameter" },
        annotation: { Dialog: { enable: { $kind: "binary_op", lhs: is("PD", 3), op: "or", rhs: is("PID", 4) } } },
      },
      {
        $kind: "component",
        name: "withFeedForward",
        type: "Boolean",
        modifiers: "false",
        prefixes: { variability: "parameter" },
      },
      {
        $kind: "component",
        name: "kFF",
        type: "Real",
        modifiers: "1",
        prefixes: { variability: "parameter" },
        annotation: {
          Dialog: {
            enable: {
              $kind: "binary_op",
              lhs: { $kind: "cref", parts: [{ name: "withFeedForward" }] },
              op: "and",
              rhs: { $kind: "unary_op", op: "not", exp: is("PI", 2) },
            },
          },
        },
      },
    ],
  } as Inst;
  const rows = dialogRows(pid),
    td = rows.find((r) => r.name === "Td")!,
    kff = rows.find((r) => r.name === "kFF")!;
  assert.equal(
    td.enable && td.enable.text,
    "controllerType == SimpleController.PD or controllerType == SimpleController.PID",
  );
  const value = (part: Record<string, string>) => (n: string) => part[n] ?? "";
  assert.equal(enabled(td, rows, value({})), true, "the class's PID");
  assert.equal(
    enabled(td, rows, value({ controllerType: "Modelica.Blocks.Types.SimpleController.PI" })),
    false,
    "PI: Td greys",
  );
  assert.equal(enabled(td, rows, value({ controllerType: "SimpleController.PD" })), true, "as the text may write it");
  assert.equal(enabled(kff, rows, value({})), false, "withFeedForward = false");
  assert.equal(enabled(kff, rows, value({ withFeedForward: "true" })), true);
  assert.equal(
    enabled(kff, rows, value({ withFeedForward: "true", controllerType: "Modelica.Blocks.Types.SimpleController.PI" })),
    false,
  );
  // bound to a parameter (controllerType = ctype, withFeedForward = useFF): not evaluated here, so on
  assert.equal(enabled(td, rows, value({ controllerType: "ctype" })), true);
  assert.equal(enabled(kff, rows, value({ withFeedForward: "useFF" })), true);
  assert.equal(
    enabled(kff, rows, value({ withFeedForward: "useFF", controllerType: "SimpleController.PI" })),
    false,
    "and with a false side is false",
  );
  // what it can't evaluate (a call, a number) stays on
  assert.equal(
    enabled(
      {
        ...td,
        enable: {
          text: "n > 1",
          expr: { $kind: "binary_op", lhs: { $kind: "cref", parts: [{ name: "n" }] }, op: ">", rhs: 1 },
        },
      },
      rows,
      value({}),
    ),
    true,
  );
});

test("the component dialog's Modifiers field: merged as written, checked before anything is written (gap 07)", () => {
  const names = elementNames(REVOLUTE);
  assert.deepEqual(
    names,
    ["useAxisFlange", "animation", "n", "cylinderLength", "cylinderColor", "stateSelect", "phi", "frame_a"],
    "public, not final, connectors last",
  );
  const m = parseModifiers("phi(nominal = 0.1), useAxisFlange = false", names, "Revolute");
  assert.equal(m.error, undefined);
  assert.deepEqual(m.items, [
    { head: "phi", code: "(nominal = 0.1)" },
    { head: "useAxisFlange", code: "= false" },
  ]);
  // merged into the phi(…) the text has, not a second phi(…)
  assert.deepEqual(
    modifierParts({ "phi.fixed": "true", "phi.start": "alpha0" }, m.shown).map((p) => p.text),
    ["phi(fixed = true, start = alpha0, nominal = 0.1)", "useAxisFlange = false"],
  );
  // the field's items go first: a line omc can't parse fails before a field's edit is written
  assert.deepEqual(modifierExprs("Pendulum", "pivot", {}, { animation: "false" }, [], m.items), [
    "setElementModifierValue(Pendulum, pivot.phi, $Code((nominal = 0.1)))",
    "setElementModifierValue(Pendulum, pivot.useAxisFlange, $Code(= false))",
    "setComponentModifierValue(Pendulum, pivot.animation, $Code(=false))",
  ]);
  assert.deepEqual(parseModifiers("", names, "Revolute"), { items: [], shown: {} });
  assert.equal(
    parseModifiers("foo(nominal = 1)", names, "Revolute").error,
    "Error: Modified element foo not found in class Revolute.",
  );
  assert.match(parseModifiers("phi(nominal = 0.1", names, "Revolute").error!, /unbalanced brackets/);
  assert.match(
    parseModifiers("phi()", names, "Revolute").error!,
    /phi\(…\) is empty/,
    "an empty phi() would drop phi's modifier",
  );
  assert.match(parseModifiers("phi + 1", names, "Revolute").error!, /not name\(…\) or name = value/);
});

test("the Modifiers field's example names a variable, never a connector (#155)", () => {
  const inertia = {
    ...INERTIA,
    elements: [
      ...INERTIA.elements!,
      {
        $kind: "component",
        name: "flange_a",
        type: { name: "Modelica.Mechanics.Rotational.Interfaces.Flange_a", restriction: "connector" },
      },
    ],
  } as Inst;
  const of = (inst: Inst) =>
    modifierExample({ rows: dialogRows(inst), names: elementNames(inst), tree: elementTree(inst) });
  assert.equal(of(inertia), "phi(nominal = 0.1)", "every variable on a tab: its start row's");
  assert.equal(of(REVOLUTE), "phi(nominal = 0.1)", "on no tab");
});
