// runCards.test.ts's page: the Simulate pane of Drive with a fake server that keeps runs of Drive and of Rig, and the
// place for a figure beside it. window.end(time) ends the run asked for, stopped at a time or not; window.theirs() is one
// that Ada ran; with window.slow, what a stopped run had calculated comes with window.come(); window.rename() gives a
// part of Drive another name, for the runs from then on, and ?renamed has one that ran since; ?look is a guest who may
// only look; ?example has no place for a pinned run; ?setup has a run that had J from the setup and d set by hand;
// ?byhand one whose J was set by hand to what the model has;
// ?states has a run whose results file is being written, until window.written(), and one that got none;
// ?older one that ran the model while its J was 5; with ?units, Run 1 has load.w and J in other units than the rest; with window.building, a run asked for is still being built, and Stop
// leaves nothing of it; Rig has one of another day. window.icon() shows the Icon tab in the figure's place; with ?tabs,
// Rig is open too, window.tab() shows one of the two, and a result of Rig comes only at window.release(). With ?layout,
// Simulate and the figure are laid out as in the window (shell/layout.ts), which window.folded() and window.simulate()
// (its bar pressed) tell of.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import { type Message, Panel, type Toast } from "@paperboatlab/ui";
import { useCanvasHotkeys } from "@paperboatlab/ui/canvas";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { KeptRun, KeptRuns, Of } from "../../src/omc/omc.ts";
import { GuestContext } from "../../src/shell/guest.ts";
import { useLayout } from "../../src/shell/layout.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

const w = window as unknown as {
  end: (time?: number) => void;
  how: (stage: string, time?: number) => void;
  theirs: () => void;
  rename: () => void;
  /** Nothing can be pinned. */
  full?: boolean;
  slow?: boolean;
  come: () => void;
  building?: boolean;
  unbuild: () => void;
  asked: { over: Record<string, number>; hand: string[]; results: string[]; pictures: string[] };
  toast: Omit<Toast, "id">;
  /** The number of the run that Export would write. */
  exported?: number;
  /** How often a run was asked for, and how often Stop reached the server. */
  calls: number;
  cancels: number;
  /** A Stop that the server gets after the run's end: it changes nothing. */
  late?: boolean;
  icon: (shown: boolean) => void;
  tab: (model: string) => void;
  release: () => void;
  /** The results file of each run made from now on is still to be written. */
  writes?: boolean;
  /** Run 5's results file is there. */
  written: () => void;
  /** Runs whose results file is gone, when they are deleted. */
  lost?: number[];
  folded: () => { simulate: boolean; figure: boolean };
  simulate: () => void;
  /** What keys did to the diagram. */
  canvas: string[];
};
w.asked = { over: {}, hand: [], results: [], pictures: [] };
w.canvas = [];
w.calls = 0;
w.cancels = 0;
/** The diagram behind the pane, with a part picked: the keys it listens for on the whole window (canvas/Canvas.tsx). */
function Diagram() {
  const does = (what: string) => () => void w.canvas.push(what);
  useCanvasHotkeys({ hasSelection: true, onDelete: does("delete"), onRotateCW: does("turn"), onFlipH: does("flip") });
  return null;
}

const row = (run: number, over = {}, more: Partial<KeptRun> = {}): KeptRun => ({
  run,
  at: new Date().setHours(14, 20 + run, 0, 0),
  ms: 40 + run,
  start: 0,
  stop: 2,
  rows: 101,
  over,
  // set by hand, but for what a run says otherwise
  hand: Object.keys(over),
  values: { R: 1, J: 2, d: 0.1, ...over },
  version: "a",
  ...more,
});
const DAY = new Date(2026, 0, 2, 9, 30).getTime();
const all: Record<string, KeptRuns> = {
  Drive: {
    runs: [
      row(1),
      row(2, { J: 0.3 }),
      row(3, { J: 0.3, d: 0.2 }),
      row(4, { R: 2 }, { failure: { kind: "assert", time: 1.2 } }),
    ],
    next: 5,
  },
  Rig: { runs: [row(1, {}, { failure: { kind: "stopped", time: 0.5 }, stop: 10, at: DAY, pinned: true })], next: 2 },
};
let tell: (model: string, kept: KeptRuns) => void = () => {};
const change = (model: string, runs: KeptRun[], next = all[model].next) => {
  all[model] = { runs, next };
  tell(model, all[model]);
};
/** The variables of each version of the model: load is rotor in the second, and it has a fan. */
const VARIABLES: Record<string, string[]> = {
  a: ["time", "load.w", "load.phi", "motor.i"],
  b: ["time", "rotor.w", "rotor.phi", "motor.i", "fan.phi"],
};
let version = "a";
w.rename = () => (version = "b");
const namesOf = (model: string, n: number) => VARIABLES[all[model].runs.find((r) => r.run === n)?.version ?? "a"];
const UNITS = { "load.w": "rad/s", "rotor.w": "rad/s", "motor.i": "A" };
const units = (n: number) => (location.search === "?units" && n === 1 ? { ...UNITS, "load.w": "rpm" } : UNITS);
const curves = (model: string, n: number, names: string[]) => {
  const t = Array.from({ length: 101 }, (_, i) => i / 50);
  const of = (name: string) =>
    t.map((x) => (name === "motor.i" ? 18 * x * Math.exp(-3 * x) : n * (1 - Math.exp(-3 * x))));
  return { t, series: Object.fromEntries(names.filter((x) => namesOf(model, n).includes(x)).map((x) => [x, of(x)])) };
};
/** The parameters a run had: the model's, but for its own. */
const having = (model: string, n: number) => {
  const { over } = all[model].runs.find((r) => r.run === n)!;
  const J = location.search === "?units" && n === 1 ? "g.m2" : "kg.m2";
  const own = { R: { value: 1, unit: "Ω" }, J: { value: 2, unit: J }, d: { value: 0.1, unit: "N.m.s/rad" } };
  return Object.fromEntries(
    Object.entries(own).map(([k, p]) => [k, { ...p, value: (over[k] as number | undefined) ?? p.value }]),
  );
};
/** The server refuses a run whose results file it hasn't: still being written, or never. */
const unread = (model: string, n: number) => {
  const run = all[model].runs.find((r) => r.run === n);
  if (run?.writing || run?.unwritten) throw new Error(`Run ${n} has no results file yet`);
};
const result = (model: string, n: number) => {
  const kept = all[model].runs.find((r) => r.run === n)!;
  const failure = kept.failure && { ...kept.failure, text: "the shaft turns too fast", log: "assert\nlog" };
  const about = { names: namesOf(model, n), parameters: having(model, n), units: units(n) };
  return { ...curves(model, n, about.names), ...about, kept, ...(failure ? { failure } : {}) };
};

const actions = {
  simulate: (
    _t: number,
    _i: unknown,
    _s: unknown,
    onStage: (stage: string, said?: Message[], time?: number) => void,
    { model }: Of,
    more: { overrides: object; hand?: string[] },
  ) => {
    w.calls++;
    w.asked.over = more.overrides as Record<string, number>;
    w.asked.hand = more.hand ?? [];
    w.how = (stage, time) => onStage(stage, undefined, time);
    return new Promise((done, failed) => {
      w.unbuild = () => failed(new Error("cancelled"));
      w.end = (time) => {
        const n = all[model].next;
        const stopped = time === undefined ? {} : { failure: { kind: "stopped", time } };
        const made = { ...stopped, version, hand: more.hand, writing: w.writes };
        change(model, [...all[model].runs, row(n, more.overrides, made)], n + 1);
        done(result(model, n));
      };
    });
  },
  cancelSimulate: async () => {
    w.cancels++;
    if (w.late) return;
    if (w.building) return w.unbuild();
    const { end } = w;
    if (w.slow) w.come = () => end(0.8);
    else end(0.8);
  },
  keptRuns: async () => all,
  onKeptRuns: (fn: typeof tell) => ((tell = fn), () => undefined),
  runResult: async (model: string, n: number) => {
    w.asked.results.push(`${model} ${n}`);
    if (model === "Rig" && location.search.includes("tabs")) await held;
    unread(model, n);
    return result(model, n);
  },
  runCurves: async (model: string, n: number, names: string[], about: boolean) => ({
    ...curves(model, n, names),
    ...(about ? { names: namesOf(model, n), parameters: having(model, n), units: units(n) } : {}),
  }),
  runPicture: async (model: string, n: number, name: string) => (
    w.asked.pictures.push(`${model} ${n} ${name}`), unread(model, n), curves(model, n, [name])
  ),
  pinRun: async (model: string, n: number, pinned: boolean) => {
    if (w.full) throw new Error("the run can't be pinned: the disk is full");
    change(
      model,
      all[model].runs.map((r) => (r.run === n ? { ...r, pinned: pinned || undefined } : r)),
    );
  },
  removeRuns: async (model: string, numbers: number[], back?: boolean) => {
    if (back)
      return change(
        model,
        gone
          .splice(0)
          .concat(all[model].runs)
          .sort((a, b) => a.run - b.run),
      );
    gone.push(...all[model].runs.filter((r) => numbers.includes(r.run)));
    change(
      model,
      all[model].runs.filter((r) => !numbers.includes(r.run)),
    );
    return w.lost ?? [];
  },
} as unknown as Actions;
const gone: KeptRun[] = [];
const held = new Promise<void>((r) => (w.release = r));
w.theirs = () => {
  const n = all.Drive.next;
  change("Drive", [...all.Drive.runs, row(n, { L: 0.1 }, { who: { name: "Ada", color: 2 }, mine: false })], n + 1);
};

if (location.search.includes("setup"))
  all.Drive = { runs: [...all.Drive.runs, row(5, { J: 3, d: 0.5 }, { hand: ["d"] })], next: 6 };
if (location.search.includes("byhand")) all.Drive = { runs: [...all.Drive.runs, row(5, {}, { hand: ["J"] })], next: 6 };
if (location.search.includes("older"))
  all.Drive = { runs: [...all.Drive.runs, row(5, {}, { values: { R: 1, J: 5, d: 0.1 } })], next: 6 };
if (location.search.includes("renamed"))
  all.Drive = { runs: [...all.Drive.runs, row(5, {}, { version: "b" })], next: 6 };

if (location.search.includes("states"))
  all.Drive = {
    runs: [...all.Drive.runs, row(5, { J: 5 }, { writing: true }), row(6, { J: 6 }, { unwritten: "the disk is full" })],
    next: 7,
  };
w.written = () =>
  change(
    "Drive",
    all.Drive.runs.map((r) => ({ ...r, writing: undefined })),
  );

const number = (id: string, value: number, unit: string) => ({ id, name: id, type: "number", default: value, unit });
const model = {
  name: "Drive",
  entries: [],
  params: [number("R", 1, "Ω"), number("J", 2, "kg.m2"), number("d", 0.1, "N.m.s/rad")],
  components: [],
  connections: [],
  stopTime: 2,
} as unknown as StudioModel;
// ?flags: the model has a switch, off now, that Run 1 had on; with &written also a number written as an expression
if (location.search.includes("flags")) {
  all.Drive.runs = all.Drive.runs.map((r) => ({ ...r, values: { ...r.values!, on: r.run === 1, k: 2 } }));
  model.params.push({ id: "on", type: "boolean", default: false });
  if (location.search.includes("written")) model.params.push({ id: "k", type: "text", default: "2*R" });
}
const look = location.search.includes("look");
const rig = { ...model, name: "Rig" };
function App() {
  const [shown, show] = useState(model);
  const [icon, setIcon] = useState(false);
  w.tab = (name) => show(name === "Rig" ? rig : model);
  w.icon = setIcon;
  return (
    <GuestContext.Provider value={look ? { run: false } : undefined}>
      <Diagram />
      <WithFigure
        actions={actions}
        model={shown}
        models={location.search.includes("tabs") ? [{ name: "Drive" }, { name: "Rig" }] : [{ name: "Drive" }]}
        icon={icon}
        mayPin={!location.search.includes("example")}
        onToast={(t) => ((w.toast = t), 1)}
        onExportRun={(r) => void (w.exported = r?.kept?.run)}
      />
    </GuestContext.Provider>
  );
}
function Laid() {
  const l = useLayout();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  w.folded = () => ({ simulate: !!l.laid.r, figure: !!l.laid.f });
  w.simulate = () => l.fit.set("r", false);
  const figure = { slot, panel: l.fit.panel("f"), width: l.figureW, onShown: l.setFigure, bring: l.bringFigure };
  return (
    <main className="ws" style={{ height: "100vh" }}>
      <div className="mid" />
      <div className="figure-slot" ref={setSlot} data-own-keys />
      <Panel name="Simulate" side="right" icon="play" {...l.fit.panel("r")}>
        <Simulate actions={actions} model={model} models={[{ name: "Drive" }]} onToast={() => 1} figure={figure} />
      </Panel>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(location.search.includes("layout") ? <Laid /> : <App />);
