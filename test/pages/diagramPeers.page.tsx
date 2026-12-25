// diagramPeers.test.ts's page: the diagram of one model in two windows of an in-memory shared hub. window.showDiagram(id, on)
// hides a window's diagram, as its Text view does; window.leaves() closes Jonas's.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@xyflow/react/dist/style.css";
import "../../src/styles.css";
import { ReactFlowProvider } from "@xyflow/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas } from "../../src/canvas/Canvas.tsx";
import { NO_INDEX } from "../../src/library/classIndex.ts";
import { liveText } from "../../src/live/liveText.ts";
import type { LiveFile } from "../../src/live/types.ts";
import type { ArtGraphic, ComponentInst, StudioApi, StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";
import { connectors } from "../fixtures/icons.ts";
import { memoryHub } from "./liveMemory.ts";

document.documentElement.dataset.app = "articula";
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "html, body { margin: 0; } .canvas { width: 700px; height: 440px; }",
  }),
);
declare global {
  interface Window {
    showDiagram(id: string, on: boolean): void;
    leaves(): void;
  }
}

const FILE = "Arm.mo";
const hub = memoryHub({ [FILE]: "model Arm\nend Arm;\n" });
const mira = liveText(FILE, hub.window(FILE, "Mira", 1)),
  jonas = liveText(FILE, hub.window(FILE, "Jonas", 4));
setInterval(() => void hub.settle(), 20);

const ports = [
  { id: "p", class: "PositivePin", side: "left" as const, at: 50 },
  { id: "n", class: "NegativePin", side: "right" as const, at: 50 },
];
const part = (name: string, x: number, y: number): ComponentInst => ({
  ...{ name, class: "Modelica.Electrical.Analog.Basic.Resistor", params: {}, defaults: {}, ports },
  ...{ placement: { x, y, rotation: 0 }, icon: { g: [], ports } },
});
const note: ArtGraphic = { t: "Text", at: 0, extent: [145, -70, 215, -52], text: "The supply" };
const model: StudioModel = {
  ...{ name: "Arm", file: `/Furuta Lab/${FILE}`, params: [], entries: [], connectors },
  components: [part("R1", 200, 160), part("R2", 480, 160)],
  connections: [{ a: "R1.n", b: "R2.p" }],
  diagram: [{ extent: [-100, -100, 100, 100], g: [note] }],
  drawn: ["Text()"],
};

function Window({ id, live }: { id: string; live: LiveFile }) {
  const [selection, select] = useState<string[]>([]);
  const api = { model, selection, select } as unknown as StudioApi;
  const actions = {
    ...{ live, centre: { current: null } },
    ...{ notice: { text: "", failed: false }, say: () => {}, move: async () => {} },
  };
  return (
    <ReactFlowProvider>
      <Canvas
        api={api}
        actions={actions as unknown as Actions}
        classes={NO_INDEX}
        onOpen={() => {}}
        onEdit={() => {}}
      />
      <span hidden>{id}</span>
    </ReactFlowProvider>
  );
}
function Page() {
  const [hidden, setHidden] = useState<string[]>([]);
  const [there, setThere] = useState(true);
  window.showDiagram = (id, on) => setHidden((was) => (on ? was.filter((one) => one !== id) : [...was, id]));
  window.leaves = () => setThere(false);
  return (
    <>
      <div id="mira" hidden={hidden.includes("mira")}>
        <Window id="mira" live={mira} />
      </div>
      <div id="jonas" hidden={hidden.includes("jonas")}>
        {there && <Window id="jonas" live={jonas} />}
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
