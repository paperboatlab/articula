// A graphic of the model's own Diagram on the canvas: a text, a rectangle, a line, under the parts. It is selected and
// moved as a part is, by what is drawn of it; the squares at its corners or its points give it another size or shape,
// and a double-click on a text rewords it. One that can't be changed by itself is only drawn.

import { commandKey } from "@paperboatlab/ui";
import { EdgeLabelRenderer, useReactFlow, type Node, type NodeProps } from "@xyflow/react";
import { createContext, useContext, useRef, useState, type CSSProperties } from "react";
import { fontOf, GraphicArt, textSize } from "../icon/art.tsx";
import { boxOf, gripsOf, inGraphic, onDiagram, withPoints } from "../model/drawings.ts";
import type { ArtGraphic, Xy } from "../model/types.ts";
import { GRID, PX_PER_UNIT, snap, toPx, toUnits } from "../store/exprs.ts";

/** `free`: it can be changed. `hue`: that of the whole Diagram (mainHue). */
export type DrawingData = { g: ArtGraphic; hue: number | null; free: boolean };
export type DrawingNode = Node<DrawingData, "drawing">;

/** Half the parts' grid: a frame round some parts stands clear of them. */
export const STEP = GRID / 2;

type Changes = {
  /** An example's diagram (paperboat#75) is looked at, selected, never changed. */
  locked: boolean;
  /** The one that has squares to take: selected, and alone. */
  open: string | null;
  rewording: string | null;
  reshape(id: string, points: Xy[]): Promise<void>;
  /** `words`: null keeps what it says. */
  reword(id: string, words: string | null): void;
};
/** What the canvas lets its wires and its drawings do. */
export const Changing = createContext<Changes>({
  locked: false,
  open: null,
  rewording: null,
  reshape: () => Promise.resolve(),
  reword: () => undefined,
});

/** The graphic's box on the canvas, in its px. A flat line has some height too: a box of none is in every other. */
export function canvasBox(g: ArtGraphic) {
  const { x, y, w, h } = boxOf(g);
  const [left, top] = toPx(x, y);
  const [width, height] = [Math.max(w * PX_PER_UNIT, 8), Math.max(h * PX_PER_UNIT, 8)];
  return { left: left - (width - w * PX_PER_UNIT) / 2, top: top - (height - h * PX_PER_UNIT) / 2, width, height };
}

/** What a press takes it by: its line, wide enough for a hand, what it is filled with, and the box of a text. */
function Press({ g }: { g: ArtGraphic }) {
  const [ox, oy] = g.origin ?? [0, 0];
  const at = `translate(${ox},${-oy}) rotate(${-(g.rotation ?? 0)})`;
  const [x1, y1, x2, y2] = g.extent ?? [0, 0, 0, 0];
  const [x, y, width, height] = [Math.min(x1, x2), -Math.max(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  const all = g.t === "Text" || (g.t !== "Line" && (g.fillPattern ?? "None") !== "None");
  const shape = {
    transform: at,
    fill: "none",
    stroke: "transparent", // with none, Chrome leaves out what is beside a level line
    strokeWidth: 14 / PX_PER_UNIT,
    pointerEvents: (all ? "all" : "stroke") as CSSProperties["pointerEvents"],
  };
  const points = g.points?.map(([px, py]) => `${px},${-py}`).join(" ");
  if (g.t === "Line") return <polyline points={points} {...shape} />;
  if (g.t === "Polygon") return <polygon points={points} {...shape} />;
  if (g.t === "Ellipse")
    return <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} {...shape} />;
  return <rect x={x} y={y} width={width} height={height} {...shape} />;
}

/** The words of a text, typed over where they stand. A line break is written `\n`, as in Modelica. */
function Reword({ g, at, onDone }: { g: ArtGraphic; at: Xy; onDone(words: string | null): void }) {
  const said = g.text ?? "";
  const broken = said.includes("\n");
  const shown = broken ? said.replaceAll("\n", "\\n") : said;
  const done = useRef(false);
  const end = (words: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(!words?.trim() || words === shown ? null : broken ? words.replaceAll("\\n", "\n") : words);
  };
  const [x1, , x2] = g.extent ?? [0, 0, 0, 0];
  return (
    <input
      className="board-deco-edit nodrag nopan"
      style={{
        position: "absolute",
        transform: `translate(-50%, -50%) translate(${at[0]}px, ${at[1]}px) rotate(${-(g.rotation ?? 0)}deg)`,
        width: Math.max(Math.abs(x2 - x1) * PX_PER_UNIT, 60),
        font: `${textSize(g, said) * PX_PER_UNIT}px ${fontOf(g)}`,
        textAlign: g.align === "Left" ? "left" : g.align === "Right" ? "right" : "center",
        pointerEvents: "all",
      }}
      // biome-ignore lint/a11y/noAutofocus: it opens on a double-click, to be typed in
      autoFocus
      aria-label="Text on the diagram"
      defaultValue={shown}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => end(e.currentTarget.value)}
      onKeyDown={(e) => {
        // Save goes on to the window, with what is typed; the other keys are the field's
        if (commandKey(e) && e.key.toLowerCase() === "s") return end(e.currentTarget.value);
        e.stopPropagation();
        if (e.key === "Enter") end(e.currentTarget.value);
        if (e.key === "Escape") end(null);
      }}
    />
  );
}

export function DrawingView({ id, data, selected, positionAbsoluteX, positionAbsoluteY }: NodeProps<DrawingNode>) {
  const { open, rewording, reshape, reword } = useContext(Changing);
  const { screenToFlowPosition } = useReactFlow();
  const [draft, setDraft] = useState<Xy[] | null>(null);
  const grab = useRef<{ i: number; from: ArtGraphic; made: Xy[] | null } | null>(null);
  const g = draft ? withPoints(data.g, draft) : data.g;
  const [stands, is] = [canvasBox(data.g), canvasBox(g)];
  /** A place on the canvas, with the node where a drag has it by now. */
  const place = (p: Xy): Xy => {
    const [x, y] = toPx(...p);
    return [x + positionAbsoluteX - stands.left, y + positionAbsoluteY - stands.top];
  };
  const inside = `translate(${-stands.left},${-stands.top}) scale(${PX_PER_UNIT})`;
  const [left, top] = place(toUnits(is.left, is.top));
  const centre: Xy = [left + is.width / 2, top + is.height / 2];
  const typing = rewording === id;
  return (
    <>
      <svg className="diagram-art" width="1" height="1" aria-hidden="true">
        <g transform={inside} opacity={typing ? 0 : undefined}>
          <GraphicArt g={g} hue={data.hue} />
        </g>
      </svg>
      {data.free && (
        <svg className="diagram-press" width="1" height="1" aria-hidden="true">
          <g transform={inside}>
            <Press g={g} />
          </g>
        </svg>
      )}
      {selected && data.free && (
        <span
          className="diagram-frame"
          style={{ ...is, left: is.left - stands.left, top: is.top - stands.top }}
          aria-hidden="true"
        />
      )}
      {(open === id || draft) && !typing && (
        <EdgeLabelRenderer>
          {gripsOf(g).map(({ p }, i) => {
            const [x, y] = place(onDiagram(g, p));
            const across = (x - centre[0]) * (y - centre[1]) < 0 ? "nesw-resize" : "nwse-resize";
            return (
              <div
                key={i}
                className="wire-bend nodrag nopan"
                style={{
                  transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
                  cursor: g.points ? "move" : across,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  grab.current = { i, from: g, made: null };
                }}
                onPointerMove={(e) => {
                  const held = grab.current;
                  if (!held) return;
                  const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
                  const to = toUnits(snap(at.x, STEP), snap(at.y, STEP));
                  const made = gripsOf(held.from)[held.i]!.to(inGraphic(held.from, to));
                  if (!made) return;
                  held.made = made;
                  setDraft(made);
                }}
                onPointerUp={() => {
                  const made = grab.current?.made;
                  grab.current = null;
                  // drawn so until the model has it, so that it doesn't jump back
                  if (made) void reshape(id, made).finally(() => setDraft(null));
                }}
              />
            );
          })}
        </EdgeLabelRenderer>
      )}
      {typing && (
        <EdgeLabelRenderer>
          <Reword g={g} at={centre} onDone={(words) => reword(id, words)} />
        </EdgeLabelRenderer>
      )}
    </>
  );
}
