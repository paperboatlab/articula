// Which wires are valid, in the words the canvas shows. The rule itself is
// `connectError` in @paperboatlab/ui/canvas; this only finds the two ends in the model.

import {
  connectError,
  iconEnd,
  type ConnectorDef,
  type Connectors,
  type IconPort,
  type WireEnd,
} from "@paperboatlab/ui/canvas";
import type { ComponentInst, Connection, StudioModel } from "../model/types.ts";
import { short } from "./looks.ts";

/** "R1.p" is part R1, port p; "u" (no dot) is the connector component u, whose one port is its own name. An array's
 *  element is its plate: "R[1].p" is part R, port p. */
export function split(path: string): { part: string; port: string } {
  const dot = path.indexOf(".");
  return dot < 0
    ? { part: path, port: path }
    : { part: path.slice(0, dot).replace(/\[[^\]]*\]$/, ""), port: path.slice(dot + 1) };
}
export const pathOf = (part: ComponentInst, port: string) => (isConnector(part) ? part.name : `${part.name}.${port}`);

/** A connector component of the model itself (a top-level `RealInput u`): its one port is the part. */
export const isConnector = (part: ComponentInst) => part.ports.length === 1 && part.ports[0].id === part.name;

export function portOf(model: StudioModel, path: string): { part: ComponentInst; port: IconPort } | null {
  const { part, port } = split(path);
  const p = model.components.find((c) => c.name === part);
  const q = p?.ports.find((x) => x.id === port.replace(/\[[^\]]*\]$/, "")) ?? (p && busOf(model, p, port));
  return p && q ? { part: p, port: q } : null;
}

/** The bus a signal of it (`bus.speed` of the model's own, `s.bus.speed` of a part's) goes in at. */
function busOf(model: StudioModel, part: ComponentInst, port: string): IconPort | undefined {
  const bus = (p: IconPort) => kindOf(model.connectors, p) === "expandable";
  if (isConnector(part)) return part.ports.find(bus);
  const [head, ...under] = port.split(".");
  return under.length ? part.ports.find((p) => p.id === head.replace(/\[\d+\]$/, "") && bus(p)) : undefined;
}

/** One end of a wire. The model's own connectors are "inside": they connect through, so an input u feeds an inner input. */
export function endOf(model: StudioModel, path: string): WireEnd | null {
  const found = portOf(model, path);
  if (!found) return null;
  const end = iconEnd(found.port, model.connectors);
  return end && isConnector(found.part) ? { ...end, inside: true } : end;
}

/** Whether two connector classes hold the same variables, by name: `connect` takes no others. A look that names none (a
 *  built-in one) says nothing. */
export function sameVariables(a: ConnectorDef | undefined, b: ConnectorDef | undefined): boolean {
  const held = (c: ConnectorDef | undefined) =>
    [c?.potential, c?.flow, c?.stream]
      .map((vars) =>
        (vars ?? [])
          .map((v) => v.id)
          .sort()
          .join(),
      )
      .join(";");
  return held(a) === ";;" || held(b) === ";;" || held(a) === held(b);
}

/** The package that says which connector of its name a class is: Rotational of `….Rotational.Interfaces.Flange_a`. */
export const domainName = (cls: string) =>
  cls
    .split(".")
    .slice(0, -1)
    .filter((p) => p !== "Interfaces")
    .at(-1) ?? "";

/** `connectError`, of connector classes named in full: the kit compares their short names, and two of one name can hold
 *  other variables, a rotational and a translational `Flange_a`. */
export function joinError(connectors: Connectors, from: WireEnd, to: WireEnd): string | null {
  const why = connectError({ ...from, cls: short(from.cls) }, { ...to, cls: short(to.cls) });
  if (why || from.kind !== "acausal" || to.kind !== "acausal") return why;
  if (sameVariables(connectors[from.cls], connectors[to.cls])) return null;
  const named = (cls: string) => {
    const name = `${domainName(cls)} ${short(cls)}`.trim();
    return `${/^[AEIOU]/.test(name) ? "an" : "a"} ${name}`;
  };
  return `${named(from.cls)} does not join ${named(to.cls)}`;
}

/** The words why `a` (where the wire starts) can't join `b`, or null. */
export function wireError(model: StudioModel, a: string, b: string): string | null {
  if (split(a).part === split(b).part && !isConnector(model.components.find((c) => c.name === split(a).part)!)) {
    if (a === b) return "a port does not join itself";
  }
  const from = endOf(model, a);
  const to = endOf(model, b);
  if (!from || !to) return `no port ${!from ? a : b} to join`;
  // the kit refuses these: a bus joins a bus here, and any signal once it has a name there (bus.ts)
  return from.kind === "expandable" || to.kind === "expandable" ? null : joinError(model.connectors, from, to);
}

/** The model with `wire` off it, which is how a move of one of that wire's ends is judged: what the wire holds is
 *  free for it. */
export const without = (model: StudioModel, wire?: Connection): StudioModel =>
  wire ? { ...model, connections: model.connections.filter((w) => w.a !== wire.a || w.b !== wire.b) } : model;

/** Does the wire a-b already exist (either way round)? */
export const hasWire = (model: StudioModel, a: string, b: string) =>
  model.connections.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));

export const kindOf = (connectors: Connectors, port: IconPort) => connectors[port.class]?.kind;
