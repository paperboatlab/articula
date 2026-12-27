// view3dKeys.test.ts's page: the View switch over the 3D view of a one-box run, as the stage has them.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { Segmented } from "@paperboatlab/ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Viewport3D } from "../../src/viewport3d/Viewport3D.tsx";

document.documentElement.dataset.app = "articula";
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
// it begins after 0, as a model with a StartTime runs
const run = { t: [5, 105], series: {}, shapes: [box] };

function Page() {
  const [view, setView] = useState<"text" | "3d">("text");
  return (
    <div style={{ height: 500, width: 800, display: "flex", flexDirection: "column" }}>
      <Segmented
        label="View"
        value={view}
        onChange={setView}
        options={[
          { value: "text", label: "Text" },
          { value: "3d", label: "3D" },
        ]}
      />
      {view === "3d" && <Viewport3D run={run} theme="light" />}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
