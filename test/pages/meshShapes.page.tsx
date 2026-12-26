// meshShapes.test.ts's page: the 3D view on a run with shapes that are files, whose files the test's server
// gives. window.said is what the view says in the Console, window.listed what it has for the messages. ?large=1: an arm in
// millimetres beside a small box.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import type { Shape } from "../../src/viewport3d/shapes.ts";
import { Viewport3D } from "../../src/viewport3d/Viewport3D.tsx";

const w = window as unknown as { said: [string, string][]; listed?: unknown[] };
w.said = [];
const query = new URLSearchParams(location.search);
const theme = query.get("theme") ?? "light";
document.documentElement.dataset.theme = theme;
document.documentElement.dataset.app = "articula";
const at = (ident: string, type: string, x: number, more: Partial<Shape> = {}): Shape => ({
  ident,
  type,
  T: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  r: [x, 0, 0],
  r_shape: [0, 0, 0],
  lengthDir: [1, 0, 0],
  widthDir: [0, 1, 0],
  length: 0.4,
  width: 0.4,
  height: 0.4,
  extra: 0,
  color: [0, 160, 0],
  ...more,
});
const shapes = [
  at("arm.shape", "modelica://Lab/Resources/arm.stl", 0, { file: "0/arm.stl" }),
  at("cap.shape", "modelica://Lab/Resources/cap.obj", 2, { file: "1/cap.obj" }),
  at("old.shape", "modelica://Lab/Resources/old.dxf", 1.2, {
    r: [1.2, 0.4, 0],
    color: [200, 0, 0],
    box: "it is no 3D file of a kind shown here",
  }),
  at("lost.shape", "modelica://Lab/Resources/lost.stl", 40, { why: "no file is there" }),
  at("bad.shape", "modelica://Lab/Resources/bad.stl", 60, { file: "2/bad.stl" }),
];
const large = [
  at("base.shape", "box", 0),
  at("arm.shape", "modelica://Lab/Resources/arm-mm.stl", 0, { file: "3/arm-mm.stl" }),
];
createRoot(document.getElementById("root")!).render(
  <div style={{ width: 800, height: 600, display: "flex", flexDirection: "column" }}>
    <Viewport3D
      run={{ t: [0, 1], series: {}, shapes: query.has("large") ? large : shapes }}
      theme={theme}
      say={(text, level) => void w.said.push([level, text])}
      onMessages={(messages) => void (w.listed = messages)}
    />
  </div>,
);
