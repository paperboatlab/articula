// Arrange: room made where parts stand on one another or on names, the kit's arrangeRoom over what the canvas measured.
// Pure: what it answers is what to write into the class, and nothing where no part stands on another.

import { arrangeRoom, type Point, type RoomBlock, type RoomWire } from "@paperboatlab/ui/canvas";
import { inGraphic, onDiagram, pointsOf } from "../model/drawings.ts";
import type { Connection, Placement, StudioModel, Xy } from "../model/types.ts";
import { isNamed, snap, toPx, toUnits } from "../store/exprs.ts";

/** A drawn wire: its parts and ports as the canvas has them, from the end its line starts at on screen. */
export type DrawnWire = Omit<RoomWire, "points"> & { wire: Connection; flipped: boolean };
/** The diagram as the canvas measured it. */
export type Drawn = { blocks: readonly RoomBlock[]; wires: readonly DrawnWire[] };

export type Plan = {
  moves: [name: string, to: Placement][];
  /** Wires to draw through other points, each from its `a` end. */
  lines: [wire: Connection, line: Point[]][];
  /** The model's own graphics that move with the drawing, by their place in the Diagram. */
  drawings: [at: number, points: Xy[]][];
};

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const alike = (a: readonly Point[], b: readonly Point[]) =>
  a.length === b.length && a.every(([x, y], i) => near(x, b[i]![0]) && near(y, b[i]![1]));

/** The model's own graphics that can be changed by themselves, each by the points that place it, on the canvas. */
const marksOf = ({ diagram = [], drawn }: StudioModel) =>
  diagram
    .flatMap((layer) => layer.g)
    .filter((g) => drawn && g.at !== undefined && (g.points || g.extent))
    .map((g) => ({ at: g.at!, g, points: pointsOf(g).map((p): Point => toPx(...onDiagram(g, p))) }));

/** What Arrange changes of `model` as the canvas drew it, null for nothing. A part with no place yet gets one. */
export function arrangePlan(model: StudioModel, { blocks, wires }: Drawn): Plan | null {
  // the wire's own line from the end it is drawn from
  const lines = new Map(
    wires.flatMap((w) => {
      const line = w.wire.line;
      return line ? [[w.id, w.flipped ? [...line].reverse() : line] as const] : [];
    }),
  );
  const marks = marksOf(model);
  const room = arrangeRoom({
    blocks,
    wires: wires.map(({ wire: _, flipped: __, ...w }) => ({
      ...w,
      ...(lines.has(w.id) && { points: lines.get(w.id) }),
    })),
    // a text is told as such: it stays by the arrow or the box it stands by
    marks: marks.map((m) => ({ id: String(m.at), points: m.points, text: m.g.t === "Text" })),
  });
  const moved = new Map(
    blocks.map((b) => {
      const to = room?.blocks.get(b.id);
      return [b.id, { x: to ? to.x - b.x : 0, y: to ? to.y - b.y : 0 }];
    }),
  );
  const plan: Plan = { moves: [], lines: [], drawings: [] };
  for (const part of model.components) {
    const by = moved.get(part.name);
    if (!by || (!by.x && !by.y && !part.unplaced)) continue;
    const at = part.placement;
    plan.moves.push([part.name, { ...at, x: snap(at.x + by.x), y: snap(at.y + by.y) }]);
  }
  for (const w of wires) {
    const was = lines.get(w.id);
    const now = room?.wires.get(w.id);
    if (!was || !now || !isNamed(w.wire)) continue;
    // Its ends move as their parts did, and stay where the class's text has them on the ports. A corner the engine put
    // in line with a port, as the canvas draws the port, goes in line with the end as written.
    const ends = [
      { part: w.source, port: w.sourceHandle, was: was[0]! },
      { part: w.target, port: w.targetHandle, was: was[was.length - 1]! },
    ].map(({ part, port, was: [x, y] }) => {
      const block = blocks.find((b) => b.id === part)!;
      const on = block.ports.find((p) => p.id === port);
      const by = moved.get(part)!;
      return {
        written: [x + by.x, y + by.y] as Point,
        drawn: on ? ([block.x + on.x + by.x, block.y + on.y + by.y] as Point) : undefined,
      };
    });
    const corners = now.slice(1, -1).map(
      (p) =>
        p.map((v, axis) => {
          const end = ends.find((e) => e.drawn && near(e.drawn[axis]!, v));
          return end ? end.written[axis]! : v;
        }) as Point,
    );
    const line: Point[] = [ends[0]!.written, ...corners, ends[1]!.written];
    if (!alike(line, was)) plan.lines.push([w.wire, w.flipped ? line.reverse() : line]);
  }
  for (const m of marks) {
    const now = room?.marks.get(String(m.at));
    if (now && !alike(now, m.points)) plan.drawings.push([m.at, now.map((p) => inGraphic(m.g, toUnits(...p)))]);
  }
  return plan.moves.length || plan.lines.length || plan.drawings.length ? plan : null;
}
