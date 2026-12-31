// The plots (articula#119): what a check does in a time or an x–y plot, what the figure of one run or of several draws
// (articula#653), the table of what these differ in, the CSV.

import assert from "node:assert/strict";
import { test } from "node:test";
import { shownCsv } from "@paperboatlab/ui/plot";
import {
  allNames,
  choose,
  differing,
  fewerTimes,
  type FigurePlot,
  figurePlots,
  isPlots,
  lacking,
  likely,
  missing,
  nameIn,
  NO_FIGURE,
  ofOtherVersions,
  only,
  otherUnits,
  pick,
  putFor,
  setAxis,
  setKind,
  runLabel,
  unitOf,
  type InFigure,
  type Kept,
  type Plot,
} from "../src/simulate/plots.ts";
import { inMemory } from "../src/simulate/runFiles.ts";

const run = (id: number, over: Kept["over"] = {}, k = 1): Kept => ({
  id,
  over,
  t: [0, 1],
  series: { x: [1, k], v: [0, -k] },
});
/** A figure's plots of runs that are held in memory, and their CSV. */
const plotsOf = (plot: Plot, runs: Kept[], figure: InFigure, label?: (r: Kept) => string) =>
  figurePlots(plot, runs, figure, new Map(runs.map((r) => [r.id, inMemory(r)])), label);
const csv = (plot: Plot, runs: Kept[], figure: InFigure) => shownCsv(plotsOf(plot, runs, figure, runLabel));

test("a check: a time plot toggles it; x–y keeps two, x then y, a third replaces y", () => {
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x"] };
  assert.deepEqual(pick(time, "v").picks, ["x", "v"]);
  assert.deepEqual(pick(time, "x").picks, []);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: [] };
  assert.deepEqual(pick(pick(pick(xy, "x"), "v"), "w").picks, ["x", "w"]);
  assert.deepEqual(pick({ ...xy, picks: ["x", "v"] }, "x").picks, ["v"]);
});

const alone = (run: number) => choose(NO_FIGURE, [run]);
/** Of each plot its variable, and of each curve its run, the signal of the run's file and its line. */
const looks = (all: FigurePlot[]) =>
  all.map(({ name, results, shown }) => [
    name,
    ...results.flatMap((file, i) =>
      (shown.mode === "xy" ? shown.signals.slice(1) : shown.signals).map((signal) => {
        const { colour, dashed } = shown.line!(signal, i);
        return `${file.label} ${file.names![signal]} c${colour}${dashed ? " dashed" : ""}`;
      }),
    ),
  ]);

test("a run in a legend and a CSV: its number, and what it had otherwise", () => {
  assert.equal(runLabel(run(2, { k: 1, mp: 0.3 })), "run 2 · k=1 · mp=0.3");
});

test("what the figure of one run draws: a colour per variable; x–y needs two of them", async () => {
  const runs = [run(1), run(2, { k: 1 }, 2), run(3, { k: 3 }, 3)];
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v", "nope"] };
  assert.deepEqual(looks(plotsOf(time, runs, alone(1))), [[undefined, "Run 1 x c0", "Run 1 v c1"]]);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: ["x", "v"] };
  assert.deepEqual(looks(plotsOf(xy, runs, alone(3))), [[undefined, "Run 3 v c0"]]);
  assert.equal(await csv(xy, runs, alone(3)), "x (run 3 · k=3),v (run 3 · k=3)\n1,0\n3,-3\n");
  assert.deepEqual(plotsOf({ ...xy, picks: ["x"] }, runs, alone(3)), [], "x–y needs two");
});

test("several runs: a plot for each variable, and one colour for each run in all of them", () => {
  const runs = [run(1), { ...run(2, { k: 1 }, 2), series: { x: [1, 2] } }, run(3, { k: 3 }, 3)];
  const figure = choose(choose(NO_FIGURE, [2]), [1, 2, 3]);
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v"] };
  assert.deepEqual(looks(plotsOf(time, runs, figure)), [
    ["x", "Run 1 x c1", "Run 2 x c0", "Run 3 x c2"],
    ["v", "Run 1 v c1", "Run 3 v c2"],
  ]);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: ["x", "v"] };
  assert.deepEqual(looks(plotsOf(xy, runs, figure)), [[undefined, "Run 1 v c1", "Run 3 v c2"]]);
});

test("a run that has a variable in another unit stays out of its plot, and is said", async () => {
  const having = (id: number, x: string, J: string): Kept => ({
    ...run(id, {}, id),
    units: { x },
    parameters: { J: { value: 2, ...(J ? { unit: J } : {}) } },
  });
  // the newest run says what the plot is in
  const runs = [having(1, "rpm", "g.m2"), having(2, "rad/s", "kg.m2"), having(3, "rad/s", "kg.m2")];
  const figure = choose(NO_FIGURE, [1, 2, 3]);
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v"] };
  assert.equal(unitOf(time, runs, figure, "x"), "rad/s");
  assert.equal(unitOf(time, runs, figure, "v"), "", "none");
  assert.deepEqual(
    plotsOf(time, runs, figure).map((p) => [p.name, ...p.results.map((f) => f.label)]),
    [
      ["x", "Run 2", "Run 3"],
      ["v", "Run 1", "Run 2", "Run 3"],
    ],
  );
  assert.deepEqual(otherUnits(time, runs, figure), [{ name: "x", called: "x", unit: "rpm", runs: [1] }]);
  // where a variable took another's place in the plot, each run's line names what that run has
  const renamed = [{ ...runs[0], series: {}, names: ["y"], units: { y: "rpm" } }, runs[1]];
  assert.deepEqual(otherUnits({ ...time, also: { x: ["y"] } }, renamed, choose(NO_FIGURE, [1, 2])), [
    { name: "x", called: "y", unit: "rpm", runs: [1] },
  ]);
  assert.deepEqual(
    plotsOf({ ...time, kind: "xy", picks: ["x", "v"] }, runs, figure)[0].results.map((f) => f.label),
    ["Run 2", "Run 3"],
  );
  // the CSV has the runs in the order the plots name them
  assert.match(
    await csv(time, runs, figure),
    /^time \(run 2\) \(s\),x \(run 2\) \(rad\/s\),v \(run 2\),time \(run 3\) \(s\),.*,v \(run 1\)\n/,
  );
  // one run alone is all in its own units
  assert.deepEqual(otherUnits(time, runs, choose(NO_FIGURE, [1])), []);
  assert.equal(plotsOf(time, runs, choose(NO_FIGURE, [1]))[0].shown.signals.length, 2);
  // the same number in another unit is another value
  assert.deepEqual(differing(runs.slice(0, 2)), [
    {
      name: "J",
      unit: undefined,
      values: [
        { value: 2, other: false, unit: "g.m2" },
        { value: 2, other: false, unit: "kg.m2" },
      ],
    },
  ]);
  assert.deepEqual(differing(runs.slice(1)), []);
});

test("a run keeps its colour while it is chosen, and a new one gets the first that is free", () => {
  const three = choose(choose(NO_FIGURE, [4]), [6, 4, 2]);
  assert.deepEqual(three, { picked: [2, 4, 6], places: { 4: 0, 2: 1, 6: 2 } });
  const two = choose(three, [2, 6]);
  assert.deepEqual(two, { picked: [2, 6], places: { 2: 1, 6: 2 } });
  assert.deepEqual(choose(two, [2, 5, 6]).places, { 2: 1, 6: 2, 5: 0 });
  // the colours come again from the seventh on, dashed
  const runs = Array.from({ length: 8 }, (_, i) => run(i + 1));
  const all = choose(
    NO_FIGURE,
    runs.map((r) => r.id),
  );
  const [curves] = looks(plotsOf({ name: "P", kind: "time", picks: ["x"] }, runs, all));
  assert.deepEqual(curves.slice(6), ["Run 6 x c5", "Run 7 x c0 dashed", "Run 8 x c1 dashed"]);
});

test("the table over several runs: the parameters that they had different values of", () => {
  const having = (id: number, over: Kept["over"], J: number, more = {}): Kept => ({
    ...run(id, over),
    parameters: { J: { value: J, unit: "kg.m2" }, d: { value: 0.1 }, on: { value: true }, ...more },
  });
  const one = having(1, {}, 0.2);
  const two = having(2, { J: 0.3 }, 0.3);
  assert.deepEqual(differing([one, two]), [
    {
      name: "J",
      unit: "kg.m2",
      values: [
        { value: 0.2, other: false },
        { value: 0.3, other: true },
      ],
    },
  ]);
  assert.deepEqual(differing([one, having(3, {}, 0.2)]), []);
  // one that isn't read yet makes no difference; a value that a variable starts at does, and a parameter one lacks
  assert.deepEqual(differing([one, run(4, {})]), []);
  assert.deepEqual(
    differing([one, having(5, { x: 3 }, 0.2, { R: { value: 2 } })]).map((r) => [r.name, r.values.map((v) => v.value)]),
    [
      ["R", [undefined, 2]],
      ["x", [undefined, 3]],
    ],
  );
});

test("what a figure still has to read of its runs: curves, what a run is about, and nothing of the one that is all here", () => {
  const plot: Plot = { name: "P", kind: "time", picks: ["x", "w"] };
  const runs = [run(1), { ...run(2), series: {}, names: ["x", "v"] }, run(3)];
  const all = choose(NO_FIGURE, [1, 2, 3]);
  assert.deepEqual(lacking(plot, runs, all, 3), [
    { run: 1, names: ["w"], about: true },
    { run: 2, names: ["x"], about: false },
  ]);
  assert.deepEqual(lacking(plot, runs, alone(3), 3), [], "one that isn't in the figure is not read");
  assert.deepEqual(lacking({ ...plot, kind: "xy", picks: ["", "v"] }, runs, choose(NO_FIGURE, [2, 3]), 3), [
    { run: 2, names: ["v"], about: false },
  ]);
  const { t, series } = only(run(1), ["v", "w"]);
  assert.deepEqual({ t, series }, { t: [0, 1], series: { v: [0, -1] } });
});

/** A run of a version of the model, with its variables. */
const has = (id: number, version: string, names: string[], k = 1): Kept => ({
  ...run(id),
  version,
  names,
  series: Object.fromEntries(names.map((n) => [n, [0, k]])),
});
const W: Plot = { name: "Plot 1", kind: "time", picks: ["load.w", "i"] };

test("a chosen variable that a run lacks: which, in which runs, and what it likely is called there", () => {
  const old = has(1, "a", ["load.w", "load.phi", "fan.x", "i"]);
  const two = has(2, "b", ["rotor.w", "rotor.phi", "fan.phi", "fan.x", "i"]);
  assert.deepEqual(missing(W, [old, two]), [{ name: "load.w", runs: [2] }]);
  assert.deepEqual(missing(W, [{ ...run(3), series: {} }]), [], "one that isn't read yet lacks none");
  assert.deepEqual(missing({ ...W, kind: "xy", picks: ["", "i"] }, [two]), []);
  assert.equal(likely("load.w", two, [old, two]), "rotor.w");
  assert.equal(likely("load.phi", two, [old, two]), undefined, "two are new");
  assert.equal(likely("load.w", two, [two]), undefined, "no run had it: nothing tells what is new");
  const three = has(3, "c", ["load.w", "rotor.w", "i"]);
  assert.equal(likely("load.w", two, [three, two]), undefined, "a run with load.w had that one too");
  const rate = has(4, "d", ["der(rotor.w)", "rotor.w"]);
  assert.equal(likely("load.w", rate, [old]), "rotor.w", "a rate is another variable");
  assert.equal(likely("der(load.w)", rate, [has(1, "a", ["der(load.w)"])]), "der(rotor.w)");
  // the newest run of each other version, for what is new to be told by
  assert.deepEqual(ofOtherVersions([old, two, three, has(5, "a", []), has(6, "b", [])], [6]), [5, 3]);
});

test("another in the place of a variable: the runs that lack it have that one in the same plot, as the same curve", async () => {
  const runs = [has(1, "a", ["load.w", "i"]), has(2, "b", ["rotor.w", "i"], 2), has(3, "c", ["load.w", "rotor.w"], 3)];
  const plot = putFor(W, "load.w", "rotor.w");
  assert.deepEqual(plot, { ...W, also: { "load.w": ["rotor.w"] } });
  assert.deepEqual(
    runs.map((r) => nameIn(r, plot, "load.w")),
    ["load.w", "rotor.w", "load.w"],
    "a model that has it again has its curve again",
  );
  assert.deepEqual(missing(plot, runs.slice(0, 2)), []);
  assert.deepEqual(looks(plotsOf(plot, runs, alone(2))), [[undefined, "Run 2 rotor.w c0", "Run 2 i c1"]]);
  const both = plotsOf(plot, runs, choose(NO_FIGURE, [1, 2]));
  assert.deepEqual(looks(both), [
    ["load.w", "Run 1 load.w c0", "Run 2 rotor.w c1"],
    ["i", "Run 1 i c0", "Run 2 i c1"],
  ]);
  assert.deepEqual(both[0].also, [{ name: "rotor.w", runs: [2] }]);
  assert.deepEqual(
    lacking(plot, [{ ...runs[1], series: {} }], alone(2)),
    [{ run: 2, names: ["rotor.w", "i"], about: false }],
    "it is asked for under the name it has there",
  );
  assert.equal(
    (await csv(plot, runs, choose(NO_FIGURE, [1, 2]))).split("\n")[0],
    "time (run 1) (s),load.w (run 1),i (run 1),time (run 2) (s),rotor.w (run 2),i (run 2)",
  );
  // one that was plotted by itself is no longer; another in its place is asked first; it goes with the variable
  assert.deepEqual(putFor({ ...W, picks: ["load.w", "rotor.w"] }, "load.w", "rotor.w").picks, ["load.w"]);
  assert.deepEqual(allNames(putFor(plot, "load.w", "fan.w")), ["load.w", "rotor.w", "fan.w", "i"]);
  assert.deepEqual(pick(plot, "load.w"), { ...W, picks: ["i"] });
  assert.deepEqual(pick(plot, "i").also, plot.also);
  assert.ok(isPlots([plot]) && !isPlots([{ ...W, also: { "load.w": 1 } }]));
});

test("a variable ticked in its own place stays in the plot", () => {
  const plot: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v"] };
  assert.deepEqual(putFor(plot, "x", "x"), plot);
});

test("a figure's CSV: per run its time and variables, side by side", async () => {
  const runs = [run(1), { ...run(2, { k: 1 }, 2), t: [0, 0.5, 1], series: { x: [1, 1.5, 2], v: [0, null, -2] } }];
  assert.equal(
    await csv({ name: "Plot 1", kind: "time", picks: ["x"] }, runs, choose(NO_FIGURE, [1, 2])),
    "time (run 1) (s),x (run 1),time (run 2 · k=1) (s),x (run 2 · k=1)\n0,1,0,1\n1,1,0.5,1.5\n,,1,2\n",
  );
  assert.equal(
    await csv({ name: "Plot 2", kind: "xy", picks: ["x", "v"] }, runs, alone(2)),
    "x (run 2 · k=1),v (run 2 · k=1)\n1,0\n1.5,\n2,-2\n",
  );
  // a name with a comma or a quote is quoted
  const odd = [{ ...run(1), series: { "x[1,2]": [1, 2], 'a"b': [3, null] } }];
  assert.equal(
    await csv({ name: "Plot 3", kind: "time", picks: ["x[1,2]", 'a"b'] }, odd, alone(1)),
    'time (run 1) (s),"x[1,2] (run 1)","a""b (run 1)"\n0,1,3\n1,2,\n',
  );
});

test("a plot that shows fewer times than its runs have says how many, and of several runs which (#647)", () => {
  const long = (id: number, rows?: number): Kept => ({ ...run(id), rows });
  const x: Plot = { name: "P", kind: "time", picks: ["x"] };
  const both = choose(NO_FIGURE, [1, 2]);
  assert.equal(fewerTimes(x, [long(1, 2)], alone(1)), "", "all of them");
  assert.equal(fewerTimes(x, [long(1)], alone(1)), "", "a copy that doesn't say");
  const file = { root: "spool:articula", path: "a.pbr" };
  assert.equal(fewerTimes(x, [{ ...long(1, 200_001), results: file }], alone(1)), "", "its file has them all");
  assert.equal(fewerTimes(x, [long(1, 200_001)], alone(1)), "2 of 200,001 times shown");
  assert.equal(fewerTimes(x, [long(1, 200_001), long(2, 2)], both), "2 of 200,001 times shown in Run 1");
  assert.equal(
    fewerTimes(x, [long(1, 200_001), long(2, 200_001)], both),
    "2 of 200,001 times shown in Run 1, Run 2",
    "once, for those that are alike",
  );
  assert.equal(
    fewerTimes(x, [long(1, 200_001), long(2, 500)], both),
    "2 of 200,001 times shown in Run 1 · 2 of 500 times shown in Run 2",
  );
  assert.equal(fewerTimes({ ...x, picks: ["y"] }, [long(1, 200_001)], alone(1)), "", "nothing of it is drawn");
  assert.equal(fewerTimes(x, [long(2, 200_001)], alone(1)), "", "not in the figure");
});

test("an x–y plot's pickers set x or y, the other stays", () => {
  const xy: Plot = { name: "P", kind: "xy", picks: ["x", "v"] };
  assert.deepEqual(setAxis(xy, "x", "w").picks, ["w", "v"]);
  assert.deepEqual(setAxis(xy, "y", "w").picks, ["x", "w"]);
  assert.deepEqual(setAxis({ ...xy, picks: [] }, "x", "w").picks, ["w"]);
});

test("x–y and back to time: the time plot's variables come back as they were (QA 0.3.1, 6.6)", () => {
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["h", "v", "a"] };
  const xy = setAxis(setKind(time, "xy"), "x", "v"); // x–y keeps two, x then y: x set to v
  assert.equal(xy.kind, "xy");
  assert.deepEqual(xy.picks, ["v", "v"]);
  const back = setKind(xy, "time");
  assert.equal(back.kind, "time");
  assert.deepEqual(back.picks, ["h", "v", "a"]);
  assert.deepEqual(setKind(setKind(back, "xy"), "xy").picks, ["h", "v"]); // the same kind again changes nothing
  assert.deepEqual(setKind({ name: "Plot 2", kind: "xy", picks: ["x", "v"] }, "time").picks, ["x", "v"]); // made x–y: its two
});
