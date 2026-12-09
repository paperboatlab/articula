// The diagram's wires routed together round the parts in their way (the kit's routeWires), from where React Flow has
// measured each part and its port squares: the same squares iconPortPoint places, so a wire starts and ends on them.

import type { ReactFlowState } from "@xyflow/react";
import { routeWires, type Obstacle, type RouteInput, type Side, type WireRoute } from "@paperboatlab/ui/canvas";

/** A wire as routed: its id and its ends, source first (a causal wire from its output). */
export type RouteEnds = { id: string; source: string; sourceHandle: string; target: string; targetHandle: string };

/**
 * Where the parts and their ports are, as one string: React Flow changes its node lookup in place (the same Map),
 * so the routes are worked out again when this changes, not when the lookup does.
 */
export const partGeometry = (nodeLookup: ReactFlowState["nodeLookup"]) =>
  [...nodeLookup.values()]
    .map((n) => {
      const { positionAbsolute: at, handleBounds: h } = n.internals;
      const ports = [...(h?.source ?? []), ...(h?.target ?? [])]
        .map((p) => `${p.id}${p.position}@${p.x},${p.y}`)
        .join(" ");
      return `${n.id}@${at.x},${at.y},${n.measured?.width},${n.measured?.height}[${ports}]`;
    })
    .join(";");

/** Every wire's route, from port centre to port centre, round the other parts and off the other wires. */
export function routeAll(nodeLookup: ReactFlowState["nodeLookup"], wires: RouteEnds[]): Map<string, WireRoute> {
  const obstacles: Obstacle[] = [...nodeLookup.values()].map((n) => ({
    id: n.id,
    x: n.internals.positionAbsolute.x,
    y: n.internals.positionAbsolute.y,
    width: n.measured?.width ?? 0,
    height: n.measured?.height ?? 0,
  }));
  const inputs: RouteInput[] = [];
  for (const w of wires) {
    const s = end(nodeLookup, w.source, w.sourceHandle, "source");
    const t = end(nodeLookup, w.target, w.targetHandle, "target");
    if (!s || !t) continue; // not measured yet: React Flow's own ends until it is
    // whole pixels: a port measured a hair off another (zoom) would put a jog in a straight wire
    inputs.push({
      ...w,
      sx: Math.round(s.x),
      sy: Math.round(s.y),
      tx: Math.round(t.x),
      ty: Math.round(t.y),
      sourcePosition: s.side,
      targetPosition: t.side,
    });
  }
  return routeWires(inputs, obstacles);
}

/** A port's centre on the canvas and its side, as measured; an acausal port has a source and a target square in one place. */
function end(
  nodeLookup: ReactFlowState["nodeLookup"],
  node: string,
  handle: string,
  kind: "source" | "target",
): { x: number; y: number; side: Side } | null {
  const n = nodeLookup.get(node);
  const bounds = n?.internals.handleBounds;
  const h =
    (bounds?.[kind] ?? []).find((b) => b.id === handle) ??
    (bounds?.[kind === "source" ? "target" : "source"] ?? []).find((b) => b.id === handle);
  if (!n || !h) return null;
  return {
    x: n.internals.positionAbsolute.x + h.x + h.width / 2,
    y: n.internals.positionAbsolute.y + h.y + h.height / 2,
    side: h.position as Side,
  };
}
