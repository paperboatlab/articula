// The stage's Icon view: the model's own look, drawn on the canvas like OMEdit's icon editor.
// Select and drag to move (Shift or Ctrl chooses several); pick a tool and drag to draw; the corner handles resize.
// The tools, layers and connector pins are in the right panel (IconPanel); while it is closed, a small bar at the top
// of the canvas holds the drawing tools and Save. Saving writes Icon(graphics = …).

import { type PointerEvent as ReactPointerEvent, useRef } from "react";
import {
  CELL,
  CORNER,
  DASH,
  FILL,
  FONT,
  STROKE,
  WEIGHT,
  type IconPort,
  type Prim,
  type Pt,
} from "@paperboatlab/ui/canvas";
import { ToolBar } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import { plateExtent } from "../store/read.ts";
import { textHeight, unitOn } from "./art.tsx";
import { type Tool, useIconEditor } from "./editor.tsx";
import {
  movePrims,
  plateSizeKey,
  primBounds,
  primFromDrag,
  resizePrim,
  setPortPlacement,
  snapTo5,
  type PrimStyle,
} from "./look.ts";
import { DrawingTools, SaveKey } from "./tools.tsx";

type Drag =
  | { kind: "create"; tool: Exclude<Tool, "select" | "pin">; start: Pt; style: PrimStyle }
  | { kind: "move"; which: number[]; start: Pt; orig: Prim[] }
  | { kind: "resize"; index: number; corner: "nw" | "ne" | "sw" | "se"; orig: Prim };

const GRID_STEPS = Array.from({ length: 21 }, (_, i) => i * 5);
const HANDLES: ("nw" | "ne" | "sw" | "se")[] = ["nw", "ne", "sw", "se"];

/** `closed`: the right panel is closed, so the canvas holds the drawing tools and Save. */
export function IconView({ closed = false }: { closed?: boolean }) {
  const api = useStudio();
  const {
    draft,
    ports,
    picked,
    setPicked,
    port,
    setPort,
    tool,
    grid,
    snap,
    preview,
    previewRef,
    setPreview,
    ...editor
  } = useIconEditor();
  const { change, drags, settle } = editor;
  const drag = useRef<Drag | null>(null);
  const dragPort = useRef<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const selected = picked.at(-1) ?? -1;
  const selectedPrim = draft.g[selected];
  const shortModel = api.model.name.split(".").pop() ?? api.model.name;
  const point = (e: ReactPointerEvent<SVGElement>): Pt => {
    const svg = svgRef.current;
    if (!svg) return [50, 50];
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
    return snap ? [snapTo5(x), snapTo5(y)] : [x, y];
  };

  const styleOf = (prim: Prim | undefined): PrimStyle => ({
    stroke: prim?.stroke ?? "ink",
    weight: prim?.weight ?? "normal",
    dash: prim?.dash ?? "solid",
    fill: prim?.fill ?? "none",
    ...(prim?.t === "rect" ? { corner: prim.corner ?? "0" } : {}),
    ...(prim?.t === "text" ? { font: prim.font ?? "sans", size: prim.size ?? 12 } : {}),
  });

  const edgeOf = (at: Pt): { side: IconPort["side"]; along: number } => {
    const [x, y] = at;
    const edge = Math.min(x, 100 - x, y, 100 - y);
    const side: IconPort["side"] = edge === x ? "left" : edge === 100 - x ? "right" : edge === y ? "top" : "bottom";
    return { side, along: side === "left" || side === "right" ? y : x };
  };

  const placePort = (at: Pt) => {
    const id = port ?? ports[0]?.id;
    if (!id) return;
    const { side, along } = edgeOf(at);
    change((icon) => setPortPlacement(icon, api.model.entries, id, side, along));
    setPort(id);
  };

  const onCanvasDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const at = point(e);
    if (tool === "select") {
      setPicked([]);
      return;
    }
    if (tool === "pin") {
      placePort(at);
      return;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { kind: "create", tool, start: at, style: styleOf(selectedPrim) };
    setPreview(primFromDrag(tool, at, at, styleOf(selectedPrim)));
  };

  const onShapeDown = (e: ReactPointerEvent<SVGElement>, index: number) => {
    if (tool !== "select") return; // let the canvas start the chosen tool
    e.stopPropagation();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      setPicked((now) => (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]));
      return;
    }
    // one of several chosen: they move together
    const which = picked.includes(index) ? picked : [index];
    setPicked([...which.filter((i) => i !== index), index]);
    svgRef.current?.setPointerCapture?.(e.pointerId);
    drag.current = { kind: "move", which, start: point(e), orig: structuredClone(draft.g) };
  };

  const onHandleDown = (e: ReactPointerEvent<SVGElement>, index: number, corner: "nw" | "ne" | "sw" | "se") => {
    e.stopPropagation();
    const prim = draft.g[index];
    if (!prim) return;
    svgRef.current?.setPointerCapture?.(e.pointerId);
    drag.current = { kind: "resize", index, corner, orig: structuredClone(prim) };
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const at = point(e);
    // a connector's pin is dragged on its own: no shape's drag goes with it
    const id = dragPort.current;
    if (id) {
      const { side, along } = edgeOf(at);
      drags((icon) => setPortPlacement(icon, api.model.entries, id, side, along));
      return;
    }
    const d = drag.current;
    if (!d) return;
    if (d.kind === "create") {
      setPreview(primFromDrag(d.tool, d.start, at, d.style));
      return;
    }
    if (d.kind === "move") {
      const g = movePrims(d.orig, d.which, at[0] - d.start[0], at[1] - d.start[1]);
      drags((icon) => ({ ...icon, g }));
      return;
    }
    drags((icon) => ({ ...icon, g: icon.g.map((p, i) => (i === d.index ? resizePrim(d.orig, d.corner, at) : p)) }));
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    dragPort.current = null;
    settle();
    if (d?.kind === "create") {
      const made = previewRef.current;
      setPreview(null);
      if (made) {
        change((icon) => ({ ...icon, g: [...icon.g, made] }));
        setPicked([draft.g.length]);
      }
    }
  };

  // The stage has the plate's shape (the 0..100 grid stretches to it, as on the canvas): the long
  // side is 100 units, X and Y take grid coordinates there.
  const [iw, ih] = [CELL.w * (draft.w ?? 1) - 16, CELL.h * (draft.h ?? 1) - 16];
  const [VW, VH] = [(100 * iw) / Math.max(iw, ih), (100 * ih) / Math.max(iw, ih)];
  const X = (x: number) => +((x * VW) / 100).toFixed(2);
  const Y = (y: number) => +((y * VH) / 100).toFixed(2);
  // a text is as high here as the diagram draws it on the plate (IconArt), in the coordinates the icon is saved in
  const { icon, iconExtent } = api.model;
  const extent = (plateSizeKey(icon) === plateSizeKey(draft) && iconExtent) || plateExtent(draft);
  const unit = (unitOn(extent, iw + 16, ih + 16) * 100) / Math.max(iw, ih);

  const drawPrim = (p: Prim, idx: number, ghost = false) => {
    const stroke = STROKE[p.stroke ?? "ink"];
    const strokeWidth = WEIGHT[p.weight ?? "normal"];
    const common = {
      stroke,
      strokeWidth,
      strokeDasharray: DASH[p.dash ?? "solid"],
      strokeLinecap: "round" as const,
      strokeLinejoin: "round" as const,
      onPointerDown: (e: ReactPointerEvent<SVGElement>) => onShapeDown(e, idx),
      style: { cursor: tool === "select" ? "move" : "crosshair", pointerEvents: ghost ? ("none" as const) : undefined },
      opacity: ghost ? 0.55 : 1,
    };
    const fill = FILL[p.fill ?? "none"];
    switch (p.t) {
      case "line":
        return <polyline key={idx} {...common} fill="none" points={p.p.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")} />;
      case "poly":
        return <polygon key={idx} {...common} fill={fill} points={p.p.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")} />;
      case "rect":
        return (
          <rect
            key={idx}
            {...common}
            fill={fill}
            x={X(p.x)}
            y={Y(p.y)}
            width={X(p.w)}
            height={Y(p.h)}
            rx={CORNER[p.corner ?? "0"]}
          />
        );
      case "ellipse":
        return (
          <ellipse
            key={idx}
            {...common}
            fill={fill}
            cx={X(p.x + p.w / 2)}
            cy={Y(p.y + p.h / 2)}
            rx={X(p.w / 2)}
            ry={Y(p.h / 2)}
          />
        );
      case "arc": {
        const [cx, cy, rx, ry] = [p.x + p.w / 2, p.y + p.h / 2, p.w / 2, p.h / 2];
        const at = (a: number) =>
          `${X(cx + rx * Math.cos((a * Math.PI) / 180))},${Y(cy - ry * Math.sin((a * Math.PI) / 180))}`;
        const sweep = (((p.a1 - p.a0) % 360) + 360) % 360;
        return (
          <path
            key={idx}
            {...common}
            fill={fill}
            d={`M${at(p.a0)}A${X(rx)},${Y(ry)} 0 ${sweep > 180 ? 1 : 0} 0 ${at(p.a1)}`}
          />
        );
      }
      case "text":
        return (
          <text
            key={idx}
            x={X(p.x)}
            y={Y(p.y)}
            fill={stroke}
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily={FONT[p.font ?? "sans"]}
            fontSize={+(textHeight(p.size ?? 12) * unit).toFixed(2)}
            style={{
              cursor: tool === "select" ? "move" : "crosshair",
              opacity: ghost ? 0.55 : 1,
              pointerEvents: ghost ? "none" : undefined,
            }}
            onPointerDown={(e) => onShapeDown(e, idx)}
          >
            {p.s}
          </text>
        );
    }
  };

  const box = selectedPrim ? primBounds(selectedPrim) : null;
  const portAt = (p: IconPort): Pt =>
    p.side === "left" ? [0, p.at] : p.side === "right" ? [100, p.at] : p.side === "top" ? [p.at, 0] : [p.at, 100];

  return (
    <section className="icon-view" aria-label={`${shortModel} icon`}>
      <div className={`icon-canvas${tool === "select" ? " select" : ""}`}>
        {closed && (
          <ToolBar label="Drawing tools">
            <DrawingTools />
            <span className="sep" />
            <SaveKey />
          </ToolBar>
        )}
        <svg
          ref={svgRef}
          className="icon-stage"
          viewBox={`0 0 ${VW} ${VH}`}
          style={{ ["--ar" as string]: iw / ih }}
          aria-label="Icon canvas, 0 to 100"
          onPointerDown={onCanvasDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {grid &&
            GRID_STEPS.flatMap((gx) =>
              GRID_STEPS.map((gy) => (
                <circle
                  key={`${gx}-${gy}`}
                  className="studio-look-grid-dot"
                  cx={X(gx)}
                  cy={Y(gy)}
                  r={gx % 25 === 0 && gy % 25 === 0 ? 0.9 : 0.45}
                />
              )),
            )}
          {draft.g.map((p, idx) => drawPrim(p, idx))}
          {preview && drawPrim(preview, -1, true)}
          {ports.map((p) => {
            const [x, y] = portAt(p);
            return (
              <rect
                key={p.id}
                className={`icon-port${port === p.id ? " on" : ""}`}
                x={X(x) - 2.4}
                y={Y(y) - 2.4}
                width={4.8}
                height={4.8}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setPort(p.id);
                  dragPort.current = p.id;
                  svgRef.current?.setPointerCapture?.(e.pointerId);
                }}
              >
                <title>
                  {p.id} · {p.side} {p.at}
                </title>
              </rect>
            );
          })}
          {picked.map((i) => {
            const b = primBounds(draft.g[i]!);
            return (
              <rect key={i} className="studio-look-sel-box" x={X(b.x)} y={Y(b.y)} width={X(b.w)} height={Y(b.h)} />
            );
          })}
          {box &&
            picked.length === 1 &&
            selectedPrim &&
            (selectedPrim.t === "rect" || selectedPrim.t === "ellipse" || selectedPrim.t === "arc") &&
            HANDLES.map((corner) => {
              const hx = corner.includes("w") ? box.x : box.x + box.w;
              const hy = corner.includes("n") ? box.y : box.y + box.h;
              return (
                <rect
                  key={corner}
                  className="icon-handle"
                  x={X(hx) - 1.8}
                  y={Y(hy) - 1.8}
                  width={3.6}
                  height={3.6}
                  onPointerDown={(e) => onHandleDown(e, selected, corner)}
                />
              );
            })}
        </svg>
        {tool === "pin" && (
          <span className="icon-hint">
            {ports.length ? `${port ?? ports[0]?.id}: click an edge` : "Add an input or output in Variables first"}
          </span>
        )}
      </div>
    </section>
  );
}
