// The wire being pulled from a port, and the look it shares with the placed wires. It runs square from its port (the
// kit's route, as in Simplicial) under the classes of the wire it becomes, so it doesn't change when it lands. Not the
// kit's ConnectionLine: that has a class of its own, which the placed wires' style rules don't reach.

import { netWireType, orthoPoints, roundedPolyline, type Connectors } from "@paperboatlab/ui/canvas";
import type { ConnectionLineComponentProps, Handle } from "@xyflow/react";
import type { StudioModel } from "../model/types.ts";
import { endOf, pathOf, split, wireError } from "../store/wires.ts";
import { domainColor, domainOf } from "./domain.ts";
import { sideOf } from "./geometry.ts";

/** The class that gives a wire its weight and dash, and its domain's ink: of the wire from the port at `a` to the one
 *  at `b`, or of one pulled from `a` that stands on no port yet. `plates`: the connectors as the plates draw them. */
export function wireLook(model: StudioModel, plates: Connectors, a: string, b = "") {
  const ea = endOf(model, a);
  const eb = endOf(model, b);
  const physical = [ea, eb].find((e) => e?.kind === "acausal");
  const bus = ea?.kind === "expandable" && (!b || eb?.kind === "expandable");
  const kind = physical ? netWireType(model.connectors[physical.cls]) : bus ? netWireType(plates[ea.cls]) : "signal";
  const owner = (path: string) => model.components.find((p) => p.name === split(path).part)?.class ?? "";
  const color = domainColor(kind === "signal" ? "signal" : (domainOf(owner(a)) ?? domainOf(owner(b))));
  return { kind, color };
}

/** React Flow's connection line on the diagram of `model`: the look of the port it starts at, and on a port that takes
 *  it, that of the wire the two make. */
export function PulledWire({
  model,
  plates,
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromHandle,
  toHandle,
  connectionStatus,
}: ConnectionLineComponentProps & { model: StudioModel; plates: Connectors }) {
  const path = ({ nodeId, id }: Handle) => {
    const part = model.components.find((c) => c.name === nodeId);
    return part ? pathOf(part, id ?? "") : "";
  };
  const from = path(fromHandle);
  let on = connectionStatus === "valid" && toHandle ? path(toHandle) : "";
  if (on && wireError(model, from, on)) on = "";
  // a connect from a "target" handle has React Flow's ends the other way round
  const [a, b] = on && fromHandle.type === "target" ? [on, from] : [from, on];
  const { kind, color } = wireLook(model, plates, a, b);
  const route = orthoPoints([fromX, fromY], sideOf(fromPosition), [toX, toY], sideOf(toPosition));
  return (
    <path
      className={`react-flow__edge-path wire-${kind}`}
      d={roundedPolyline(route, 8)}
      style={color ? { stroke: color } : undefined}
    />
  );
}
