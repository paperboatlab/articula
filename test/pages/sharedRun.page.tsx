// sharedRun.test.ts's page: the Simulate pane in a shared hub, with a fake server: window.hear(run) is a run message,
// Motor's tab is the only one open. A run this window asks for waits for window.fail(why). window.keep(n, who, over) is a
// run the server kept and tells every page of, stopped at a time or not; window.curves has those asked for by their variables.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { KeptRun, KeptRuns, SharedRun } from "../../src/omc/omc.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

const w = window as unknown as {
  hear: (run: SharedRun) => void;
  fail: (why: string) => void;
  cancels: (number | null)[];
  results: number[];
  curves: [number, string[]][];
  keep: (n: number, who: string, over?: Record<string, number>, stoppedAt?: number) => void;
  line: (up: boolean) => void;
  owners: (string | null)[];
  toasts: string[];
};
w.cancels = [];
w.results = []; // the runs whose results were asked for
w.curves = [];
w.owners = []; // what the notch was told: whose run this window watches
w.toasts = [];

// two before this window came
const row = (run: number, who: string, over = {}): KeptRun => ({
  run,
  at: 0,
  ms: 40 + run,
  start: 0,
  stop: 40,
  rows: 2,
  over,
  who: { name: who, color: 2 },
  mine: who === "You",
});
let list = [row(1, "Ada"), row(2, "You", { J: 0.3 })];
const curves = (n: number) => ({ "emf.w": [0, n], "emf.tau": [n, 0] });

const actions = {
  simulate: () => new Promise((_, no) => (w.fail = (why) => no(new Error(why)))),
  cancelSimulate: async (run?: number) => void w.cancels.push(run ?? null),
  onSharedRun: (fn: (run: SharedRun) => void) => {
    w.hear = fn;
    return () => undefined;
  },
  onSharedLine: (fn: (up: boolean) => void) => {
    w.line = fn;
    return () => undefined;
  },
  keptRuns: async () => ({ Motor: { runs: list, next: list.length + 1 } }),
  onKeptRuns: (fn: (model: string, kept: KeptRuns) => void) => {
    w.keep = (n, who, over, time) => {
      const failure = typeof time === "number" ? { failure: { kind: "stopped", time } } : {};
      list = [...list, { ...row(n, who, over), ...failure }];
      fn("Motor", { runs: list, next: n + 1 });
    };
    return () => undefined;
  },
  runResult: async (_: string, n: number) => {
    w.results.push(n);
    const kept = list.find((r) => r.run === n);
    return { t: [0, 1], series: curves(n), names: ["emf.w", "emf.tau"], kept, failure: kept?.failure };
  },
  runPicture: async (_: string, n: number) => ({ t: [0, 40], series: curves(n) }),
  runCurves: async (_: string, n: number, vars: string[]) => {
    w.curves.push([n, vars]);
    return { t: [0, 1], series: Object.fromEntries(Object.entries(curves(n)).filter(([v]) => vars.includes(v))) };
  },
} as unknown as Actions;

createRoot(document.getElementById("root")!).render(
  <WithFigure
    actions={actions}
    model={{ name: "Motor", entries: [], params: [], components: [], connections: [] } as unknown as StudioModel}
    models={[{ name: "Motor" }]}
    onWatch={(o) => void w.owners.push(o?.label ?? null)}
    onToast={(t) => (w.toasts.push(t.title), 1)}
  />,
);
