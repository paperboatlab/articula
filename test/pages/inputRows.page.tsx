// inputRows.test.ts's page: the Simulate pane of a model with inputs. window.held is what the server says a run holds
// them at, window.off the inputs that are switched off, window.read() reads the model again (as after an edit),
// window.runs are the inputs sent with each run, window.asked how often the server was asked, window.refuse has it
// refuse, window.show(false) puts the pane out of view, window.board reads a model that is a board and nothing else,
// whose pins the server names, and window.plain reads a model with a plain `input Real u(start = 5)` and no entries.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const w = window as unknown as {
  held: Record<string, number[]>;
  off: string[];
  read: () => void;
  board: () => void;
  plain: () => void;
  pins: string[];
  show: (on: boolean) => void;
  runs: unknown[];
  asked: number;
  refuse: boolean;
};
w.asked = 0;
w.held = { u: [5], v: [1, 2, 3], w: [4, 4], on: [1], n: [0] };
w.off = [];
w.runs = [];

const actions = {
  heldInputs: async () => {
    w.asked++;
    if (w.refuse) throw new Error("not done");
    return { inputs: w.held, pins: w.pins };
  },
  simulate: async (_stop: number, inputs: unknown) => {
    w.runs.push(inputs);
    return { t: [0, 1], series: { x: [0, 1] }, names: ["time", "x"] };
  },
} as unknown as Actions;

const root = createRoot(document.getElementById("root")!);
let model: StudioModel;
let inView = true;
const draw = () =>
  root.render(<Simulate actions={actions} model={model} models={[{ name: "Motor" }]} inView={inView} />);
w.show = (on) => {
  inView = on;
  draw();
};
w.read = () => {
  const names = ["u", "v", "w", "on", "n"];
  const entries = names.map((name) => ({ name, kind: "input", target: "" }));
  const components = names.map((name) => ({ name, condition: { text: "useIt", on: !w.off.includes(name) } }));
  model = { name: "Motor", entries, params: [], components, connections: [] } as unknown as StudioModel;
  draw();
};
w.board = () => {
  w.held = { D2: [0], D9: [0] };
  w.pins = ["D2", "D9"];
  const uno = { name: "uno", class: "PaperboatHardware.RoverUno" };
  model = { name: "Motor", entries: [], params: [], components: [uno], connections: [] } as unknown as StudioModel;
  draw();
};
w.plain = () => {
  w.held = { u: [5], c: [2] };
  w.pins = [];
  const vars = [
    { name: "u", type: "Real", variability: "unspecified", causality: "input", visibility: "public" },
    { name: "x", type: "Real", variability: "unspecified", causality: "unspecified", visibility: "public" },
  ];
  model = { name: "Own", entries: [], vars, params: [], components: [], connections: [] } as unknown as StudioModel;
  draw();
};
w.read();
