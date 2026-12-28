// rotate.test.ts's page: the diagram (Canvas) on an RC circuit, R1 upright and C1 wired to it, with a model that
// only moves parts. window.setPlacement puts C1 anywhere, turned and flipped; R, Shift+R, F and Shift+F turn and flip
// the selected part as on the real canvas (they go to actions.move).
import "@xyflow/react/dist/style.css";
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { ReactFlowProvider } from "@xyflow/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas } from "../../src/canvas/Canvas.tsx";
import { NO_INDEX } from "../../src/library/classIndex.ts";
import type { ArtLayer, ComponentInst, Placement, StudioApi, StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";
import { connectors } from "../fixtures/icons.ts";

document.documentElement.dataset.app = "articula";
document.documentElement.dataset.theme = "dark";
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "html, body, #root { margin: 0; height: 100%; } .canvas { width: 900px; height: 600px; }",
  }),
);
declare global {
  interface Window {
    setPlacement(name: string, at: Placement): void;
    placements(): Record<string, Placement>;
  }
}

const pins = [
  { id: "p", class: "PositivePin", side: "left" as const, at: 50 },
  { id: "n", class: "NegativePin", side: "right" as const, at: 50 },
];
// MSL's Resistor and Capacitor icons, cut down: a body, two leads and the parameter's label under it
const label = (text: string): ArtLayer["g"][number] => ({
  t: "Text",
  extent: [-100, -40, 100, -80],
  text,
  textColor: [0, 0, 255],
});
const resistor: ArtLayer[] = [
  {
    extent: [-100, -100, 100, 100],
    g: [
      {
        t: "Rectangle",
        extent: [-70, 30, 70, -30],
        lineColor: [0, 0, 255],
        fillColor: [255, 255, 255],
        fillPattern: "Solid",
      },
      {
        t: "Line",
        points: [
          [-90, 0],
          [-70, 0],
        ],
        color: [0, 0, 255],
      },
      {
        t: "Line",
        points: [
          [70, 0],
          [90, 0],
        ],
        color: [0, 0, 255],
      },
      label("R=%R"),
    ],
  },
];
const capacitor: ArtLayer[] = [
  {
    extent: [-100, -100, 100, 100],
    g: [
      {
        t: "Line",
        points: [
          [-6, 28],
          [-6, -28],
        ],
        color: [0, 0, 255],
        thickness: 0.5,
      },
      {
        t: "Line",
        points: [
          [6, 28],
          [6, -28],
        ],
        color: [0, 0, 255],
        thickness: 0.5,
      },
      {
        t: "Line",
        points: [
          [-90, 0],
          [-6, 0],
        ],
        color: [0, 0, 255],
      },
      {
        t: "Line",
        points: [
          [6, 0],
          [90, 0],
        ],
        color: [0, 0, 255],
      },
      label("C=%C"),
    ],
  },
];
const part = (name: string, cls: string, art: ArtLayer[], param: string, placement: Placement): ComponentInst => ({
  name,
  class: `Modelica.Electrical.Analog.Basic.${cls}`,
  params: {},
  defaults: { [param]: "1" },
  placement,
  icon: { g: [], ports: pins },
  art,
  ports: pins,
});

const start: StudioModel = {
  name: "RC",
  components: [
    part("R1", "Resistor", resistor, "R", { x: 200, y: 160, rotation: 0 }),
    part("C1", "Capacitor", capacitor, "C", { x: 480, y: 360, rotation: 90 }),
  ],
  connections: [
    { a: "R1.n", b: "C1.p" },
    { a: "C1.n", b: "R1.p" },
  ],
  params: [],
  entries: [],
  connectors,
};

function Page() {
  const [model, setModel] = useState(start);
  const [selection, select] = useState<string[]>([]);
  const move = (name: string, to: Placement) =>
    setModel((m) => ({ ...m, components: m.components.map((c) => (c.name === name ? { ...c, placement: to } : c)) }));
  window.setPlacement = move;
  window.placements = () => Object.fromEntries(model.components.map((c) => [c.name, c.placement]));
  const api = { model, selection, select } as unknown as StudioApi;
  const actions = {
    centre: { current: null },
    notice: { text: "", failed: false },
    say: () => {},
    move: async (moves: [string, Placement][]) => {
      for (const [name, to] of moves) move(name, to);
    },
    bend: async () => {},
  } as unknown as Actions;
  return (
    <div style={{ width: 900, height: 600 }}>
      <ReactFlowProvider>
        <Canvas api={api} actions={actions} classes={NO_INDEX} onOpen={() => {}} onEdit={() => {}} />
      </ReactFlowProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
