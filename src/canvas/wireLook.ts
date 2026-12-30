// How a wire of the diagram looks, by the ports at its ends: what the kit draws it as, and in which ink. For a placed
// wire and for the one being pulled, so that it doesn't change when it lands.

import { netWireType, type Connectors } from "@paperboatlab/ui/canvas";
import type { StudioModel } from "../model/types.ts";
import { endOf, split } from "../store/wires.ts";
import { domainColor, domainOf } from "./domain.ts";

/** The class that gives a wire its weight and dash ("signal", or a physical net's), and its domain's ink: of the wire
 *  from the port at `a` to the one at `b`, or of one pulled from `a` that stands on no port yet. `plates`: the connectors
 *  as the plates draw them. */
export function wireLook(model: StudioModel, plates: Connectors, a: string, b = "") {
  const ea = endOf(model, a);
  const eb = endOf(model, b);
  const physical = [ea, eb].find((e) => e?.kind === "acausal");
  const bus = ea?.kind === "expandable" && (!b || eb?.kind === "expandable");
  const kind = physical ? netWireType(model.connectors[physical.cls]) : bus ? netWireType(plates[ea.cls]) : "signal";
  const owner = (path: string) => model.components.find((p) => p.name === split(path).part)?.class ?? "";
  // between two parts with no domain, the connector's: as their ports are inked
  const domain = domainOf(owner(a)) ?? domainOf(owner(b)) ?? domainOf(physical?.cls ?? "");
  const color = domainColor(kind === "signal" ? "signal" : domain);
  return { kind, color };
}
