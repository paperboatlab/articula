// boards.test.ts's page: the Simulate pane of Drive beside its place in the window, and the Boards, with a stand-in for
// Articula's server that keeps runs of Drive and the Boards' texts (window.disk). window.run(over) is one run more,
// window.drop(run) deletes one; ?kept has a Board of three cards already, ?lost has it without one's copy, and ?small
// has its cards S and M, each with more variables than a line of it has room for.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import { type Toast, Toasts, useToasts } from "@paperboatlab/ui";
import { BoardKey, type BoardNews, BoardSwitch } from "@paperboatlab/ui/board";
import { createRoot } from "react-dom/client";
import { BoardPane } from "../../src/boards/BoardPane.tsx";
import { type BoardCard, BOARDS, copyOf, pinnedTo } from "../../src/boards/cards.ts";
import { useBoards } from "../../src/boards/useBoards.ts";
import type { StudioModel } from "../../src/model/types.ts";
import type { KeptRun, KeptRuns, OmcClient } from "../../src/omc/omc.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

type Win = {
  run: (over?: KeptRun["over"], model?: string) => void;
  drop: (run: number) => void;
  /** The Boards' files: "heavier-load.toml", and beside them what their pinned cards keep. */
  disk: Record<string, string>;
  /** Writes a pin copy that landed after board_put and pushes `boards` as op_board_keep_pin does. */
  landPin: (board: string, card: string, runs: number[]) => void;
  toast: Omit<Toast, "id">;
};
const w = window as unknown as Win;

const row = (run: number, over: KeptRun["over"] = {}, more: Partial<KeptRun> = {}): KeptRun => ({
  run,
  at: new Date().setHours(14, 18 + run * 3, 0, 0),
  ms: 40 + run,
  start: 0,
  stop: 2,
  rows: 101,
  over,
  version: "a",
  ...more,
});
// the server keeps a model's runs by its file
const ROOT = "/home/ada/furuta-lab",
  DRIVE = `${ROOT}/Drive.mo`;
const all: Record<string, KeptRuns> = {
  [DRIVE]: { model: "Drive", runs: [row(1), row(2, { J: 0.3 }), row(3, { J: 0.3, d: 0.2 })], next: 4 },
};
const heard = new Set<(model: string, kept: KeptRuns) => void>();
const change = (of: string, model: string, runs: KeptRun[], next: number) => {
  all[of] = { model, runs, next };
  for (const tell of heard) tell(of, all[of]);
};
w.run = (over = {}, model = "Drive") => {
  const of = `${ROOT}/${model}.mo`;
  const { runs, next } = all[of] ?? { runs: [], next: 1 };
  change(of, model, [...runs, row(next, over)], next + 1);
};
w.drop = (run) =>
  change(
    DRIVE,
    "Drive",
    all[DRIVE].runs.filter((r) => r.run !== run),
    all[DRIVE].next,
  );
const SMALL = location.search.includes("small");
const MORE = SMALL ? ["load.flange_b.tau", "controller.gain.y"] : [];
const NAMES = ["time", "load.w", "load.phi", "motor.i", ...MORE];
const curves = (run: number, names: string[]) => {
  const t = Array.from({ length: 101 }, (_, i) => i / 50);
  const { J = 0.1, d = 0.1 } = (all[DRIVE].runs.find((r) => r.run === run)?.over ?? {}) as Record<string, number>;
  const rise = (x: number) => (x < 0.1 ? 0 : (23 - 15 * (d - 0.1)) * (1 - Math.exp((-(x - 0.1) * 1.2) / J)));
  const of = (name: string) => t.map((x) => (name === "motor.i" ? 18 * x * Math.exp((-0.9 * x) / J) : rise(x)));
  return { t, series: Object.fromEntries(names.filter((n) => NAMES.includes(n)).map((n) => [n, of(n)])) };
};

// the Boards as Articula's server keeps them: texts, and what the pinned cards keep
w.disk = {};
const revOf = (text: string) => String([...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
if (location.search.includes("kept")) {
  const runs = all[DRIVE].runs;
  const vars = SMALL ? NAMES.slice(1) : ["load.w"];
  const cards = [[runs[0], runs[1]], [runs[1]], [runs[2]]].map((of, i): BoardCard => {
    const id = `c${i + 1}`;
    const kept = of.map((r) => copyOf(r, curves(r.run, vars)));
    w.disk[`heavier-load/${id}.json`] = JSON.stringify({ runs: kept });
    const size = SMALL ? (["S", "M", "S"] as const)[i] : "L";
    return { id, kind: "run", model: "Drive", file: "Drive.mo", vars, size, pinned: pinnedTo(of) };
  });
  const text = (name: string, of: BoardCard[]) => BOARDS.writeBoard(BOARDS.readBoard({ name, columns: 6, cards: of }));
  if (location.search.includes("lost")) delete w.disk["heavier-load/c2.json"];
  w.disk["heavier-load.toml"] = text("Heavier load", cards);
  w.disk["motor-choice.toml"] = text("Motor choice", []);
}
const disk = async (op: string, a: { board: string; to: string; card: string; text: string; pin: unknown }) => {
  const [file, pin] = [`${a.board}.toml`, `${a.board}/${a.card}.json`];
  if (op === "boards") {
    const files = Object.entries(w.disk).filter(([name]) => name.endsWith(".toml"));
    return {
      files: files.map(([name, text]) => ({ file: name.slice(0, -5), text, rev: revOf(text) })),
      bad: [],
      failing: [],
      dir: `${ROOT}/.articula/boards`,
      scratch: false,
    };
  }
  if (op === "board_put") return ((w.disk[file] = a.text), { rev: revOf(a.text) });
  if (op === "board_remove")
    for (const name of Object.keys(w.disk)) if (name === file || name.startsWith(`${a.board}/`)) delete w.disk[name];
  if (op === "board_pin") return { pin: JSON.parse(w.disk[pin] ?? "null") };
  if (op === "board_keep_pin") w.disk[pin] = JSON.stringify(a.pin);
  if (op === "board_forget_pin") delete w.disk[pin];
  return {};
};
const boardNews = new Set<BoardNews>();
w.landPin = (board, card, runs) => {
  const kept = runs.map((n) => copyOf(all[DRIVE].runs.find((r) => r.run === n)!, curves(n, ["load.w"])));
  w.disk[`${board}/${card}.json`] = JSON.stringify({ runs: kept });
  for (const l of boardNews) l.changed();
};
const listen = () => () => undefined;
const omc = {
  away: false,
  once: disk,
  onBoards: (news: BoardNews) => (boardNews.add(news), () => void boardNews.delete(news)),
  onLine: listen,
  onKept: (fn: (of: string, kept: KeptRuns) => void) => (heard.add(fn), () => void heard.delete(fn)),
  read: async (op: string, a: { run: number; vars: string[]; about?: boolean }) =>
    op === "runs"
      ? Object.entries(all).map(([file, kept]) => ({ file, ...kept }))
      : { ...curves(a.run, a.vars), ...(a.about ? { names: NAMES } : {}) },
} as unknown as OmcClient;

const actions = {
  keptRuns: async () => all,
  onKeptRuns: (fn: (of: string, kept: KeptRuns) => void) => omc.onKept(fn),
  runResult: async (_: string, n: number) => ({
    ...curves(n, NAMES),
    names: NAMES,
    parameters: {},
    units: {},
    kept: all[DRIVE].runs.find((r) => r.run === n),
  }),
  runCurves: async (_: string, n: number, names: string[]) => ({ ...curves(n, names), names: NAMES }),
  runPicture: async (_: string, n: number, name: string) => curves(n, [name]),
  // no run here has a results file: each is drawn from what was read of it
  openRun: () => Promise.reject(new Error("no results file here")),
  pinRun: async () => undefined,
  removeRuns: async () => undefined,
} as unknown as Actions;
const model = { name: "Drive", file: DRIVE, entries: [], params: [], components: [], connections: [], stopTime: 2 };

function Window() {
  const notes = useToasts();
  const { boards, runs, read, startDrag, changePlot } = useBoards({
    omc,
    root: ROOT,
    show: (t) => ((w.toast = t), void notes.show(t)),
    fail: (e) => void notes.show({ title: (e as Error).message }),
  });
  return (
    <div className="win studio frame" style={{ height: "100vh" }}>
      <header className="bar">
        <span className="bend">
          <BoardKey on={boards.on} onToggle={boards.toggle} back="the model" keys="Alt B" />
        </span>
      </header>
      <BoardSwitch
        showBoard={boards.on}
        board={
          <BoardPane
            boards={boards}
            runs={runs}
            read={read}
            root={ROOT}
            hub={false}
            home="/home/ada"
            backTo="Drive"
            sides={[
              { id: "l", name: "Furuta Lab", count: 2, onOpen: boards.close },
              { id: "r", name: "Simulate", onOpen: boards.close },
            ]}
            onPlot={changePlot}
            open={actions.openRun}
          />
        }
      >
        <WithFigure
          actions={actions}
          model={model as unknown as StudioModel}
          models={[{ name: "Drive", file: DRIVE }]}
          keyOf={(of) => of.file ?? of.name}
          mayPin
          onDragOut={startDrag}
        />
      </BoardSwitch>
      <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Window />);
