// The cards of a Board (articula#653): what a run dragged there becomes, how it is written in the Board's file and beside
// it, and what a card draws of its runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BoardCard,
  BOARDS,
  CARDS,
  copyOf,
  type Dragged,
  drawnOn,
  isCopyOf,
  keyOf,
  needs,
  newestOf,
  plotOf,
  readPinned,
  type RunCopy,
  runsOf,
} from "../src/boards/cards.ts";
import type { KeptRun } from "../src/omc/omc.ts";
import type { Drawn, Plot } from "../src/simulate/plots.ts";

const AT = Date.UTC(2026, 11, 25, 13, 20);
const row = (run: number, over: KeptRun["over"] = {}, more: Partial<KeptRun> = {}): KeptRun => ({
  run,
  at: AT + run * 60_000,
  ms: 12,
  start: 0,
  stop: 2,
  rows: 3,
  over,
  ...more,
});
const speed: Plot = { name: "Plot 1", kind: "time", picks: ["load.w"] };
const dragged = (runs: KeptRun[], plot = speed): Dragged => ({ model: "Drive", runs, plot });
const dropped = (d: Dragged) => ({ id: "a", size: "L", ...CARDS.drag.card(d) }) as BoardCard;
const curves = (...names: string[]) => ({
  t: [0, 1, 2],
  series: Object.fromEntries(names.map((n, i) => [n, [0, i + 1, i + 2]])),
});
const copy = (run: number, over: KeptRun["over"] = {}, names = ["load.w"], more: Partial<KeptRun> = {}): RunCopy =>
  copyOf(row(run, over, more), curves(...names));
const color = (k: number) => `c${k}`;
const looks = (all: Drawn[]) => all.map((d) => [d.name, ...d.series.map((s) => `${s.label} ${s.color}`)]);

test("a run dropped is a card that keeps it: named by its number, told by when it began", () => {
  const one = dropped(dragged([row(3)]));
  assert.equal(CARDS.name(one), "Run 3");
  assert.equal(CARDS.from?.(one), "Drive");
  assert.equal(one.pinned, "3@2026-12-25T13:23:00.000Z");
  assert.deepEqual(runsOf(one.pinned ?? ""), [{ run: 3, at: AT + 180_000 }]);
  const both = dropped(dragged([row(1), row(2)]));
  assert.equal(CARDS.name(both), "Runs 1, 2");
  assert.equal(CARDS.drag.name(dragged([row(1), row(2)])), "Runs 1, 2");
  assert.equal(CARDS.name({ ...one, pinned: undefined }), "Newest run");
  // room for the plots of several variables, one under the other
  const two = { ...speed, picks: ["load.w", "tau"] };
  const sizes = [
    dragged([row(1), row(2)], two),
    dragged([row(1), row(2)], { ...two, kind: "xy" }),
    dragged([row(1)], two),
  ];
  assert.deepEqual(sizes.map(CARDS.drag.size), ["XL", "L", "L"]);
});

test("a card finds its model's runs by its file, else by the name where one model alone has it", () => {
  const lists = { "/h/a/Drive.mo": { model: "Drive", runs: [] }, Rig: { model: "Rig", runs: [] } };
  const of = (model: string, file?: string, kept = lists) => keyOf({ model, file }, kept, "/h");
  assert.equal(of("Drive", "a/Drive.mo"), "/h/a/Drive.mo");
  assert.equal(of("Rig"), "Rig", "a model without a file is kept by its name");
  assert.equal(of("Drive", "b/Drive.mo"), "/h/a/Drive.mo", "its file was moved since");
  const two = { ...lists, "/h/c/Drive.mo": { model: "Drive", runs: [] } };
  assert.equal(of("Drive", "b/Drive.mo", two), "/h/b/Drive.mo", "of two of the name neither is taken");
  const card = dropped({ ...dragged([row(1)]), file: "a/Drive.mo" });
  assert.equal(card.file, "a/Drive.mo");
  assert.equal(CARDS.drag.there?.(card, { ...dragged([row(1)]), file: "c/Drive.mo" }), false, "another file's run");
});

test("the same runs in the same plot are there already; another plot, another run or a new Run 3 isn't", () => {
  const there = (d: Dragged, c = dropped(dragged([row(3)]))) => CARDS.drag.there?.(c, d);
  assert.equal(there(dragged([row(3)])), true);
  assert.equal(there(dragged([row(3), row(4)])), false);
  assert.equal(there(dragged([row(3)], { ...speed, picks: ["load.w", "tau"] })), false);
  assert.equal(there(dragged([row(3)], { ...speed, kind: "xy", picks: ["load.w", "tau"] })), false);
  assert.equal(there(dragged([row(3, {}, { at: AT })])), false, "its number began again in a folder opened again");
});

test("a card in the Board's file, with the plot whole: x–y, and the names that take a variable's place", () => {
  const plot: Plot = {
    name: "Phase",
    kind: "xy",
    picks: ["load.w", "tau"],
    time: ["load.w", "tau", "v"],
    also: { "load.w": ["rotor.w", "der(rotor.phi)"], v: ["u"] },
  };
  const card = dropped(dragged([row(1), row(2)], plot));
  const text = BOARDS.writeBoard(BOARDS.readBoard({ name: "Heavier load", columns: 6, cards: [card] }));
  assert.match(text, /also = \["load\.w = rotor\.w", "load\.w = der\(rotor\.phi\)"\]/);
  const [read] = BOARDS.parseBoard(text).cards;
  assert.deepEqual(read, card);
  assert.deepEqual(plotOf(read), {
    name: "",
    kind: "xy",
    picks: ["load.w", "tau"],
    also: { "load.w": ["rotor.w", "der(rotor.phi)"] },
  });
  assert.deepEqual(needs(read), ["load.w", "rotor.w", "der(rotor.phi)", "tau"]);
  assert.deepEqual(plotOf({ vars: ["w"] }), { name: "", kind: "time", picks: ["w"] });
});

test("a file edited by hand: a card says what is wrong with it", () => {
  const board = (lines: string) => `name = "B"\n\n[[cards]]\nid = "a"\nsize = "L"\n${lines}\n`;
  const why = (lines: string) => {
    try {
      BOARDS.parseBoard(board(lines));
    } catch (e) {
      return (e as Error).message;
    }
    return "none";
  };
  assert.equal(why('kind = "run"\nmodel = "Drive"\nvars = ["load.w"]'), "none");
  assert.match(why('kind = "plot"\nmodel = "Drive"\nvars = []'), /kind/);
  assert.match(why('kind = "run"\nvars = []'), /model/);
  assert.match(why('kind = "run"\nmodel = "Drive"\nvars = "load.w"'), /vars must be a list of names/);
});

test("what a pinned card keeps, as it is read back; what is none is refused in words", () => {
  const failed = copy(4, { J: 0.3 }, ["load.w"], {
    failure: { kind: "assert", time: 1.2 },
    who: { name: "Ada", color: 1 },
    mine: false,
  });
  const pin = { runs: [copy(1), failed] };
  assert.deepEqual(readPinned(JSON.parse(JSON.stringify(pin))), pin);
  assert.equal(failed.by, "Ada");
  // how many times the run has, which a plot of fewer says; a copy made before it was kept is still read
  assert.equal(failed.rows, 3);
  const { rows: _, ...older } = failed;
  assert.deepEqual(readPinned(JSON.parse(JSON.stringify({ runs: [older] }))), { runs: [older] });
  assert.equal(isCopyOf(dropped(dragged([row(1), row(4)])), pin), true);
  assert.equal(isCopyOf(dropped(dragged([row(1)])), pin), false);
  const run = JSON.parse(JSON.stringify(copy(1)));
  for (const [bad, why] of [
    [null, /no runs/],
    [{ runs: [] }, /no runs/],
    [{ runs: ["1"] }, /run 1 .* must be a table/],
    [{ runs: [run, { ...run, t: [0] }] }, /run 2 .* a number for each time/],
    [{ runs: [{ ...run, series: { "load.w": [0, "1", 2] } }] }, /a number for each time/],
    [{ runs: [{ ...run, at: "today" }] }, /at, start and stop must be numbers/],
    [{ runs: [{ ...run, run: 0 }] }, /run/],
    [{ runs: [{ ...run, rows: "many" }] }, /rows/],
  ] as const)
    assert.throws(() => readPinned(bad), why);
});

test("a card without a pin follows the newest run that has something to plot", () => {
  assert.equal(newestOf(undefined), undefined);
  assert.equal(newestOf([row(1, {}, { rows: 0 })]), undefined);
  assert.equal(newestOf([row(1), row(2), row(3, {}, { rows: 0 })])?.run, 2);
});

test("one run: its number's colour, and what it had otherwise; several variables have a colour each", () => {
  const card = { model: "Drive", vars: ["load.w"] };
  const third = drawnOn(card, [copy(3, { J: 0.3, d: 0.2 })], color);
  assert.deepEqual(looks(third.plots), [[undefined, "load.w c2"]]);
  assert.equal(third.detail, "J = 0.3 · d = 0.2");
  assert.deepEqual(looks(drawnOn(card, [copy(9)], color).plots), [[undefined, "load.w c2"]]);
  const two = drawnOn({ ...card, vars: ["load.w", "tau"] }, [copy(3, {}, ["load.w", "tau"])], color);
  assert.deepEqual(looks(two.plots), [[undefined, "load.w c0", "tau c1"]]);
  assert.equal(two.detail, "");
});

test("several runs: a plot for each variable, a colour for each run, which the legend tells apart", () => {
  const runs = [copy(1, {}, ["load.w", "tau"]), copy(2, { J: 0.3 }, ["load.w", "tau"])];
  const { plots, detail } = drawnOn({ model: "Drive", vars: ["load.w", "tau"] }, runs, color);
  const both = ["Run 1 c0", "Run 2 · J = 0.3 c1"];
  assert.deepEqual(looks(plots), [
    ["load.w", ...both],
    ["tau", ...both],
  ]);
  assert.equal(detail, "Drive");
  const xy = drawnOn({ model: "Drive", vars: ["load.w", "tau"], xy: true }, runs, color);
  assert.deepEqual(looks(xy.plots), [[undefined, ...both]]);
});

test("a run that failed says when; one of somebody else says whose, but not to them", () => {
  const ada = { who: { name: "Ada", color: 1 }, failure: { kind: "assert", time: 1.2 } };
  const card = { model: "Drive", vars: ["load.w"] };
  assert.equal(drawnOn(card, [copy(4, {}, ["load.w"], ada)], color).detail, "Ada · failed at 1.2 s");
  assert.equal(drawnOn(card, [copy(4, {}, ["load.w"], ada)], color, "Ada").detail, "failed at 1.2 s");
});

test("a variable that a run lacks is said; the others are drawn, also under the name that takes its place", () => {
  const card = { model: "Drive", vars: ["load.w", "tau"] };
  const part = drawnOn(card, [copy(1, {}, ["load.w", "tau"]), copy(5, {}, ["rotor.w", "tau"])], color);
  assert.equal(part.lacks, "load.w is not in Run 5");
  assert.deepEqual(
    part.plots.map((d) => d.series.length),
    [1, 2],
  );
  const same = { ...card, vars: ["load.w"], also: ["load.w = rotor.w"] };
  const both = drawnOn(same, [copy(1), copy(5, {}, ["rotor.w"])], color);
  assert.equal(both.lacks, "");
  assert.equal(both.plots[0].series.length, 2);
  const none = drawnOn({ ...card, vars: ["v"] }, [copy(1), copy(5)], color);
  assert.deepEqual([none.plots, none.lacks], [[], "v is not in Runs 1, 5"]);
});
