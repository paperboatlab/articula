// inputRows.test.ts's page: the Simulate pane of a model with inputs. window.held is what the server says a run holds
// them at, window.read() reads the model again (as after an edit), window.runs are the inputs sent with each run.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const w = window as unknown as { held: Record<string, number[]>; read: () => void; runs: unknown[] };
w.held = { u: [5], v: [1, 2, 3], w: [4, 4], on: [1], n: [0] };
w.runs = [];

const actions = {
  heldInputs: async () => w.held,
  simulate: async (_stop: number, inputs: unknown) => {
    w.runs.push(inputs);
    return { t: [0, 1], series: { x: [0, 1] }, names: ["time", "x"] };
  },
} as unknown as Actions;

const root = createRoot(document.getElementById("root")!);
w.read = () => {
  const entries = ["u", "v", "w", "on", "n"].map((name) => ({ name, kind: "input", target: "" }));
  const model = { name: "Motor", entries, params: [], components: [], connections: [] } as unknown as StudioModel;
  root.render(<Simulate actions={actions} model={model} models={["Motor"]} />);
};
w.read();
