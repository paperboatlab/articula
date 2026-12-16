// selectFit.test.ts's page: the Icon tab's panel (a pin on the bottom side) and the 3D view's bar, each in a column
// as wide as a narrow one on screen (330 px), at interface scale ?scale= (CSS zoom on <html>, as useScale sets it).
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@xyflow/react/dist/style.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { StudioContext, type StudioApi } from "../../src/model/types.ts";
import { IconEditorProvider } from "../../src/icon/editor.tsx";
import { IconPanel } from "../../src/icon/IconPanel.tsx";
import { Viewport3D } from "../../src/viewport3d/Viewport3D.tsx";

const scale = Number(new URLSearchParams(location.search).get("scale") ?? 1);
document.documentElement.style.zoom = String(scale);
document.documentElement.dataset.app = "articula";
const api = {
  selection: [],
  status: { state: "ready" },
  model: {
    name: "Tank",
    entries: [{ name: "p", kind: "connector", class: "FluidPort" }],
    params: [],
    connectors: {},
    connections: [],
    components: [],
    icon: { w: 40, h: 40, g: [], ports: [{ id: "p", side: "bottom", at: 50 }] },
  },
} as unknown as StudioApi;
// one box: the 3D view draws its bar only for a run with shapes
const box = {
  ident: "box",
  type: "box",
  T: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  r: [0, 0, 0],
  r_shape: [0, 0, 0],
  lengthDir: [1, 0, 0],
  widthDir: [0, 1, 0],
  length: 1,
  width: 0.2,
  height: 0.2,
  extra: 0,
  color: [0, 0, 255],
};
const stage = { width: 330 / scale, height: 880 / scale, display: "flex", flexDirection: "column" } as const;
createRoot(document.getElementById("root")!).render(
  <div style={{ display: "flex", gap: 20 }}>
    <div style={stage}>
      <StudioContext.Provider value={api}>
        <ReactFlowProvider>
          <IconEditorProvider failed={() => undefined}>
            <IconPanel />
          </IconEditorProvider>
        </ReactFlowProvider>
      </StudioContext.Provider>
    </div>
    <div style={stage}>
      <Viewport3D run={{ t: [0, 1], series: {}, shapes: [box] }} theme="light" />
    </div>
  </div>,
);
