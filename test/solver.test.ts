import assert from "node:assert/strict";
import { test } from "node:test";
import {
  badOverride,
  forOmc,
  fromAnnotations,
  loadSolver,
  notKept,
  overridesOf,
  readSetup,
  refusedFlag,
  saveSolver,
  setupAnnotations,
  summary,
  type SolverChoice,
} from "../src/simulate/solver.ts";
import { classAnnotation } from "../src/store/exprs.ts";

const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
});

test("a model's solver saved under Articula's old name is still its solver, and is kept under today's (#78)", () => {
  storage.clear();
  const cvode: SolverChoice = { method: "cvode", tolerance: 1e-8 };
  storage.set("squero-solver:Tank", JSON.stringify(cvode));
  assert.deepEqual(loadSolver("Tank"), cvode);
  assert.deepEqual([...storage], [["articula-solver:Tank", JSON.stringify(cvode)]]);
  // a choice made since is newer than the old one
  saveSolver("Tank", { method: "ida" });
  storage.set("squero-solver:Tank", JSON.stringify(cvode));
  assert.deepEqual(loadSolver("Tank"), { method: "ida" });
  assert.deepEqual([...storage.keys()], ["articula-solver:Tank"]);
  assert.deepEqual(loadSolver("Pump"), { method: "dassl" });
});

test("a full or blocked storage drops a solver's choice without an error (paperboat-ui#911)", () => {
  const { setItem } = localStorage;
  localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  try {
    saveSolver("Tank", { method: "ida" });
  } finally {
    localStorage.setItem = setItem;
  }
});

test("the dock's summary of a solver", () => {
  assert.equal(summary({ method: "cvode", tolerance: 1e-8 }), "CVODE · 1e-8");
  assert.equal(summary({ method: "dassl" }), "DASSL · 1e-6");
  assert.equal(summary({ method: "rungekutta" }), "Runge–Kutta"); // fixed step: no tolerance
});

test("variables browser: a der() name keeps its der() under its group (#30)", async () => {
  const { groupOf, leafOf } = await import("../src/simulate/Simulate.tsx");
  assert.equal(groupOf("der(load.w)"), "load");
  assert.equal(leafOf("der(load.w)"), "der(w)");
  assert.equal(leafOf("der(emf.phi)"), "der(phi)");
  assert.equal(groupOf("der(x)"), ""); // a top-level state's derivative stays at the top, with it
  assert.equal(leafOf("der(x)"), "der(x)");
  assert.equal(leafOf("R1.v"), "v");
  assert.equal(leafOf("R1.p.i"), "p.i");
});

test("Simulation setup kept in the model (#111): the annotations it writes, and what it reads back", () => {
  const v: SolverChoice = {
    method: "ida",
    tolerance: 1e-7,
    intervals: 500,
    start: 0,
    iim: "none",
    lv: ["LOG_STATS", "LOG_INIT"],
    override: "k=1, bad, mp = 0.03",
    protected: true,
    equidistant: false,
    events: false,
    flags: "-noRestart -maxIntegrationOrder=3",
  };
  const ann = setupAnnotations(v, 2);
  assert.equal(ann.experiment, "experiment(StartTime=0, StopTime=2, Tolerance=1e-7, Interval=0.004)");
  assert.equal(
    ann.flags,
    '__OpenModelica_simulationFlags(s="ida", iim="none", lv="LOG_STATS,LOG_INIT", override="k=1,mp=0.03", emit_protected="()", noEquidistantTimeGrid="()", noEventEmit="()", noRestart="()", maxIntegrationOrder="3")',
  );
  // omc reads them back as names and values: the same setup
  const back = fromAnnotations(
    { method: "dassl" },
    {
      experiment: { start: 0, stop: 2, tolerance: 1e-7, intervals: 500 },
      flags: {
        s: "ida",
        iim: "none",
        lv: "LOG_STATS,LOG_INIT",
        override: "k=1,mp=0.03",
        emit_protected: "()",
        noEquidistantTimeGrid: "()",
        noEventEmit: "()",
        noRestart: "()",
        maxIntegrationOrder: "3",
      },
    },
  );
  assert.deepEqual(back, {
    stop: 2,
    solver: {
      method: "ida",
      tolerance: 1e-7,
      intervals: 500,
      start: 0,
      iim: "none",
      lv: ["LOG_STATS", "LOG_INIT"],
      override: "k=1, mp=0.03",
      protected: true,
      equidistant: false,
      events: false,
      flags: "-noRestart -maxIntegrationOrder=3",
    },
  });
  assert.equal(fromAnnotations({ method: "dassl" }, {}), null, "neither: the browser's");
  assert.deepEqual(overridesOf("k=1, bad, x = 2e-3"), { k: 1, x: 0.002 });
  // a matrix's element keeps the comma between its subscripts, also as the model's own setup names it
  assert.deepEqual(overridesOf("R[1,2]=3, k=1"), { "R[1,2]": 3, k: 1 });
  assert.equal(badOverride("R[1,2]=3, k=2*3"), "k=2*3");
  assert.equal(
    fromAnnotations({ method: "dassl" }, { flags: { override: "R[1,2]=3,k=1" } })!.solver.override,
    "R[1,2]=3, k=1",
  );
  // a quote in a flag stays inside its string
  assert.match(setupAnnotations({ method: "dassl", flags: '-x=a"b' }, 1).flags, /x="a\\"b"/);
  assert.equal(classAnnotation("Decay", ann.experiment), `addClassAnnotation(Decay, annotate=${ann.experiment})`);
  assert.throws(() => classAnnotation("Decay", "Icon(graphics={})"), /not a setup annotation/);
});

test("a fixed-step method goes to OpenModelica, and into the model, as GBODE's, and comes back under its own name", () => {
  const heun: SolverChoice = { method: "heun", intervals: 20, flags: "-noRestart" };
  assert.deepEqual(forOmc(heun), { method: "gbode", intervals: 20, flags: "-gbm=heun -gbctrl=const -noRestart" });
  assert.equal(forOmc({ method: "impeuler" }).flags, "-gbm=impl_euler -gbctrl=const");
  const cvode: SolverChoice = { method: "cvode", flags: "-noRestart" };
  assert.equal(forOmc(cvode), cvode);
  assert.equal(
    setupAnnotations(heun, 1).flags,
    '__OpenModelica_simulationFlags(s="gbode", gbm="heun", gbctrl="const", noRestart="()")',
  );
  const read = (flags: Record<string, string>) => fromAnnotations({ method: "dassl" }, { flags })?.solver;
  assert.deepEqual(read({ s: "gbode", gbm: "heun", gbctrl: "const", noRestart: "()" }), {
    method: "heun",
    flags: "-noRestart",
  });
  // a model from before, and GBODE as somebody set it up themselves
  assert.deepEqual(read({ s: "trapezoid" }), { method: "trapezoid", flags: undefined });
  assert.deepEqual(read({ s: "gbode", gbm: "heun" }), { method: "gbode", flags: "-gbm=heun" });
  assert.deepEqual(read({ s: "gbode", gbm: "esdirk3", gbctrl: "const" }), {
    method: "gbode",
    flags: "-gbm=esdirk3 -gbctrl=const",
  });
});

test("a model's experiment sets what it names and no more, and a choice that is only in this browser goes before it", () => {
  const mine: SolverChoice = { method: "ida", tolerance: 1e-8 };
  const read = { experiment: { stop: 4, intervals: 20 } };
  assert.deepEqual(fromAnnotations(mine, read), { stop: 4, solver: { ...mine, intervals: 20 } });
  assert.deepEqual(fromAnnotations({ ...mine, browser: true }, read), { stop: 4, solver: { ...mine, browser: true } });
  // the library's examples ask for up to 720000: all of them, though a plot shows fewer (articula#647)
  const fine = { experiment: { intervals: 200_000 } };
  assert.equal(fromAnnotations(mine, fine)?.solver.intervals, 200_000);
});

test("a model's variable filter goes to the Variable filter field, not to the flags, which a run refuses (#815)", () => {
  const read = (variableFilter: string, base: SolverChoice = { method: "dassl" }) =>
    fromAnnotations(base, { flags: { s: "dassl", variableFilter } })!.solver;
  const some = read("x.*");
  assert.deepEqual(some, { method: "dassl", filter: "x.*", flags: undefined });
  assert.equal(refusedFlag(some), undefined);
  // Keep in the model writes it back; typed under More flags too, it would be there twice
  assert.equal(setupAnnotations(some, 1).flags, '__OpenModelica_simulationFlags(s="dassl", variableFilter="x.*")');
  assert.equal(
    refusedFlag({ ...some, flags: "-variableFilter=y" }),
    "-variableFilter=y is the setup's own: set it there",
  );
  // ".*" keeps everything: no filter, as a filtered run has no 3D shapes; and it goes before one of this browser
  assert.deepEqual(read(".*", some), { method: "dassl", filter: undefined, flags: undefined });
});

test("a filter's backslashes are read as the model's string holds them, not as its source writes them (#815)", async () => {
  // omc 1.27's answer for `variableFilter = "der\\(x\\)"`: the source's text, escaped once more
  const answers: Record<string, string> = {
    'getAnnotationNamedModifiers(M, "experiment")': "{}",
    'getAnnotationNamedModifiers(M, "__OpenModelica_simulationFlags")': '{"variableFilter"}',
    'getAnnotationModifierValue(M, "__OpenModelica_simulationFlags", "variableFilter")': String.raw`"der\\\\(x\\\\)"`,
  };
  const read = await readSetup(async (expr) => answers[expr]!, "M");
  assert.equal(read.flags?.variableFilter, String.raw`der\(x\)`);
});

test("a flag that a run refuses is told, so that the model isn't given it: none of omc's, or one of the setup's own", () => {
  const own = (flag: string) => `${flag} is the setup's own: set it there`;
  assert.equal(refusedFlag({ method: "rungekutta", flags: "-noRestart -gbm=esdirk3" }), own("-gbm=esdirk3"));
  assert.equal(refusedFlag({ method: "dassl", lv: ["LOG_STATS"], flags: "-lv=LOG_NLS" }), own("-lv=LOG_NLS"));
  assert.equal(refusedFlag({ method: "dassl", flags: "-override=k=2" }), own("-override=k=2"));
  assert.equal(refusedFlag({ method: "dassl", flags: "-noRestart -noRestart" }), own("-noRestart"));
  assert.equal(refusedFlag({ method: "dassl", flags: "noRestart" }), "not a simulation flag: noRestart");
  assert.equal(refusedFlag({ method: "dassl", flags: "-r=a;b" }), "not a simulation flag: -r=a;b");
  // GBODE as somebody sets it up themselves, and what no switch of the setup sets now
  assert.equal(refusedFlag({ method: "gbode", flags: "-gbm=esdirk3 -gbctrl=const" }), undefined);
  assert.equal(refusedFlag({ method: "dassl", override: "k=1", flags: "-lv=LOG_NLS -maxStepSize=1e-3" }), undefined);
  assert.equal(refusedFlag({ method: "heun" }), undefined);
});

test("an override that is no number, as a model's `k=2*3`, is told, and such a setup isn't kept in the model", () => {
  const read = fromAnnotations({ method: "dassl" }, { flags: { s: "dassl", override: "a=1,k=2*3" } })!.solver;
  assert.equal(read.override, "a=1, k=2*3");
  assert.equal(badOverride(read.override), "k=2*3");
  assert.equal(notKept(read), "the override k=2*3 isn't a number");
  // a flag that a run refuses is told first; numbers, and no override, are kept
  assert.equal(notKept({ ...read, flags: "noRestart" }), "not a simulation flag: noRestart");
  for (const override of ["a=1, k=2e-3", "a=-1,", "", undefined])
    assert.equal(notKept({ method: "dassl", override }), undefined, String(override));
});
