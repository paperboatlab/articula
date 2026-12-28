// Every solver that Simulation setup offers, run by the real OpenModelica (0.11.0: three of the nine were gone from it and
// each run with them failed), and the setup a model brings with it. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium: set CHROME, or have one where Linux keeps
// it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { forOmc, fromAnnotations, readSetup, SOLVERS, type SolverChoice } from "../src/simulate/solver.ts";
import { omcFrom, opFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("solvers.test.ts", { omc: true });

/** x' = -x from 1: what each fixed step does to x is known. */
const decay = (name: string, annotation = "") =>
  `model ${name}\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\n${annotation && `  annotation(${annotation});\n`}end ${name};\n`;

const h = 0.1; // ten steps to t = 1
const STEP: Record<string, number> = {
  rungekutta: 1 - h + h ** 2 / 2 - h ** 3 / 6 + h ** 4 / 24,
  heun: 1 - h + h ** 2 / 2,
  euler: 1 - h,
  impeuler: 1 / (1 + h),
  trapezoid: (1 - h / 2) / (1 + h / 2),
};
/** x at t = 1: a fixed-step solver's own value, one step for each interval; the others' is the exact one. */
const ends = (solver: string, x: number, says: string) =>
  assert.ok(
    Math.abs(x - (STEP[solver] ? STEP[solver] ** 10 : Math.exp(-1))) < (STEP[solver] ? 1e-9 : 1e-4),
    `${says}: ${x}`,
  );

test("every solver of the list runs, as itself, and a model's own setup is read", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const tmp = tempDir("articula-solvers-"),
    work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const flags = (s: string) => `__OpenModelica_simulationFlags(${s})`,
    experiment = "experiment(StartTime = 0.5, StopTime = 1, Tolerance = 1e-5, Interval = 0.025)";
  const texts: Record<string, string> = {
    Plain: decay("Plain"),
    Alone: decay("Alone", experiment),
    Stop: decay("Stop", "experiment(StopTime = 3)"),
    Fine: decay("Fine", "experiment(StopTime = 20, Interval = 1e-4)"),
    Both: decay("Both", `${experiment}, ${flags('s = "heun", lv = "LOG_STATS"')}`),
    Flags: decay("Flags", flags('s = "gbode", gbm = "impl_euler", gbctrl = "const"')),
    Filtered: decay("Filtered", flags('s = "dassl", variableFilter = ".*"')),
    OnlyX: decay("OnlyX", flags('s = "dassl", variableFilter = "x|der\\\\(x\\\\)"')),
  };
  for (const [name, text] of Object.entries(texts)) fs.writeFileSync(path.join(work, `${name}.mo`), text);
  const { page, port, close } = await startApp(path.join(work, "Plain.mo"), tmp);
  try {
    const op = opFrom(page, port),
      omc = omcFrom(page, port);
    for (const name of Object.keys(texts)) await op("open", { file: path.join(work, `${name}.mo`) });
    type Ran = { t: number[]; series: Record<string, number[]>; rebuilt: boolean; failure?: { text: string } };
    /** A run to t = 1 in ten intervals, as the page asks for it; its x there. */
    const run = async (model: string, solver: SolverChoice, more = {}) => {
      const r = await op<Ran>("simulate", {
        model,
        stop: 1,
        intervals: 10,
        tolerance: 1e-6,
        ...forOmc(solver),
        ...more,
      });
      assert.equal(r.failure, undefined, `${model}, ${solver.method}: ${r.failure?.text}`);
      assert.equal(r.t.at(-1), 1);
      return { x: r.series.x.at(-1)!, rebuilt: r.rebuilt };
    };

    for (const { id, label } of SOLVERS)
      await t.test(label, async () => {
        ends(id, (await run("Plain", { method: id })).x, id);
        const again = await run("Plain", { method: id }, { rerun: true });
        assert.equal(again.rebuilt, false);
        ends(id, again.x, `${id}, Re-simulate`);
      });

    await t.test("a model that names an old solver itself", async () => {
      ends("heun", (await run("Both", { method: "heun" })).x, "its own");
      ends("euler", (await run("Both", { method: "euler" })).x, "another one, picked in the setup");
    });

    await t.test("a flag the solver brings can't be given again", async () => {
      await assert.rejects(run("Plain", { method: "heun", flags: "-gbm=esdirk3" }), /-gbm=esdirk3 is the setup's own/);
    });

    await t.test("the setup a model brings with it", async () => {
      const read = async (model: string) => fromAnnotations({ method: "dassl" }, await readSetup(omc, model));
      const given = { start: 0.5, tolerance: 1e-5, intervals: 20 };
      assert.deepEqual(await read("Alone"), { solver: { method: "dassl", ...given }, stop: 1 });
      assert.deepEqual(await read("Stop"), { solver: { method: "dassl" }, stop: 3 });
      // 200000 intervals: more than a plot shows, and the run has them all (articula#647)
      assert.deepEqual(await read("Fine"), { solver: { method: "dassl", intervals: 200_000 }, stop: 20 });
      const both = await read("Both");
      assert.deepEqual(both, { solver: { method: "heun", ...given, lv: ["LOG_STATS"], flags: undefined }, stop: 1 });
      assert.deepEqual(await read("Flags"), { solver: { method: "impeuler", flags: undefined }, stop: undefined });
      assert.equal(await read("Plain"), null);
    });

    await t.test("a model with a variable filter in its own setup runs (#815)", async () => {
      for (const [name, filter] of [["Filtered"], ["OnlyX", "x|der\\(x\\)"]]) {
        const { solver } = fromAnnotations({ method: "dassl" }, await readSetup(omc, name!))!;
        assert.equal(solver.filter, filter, name);
        ends("dassl", (await run(name!, solver)).x, name!);
      }
    });
  } finally {
    await close();
  }
});
