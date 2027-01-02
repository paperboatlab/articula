// Simulate's model pick (#73): the open tabs in a Select, and the store's op runs the one picked.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcClient, OmcStatus } from "../src/omc/omc.ts";
import {
  Simulate,
  changedOf,
  labelOf,
  movedTo,
  outputWarnings,
  overridable,
  runSaid,
  tookOf,
} from "../src/simulate/Simulate.tsx";
import { conditionVars, stopWhere, stopWords } from "../src/simulate/StopCard.tsx";
import { useStudioStore, type Actions } from "../src/store/index.tsx";

const STATUS: OmcStatus = { state: "ready", version: "OpenModelica 1.27.0" };
/** The window stays in its folder. */
const here = () => ({ left: () => false });

test("simulate sends the picked model to the op", async () => {
  const sent: [string, unknown][] = [];
  const omc = {
    here,
    // but for its name, which is another each time
    op: (op: string, { job: _, ...args }: Record<string, unknown>) => (
      sent.push([op, args]), Promise.resolve({ t: [], series: {}, names: [] })
    ),
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  await actions!.simulate(2, {}, { method: "euler" }, undefined, { model: "Pendulum" });
  assert.deepEqual(sent, [["simulate", { model: "Pendulum", stop: 2, inputs: {}, method: "euler" }]]);
  // no pick and no model open: nothing to run
  await assert.rejects(actions!.simulate(2), { message: "no model" });
});

test("another file's class of the name is there: the asked one is loaded, then asked again, and not once it was stopped", async () => {
  const sent: string[] = [];
  let holds = "/lab/one/Tank.mo";
  let opening = () => undefined as void;
  let left = false;
  const omc = {
    here: () => ({ left: () => left }),
    async op(op: string, args: { file?: string; from?: string }) {
      sent.push(`${op} ${args.file ?? args.from}`);
      if (op === "open") return (opening(), void (holds = args.file!));
      if (args.from !== holds) throw Object.assign(new Error("another file's"), { id: "articula.msg.other-file" });
      return { t: [], series: {}, names: [], fresh: true };
    },
    cancel: async () => undefined,
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  const [one, two] = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"].map((from) => ({ model: "Tank", from }));
  await actions!.simulate(1, {}, undefined, undefined, two);
  assert.deepEqual(sent.splice(0), [`simulate ${two.from}`, `open ${two.from}`, `simulate ${two.from}`]);
  assert.equal(await actions!.buildFresh(one), true);
  assert.deepEqual(sent.splice(0), [`build_fresh ${one.from}`, `open ${one.from}`, `build_fresh ${one.from}`]);
  opening = () => void actions!.cancelSimulate();
  await assert.rejects(actions!.simulate(1, {}, undefined, undefined, two), { message: "cancelled" });
  assert.deepEqual(sent.splice(0), [`simulate ${two.from}`, `open ${two.from}`]);
  // the window has gone to another folder since: opening the file would take it back
  const run = actions!.simulate(1, {}, undefined, undefined, one);
  left = true;
  await assert.rejects(run, { message: "another model shows" });
  assert.deepEqual(sent, [`simulate ${one.from}`]);
});

test("after a Save as nothing asked about the old file is sent, and it isn't opened again", async () => {
  const [old, copy] = ["/lab/Tank.mo", "/elsewhere/Copy.mo"];
  const reason = (one: Promise<unknown>) => one.then(String, (e: Error) => e.message);
  let asked: Promise<string>[] = []; // while the text is written
  const sent: string[] = [];
  let holds = "";
  const inst = JSON.stringify(JSON.stringify({ name: "Tank", restriction: "model", elements: [] }));
  const answer = (what: string, from: string | undefined, said: unknown, file = from) => {
    sent.push(`${what} ${file}`);
    if (from && from !== holds) throw Object.assign(new Error("another file's"), { id: "articula.msg.other-file" });
    return said;
  };
  const omc = {
    here,
    call: async (expr: string, of?: { from?: string }) =>
      answer(expr, of?.from, expr.startsWith("getModelInstance") ? inst : '""'),
    op: async (op: string, args: { file?: string; from?: string }) => {
      if (op === "open") holds = args.file!;
      if (op === "save") asked = [actions!.flatModel(), actions!.checkModel(), actions!.preview()].map(reason);
      return answer(op, args.from, { file: args.file, model: "Tank", text: "" }, args.from ?? args.file);
    },
    once: async () => ({ written: false }), // no run goes: `save` writes it
    readFile: async () => "",
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  assert.equal(await actions!.openFile(old), true);
  sent.length = 0;
  await actions!.saveText("model Tank\nend Tank;\n", null, copy);
  assert.deepEqual(await Promise.all(asked), Array(3).fill("another model shows"));
  assert.deepEqual(
    sent.filter((one) => one.endsWith(old)),
    [],
  );
  assert.equal(sent.filter((one) => one.startsWith("open")).length, 1);
});

test("a file opens, and is read from its own text, while another window has its own file's class of the name loaded", async () => {
  const [one, two] = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"];
  const sent: string[] = [];
  let holds = one;
  let taken: string[] = []; // the requests after which the other window's is loaded
  const answer = (what: string, from: string | undefined, says: () => unknown) => {
    sent.push(what);
    if (from && from !== holds) throw Object.assign(new Error("another file's"), { id: "articula.msg.other-file" });
    if (/Tank/.test(what)) assert.equal(holds, two, `${what} is answered from the other window's file`);
    const said = says();
    if (taken[0] === what) taken.shift(), (holds = one);
    return said;
  };
  const inst = JSON.stringify(JSON.stringify({ name: "Tank", restriction: "model", elements: [] }));
  const omc = {
    call: async (expr: string, of?: { from?: string }) =>
      answer(expr, of?.from, () => (expr.startsWith("getModelInstance") ? inst : '""')),
    op: async (op: string, args: { file?: string; from?: string; class?: string }) => {
      if (op === "open") holds = args.file!;
      return answer(op === "open" ? op : `${op} ${args.class}`, args.from, () => ({ file: two, model: "Tank" }));
    },
    readFile: async () => "",
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  // before the first request about it, in the midst of the reading, and as the reading goes on again
  taken = ["open", "getModelInstance(Tank)", "list(Tank)"];
  assert.equal(await actions!.openFile(two), true);
  assert.deepEqual(taken, []);
  assert.equal(sent.filter((s) => s === "open").length, 4);
  // two windows that never let each other finish: said, not tried for ever
  taken = Array.from({ length: 20 }, () => "open");
  await assert.rejects(actions!.openFile(two), { message: "another file's" });
});

test("two open models of one name are told apart by the folders they are in", () => {
  const [one, two] = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"].map((file) => ({ file, name: "Tank" }));
  const rod = { file: "/lab/Rod.mo", name: "Rod" };
  assert.deepEqual(
    [one, two, rod].map((m, _, all) => labelOf(m, all)),
    ["Tank (one)", "Tank (two)", "Rod"],
  );
  const deep = [
    { file: "/lab/a/parts/Tank.mo", name: "Tank" },
    { file: "/lab/b/parts/Tank.mo", name: "Tank" },
  ];
  assert.deepEqual(
    deep.map((m) => labelOf(m, deep)),
    ["Tank (a/parts)", "Tank (b/parts)"],
  );
});

test("the Select lists the open models when there is more than one", () => {
  const model = { name: "Motor", entries: [], params: [], components: [] } as unknown as StudioModel;
  const html = (names: string[]) =>
    renderToStaticMarkup(
      createElement(Simulate, { actions: {} as Actions, model, models: names.map((name) => ({ name })) }),
    );
  assert.match(html(["Motor", "Pendulum"]), /aria-label="Model to simulate"/);
  assert.match(html(["Motor", "Pendulum"]), />Motor</);
  assert.doesNotMatch(html(["Motor"]), /Model to simulate/);
});

test("Re-simulate (#109): a run's overrides and rerun go to the op; none, and the op is as before", async () => {
  const sent: unknown[] = [];
  const omc = {
    here,
    op: (_: string, { job: _job, ...args }: Record<string, unknown>) => (
      sent.push(args), Promise.resolve({ t: [], series: {}, names: [], rebuilt: false })
    ),
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  const r = await actions!.simulate(
    1,
    {},
    undefined,
    undefined,
    { model: "Pendulum" },
    {
      overrides: { alpha0: 0.3 },
      rerun: true,
    },
  );
  assert.equal(r.rebuilt, false);
  await actions!.simulate(1, {}, undefined, undefined, { model: "Pendulum" }, { overrides: {} });
  assert.deepEqual(sent, [
    { model: "Pendulum", stop: 1, inputs: {}, overrides: { alpha0: 0.3 }, rerun: true },
    { model: "Pendulum", stop: 1, inputs: {} },
  ]);
});

test("Stop names every run of this window that hasn't ended, also one that waits behind one still stopping", async () => {
  const sent: { job?: string }[] = [];
  const stopped: unknown[] = [];
  const answers: (() => void)[] = [];
  const omc = {
    here,
    op: (_: string, args: { job?: string }) =>
      new Promise((done) => (sent.push(args), answers.push(() => done({ t: [], series: {}, names: [] })))),
    cancel: async (...which: unknown[]) => void stopped.push(which),
  } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  const simulate = () => actions!.simulate(1, {}, undefined, undefined, { model: "Pendulum" });
  const one = simulate();
  await actions!.cancelSimulate();
  const two = simulate(); // at the server it waits behind the first, which is still stopping
  await actions!.cancelSimulate();
  assert.notEqual(sent[0].job, sent[1].job);
  assert.deepEqual(stopped, [
    [undefined, sent[0].job],
    [undefined, sent[0].job],
    [undefined, sent[1].job],
  ]);
  for (const answer of answers) answer();
  await Promise.all([one, two]);
  // none of its own is on its way: the run that goes, another window's in a shared hub; and somebody else's by its number
  await actions!.cancelSimulate();
  await actions!.cancelSimulate(7);
  assert.deepEqual(stopped.slice(3), [[], [7]]);
});

test("another run opened: the parameters are its own, and what was changed and not run yet stays", () => {
  assert.deepEqual(movedTo({ J: 0.3 }, {}, {}), { J: 0.3 });
  assert.deepEqual(movedTo({ J: 0.3 }, { d: 0.2 }, { d: 0.2 }), { J: 0.3 }, "the values of the run before don't come");
  assert.deepEqual(movedTo({ J: 0.3 }, { d: 0.2, J: 0.5 }, { d: 0.2 }), { J: 0.5 });
  assert.deepEqual(movedTo({ d: 0.1 }, {}, { d: 0.2 }), {}, "back to the model's value is a change too");
});

test("what Re-simulate would change: the overrides that differ from the shown run's", () => {
  assert.deepEqual(changedOf({}, {}), []);
  assert.deepEqual(changedOf({ alpha0: 0.3 }, {}), ["alpha0"]);
  assert.deepEqual(changedOf({ alpha0: 0.3 }, { alpha0: 0.3 }), []);
  assert.deepEqual(changedOf({}, { alpha0: 0.3 }), ["alpha0"]); // back to the model's value is a change too
  assert.deepEqual(changedOf({ mp: 1, Bp: 2 }, { mp: 1 }), ["Bp"]);
  const model = {
    params: [
      { id: "alpha0", type: "number", default: 0.035 },
      { id: "on", type: "boolean", default: true },
    ],
  } as unknown as StudioModel;
  assert.deepEqual(
    overridable(model).map((p) => p.id),
    ["alpha0"],
  );
});

test("a run that stopped (#124): its words, and the variables of an assert's condition", () => {
  const f = {
    kind: "assert" as const,
    time: 0.6,
    text: "the tank overflowed",
    condition: "h < hmax",
    file: "/w/Tank.mo",
    line: 7,
    column: 3,
    log: "",
  };
  assert.deepEqual(stopWords(f), { head: "Simulation stopped at t = 0.6 s", key: "Stopped at 0.6 s" });
  assert.deepEqual(stopWords({ kind: "init", text: "Failed to solve the initialization problem.", log: "" }), {
    head: "Initialization failed",
    key: "Init failed",
  });
  assert.deepEqual(stopWords({ kind: "other", text: "x", log: "" }).key, "Stopped");
  assert.deepEqual(conditionVars(f, ["h", "der(h)"]), ["h"], "hmax is a parameter, not a result column");
  assert.deepEqual(conditionVars({ ...f, condition: "tank.level[2] < 3 and v > 0" }, ["tank.level[2]", "v"]), [
    "tank.level[2]",
    "v",
  ]);
});

test("where a stopped run's line is (#126 review): a file's name, or a library's file from the library", () => {
  const f = { kind: "init" as const, text: "", log: "" };
  assert.equal(stopWhere({ ...f, file: "/home/u/work/Tank.mo" }), "Tank.mo");
  assert.equal(
    stopWhere({
      ...f,
      file: "/home/u/.openmodelica/libraries/Modelica 4.1.0+maint.om/Blocks/Nonlinear.mo",
      readonly: true,
    }),
    "Modelica 4.1.0+maint.om/Blocks/Nonlinear.mo",
  );
});

test("a library file's class (Open line in a library's file): its library, folders and file; a package.mo is its folder", async () => {
  const { classOfLibraryFile } = await import("../src/library/LibraryClass.tsx");
  assert.equal(
    classOfLibraryFile("/h/.openmodelica/libraries/Modelica 4.1.0+maint.om/Blocks/Nonlinear.mo"),
    "Modelica.Blocks.Nonlinear",
  );
  assert.equal(
    classOfLibraryFile("/h/.openmodelica/libraries/Modelica 4.1.0+maint.om/Blocks/package.mo"),
    "Modelica.Blocks",
  );
  assert.equal(classOfLibraryFile("/h/.openmodelica/libraries/Complex 4.1.0+maint.om.mo"), "Complex");
});

test("a Re-simulate keeps the build's translation warnings (#162 review); a rebuild has its own", async () => {
  const { withBuildSaid } = await import("../src/simulate/Simulate.tsx");
  const said = [{ level: "warning" as const, text: "The initial conditions are not fully specified." }];
  const built = { t: [], series: {}, names: [], rebuilt: true, messages: said };
  assert.deepEqual(withBuildSaid(built, { t: [1], series: {}, names: [], rebuilt: false }).messages, said);
  assert.equal(
    withBuildSaid(built, { t: [], series: {}, names: [], rebuilt: true }).messages,
    undefined,
    "a rebuild that said nothing",
  );
  assert.equal(withBuildSaid(null, { t: [], series: {}, names: [], rebuilt: false }).messages, undefined);
});

test("the values OpenModelica left out (#633): not among a run's own, and said ahead of the build's messages", () => {
  const unused = [
    { name: "mass", value: 0.4, why: "it is final" },
    { name: "masss", value: 3, why: "the model has no parameter of this name" },
  ];
  assert.deepEqual(tookOf({ mass: 0.4, k: 2 }, unused), { k: 2 });
  assert.deepEqual(tookOf({ mass: 0.4, k: 2 }), { mass: 0.4, k: 2 });
  const built = { level: "warning" as const, text: "The initial conditions are not fully specified." };
  const run = { t: [], series: {}, names: [], unused, messages: [built] };
  assert.deepEqual(
    runSaid(run).map((m) => m.text),
    [
      "mass = 0.4 was not used: it is final",
      "masss = 3 was not used: the model has no parameter of this name",
      built.text,
    ],
  );
  assert.deepEqual(runSaid({ ...run, unused: undefined }), [built]);
  assert.deepEqual(runSaid(null), []);
});

test("an output set by an equation, not a wire, isn't called unwired unless a check found the model unbalanced (QA 0.3.1)", () => {
  const ball = {
    name: "BouncingBall",
    components: [],
    connections: [],
    params: [],
    connectors: {},
    entries: [{ name: "y", kind: "output", target: "" }],
  } as unknown as StudioModel;
  assert.equal(outputWarnings(ball, true).length, 1); // a check found an equation missing
  assert.deepEqual(outputWarnings(ball, false), []); // `y = h`: balanced, or not checked yet
});
