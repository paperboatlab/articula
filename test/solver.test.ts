import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fromAnnotations,
  loadSolver,
  overridesOf,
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
  // a quote in a flag stays inside its string
  assert.match(setupAnnotations({ method: "dassl", flags: '-x=a"b' }, 1).flags, /x="a\\"b"/);
  assert.equal(classAnnotation("Decay", ann.experiment), `addClassAnnotation(Decay, annotate=${ann.experiment})`);
  assert.throws(() => classAnnotation("Decay", "Icon(graphics={})"), /not a setup annotation/);
});
