import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkModelBalance,
  checkedBalance,
  findDanglingFlowPorts,
  fixDanglingPort,
  balanceOf,
  overdetermined,
  openAfterSave,
  requiredParams,
  countedWords,
  notchErrors,
  parseBalance,
  peekOf,
  runStationExport,
  undrawnNote,
} from "../src/notch/notch.ts";
import type { ExportProgress } from "../src/model/types.ts";
import { createDefaultModel, createFakeStudio, DEFAULT_CONNECTORS } from "./fake.ts";

test("dock: balance parse handles balanced, under-determined, over-determined, and omc error", async () => {
  const api = createFakeStudio();

  // Balanced (default scripted checkModel reply: 14 equation(s) and 14 variable(s))
  const bal = await checkModelBalance(api);
  assert.equal(bal.kind, "balanced");
  assert.equal(bal.equations, 14);
  assert.equal(bal.unknowns, 14);
  assert.match(bal.words, /balanced.*14 \/ 14/);

  // Under-determined
  api.setCheckModelReply("Class RLCircuit has 13 equation(s) and 14 variable(s).");
  const under = await checkModelBalance(api);
  assert.equal(under.kind, "under");
  assert.equal(under.equations, 13);
  assert.equal(under.unknowns, 14);
  assert.equal(under.diff, 1);
  assert.match(under.words, /13 \/ 14.*fewer/);

  // Over-determined
  api.setCheckModelReply("Class RLCircuit has 16 equations and 14 variables.");
  const over = await checkModelBalance(api);
  assert.equal(over.kind, "over");
  assert.equal(over.equations, 16);
  assert.equal(over.unknowns, 14);
  assert.equal(over.diff, 2);
  assert.match(over.words, /16 \/ 14.*more/);

  // omc 1.27 says "completed successfully" of a tank with an equation too many, and its simulation then fails; and of an
  // under-determined class (#144): the counts decide
  const tank = parseBalance(
    "Check of Tank completed successfully.\nClass Tank has 4 equation(s) and 3 variable(s).\n1 of these are trivial equation(s).",
  );
  assert.equal(tank.kind, "over");
  assert.match(tank.words, /4 \/ 3 \(1 more equation than unknowns\)/);
  const short = parseBalance(
    "Check of Lib.C completed successfully.\nClass Lib.C has 1 equation(s) and 2 variable(s).",
  );
  assert.equal(short.kind, "under");
  assert.match(short.words, /under-determined by 1/);

  // Revolute, and a class extending it: its frames (an overdetermined connector, its Orientation declaring
  // equalityConstraint) bring what its 795 equations leave out of 804 unknowns (#144)
  const rev =
    "Check of MyRev completed successfully.\nClass MyRev has 795 equation(s) and 804 variable(s).\n550 of these are trivial equation(s).";
  const frame = {
    $kind: "component",
    name: "frame_a",
    type: {
      name: "Modelica.Mechanics.MultiBody.Interfaces.Frame_a",
      restriction: "connector",
      elements: [
        { $kind: "component", name: "r_0", type: "Real" },
        {
          $kind: "component",
          name: "R",
          type: {
            name: "Modelica.Mechanics.MultiBody.Frames.Orientation",
            restriction: "record",
            elements: [{ $kind: "component", name: "T", type: "Real" }],
          },
        },
      ],
    },
  };
  const volt = {
    name: "Modelica.Units.SI.ElectricPotential",
    restriction: "type",
    elements: [{ $kind: "extends", baseClass: "Real" }],
  };
  const pin = (name: string) => ({
    $kind: "component",
    name,
    type: {
      name: "Modelica.Electrical.Analog.Interfaces.Pin",
      restriction: "connector",
      elements: [
        { $kind: "component", name: "v", type: volt },
        { $kind: "component", name: "i", type: { ...volt, name: "Modelica.Units.SI.Current" } },
      ],
    },
  });
  const real = (name: string, as: string) => ({
    $kind: "component",
    name,
    type: {
      name: `Modelica.Blocks.Interfaces.${as}`,
      restriction: "connector",
      elements: [{ $kind: "extends", baseClass: "Real" }],
    },
  });
  const instances: Record<string, object> = {
    "Modelica.Mechanics.MultiBody.Joints.Revolute": {
      name: "Revolute",
      elements: [frame, { $kind: "component", name: "phi", type: "Real" }],
    },
    MyRev: { name: "MyRev", elements: [{ $kind: "extends", baseClass: { name: "Revolute", elements: [frame] } }] },
    "Lib.C": {
      name: "Lib.C",
      elements: [
        { $kind: "component", name: "y", type: "Real" },
        { $kind: "component", name: "z", type: "Real" },
      ],
    },
    // omc 1.27.1 passes each of these one equation short (3 / 4, 6 / 7, 2 / 3): ordinary connectors excuse nothing
    PinMiss: { name: "PinMiss", elements: [pin("p"), pin("n"), { $kind: "component", name: "R", type: "Real" }] },
    OPMiss: {
      name: "OPMiss",
      elements: [
        {
          $kind: "extends",
          baseClass: {
            name: "Modelica.Electrical.Analog.Interfaces.OnePort",
            elements: [pin("p"), pin("n"), { $kind: "component", name: "v", type: volt }],
          },
        },
        { $kind: "component", name: "x", type: "Real" },
      ],
    },
    BMiss: {
      name: "BMiss",
      elements: [real("u", "RealInput"), real("y", "RealOutput"), { $kind: "component", name: "z", type: "Real" }],
    },
  };
  const asked: string[] = [];
  const stub = (cls: string, reply: string) => ({
    model: { name: cls },
    omc: {
      call: async (e: string) => (
        asked.push(e),
        e.startsWith("checkModel")
          ? reply
          : e.startsWith("getModelInstance")
            ? JSON.stringify(JSON.stringify(instances[cls]))
            : e === "getClassNames(Modelica.Mechanics.MultiBody.Frames.Orientation)"
              ? "{equalityConstraint}"
              : e.startsWith("getClassNames")
                ? "{}"
                : ""
      ),
    },
  });
  assert.equal(await overdetermined(stub("MyRev", rev).omc, "MyRev"), true);
  // a Check's reply too (the run notch's, articula#145)
  assert.equal((await balanceOf(rev, stub("MyRev", rev).omc, "MyRev")).kind, "balanced");
  for (const cls of ["Modelica.Mechanics.MultiBody.Joints.Revolute", "MyRev"]) {
    const b = await checkModelBalance(stub(cls, rev.replaceAll("MyRev", cls)));
    assert.equal(b.kind, "balanced", cls);
    assert.match(b.words, /795 \/ 804.*checkModel passed/);
  }
  for (const [cls, e, u] of [
    ["Lib.C", 1, 2],
    ["PinMiss", 3, 4],
    ["OPMiss", 6, 7],
    ["BMiss", 2, 3],
  ] as const) {
    const b = await checkModelBalance(
      stub(cls, `Check of ${cls} completed successfully.\nClass ${cls} has ${e} equation(s) and ${u} variable(s).`),
    );
    assert.equal(b.kind, "under", cls);
    assert.match(b.words, /under-determined by 1/, cls);
  }
  // a composite step of StateGraph counts equations of the graph around it: a part too, while a tank isn't
  const inner = { $kind: "component", name: "root", type: "Root", prefixes: { inner: true, outer: true } };
  const step = { name: "Step", elements: [{ $kind: "extends", baseClass: { name: "Composite", elements: [inner] } }] };
  const many = "Check of Step completed successfully.\nClass Step has 143 equation(s) and 138 variable(s).";
  const says = (instance: object, kind = "model") => ({
    call: async (e: string) =>
      e.startsWith("getClassRestriction") ? `"${kind}"` : JSON.stringify(JSON.stringify(instance)),
  });
  assert.equal((await balanceOf(many, says(step), "Step")).kind, "balanced");
  assert.equal((await balanceOf(many, says({ name: "Tank", elements: [] }), "Tank")).kind, "over");
  // a connector and a record are no model: nothing in them balances, and nothing is wrong
  const pinCounts = "Check of Pin completed successfully.\nClass Pin has 1 equation(s) and 2 variable(s).";
  for (const kind of ["connector", "expandable connector", "record"]) {
    const b = await balanceOf(pinCounts, says({}, kind), "Pin");
    assert.deepEqual([b.kind, b.words, b.kind === "error" && b.held], ["error", "not checked", true], kind);
  }
  // a balanced model asks nothing more of omc than its check
  asked.length = 0;
  await checkModelBalance(
    stub("Lib.C", "Check of Lib.C completed successfully.\nClass Lib.C has 2 equation(s) and 2 variable(s)."),
  );
  assert.deepEqual(asked, ["getErrorString()", "checkModel(Lib.C)"]);

  // OMC Error rejection
  api.setCheckModelReply(new Error("omc session timed out"));
  const errReject = await checkModelBalance(api);
  assert.equal(errReject.kind, "error");
  assert.match(errReject.words, /omc session timed out/);

  // Malformed / error string
  const errStr = parseBalance("Error: Class MissingModel not found in scope.");
  assert.equal(errStr.kind, "error");
  assert.match(errStr.words, /MissingModel not found/);
});

test("dock: undrawn declarations are worded; arrays and conditionals are drawn as declared and named (gap 05)", () => {
  const part = (name: string, more: object) => ({ ...createDefaultModel().components[0], name, ...more });
  assert.equal(undrawnNote({ components: [] }), null);
  assert.equal(undrawnNote(createDefaultModel()), null);

  const declared = {
    components: [part("R", { dims: ["3"] }), part("ground", { condition: { text: "useGround", on: true } })],
  };
  assert.deepEqual(undrawnNote(declared), {
    label: "all drawn as declared",
    title: "R[3] an array of 3 · ground if useGround",
  });

  const hidden = undrawnNote({ ...declared, undrawn: { hidden: 2 } });
  assert.equal(hidden?.label, "2 not drawn as declared");
  assert.match(hidden?.title ?? "", /^2 protected parts are hidden\..* · R\[3\] an array of 3 · ground if useGround$/);

  assert.deepEqual(undrawnNote({ components: [], undrawn: { hidden: 0, inherited: 1 } }), {
    label: "1 not drawn as declared",
    title: "1 inherited part is not drawn: open the class this one extends.",
  });
  assert.equal(undrawnNote({ components: [], undrawn: { hidden: 1, inherited: 2 } })?.label, "3 not drawn as declared");
});

test("dock: dangling flow connector detection and fix choice per domain", async () => {
  // 1. Default model: R1.p and R1.n->L1.p are wired; L1.n is the only unconnected flow port (electrical)
  const api = createFakeStudio();
  const initialDangling = findDanglingFlowPorts(api.model);
  assert.equal(initialDangling.length, 1);
  assert.equal(initialDangling[0].portPath, "L1.n");
  assert.equal(initialDangling[0].label, "L1.n unconnected");
  assert.equal(initialDangling[0].domain, "electrical");
  assert.equal(initialDangling[0].fix?.className, "Modelica.Electrical.Analog.Basic.Ground");
  assert.equal(initialDangling[0].fix?.buttonLabel, "Fix: Ground");

  // Fixing L1.n adds Ground G1 and connects L1.n -> G1.p
  const fixErr = await fixDanglingPort(api, initialDangling[0]);
  assert.equal(fixErr, null);
  // one edit: the Ground and its wire (a connect after it would check the model from before it, and find no G1.p)
  assert.deepEqual(
    api.calls.slice(-1).map((c) => [c.method, c.args[0], c.args[1], c.args[3]]),
    [["addComponent", "Modelica.Electrical.Analog.Basic.Ground", "G1", [["L1.n", "G1.p"]]]],
  );
  assert.equal(findDanglingFlowPorts(api.model).length, 0, "no dangling ports after Fix: Ground");
  // it stands clear of every part, with room for its wire
  const ground = api.model.components.find((c) => c.name === "G1")!.placement;
  for (const c of api.model.components.filter((c) => c.name !== "G1"))
    assert.ok(
      Math.abs(c.placement.x - ground.x) >= 100 || Math.abs(c.placement.y - ground.y) >= 80,
      `G1 lies on ${c.name}`,
    );

  // an array part wired element by element (R[1].p … L1[3].n) is connected: no false "unconnected" (gap 05)
  const arrays = createDefaultModel();
  arrays.connections = [
    { a: "R1[1].p", b: "u_in.y" },
    { a: "R1[1].n", b: "L1[2].p" },
    { a: "L1[3].n", b: "R1[2].p" },
  ];
  assert.deepEqual(
    findDanglingFlowPorts(arrays).map((d) => d.portPath),
    [],
  );

  // 2. Translational, Rotational, and Thermal/Fluid domains
  const multiModel = createDefaultModel();
  multiModel.connections = [
    { a: "u_in.y", b: "R1.p" },
    { a: "R1.n", b: "L1.p" },
    { a: "L1.n", b: "R1.p" },
  ];
  multiModel.connectors = {
    ...DEFAULT_CONNECTORS,
    TranslationalFlange: {
      kind: "acausal",
      handle: "square",
      size: 10,
      weight: 1.8,
      potential: [{ id: "s", unit: "m" }],
      flow: [{ id: "f", unit: "N" }],
    },
  };
  multiModel.components.push(
    {
      name: "M1",
      class: "Modelica.Mechanics.Translational.Components.Mass",
      params: { m: "1" },
      placement: { x: 100, y: 200, rotation: 0 },
      ports: [{ id: "flange_a", class: "TranslationalFlange", side: "left", at: 50 }],
    },
    {
      name: "J1",
      class: "Modelica.Mechanics.Rotational.Components.Inertia",
      params: { J: "0.1" },
      placement: { x: 200, y: 200, rotation: 0 },
      ports: [{ id: "flange_b", class: "Flange_b", side: "right", at: 50 }],
    },
    {
      name: "H1",
      class: "Modelica.Thermal.HeatTransfer.Components.HeatCapacitor",
      params: { C: "100" },
      placement: { x: 300, y: 200, rotation: 0 },
      ports: [{ id: "port", class: "HeatPort_a", side: "bottom", at: 50 }],
    },
  );

  const api2 = createFakeStudio({ model: multiModel });
  const list = findDanglingFlowPorts(api2.model);
  assert.equal(list.length, 3);

  const trans = list.find((d) => d.component === "M1")!;
  assert.equal(trans.domain, "translational");
  assert.equal(trans.fix?.className, "Modelica.Mechanics.Translational.Components.Fixed");
  assert.equal(trans.fix?.buttonLabel, "Fix: Fixed");
  await fixDanglingPort(api2, trans);
  assert.deepEqual(
    api2.calls.slice(-1).map((c) => [c.method, c.args[0], c.args[1], c.args[3]]),
    [
      [
        "addComponent",
        "Modelica.Mechanics.Translational.Components.Fixed",
        "fixed1",
        [["M1.flange_a", "fixed1.flange"]],
      ],
    ],
  );

  const rot = list.find((d) => d.component === "J1")!;
  assert.equal(rot.domain, "rotational");
  assert.equal(rot.fix?.className, "Modelica.Mechanics.Rotational.Components.Fixed");
  assert.equal(rot.fix?.buttonLabel, "Fix: Fixed");
  await fixDanglingPort(api2, rot);
  assert.deepEqual(
    api2.calls.slice(-1).map((c) => [c.method, c.args[0], c.args[1], c.args[3]]),
    [["addComponent", "Modelica.Mechanics.Rotational.Components.Fixed", "fixed2", [["J1.flange_b", "fixed2.flange"]]]],
  );

  const thermal = list.find((d) => d.component === "H1")!;
  assert.equal(thermal.domain, "other");
  assert.equal(thermal.fix, null, "other domains show no fix button");
});

test("dock: a free MultiBody frame is a hint, not an error, and Fixed would clamp it: no fix (#147)", () => {
  const model = createDefaultModel();
  model.connections = [
    { a: "u_in.y", b: "R1.p" },
    { a: "R1.n", b: "L1.p" },
    { a: "L1.n", b: "R1.p" },
  ];
  model.connectors = {
    ...DEFAULT_CONNECTORS,
    Frame_b: {
      kind: "acausal",
      handle: "square",
      size: 10,
      weight: 1.8,
      potential: [{ id: "r_0", unit: "m" }],
      flow: [
        { id: "f", unit: "N" },
        { id: "t", unit: "N.m" },
      ],
    },
  };
  model.components.push({
    name: "boxBody2",
    class: "Modelica.Mechanics.MultiBody.Parts.BodyBox",
    params: {},
    placement: { x: 100, y: 200, rotation: 0 },
    ports: [{ id: "frame_b", class: "Frame_b", side: "right", at: 50 }],
  });
  const [free] = findDanglingFlowPorts(model);
  assert.equal(free.portPath, "boxBody2.frame_b");
  assert.equal(free.domain, "other");
  assert.equal(free.fix, null);
  // an unconnected flow port is legal (its flow is zero): while checkModel balances, it counts in no error badge
  assert.equal(notchErrors(1, true), 0);
  assert.equal(notchErrors(1, false), 2);
});

test("dock: exportStation streams progress sequence and formats result or error", async () => {
  const api = createFakeStudio();
  const seen: ExportProgress[] = [];
  api.setExportScript(
    [
      { stage: "check", fraction: 0.25 },
      { stage: "flatten", fraction: 0.5 },
      { stage: "generate", fraction: 0.75 },
      { stage: "build", fraction: 1.0 },
    ],
    { name: "RLCircuit", port: 4100, state: "building" },
  );
  const outcome = await runStationExport(api, "serve", (p) => seen.push(p));

  assert.equal(outcome.ok, true);
  assert.deepEqual(
    seen.map((s) => [s.stage, s.fraction]),
    [
      ["check", 0.25],
      ["flatten", 0.5],
      ["generate", 0.75],
      ["build", 1.0],
    ],
  );
  assert.match(outcome.line, /^building RLCircuit for port 4100/);

  // Error path
  api.setExportScript([{ stage: "check", fraction: 0.2 }], new Error("DAE has structural singularity"));
  const failed = await runStationExport(api, "serve", () => {});
  assert.equal(failed.ok, false);
  assert.equal(failed.line, "DAE has structural singularity");

  // Start: building until the port opens; a station that exits is an error carrying its log
  api.setExportScript([], { name: "RLCircuit", port: 4100, state: "building" });
  assert.match((await runStationExport(api, "serve", () => {})).line, /^building RLCircuit for port 4100/);
  api.setExportScript([], { port: 4100, state: "running" });
  assert.match((await runStationExport(api, "status", () => {}, 4100)).line, /running on port 4100/);
  api.setExportScript([], { port: 4100, state: "exited", log: "cmake build failed\n" });
  const exited = await runStationExport(api, "status", () => {}, 4100);
  assert.equal(exited.ok, false);
  assert.match(exited.line, /exited:\ncmake build failed/);
});

test("omc's type-incompatible connect is explained in plain words", async () => {
  const { explainOmcError } = await import("../src/notch/notch.ts");
  assert.match(
    explainOmcError("The connectors in connect(R1.n, n) are not type compatible."),
    /^R1\.n and n can't be wired: .*sensor/,
  );
  assert.match(
    explainOmcError("simulation failed: The connectors in connect(m.R1.n, m.n) are not type compatible."),
    /^R1\.n and n can't/,
  );
  assert.equal(explainOmcError("something else"), "something else");
});

test("dock: Simplicial by a morph waits for the save, and a failed save stays (paperboat-ui#116)", async () => {
  const done: string[] = [];
  const open = async () => void done.push("open");
  await openAfterSave("morph", async () => void done.push("save"), open);
  assert.deepEqual(done, ["save", "open"]);
  done.length = 0;
  await assert.rejects(
    openAfterSave(
      "morph",
      async () => {
        throw new Error("disk full");
      },
      open,
    ),
    /disk full/,
  );
  assert.deepEqual(done, [], "no Simplicial while what is typed isn't saved");
  await openAfterSave(
    "window",
    async () => {
      throw new Error("not asked");
    },
    open,
  ); // a new window leaves nothing
  assert.deepEqual(done, ["open"]);
});

test("the run notch at rest (articula#100): a run, then an export, a station's build, a check, errors, balanced", () => {
  assert.deepEqual(peekOf({ errors: 0 }), { icon: "check", text: "balanced" });
  assert.deepEqual(peekOf({ errors: 1 }), { icon: "warning", tone: "danger", text: "1 error" });
  assert.deepEqual(peekOf({ errors: 1, unparsed: true }), {
    icon: "warning",
    tone: "danger",
    text: "text doesn't parse",
  }); // gap 09: first
  assert.deepEqual(peekOf({ errors: 0, changed: 2 }), { icon: "debug-restart", text: "Re-simulate · 2 changed" }); // #109
  // a shared hub's run watched: whose disc leads the key; one's own has none
  const owner = { name: "Ada", color: 2, label: "Ada's run" };
  assert.deepEqual(peekOf({ errors: 0, simulating: 2, owner }), { spin: true, text: "2.0", unit: "s", owner });
  assert.deepEqual(peekOf({ errors: 0, simulating: 2 }), { spin: true, text: "2.0", unit: "s" });
  assert.deepEqual(peekOf({ errors: 1, changed: 2 }), { icon: "warning", tone: "danger", text: "1 error" });
  assert.deepEqual(peekOf({ errors: 0, stopped: "Stopped at 0.6 s" }), {
    icon: "warning",
    tone: "danger",
    text: "Stopped at 0.6 s",
  }); // #124
  assert.equal(
    peekOf({ errors: 0, stopped: "Stopped at 0.6 s", changed: 1 }).text,
    "Re-simulate · 1 changed",
    "a change to run says so first",
  );
  assert.equal(peekOf({ errors: 3 }).text, "3 errors");
  assert.deepEqual(peekOf({ errors: 2, checking: true }), { spin: true, text: "checking" });
  assert.deepEqual(peekOf({ errors: 0, building: { elapsed: 12.7 } }), { spin: true, text: "12", unit: "s" });
  assert.deepEqual(peekOf({ errors: 0, building: {} }), { spin: true, text: "building" });
  assert.deepEqual(peekOf({ errors: 0, exporting: 0.436, building: {} }), {
    icon: "package",
    progress: 0.436,
    text: "44",
    unit: "%",
  });
  assert.deepEqual(peekOf({ errors: 1, checking: true, exporting: 0.5, simulating: 1.25 }), {
    spin: true,
    text: "1.3",
    unit: "s",
  });
  assert.deepEqual(peekOf({ errors: 0, simulating: 0 }), { spin: true, text: "0.0", unit: "s" });
});

test("dock (#145): a Check's error turns the balance red, and an edited text says not checked", () => {
  const failed = checkedBalance({
    reply: "",
    messages: [
      { level: "warning", text: "w" },
      { level: "error", text: "Variable qq not found in scope Tank." },
    ],
  });
  assert.equal(failed.kind, "error");
  assert.match(failed.words, /qq/);
  // the error wins over a balance in the reply, as checkModel can count and still fail
  assert.equal(
    checkedBalance({
      reply: "Class Tank has 1 equation(s) and 1 variable(s).",
      messages: [{ level: "error", text: "x" }],
    }).kind,
    "error",
  );
  assert.equal(
    checkedBalance({ reply: "Class Tank has 1 equation(s) and 1 variable(s).", messages: [] }).kind,
    "balanced",
  );
  assert.deepEqual(peekOf({ errors: 0, unchecked: true }), { icon: "edit", text: "not checked" });
  assert.equal(peekOf({ errors: 1, unchecked: true }).tone, "danger");
});

// articula#253: checkModel balances a model whose parameter has no value (omc takes its start), so the notch also says
// which parameters need one: the dialog's "required", no binding in the class and none set on the part.
test("requiredParams: a part's parameter with no binding and no value set is named; set, bound or off is not", async () => {
  const elem = (name: string, binding?: string, extra: Record<string, unknown> = {}) => ({
    $kind: "component",
    name,
    type: "Real",
    prefixes: { variability: "parameter", public: true },
    ...(binding ? { modifiers: { $value: binding } } : {}),
    ...extra,
  });
  const classes: Record<string, unknown[]> = {
    "Lib.Resistor": [
      elem("R", undefined, { modifiers: { start: "1" } }),
      elem("T_ref", "300.15"),
      elem("useHeat", "false"),
    ],
    "Lib.Capacitor": [elem("C"), elem("v0")],
    "Lib.Heated": [
      elem("useHeat", "false"),
      elem("Q", undefined, { annotation: { Dialog: { enable: { $kind: "cref", parts: [{ name: "useHeat" }] } } } }),
    ],
  };
  const omc = {
    call: async (expr: string) => {
      const cls = /getModelInstance\((.*)\)/.exec(expr)![1];
      return JSON.stringify(JSON.stringify({ name: cls, elements: classes[cls] }));
    },
    op: async () => undefined as never,
  };
  const part = (name: string, cls: string, params: Record<string, string> = {}) => ({
    name,
    class: cls,
    params,
  });
  const needs = async (...parts: ReturnType<typeof part>[]) => (await requiredParams(omc, parts)).map((n) => n.name);
  assert.deepEqual(await needs(part("R1", "Lib.Resistor")), ["R1.R"], "R has no value");
  assert.deepEqual(await needs(part("R1", "Lib.Resistor", { R: "10" })), [], "set on the part");
  const both = [part("C1", "Lib.Capacitor", { C: "1e-6" }), part("R2", "Lib.Resistor")];
  assert.deepEqual(await needs(...both), ["C1.v0", "R2.R"], "each part, in order");
  // what counts meanwhile is the start: the class's, else 0; one set on the part before both
  assert.equal(countedWords(await requiredParams(omc, both)), "No value set: C1.v0 counts as 0, R2.R as 1");
  assert.equal(
    countedWords(await requiredParams(omc, [part("R1", "Lib.Resistor", { "R.start": "47" })])),
    "No value set: R1.R counts as 47",
  );
  assert.deepEqual(await requiredParams(omc, [part("H1", "Lib.Heated")]), [], "Q is off while useHeat is false");
  assert.deepEqual(
    await requiredParams(omc, [{ ...part("R3", "Lib.Resistor"), condition: { text: "useR", on: false } }]),
    [],
    "a part off by its if",
  );
  assert.equal(
    peekOf({ errors: 0, needs: ["R1.R"] }).text,
    "R1.R needs a value",
    "the key at rest says it, not balanced",
  );
  assert.equal(peekOf({ errors: 0, needs: ["a.x", "b.y"] }).text, "2 parameters need a value");
  assert.equal(peekOf({ errors: 0, needs: [] }).text, "balanced");
});

test("a model that omc has no more, its file moved to the trash, is not counted as an error", async () => {
  // checkModel says nothing and no error, and the class has no restriction: it isn't there
  const gone = await checkModelBalance({
    omc: { call: async (expr: string) => (expr.startsWith("getClassRestriction(") ? '""' : "") },
    model: { name: "Tank" },
  });
  assert.equal(gone.kind, "error");
  assert.equal(gone.kind === "error" && gone.held, true);
  assert.doesNotMatch(gone.words, /equation count/);
});

test("omc's failed look for its package index, without a network, is no reason: its own error is, or the class is gone", async () => {
  const index =
    "Error: Curl error for URL https://libraries.openmodelica.org/index/v1/index.json: Couldn't resolve host name\nError: Failed to download package index https://libraries.openmodelica.org/index/v1/index.json to file /w/index.json.\n";
  const said = (errors: string, restriction: string) => {
    let asked = 0;
    const call = async (expr: string) =>
      expr.startsWith("getErrorString(")
        ? `"${asked++ ? errors : ""}"`
        : expr.startsWith("getClassRestriction(")
          ? `"${restriction}"`
          : '""';
    return checkModelBalance({ omc: { call }, model: { name: "Tank" } });
  };
  const gone = await said(index, "");
  assert.equal(gone.words, "not checked");
  assert.equal(gone.kind === "error" && gone.held, true);
  assert.equal((await said(`${index}Error: Variable q not found.\n`, "model")).words, "Variable q not found.");
  const other = "Curl error for URL https://example.org/data.csv: Couldn't resolve host name";
  assert.equal((await said(`Error: ${other}\n`, "model")).words, other);
});
