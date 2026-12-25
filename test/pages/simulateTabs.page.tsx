// simulateTabs.test.ts's page: the Simulate pane with a fake omc; window.show(name) is a tab switch to that model.
// Motor's run completes with emf.w, Tank's stops in its initialization.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { Of } from "../../src/omc/omc.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

// Tank's run ends when the test says (window.release()), so a tab can change while it runs
let release = () => undefined as void;
const actions = {
  simulate: async (_t: number, _i: unknown, _s: unknown, _o: unknown, { model }: Of) =>
    model === "Tank"
      ? (await new Promise<void>((ok) => (release = ok)),
        {
          t: [],
          series: {},
          names: [],
          failure: { kind: "init", text: "Failed to solve the initialization problem.", log: "" },
          kept: { run: 1, at: 0, ms: 9, start: 0, stop: 1, rows: 0, over: {}, failure: { kind: "init" } },
        })
      : {
          t: [0, 1],
          series: { "emf.w": [0, 1] },
          names: ["time", "emf.w"],
          kept: { run: 1, at: 0, ms: 12, start: 0, stop: 1, rows: 2, over: {} },
        },
  runPicture: async () => ({ t: [0, 1], series: { "emf.w": [0, 1] } }),
  cancelSimulate: async () => undefined,
} as unknown as Actions;
const w = window as unknown as {
  show: (name: string) => void;
  stops: (string | null)[];
  runs: (string | null)[];
  release: () => void;
};
w.stops = [];
w.runs = []; // whose run the App was handed (the 3D view's, Export's): Tank's stops, Motor's completes
w.release = () => release();
const root = createRoot(document.getElementById("root")!);
w.show = (name) =>
  root.render(
    <WithFigure
      actions={actions}
      model={{ name, entries: [], params: [], components: [], connections: [] } as unknown as StudioModel}
      models={[{ name: "Motor" }, { name: "Tank" }]}
      onStop={(f) => w.stops.push(f?.text ?? null)}
      onRun={(r) => void w.runs.push(r ? (r.failure ? "Tank" : "Motor") : null)}
    />,
  );
w.show("Motor");
