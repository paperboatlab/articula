// The plots (articula#119): what a check does in a time or an x–y plot, what the figure of one run or of several draws
// (articula#653), the table of what these differ in, the CSV.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  beforeOf,
  choose,
  COLOURS,
  differing,
  drawn,
  lacking,
  NO_FIGURE,
  only,
  pick,
  setAxis,
  setKind,
  plotCsv,
  runLabel,
  timeOf,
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

const alone = (run: number, before?: number) => choose(NO_FIGURE, [run], before);
const looks = (all: Drawn[]) =>
  all.map((d) => [d.name, ...d.series.map((s) => `${s.label} ${s.color} ${s.lineStyle ?? "solid"}`)]);

test("under a new run is the one before it, when it had other overrides", () => {
  assert.equal(beforeOf([run(1)], 1), undefined);
  assert.equal(beforeOf([run(1), run(2)], 2), undefined, "the same overrides: the same curve");
  const three = [run(1), run(2, { k: 1 }), run(3, { k: 2 })];
  assert.equal(beforeOf(three, 3), 2);
  assert.equal(beforeOf(three, 2), 1, "somebody else's came after it");
  assert.equal(runLabel(run(2, { k: 1, mp: 0.3 })), "run 2 · k=1 · mp=0.3");
});

test("what the figure of one run draws: a colour per variable, the run before it dashed; a colour per run in x–y", () => {
  const runs = [run(1), run(2, { k: 1 }, 2), run(3, { k: 3 }, 3)];
  const time: Plot = { name: "Plot 1", kind: "time", picks: ["x", "v", "nope"] };
  assert.deepEqual(looks(drawn(time, runs, alone(3, 2), color)), [
    [undefined, "x · the run before c0 dashed", "v · the run before c1 dashed", "x c0 solid", "v c1 solid"],
  ]);
  assert.deepEqual(looks(drawn(time, runs, alone(1), color)), [[undefined, "x c0 solid", "v c1 solid"]]);
  const xy: Plot = { name: "Plot 2", kind: "xy", picks: ["x", "v"] };
  const [{ series }] = drawn(xy, runs, alone(3, 1), color);
  assert.deepEqual(looks([{ series }]), [[undefined, "run 1 c1 dashed", "run 3 · k=3 c0 solid"]]);
  assert.deepEqual(
    series.map((s) => [s.x, s.y]),
    [
      [
        [1, 1],
        [0, -1],
      ],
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
  assert.deepEqual(lacking({ ...plot, kind: "xy", picks: ["", "v"] }, runs, alone(3, 2), 3), [
    { run: 2, names: ["v"], about: false },
  ]);
  const { t, series } = only(run(1), ["v", "w"]);
  assert.deepEqual({ t, series }, { t: [0, 1], series: { v: [0, -1] } });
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
