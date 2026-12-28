// drawings.test.ts's page: the diagram (Canvas) of a model with one part and graphics of its own, and a model that
// takes their changes as the store does. window.graphics says what the model has by now.
import "@xyflow/react/dist/style.css";
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { commandKey } from "@paperboatlab/ui";
import { ReactFlowProvider } from "@xyflow/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas } from "../../src/canvas/Canvas.tsx";
import { NO_INDEX } from "../../src/library/classIndex.ts";
import { withPoints } from "../../src/model/drawings.ts";
import type { ArtGraphic, Placement, StudioApi, StudioModel, Xy } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";

document.documentElement.dataset.app = "articula";
document.documentElement.dataset.theme = "dark";
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "html, body, #root { margin: 0; height: 100%; } .canvas { width: 900px; height: 600px; }",
  }),
);
declare global {
  interface Window {
    graphics(): { g: ArtGraphic[]; part: Placement; selection: string[]; opened: string[] };
    /** The words of the third graphic at each Ctrl S that came to the window. */
    saved: string[];
    /** How long the model takes to have new words, in ms. */
    slow: number;
    /** The graphics as somebody else wrote them by now; null: a reading that has none. */
    theirs(g: ArtGraphic[] | null): void;
    /** What the canvas said to the person. */
    said: string[];
  }
}

const opened: string[] = [];
window.saved = [];
window.slow = 0;
window.said = [];
/** What was asked last: a save waits for it, as the store's does. */
let asked: Promise<unknown> = Promise.resolve();
window.addEventListener("keydown", (e) => {
  if (!commandKey(e) || e.key !== "s") return;
  e.preventDefault();
  void asked.then(() => window.setTimeout(() => window.saved.push(window.graphics().g[2]!.text!), 50));
});
const FRAME: ArtGraphic = { t: "Rectangle", extent: [-100, 60, 100, -60], lineColor: [0, 0, 255] };
const PLATE: ArtGraphic = { ...FRAME, extent: [120, 60, 180, 0], fillColor: [255, 200, 0], fillPattern: "Solid" };
const NOTE: ArtGraphic = { t: "Text", extent: [-60, 50, 60, 30], text: "The plant" };
const LINE: ArtGraphic = {
  t: "Line",
  points: [
    [-60, -40],
    [60, -40],
  ],
};
const FAR: ArtGraphic = { t: "Text", extent: [330, -150, 450, -170], text: "Far away" };

const model = (g: ArtGraphic[], placement: Placement): StudioModel => ({
  name: "Drawn",
  components: [{ name: "b", class: "Gain", params: {}, placement, icon: { g: [], ports: [] }, ports: [] }],
  connections: [],
  params: [],
  entries: [],
  connectors: {},
  diagram: [{ extent: [-100, -100, 100, 100], g: g.map((one, at) => ({ ...one, at })) }],
  ...(location.hash === "#fixed" ? {} : { drawn: g.map((one) => JSON.stringify(one)) }),
});

function Page() {
  const [g, setG] = useState([FRAME, PLATE, NOTE, LINE, FAR]);
  const [part, setPart] = useState<Placement>({ x: 0, y: 0, rotation: 0 });
  const [selection, select] = useState<string[]>([]);
  const [unread, setUnread] = useState(false);
  window.graphics = () => ({ g, part, selection, opened });
  window.theirs = (all) => {
    setUnread(!all);
    if (all) setG(all);
  };
  const each = (at: number, to: (one: ArtGraphic) => ArtGraphic) =>
    setG((all) => all.map((one, i) => (i === at ? to(one) : one)));
  const api = {
    model: unread ? { ...model([], part), diagram: undefined, drawn: undefined } : model(g, part),
    selection,
    select,
    ...(location.hash === "#example" ? { readOnly: "An example" } : {}),
  } as unknown as StudioApi;
  const actions = {
    centre: { current: null },
    notice: { text: "", failed: false },
    say: (words: string) => window.said.push(words),
    move: async (moves: [string, Placement][], drawings: [number, Xy][] = []) => {
      for (const [, to] of moves) setPart(to);
      for (const [at, [dx, dy]] of drawings)
        each(at, (one) => ({ ...one, origin: [(one.origin?.[0] ?? 0) + dx, (one.origin?.[1] ?? 0) + dy] }));
    },
    redraw: (at: number, to: { points: Xy[] } | { text: string }) =>
      (asked = new Promise((r) => setTimeout(r, window.slow)).then(() =>
        each(at, (one) => ("text" in to ? { ...one, ...to } : withPoints(one, to.points))),
      )),
    remove: async (_: string[], __: unknown, drawings: number[] = []) => {
      setG((all) => all.filter((___, i) => !drawings.includes(i)));
      select([]);
    },
    draw: async (_: string, x: number, y: number) => {
      setG((all) => [...all, { t: "Text", extent: [x, y, x + 60, y - 10], text: "A note" }]);
      return g.length;
    },
    bend: async () => {},
  } as unknown as Actions;
  return (
    <div style={{ width: 900, height: 600 }}>
      <ReactFlowProvider>
        <Canvas
          api={api}
          actions={actions}
          classes={NO_INDEX}
          onOpen={(name) => opened.push(name)}
          onEdit={(name) => opened.push(name)}
        />
      </ReactFlowProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
