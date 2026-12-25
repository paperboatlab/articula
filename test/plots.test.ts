// The plots (articula#119): what a check does in a time or an x–y plot, which runs show, what a plot draws, its CSV.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lacking,
  only,
  pick,
  setAxis,
  setKind,
  plotCsv,
  plotSeries,
  runLabel,
  shownAfter,
  type Kept,
  type Plot,
} from "../src/simulate/plots.ts";

const run = (id: number, over: Record<string, number> = {}, k = 1): Kept => ({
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

test("a new run shows with the one before when the overrides differ; older ones hide", () => {
  assert.deepEqual([...shownAfter([run(1)], 1)], [1]);
  assert.deepEqual([...shownAfter([run(1), run(2)], 2)], [2], "the same overrides: the same curve");
  const three = [run(1), run(2, { k: 1 }), run(3, { k: 2 })];
  assert.deepEqual([...shownAfter(three, 3)].sort(), [2, 3]);
  assert.deepEqual([...shownAfter(three, 2)].sort(), [1, 2], "somebody else's came after it");
  assert.equal(runLabel(run(2, { k: 1, mp: 0.3 })), "run 2 · k=1 · mp=0.3");
});

test("what a plot draws: a colour per variable and the open run solid in time; a colour per run in x–y", () => {
  const runs = [run(1), run(2, { k: 1 }, 2), run(3, { k: 3 }, 3)];
  const time = plotSeries(
    { name: "Plot 1", kind: "time", picks: ["x", "v", "nope"] },
    runs,
    new Set([1, 2, 3]),
    3,
    color,
  );
  assert.deepEqual(
    time.map((s) => [s.label, s.color, s.lineStyle ?? "solid"]),
    [
      ["x · run 1", "c0", "dashed"],
      ["v · run 1", "c1", "dashed"],
      ["x · the run before", "c0", "dashed"],
      ["v · the run before", "c1", "dashed"],
      ["x", "c0", "solid"],
      ["v", "c1", "solid"],
    ],
  );
  const xy = plotSeries({ name: "Plot 2", kind: "xy", picks: ["x", "v"] }, runs, new Set([1, 3]), 3, color);
  assert.deepEqual(
    xy.map((s) => [s.label, s.color, s.lineStyle ?? "solid", s.x, s.y]),
    [
      ["run 1", "c1", "dashed", [1, 1], [0, -1]],
      ["run 3 · k=3", "c0", "solid", [1, 3], [0, -3]],
    ],
  );
  const older = plotSeries({ name: "Plot 1", kind: "time", picks: ["x"] }, runs, new Set([1]), 1, color);
  assert.deepEqual(
    older.map((s) => [s.label, s.lineStyle ?? "solid"]),
    [["x", "solid"]],
    "an older run opened is solid",
  );
  assert.deepEqual(
    plotSeries({ name: "P", kind: "xy", picks: ["x"] }, runs, new Set([3]), 3, color),
    [],
    "x–y needs two",
  );
});

test("the curves a plot needs of the runs it shows: what isn't read yet, and nothing of the run that is all here", () => {
  const plot: Plot = { name: "P", kind: "time", picks: ["x", "w"] };
  const runs = [run(1), { ...run(2), series: {} }, run(3)];
  assert.deepEqual(lacking(plot, runs, new Set([1, 2, 3]), 3), [
    [1, ["w"]],
    [2, ["x", "w"]],
  ]);
  assert.deepEqual(lacking(plot, runs, new Set([3]), 3), [], "one that is hidden is not read");
  assert.deepEqual(lacking({ ...plot, kind: "xy", picks: ["", "v"] }, runs, new Set([2])), [[2, ["v"]]]);
  assert.deepEqual(only(run(1), ["v", "w"]), { t: [0, 1], series: { v: [0, -1] } });
});

test("a plot's CSV: per shown run its time and variables, side by side", () => {
  const runs = [run(1), { ...run(2, { k: 1 }, 2), t: [0, 0.5, 1], series: { x: [1, 1.5, 2], v: [0, null, -2] } }];
  assert.equal(
    plotCsv({ name: "Plot 1", kind: "time", picks: ["x"] }, runs, new Set([1, 2])),
    "time (run 1),x (run 1),time (run 2 · k=1),x (run 2 · k=1)\n0,1,0,1\n1,1,0.5,1.5\n,,1,2\n",
  );
  assert.equal(
    plotCsv({ name: "Plot 2", kind: "xy", picks: ["x", "v"] }, runs, new Set([2])),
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
