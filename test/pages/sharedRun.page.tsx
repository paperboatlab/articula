// sharedRun.test.ts's page: the Simulate pane in a shared hub, with a fake server: window.hear(run) is a run message,
// Motor's tab is the only one open. A run this window asks for waits for window.fail(why).
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { SharedRun } from "../../src/omc/omc.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const w = window as unknown as {
  hear: (run: SharedRun) => void;
  fail: (why: string) => void;
  cancels: (number | null)[];
  results: number[];
  owners: (string | null)[];
  toasts: string[];
};
w.cancels = [];
w.results = []; // the runs whose results were asked for
w.owners = []; // what the notch was told: whose run this window watches
w.toasts = [];

const actions = {
  simulate: () => new Promise((_, no) => (w.fail = (why) => no(new Error(why)))),
  cancelSimulate: async (run?: number) => void w.cancels.push(run ?? null),
  onSharedRun: (fn: (run: SharedRun) => void) => {
    w.hear = fn;
    return () => undefined;
  },
  sharedResult: async (n: number) => {
    w.results.push(n);
    return { t: [0, 1], series: { "emf.w": [0, n] }, names: ["time", "emf.w"] };
  },
} as unknown as Actions;

createRoot(document.getElementById("root")!).render(
  <Simulate
    actions={actions}
    model={{ name: "Motor", entries: [], params: [], components: [], connections: [] } as unknown as StudioModel}
    models={[{ name: "Motor" }]}
    onWatch={(o) => void w.owners.push(o?.label ?? null)}
    onToast={(t) => (w.toasts.push(t.title), 1)}
  />,
);
