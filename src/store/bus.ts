// A signal joins a bus (an expandable connector) under a name: connect(k.y, bus.speed). Which signals a bus has, and
// what a name would be there.

import { type WireEnd } from "@paperboatlab/ui/canvas";
import type { StudioModel } from "../model/types.ts";
import { endOf, joinError, pathOf, portOf } from "./wires.ts";

/** A word of the language, which names nothing. */
const WORD =
  /^(algorithm|and|annotation|block|break|class|connect|connector|constant|constrainedby|der|discrete|each|else|elseif|elsewhen|encapsulated|end|enumeration|equation|expandable|extends|external|false|final|flow|for|function|if|import|impure|in|initial|inner|input|loop|model|not|operator|or|outer|output|package|parameter|partial|protected|public|pure|record|redeclare|replaceable|return|stream|then|true|type|when|while|within)$/;

/** Whether the path is a bus, not a signal of one (`bus.speed`). */
function isBus(model: StudioModel, path: string) {
  const found = portOf(model, path);
  return !!found && pathOf(found.part, found.port.id) === path && endOf(model, path)?.kind === "expandable";
}

/** What a bus has of the signal it has by name at the path (`bus.speed`, `s.controlBus.speed`). Undefined for a port,
 *  and for a bus in a bus. */
function inItsBus(model: StudioModel, path: string): InBus | undefined {
  if (isBus(model, path) || endOf(model, path)?.kind !== "expandable") return;
  const dot = path.lastIndexOf(".");
  const there = signalsIn(model, path.slice(0, dot)).get(path.slice(dot + 1).replace(/\[[^\]]*\]$/, ""));
  return there?.bus ? undefined : there;
}

/** The signal and the bus of a wire between the two, which needs a name in the bus. Null for any other wire. */
export function intoBus(model: StudioModel, a: string, b: string): { signal: string; bus: string } | null {
  const [signal, bus] = isBus(model, b) ? [a, b] : [b, a];
  const kind = endOf(model, signal)?.kind;
  return isBus(model, bus) && kind && (kind !== "expandable" || inItsBus(model, signal)) ? { signal, bus } : null;
}

/** Each wire from either end. */
const bothWays = (model: StudioModel) =>
  model.connections.flatMap(({ a, b }): [end: string, other: string][] => [
    [a, b],
    [b, a],
  ]);

/** The signal of the bus `bus` that the path is at; `bus`: at something in it, `bus.sub.speed`. */
export function signalOf(path: string, bus: string): { name: string; bus: boolean } | null {
  const [, name, inside] =
    (path.startsWith(`${bus}.`) && /^(\w+)(?:\[[^\]]*\])?(\.)?/.exec(path.slice(bus.length + 1))) || [];
  return name ? { name, bus: !!inside } : null;
}

/** The bus, and those that are wired to it, which are one with it. */
export function busesAt(model: StudioModel, bus: string): string[] {
  const all = new Set([bus]);
  const wires = bothWays(model).filter(([end, other]) => isBus(model, end) && isBus(model, other));
  for (const one of all) for (const [end, other] of wires) if (end === one) all.add(other);
  return [...all];
}

type InBus = { ends: string[]; from?: string; bus: boolean };
/** The signals of the bus, those the diagram wires first: the ends at each, and where inside a part it comes `from`.
 *  `bus`: the name is a bus in it. */
export function signalsIn(model: StudioModel, bus: string): Map<string, InBus> {
  const out = new Map<string, InBus>();
  const buses = busesAt(model, bus);
  for (const [end, other] of bothWays(model)) {
    const at = buses.map((one) => signalOf(end, one)).find((one) => one);
    if (!at) continue;
    const had = out.get(at.name);
    out.set(at.name, { ends: [...(had?.ends ?? []), other], bus: !!had?.bus || at.bus || isBus(model, other) });
  }
  for (const one of buses)
    for (const [name, { end, gives, bus }] of Object.entries(model.buses?.[one] ?? {})) {
      const had = out.get(name);
      const from = had?.from ?? (gives && end);
      const ends = [...(had?.ends ?? []), ...(end ? [end] : [])];
      out.set(name, { ends, ...(from ? { from } : {}), bus: !!had?.bus || !!bus });
    }
  return out;
}

/** Whether the signal comes out of this end: a part's output, or the model's own input. */
const gives = (end: WireEnd) => end.kind === (end.inside ? "input" : "output");

/** What a signal of a bus comes from, where the diagram or a part says it, also under its name in another bus. */
function sourceOf(model: StudioModel, { from, ends }: InBus, seen = new Set<string>()): string | undefined {
  if (from) return from;
  for (const path of ends) {
    const end = endOf(model, path);
    if (end && gives(end)) return path;
    if (seen.has(path)) continue;
    seen.add(path);
    const other = inItsBus(model, path);
    const its = other && sourceOf(model, other, seen);
    if (its) return its;
  }
}

/** The ends of the wire that names it, in the order the signal goes: out of the bus where the other end takes it. */
export function namedEnds(model: StudioModel, { signal, bus }: { signal: string; bus: string }, name: string) {
  const end = endOf(model, signal);
  const ends: [string, string] = [signal, `${bus}.${name}`];
  const takes = end?.kind === (end?.inside ? "output" : "input");
  return takes ? (ends.reverse() as typeof ends) : ends;
}

/** What `signal` would be in the bus as `name`: `why` it can't be that, or the ends it `joins`, where the bus has that
 *  signal already. Neither: a new signal. */
export function nameIn(
  model: StudioModel,
  signal: string,
  bus: string,
  name: string,
): { why?: string; joins?: string[] } {
  if (!/^[A-Za-z_]\w*$/.test(name))
    return { why: "a signal name starts with a letter or _ and holds letters, digits and _" };
  if (WORD.test(name)) return { why: `${name} is a word of Modelica's own` };
  const there = signalsIn(model, bus).get(name);
  if (!there) return {};
  if (there.bus) return { why: `${name} is a bus of its own in it` };
  // by the same name in a bus that is one with this one, too
  if (there.ends.includes(signal) || busesAt(model, bus).some((one) => signalOf(signal, one)?.name === name))
    return { why: `${signal} is ${name} in it already` };
  const own = endOf(model, signal);
  for (const path of there.ends) {
    const other = endOf(model, path);
    if (!own || !other || own.kind === "expandable" || other.kind === "expandable") continue;
    if (own.kind === "acausal" || other.kind === "acausal") {
      const why = joinError(model.connectors, own, other);
      if (why) return { why: `${name} is ${path}: ${why}` };
    }
  }
  const mine = inItsBus(model, signal);
  const fed = mine ? sourceOf(model, mine) : own && gives(own);
  const from = sourceOf(model, there);
  return fed && from ? { why: `${name} comes from ${from} already` } : { joins: there.ends };
}
