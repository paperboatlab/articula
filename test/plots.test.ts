// The plots (articula#119): what a check does in a time or an x–y plot, what the figure of one run or of several draws
// (articula#653), the table of what these differ in, the CSV.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allNames,
  choose,
  COLOURS,
  differing,
  drawn,
  fewerTimes,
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
  plotCsv,
  runLabel,
  timeOf,
  unitOf,
  type Drawn,
  type Kept,
  type Plot,
} from "../src/simulate/plots.ts";

const run = (id: number, over: Kept["over"] = {}, k = 1): Kept => ({
  id,
  over,
  t: [0, 1],
  series: { x: [1, k], v: [0, -k] },
});
const color = (k: number) => `c${k}`;

test("a check: a time plot toggles it; x–y keeps two, x then y, a third replaces y", () => {
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x"] };
  assert.deepEqual(pick(time, "v").picks, ["x", "v"]);
  assert.deepEqual(pick(time, "x").picks, []);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: [] };
  assert.deepEqual(pick(pick(pick(xy, "x"), "v"), "w").picks, ["x", "w"]);
  assert.deepEqual(pick({ ...xy, picks: ["x", "v"] }, "x").picks, ["v"]);
});

const alone = (run: number) => choose(NO_FIGURE, [run]);
const looks = (all: Drawn[]) =>
  all.map((d) => [d.name, ...d.series.map((s) => `${s.label} ${s.color} ${s.lineStyle ?? "solid"}`)]);

test("a run in a legend and a CSV: its number, and what it had otherwise", () => {
  assert.equal(runLabel(run(2, { k: 1, mp: 0.3 })), "run 2 · k=1 · mp=0.3");
});

test("what the figure of one run draws: a colour per variable; x–y needs two of them", () => {
  const runs = [run(1), run(2, { k: 1 }, 2), run(3, { k: 3 }, 3)];
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v", "nope"] };
  assert.deepEqual(looks(drawn(time, runs, alone(1), color)), [[undefined, "x c0 solid", "v c1 solid"]]);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: ["x", "v"] };
  const [{ series }] = drawn(xy, runs, alone(3), color);
  assert.deepEqual(looks([{ series }]), [[undefined, "run 3 · k=3 c0 solid"]]);
  assert.deepEqual(
    series.map((s) => [s.x, s.y]),
    [
      [
        [1, 3],
        [0, -3],
      ],
    ],
  );
  assert.deepEqual(drawn({ ...xy, picks: ["x"] }, runs, alone(3), color), [{ series: [] }], "x–y needs two");
});

test("several runs: a plot for each variable, and one colour for each run in all of them", () => {
  const runs = [run(1), { ...run(2, { k: 1 }, 2), series: { x: [1, 2] } }, run(3, { k: 3 }, 3)];
  const figure = choose(choose(NO_FIGURE, [2]), [1, 2, 3]);
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v"] };
  assert.deepEqual(looks(drawn(time, runs, figure, color)), [
    ["x", "Run 1 c1 solid", "Run 2 c0 solid", "Run 3 c2 solid"],
    ["v", "Run 1 c1 solid", "Run 3 c2 solid"],
  ]);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: ["x", "v"] };
  assert.deepEqual(looks(drawn(xy, runs, figure, color)), [[undefined, "Run 1 c1 solid", "Run 3 c2 solid"]]);
  // all show the same time, also the one that only a shorter run has a curve in
  const longer = [runs[0], { ...run(2), t: [0.5, 5], series: { x: [1, 2] } }];
  assert.deepEqual(timeOf(drawn(time, longer, choose(NO_FIGURE, [1, 2]), color)), [0, 5]);
  assert.equal(timeOf([{ name: "x", series: [] }]), undefined);
});

test("a run that has a variable in another unit stays out of its plot, and is said", () => {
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
    drawn(time, runs, figure, color).map((d) => [d.name, ...d.series.map((c) => c.label)]),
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
    drawn({ ...time, kind: "xy", picks: ["x", "v"] }, runs, figure, color)[0].series.map((c) => c.label),
    ["Run 2", "Run 3"],
  );
  assert.match(plotCsv(time, runs, figure), /^time \(run 1\),v \(run 1\),time \(run 2\),x \(run 2\),v \(run 2\),/);
  // one run alone is all in its own units
  assert.deepEqual(otherUnits(time, runs, choose(NO_FIGURE, [1])), []);
  assert.equal(drawn(time, runs, choose(NO_FIGURE, [1]), color)[0].series.length, 2);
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
  const [{ series }] = drawn({ name: "P", kind: "time", picks: ["x"] }, runs, all, (k) => `c${k % COLOURS}`);
  assert.deepEqual(looks([{ series: series.slice(5) }]), [
    [undefined, "Run 6 c5 solid", "Run 7 c0 dashed", "Run 8 c1 dashed"],
  ]);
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

test("another in the place of a variable: the runs that lack it have that one in the same plot, as the same curve", () => {
  const runs = [has(1, "a", ["load.w", "i"]), has(2, "b", ["rotor.w", "i"], 2), has(3, "c", ["load.w", "rotor.w"], 3)];
  const plot = putFor(W, "load.w", "rotor.w");
  assert.deepEqual(plot, { ...W, also: { "load.w": ["rotor.w"] } });
  assert.deepEqual(
    runs.map((r) => nameIn(r, plot, "load.w")),
    ["load.w", "rotor.w", "load.w"],
    "a model that has it again has its curve again",
  );
  assert.deepEqual(missing(plot, runs.slice(0, 2)), []);
  assert.deepEqual(looks(drawn(plot, runs, alone(2), color)), [[undefined, "rotor.w c0 solid", "i c1 solid"]]);
  const both = drawn(plot, runs, choose(NO_FIGURE, [1, 2]), color);
  assert.deepEqual(looks(both), [
    ["load.w", "Run 1 c0 solid", "Run 2 c1 solid"],
    ["i", "Run 1 c0 solid", "Run 2 c1 solid"],
  ]);
  assert.deepEqual(both[0].also, [{ name: "rotor.w", runs: [2] }]);
  assert.deepEqual(
    lacking(plot, [{ ...runs[1], series: {} }], alone(2)),
    [{ run: 2, names: ["rotor.w", "i"], about: false }],
    "it is asked for under the name it has there",
  );
  assert.equal(
    plotCsv(plot, runs, choose(NO_FIGURE, [1, 2])).split("\n")[0],
    "time (run 1),load.w (run 1),i (run 1),time (run 2),rotor.w (run 2),i (run 2)",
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

test("a figure's CSV: per run its time and variables, side by side", () => {
  const runs = [run(1), { ...run(2, { k: 1 }, 2), t: [0, 0.5, 1], series: { x: [1, 1.5, 2], v: [0, null, -2] } }];
  assert.equal(
    plotCsv({ name: "Plot 1", kind: "time", picks: ["x"] }, runs, choose(NO_FIGURE, [1, 2])),
    "time (run 1),x (run 1),time (run 2 · k=1),x (run 2 · k=1)\n0,1,0,1\n1,1,0.5,1.5\n,,1,2\n",
  );
  assert.equal(
    plotCsv({ name: "Plot 2", kind: "xy", picks: ["x", "v"] }, runs, alone(2)),
    "x (run 2 · k=1),v (run 2 · k=1)\n1,0\n1.5,\n2,-2\n",
  );
  // a name with a comma or a quote is quoted
  const odd = [{ ...run(1), series: { "x[1,2]": [1, 2], 'a"b': [3, null] } }];
  assert.equal(
    plotCsv({ name: "Plot 3", kind: "time", picks: ["x[1,2]", 'a"b'] }, odd, alone(1)),
    'time (run 1),"x[1,2] (run 1)","a""b (run 1)"\n0,1,3\n1,2,\n',
  );
});

test("a plot that shows fewer times than its runs have says how many, and of several runs which (#647)", () => {
  const long = (id: number, rows?: number): Kept => ({ ...run(id), rows });
  const x: Plot = { name: "P", kind: "time", picks: ["x"] };
  const both = choose(NO_FIGURE, [1, 2]);
  assert.equal(fewerTimes(x, [long(1, 2)], alone(1)), "", "all of them");
  assert.equal(fewerTimes(x, [long(1)], alone(1)), "", "a copy that doesn't say");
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
