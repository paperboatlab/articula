// Splicing a part into a selected wire: `/`, pick a class, and
//   Insert R2: R1.n -> p, n -> L1.p
// means: delete the wire R1.n-L1.p, add R2, connect R1.n to R2.p and R2.n to L1.p. The line
// shown before you confirm is built here, from the same plan the expressions come from.

import type { Connectors, IconPort } from "@paperboatlab/ui/canvas";
import type { Connection, Placement, StudioModel } from "../model/types.ts";
import { gives } from "./bus.ts";
import * as x from "./exprs.ts";
import { short } from "./looks.ts";
import { domainName, endOf, sameVariables, split } from "./wires.ts";

export type SplicePlan = { line: string; exprs: string[]; at: Placement };

const family = (cls: string) => {
  const name = short(cls);
  return /^(Positive|Negative)Pin$/.test(name) ? "Pin" : name.replace(/_[ab]$/, "");
};

/**
 * What runs through `wire`, of connector class `cls`, and whether a part in it is entered at its `b` end (`reversed`).
 * A signal comes from the end that gives it, seen from inside the model: its own input is a source there, its own output
 * is not. A bus's signal (`bus.speed`) doesn't say, so the other end does. A physical wire has no direction: the part
 * stands left to right, however omc happens to store it. null when an end of the wire is gone.
 */
export function wireRun(
  model: StudioModel,
  wire: Connection,
): { cls: string; reversed: boolean } | { why: string } | null {
  const a = endOf(model, wire.a),
    b = endOf(model, wire.b);
  if (!a || !b) return null;
  const end = a.kind === "expandable" ? b : a;
  if (end.kind === "expandable") return { why: "it joins one bus to another, with no signal for a part to take" };
  const at = (path: string) => model.components.find((c) => c.name === split(path).part)?.placement.x ?? 0;
  const reversed = end.kind === "acausal" ? at(wire.a) > at(wire.b) : gives(end) !== (end === a);
  return { cls: end.cls, reversed };
}

/**
 * The two ports of the new part the wire runs through: for a physical wire, its first two ports
 * of the wire's connector family (R2.p, R2.n); for a causal one, its first input and first output.
 * null when the part has no way through (the words say why in `why`).
 */
export function throughPorts(
  ports: IconPort[],
  connectors: Connectors,
  wireClass: string,
): { into: string; out: string } | { why: string } {
  const kind = (p: IconPort) => connectors[p.class]?.kind;
  if (connectors[wireClass]?.kind === "acausal") {
    const named = ports.filter((p) => kind(p) === "acausal" && family(p.class) === family(wireClass));
    const same = named.filter((p) => sameVariables(connectors[p.class], connectors[wireClass]));
    // the part has ports of that name in another domain: the words say whose are meant
    const which = same.length < named.length ? `${domainName(wireClass)} ` : "";
    return same.length >= 2
      ? { into: same[0].id, out: same[1].id }
      : { why: `it has fewer than two ${which}${family(wireClass)} ports to run the wire through` };
  }
  const input = ports.find((p) => kind(p) === "input");
  const output = ports.find((p) => kind(p) === "output");
  return input && output
    ? { into: input.id, out: output.id }
    : { why: "it needs an input and an output to run a signal through" };
}

/**
 * `wire` is the connection to cut; `mid` where the new part goes (px, snapped here). The part
 * is entered at the wire's `a` end, or its `b` end when `reversed` (wireRun).
 */
export function splicePlan(
  model: string,
  wire: Connection,
  cls: string,
  name: string,
  through: { into: string; out: string },
  mid: [number, number],
  reversed = false,
): SplicePlan {
  const [from, to] = reversed ? [wire.b, wire.a] : [wire.a, wire.b];
  const at: Placement = { x: x.snap(mid[0]), y: x.snap(mid[1]), rotation: 0 };
  return {
    line: `Insert ${name}: ${from} -> ${through.into}, ${through.out} -> ${to}`,
    exprs: [
      x.deleteConnection(model, wire.a, wire.b),
      x.addComponent(model, cls, name, at),
      x.addConnection(model, from, `${name}.${through.into}`),
      x.addConnection(model, `${name}.${through.out}`, to),
    ],
    at,
  };
}

/** The letters circuits name parts by; any other part takes its first letter. */
const LETTER: Record<string, string> = {
  Inductor: "L",
  Capacitor: "C",
  Ground: "G",
  SignalVoltage: "V",
  ConstantVoltage: "V",
  StepVoltage: "V",
  SignalCurrent: "I",
  ConstantCurrent: "I",
};

/** R, L, C… the part's letter and the first free number: Resistor → R1, R2. `own`: the name its class asks for, where
 *  others look for it by that (World → world), while it is free. */
export function freshName(cls: string, taken: Iterable<string>, own?: string): string {
  const have = new Set(taken);
  if (own && /^[A-Za-z_]\w*$/.test(own) && !have.has(own)) return own;
  const short = cls.slice(cls.lastIndexOf(".") + 1);
  const letter = LETTER[short] ?? (short[0] ?? "x").toUpperCase();
  for (let n = 1; ; n++) if (!have.has(`${letter}${n}`)) return `${letter}${n}`;
}
