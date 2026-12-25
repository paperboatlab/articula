// What each StudioApi action sends to omc, as plain data: the expressions, or the words why not.
// The hook in index.tsx only runs them; a test can read them here.

import type { IconDef, IconPort } from "@paperboatlab/ui/canvas";
import { syncPortsWithEntries } from "../icon/look.ts";
import type { Connection, StudioModel } from "../model/types.ts";
import { intoBus } from "./bus.ts";
import { put } from "./diff.ts";
import * as x from "./exprs.ts";
import { movedOnIcon, plateExtent } from "./read.ts";
import { freshName } from "./splice.ts";
import { endOf, hasWire, portOf, split, wireError } from "./wires.ts";

/** The names of the model's arrays: `gains` of `parameter Real gains[3]`. */
export const arraysOf = (model: Pick<StudioModel, "vars">): ReadonlySet<string> =>
  new Set(model.vars?.flatMap((v) => (v.array ? [v.name] : [])));

/** Whether a value as written is an array itself, before which `each` may not stand: `{…}`, `[…]`, what builds one, or
 *  the name of one of the model's arrays (`arrays`). */
export const arrayValued = (v: string, arrays: ReadonlySet<string>) =>
  /^([{[]|(fill|zeros|ones|linspace|identity|diagonal|cat|array|vector|matrix)\()/.test(v) ||
  // a name that stands for the whole array: not `gains[2]`, not `sum(gains)`, not a member `a.gains`
  [
    ...v.replace(/\b(sum|product|min|max|size|scalar)\([^()]*\)/g, "").matchAll(/(?<![\w.])[A-Za-z_]\w*(?![\w[(.])/g),
  ].some(([name]) => arrays.has(name));

/** "R1.R" sets a part's modifier; "J" a top-level parameter's default, made (public) first when it isn't there. */
export function setParamExprs(model: StudioModel, path: string, value: string): string[] {
  // an array's parameter: `each R = 10`, or `R = {10, 10, 22}` or `R = gains` for the whole array (merged at the part,
  // which drops the `each`)
  const [part, param, deeper] = path.split(".");
  if (param && !deeper && model.components.find((c) => c.name === part)?.dims) {
    const whole = arrayValued(value.trim(), arraysOf(model));
    return [put(model.name, part, param, value.trim() || "0", !whole, whole)];
  }
  if (path.includes(".")) return [x.setModifier(model.name, path, value)];
  return model.params.some((p) => p.id === path)
    ? [x.setParameter(model.name, path, value)]
    : addVariableExprs(model, path, value, false);
}

/** Refused in words: a name that no parameter can have, or that something in the model has. */
function free(model: StudioModel, name: string) {
  if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error(`${name || "an empty name"} isn't a Modelica name`);
  if (model.params.some((p) => p.id === name) || model.components.some((c) => c.name === name))
    throw new Error(`${name} is taken`);
}

/** `parameter Real name = value`, in the protected section when private. */
export function addVariableExprs(
  model: StudioModel,
  name: string,
  value: string,
  isPrivate: boolean,
  cls = "Real",
): string[] {
  free(model, name);
  return [
    x.addPlain(model.name, cls, name),
    x.setVariable(model.name, name, isPrivate),
    x.setParameter(model.name, name, value),
  ];
}

/** Where a top-level parameter is read: "R1.R" for a modifier, "k" for another parameter's binding. */
export function usesOf(model: StudioModel, name: string): string[] {
  const re = x.reads(name);
  return [
    ...model.components.flatMap((c) =>
      Object.entries(c.params)
        .filter(([, v]) => v.match(re))
        .map(([k]) => `${c.name}.${k}`),
    ),
    ...model.params
      .filter((p) => p.id !== name && typeof p.default === "string" && p.default.match(re))
      .map((p) => p.id),
  ];
}

export function renameVariableExprs(model: StudioModel, from: string, to: string): string[] {
  if (from === to) return [];
  free(model, to);
  return [x.rename(model.name, from, to)];
}

/** The parameters of `was` that have another name in `now`, old to new: a new name leaves each in its place. */
export function newNames(was: StudioModel, now: StudioModel): Map<string, string> {
  const ids = (m: StudioModel) => m.params.map((p) => p.id);
  const [old, is] = [ids(was), ids(now)];
  const renamed = old.flatMap((id, i): [string, string][] =>
    is.includes(id) || old.includes(is[i]!) ? [] : [[id, is[i]!]],
  );
  return new Map(old.length === is.length ? renamed : []);
}

export function removeVariableExprs(model: StudioModel, name: string): string[] {
  const uses = usesOf(model, name);
  if (uses.length)
    throw new Error(
      `${uses.join(", ")} ${uses.length > 1 ? "read" : "reads"} ${name}: unbind ${uses.length > 1 ? "them" : "it"} first`,
    );
  return [x.deleteComponent(model.name, name)];
}

/** A size to give as a wire is made: `part.param = n`. */
export type Grow = { part: string; param: string; n: number };

/** One wire a-b: refused in words (the §4 rules, a wire that is already there), or the one expression.
 *  `grow`: the wire goes to a new element of an array port (+ u[3]), so its size (nu = 3) is set in the same edit.
 *  `instead`: it is that wire, with one end moved. */
export function connectExprs(
  model: StudioModel,
  a: string,
  b: string,
  grow: Grow[] = [],
  instead?: Connection,
): { error: string } | { exprs: string[] } {
  const why = wireError(model, a, b) ?? (intoBus(model, a, b) ? "a signal joins a bus under a name" : null);
  if (why) return { error: why };
  if (instead && !x.isNamed(instead)) return { error: unnamedWords(instead, "change") };
  const others = instead ? model.connections.filter((w) => w.a !== instead.a || w.b !== instead.b) : model.connections;
  if (hasWire({ ...model, connections: others }, a, b)) return { error: "those two are already wired" };
  return {
    exprs: [
      ...grow.map((g) => x.setModifier(model.name, `${g.part}.${g.param}`, String(g.n))),
      instead ? x.moveConnection(model.name, instead, a, b) : x.addConnection(model.name, a, b),
    ],
  };
}

/** A wire's end on an array port with no element named (`sum.u`, MultiSum's u[nu]): its size's parameter, the size, and
 *  what each element taken is wired to. Null for any other end. `sizedBy`: the size is an expression (nu = nIn), so it
 *  isn't the picker's to grow; its value then comes from the model's parameter, and is at least the highest element wired.
 *  `held`: the size can't be given at all (`final`), and there are as many elements as the class says. `feeds`: what is
 *  wired to an element goes out of it (an output's), so it may take another wire. */
export function arrayEnd(
  model: StudioModel,
  path: string,
): {
  part: string;
  param: string;
  n: number;
  taken: Record<number, string>;
  sizedBy?: string;
  held?: true;
  whole?: true;
  feeds?: true;
} | null {
  const found = path.endsWith("]") ? null : portOf(model, path);
  if (!found?.port.array) return null;
  const param = found.port.array;
  const raw = (found.part.params[param] ?? found.part.defaults?.[param] ?? "0").trim();
  const literal = /^\d+$/.test(raw);
  const top = model.params.find((p) => p.id === raw);
  const held = found.part.held?.[param];
  let n = held ?? (literal ? Number(raw) : top?.type === "number" ? top.default : 0);
  const taken: Record<number, string> = {};
  const element = new RegExp(`^${path.replace(/[.[\]]/g, "\\$&")}\\[(\\d+)\\]$`);
  for (const c of model.connections) {
    const ia = element.exec(c.a),
      ib = element.exec(c.b);
    for (const [i, other] of [
      [ia?.[1], c.b],
      [ib?.[1], c.a],
    ] as const)
      if (i) taken[Number(i)] = taken[Number(i)] ? `${taken[Number(i)]}, ${other}` : other;
  }
  n = Math.max(Number.isFinite(n) ? n : 0, ...Object.keys(taken).map(Number));
  // a wire to the whole array takes every element
  const whole = model.connections.find((c) => c.a === path || c.b === path);
  if (whole) for (let i = 1; i <= n; i++) taken[i] = whole.a === path ? whole.b : whole.a;
  const why = held !== undefined ? { held: true as const } : literal ? {} : { sizedBy: raw };
  // the model's own input feeds what is inside, as a part's output does
  const end = endOf(model, path);
  const feeds = !!end && end.kind === (end.inside ? "input" : "output");
  return {
    part: found.part.name,
    param,
    n,
    taken,
    ...why,
    ...(whole ? { whole: true as const } : {}),
    ...(feeds ? { feeds: true as const } : {}),
  };
}

/** Whether a wire between two arrays is the whole vectors, as Modelica joins them: of one size, which isn't none, and
 *  nothing wired to either yet. */
export const wholeVectors = (a: ReturnType<typeof arrayEnd>, b: ReturnType<typeof arrayEnd>): boolean =>
  !!a && !!b && a.n > 0 && a.n === b.n && ![a, b].some((e) => Object.keys(e.taken).length);

/** `+ Input` / `+ Probe`: a RealInput or RealOutput on the model, wired to the port `target`. */
export function entryExprs(model: StudioModel, kind: "input" | "output", target: string): string[] {
  const end = target.includes(".") ? endOf(model, target) : null;
  if (!end)
    throw new Error("a probe or input needs a port to attach to; variables need an annotation in the .mo for now");
  // a RealOutput on a pin (connect(R1.n, y)) is a type error omc refuses: simulate and export both fail
  if (end.kind !== kind)
    throw new Error(
      `${target} is not a signal ${kind}; put a sensor on it and ${kind === "input" ? "drive" : "probe"} the sensor`,
    );
  const taken = model.components.map((c) => c.name);
  // named for the port it joins (V1.v -> v, S2.w -> w), else u/y; a taken name gets a number
  const port = split(target).port;
  const base = /^[a-z]\w*$/i.test(port) && !taken.includes(port) ? port : kind === "input" ? "u" : "y";
  const name = !taken.includes(base)
    ? base
    : [...Array(99).keys()].map((i) => `${base}${i + 1}`).find((n) => !taken.includes(n))!;
  const part = model.components.find((c) => c.name === split(target).part);
  const at = {
    x: x.snap((part?.placement.x ?? 0) + (kind === "input" ? -200 : 200)),
    y: part?.placement.y ?? 0,
    rotation: 0 as const,
  };
  const cls = kind === "input" ? "Modelica.Blocks.Interfaces.RealInput" : "Modelica.Blocks.Interfaces.RealOutput";
  return [
    x.addComponent(model.name, cls, name, at),
    kind === "input" ? x.addConnection(model.name, name, target) : x.addConnection(model.name, target, name),
  ];
}

type Extent = [number, number, number, number];
/** Where a connector stands on the icon (the inverse of the importer's quantise_ports). */
const onEdge = ({ side, at }: IconPort, [x1, y1, x2, y2]: Extent): [number, number] =>
  side === "left" || side === "right"
    ? [side === "left" ? x1 : x2, y2 - (at / 100) * (y2 - y1)]
    : [x1 + (at / 100) * (x2 - x1), side === "top" ? y2 : y1];

/** The connectors moved on the icon, each one's new place there and nothing else (#535). One that stays is left as its
 *  file has it. `written`: a connector's Placement as its class has it. The icon keeps its coordinates while its plate
 *  stays; another plate brings its own. */
export async function iconPortExprs(
  model: StudioModel,
  icon: IconDef,
  written: (part: string) => Promise<string>,
): Promise<string[]> {
  const was = syncPortsWithEntries(model.icon, model.entries);
  const extent = model.iconExtent ?? plateExtent(was);
  const stays = plateExtent(was).join() === plateExtent(icon).join();
  const out: string[] = [];
  for (const port of icon.ports ?? []) {
    const part = model.components.find((c) => c.name === port.id);
    if (!part) continue;
    const old = was.ports?.find((p) => p.id === port.id);
    const to = onEdge(port, stays ? extent : plateExtent(icon));
    if (old?.side === port.side && onEdge(old, extent).join() === to.join()) continue;
    const place = movedOnIcon(await written(part.name), old?.side ?? port.side, port.side, to, extent);
    out.push(x.updateComponent(model.name, part.class, part.name, part.placement, place));
  }
  return out;
}

/** Why a wire with a loop's index (`e[i].p`) is left as it is, and where to do `what` with it. */
export const unnamedWords = (wire: Connection, what: "delete" | "change") => {
  const part = (end: string) => end.split(/[.[]/)[0]!;
  return `The wire from ${part(wire.a)} to ${part(wire.b)} has an index that is no number, as in a loop: ${what} it in the Text view`;
};

export const removeEntryExprs = (model: StudioModel, entry: string) => removeExprs(model, [entry], []);

/** Delete parts (and every wire on them) and the wires picked, wires first. A part takes along the wires on it that
 *  have no name here. */
export function removeExprs(model: StudioModel, names: string[], wires: Connection[]): string[] {
  const gone = new Set(names);
  const part = (end: string) => end.split(/[.[]/)[0]!;
  const on = (w: Connection) => gone.has(part(w.a)) || gone.has(part(w.b));
  const picked = wires.find((w) => !x.isNamed(w) && !on(w));
  if (picked) throw new Error(unnamedWords(picked, "delete"));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of [...wires, ...model.connections.filter(on)]) {
    const k = [w.a, w.b].sort().join("|");
    if (!seen.has(k) && x.isNamed(w)) out.push(x.deleteConnection(model.name, w.a, w.b));
    seen.add(k);
  }
  return [...out, ...names.map((n) => x.deleteComponent(model.name, n))];
}

/** The nearest free grid spot at or after `from` (the view's centre): parts never land on one another. `dropped`: `from`
 *  is where somebody dropped it, and is kept unless a part lies there. */
export function freeSpot(
  model: StudioModel,
  from: { x: number; y: number } = { x: 200, y: 160 },
  dropped = false,
): { x: number; y: number; rotation: 0 } {
  const taken = (p: { x: number; y: number }, w = 100, h = 80) =>
    model.components.some((c) => Math.abs(c.placement.x - p.x) < w && Math.abs(c.placement.y - p.y) < h);
  const start = { x: x.snap(from.x), y: x.snap(from.y) };
  if (dropped && !taken(start, 40, 40)) return { ...start, rotation: 0 };
  for (let i = 0; i < 200; i++) {
    const p = { x: start.x + (i % 6) * 140, y: start.y + Math.floor(i / 6) * 120 };
    if (!taken(p)) return { ...p, rotation: 0 };
  }
  return { ...start, rotation: 0 };
}

/** A copy beside each of the parts `names`, with its modifiers, as one edit; and what the copies are called. */
export function duplicateExprs(model: StudioModel, names: string[]): { exprs: string[]; made: string[] } {
  const parts = [...model.components];
  const exprs: string[] = [];
  const made: string[] = [];
  for (const { class: cls, placement, params } of model.components.filter((c) => names.includes(c.name))) {
    const { rotation, mirror } = placement;
    const spot = freeSpot({ ...model, components: parts }, { x: placement.x + 40, y: placement.y + 40 });
    const name = freshName(
      cls,
      parts.map((c) => c.name),
    );
    const at = { ...spot, rotation, mirror };
    exprs.push(x.addComponent(model.name, cls, name, at));
    for (const [param, value] of Object.entries(params))
      exprs.push(x.setModifier(model.name, `${name}.${param}`, value));
    parts.push({ name, class: cls, params, placement: at, ports: [] });
    made.push(name);
  }
  return { exprs, made };
}

/** The edits as omc calls, one per changed row: "" goes back to the class's value (the modifier removed). `each`:
 *  arrays, whose `fixed` is written `each fixed` (undo and redo write it back so: PartSnap.each); `items`: the Modifiers
 *  field's, merged as written. `array`: the part is one (R[3]): a value is written `each` (#149). An array's own (a {…}, a
 *  name in `arrays`) is written without, and an `each` before the value it replaces goes. */
export function modifierExprs(
  model: string,
  part: string,
  now: Record<string, string>,
  edits: Record<string, string>,
  each: string[] = [],
  items: { head: string; code: string }[] = [],
  array = false,
  arrays: ReadonlySet<string> = new Set(),
): string[] {
  // the Modifiers field first: a line omc can't parse fails before anything else is written
  const out = items.map((i) => x.setElementModifier(model, i.head ? `${part}.${i.head}` : part, i.code));
  for (const [name, raw] of Object.entries(edits)) {
    const v = raw.trim();
    if (v === "" ? !(name in now) : now[name] === v) continue;
    const [head, sub] = name.split(".");
    const whole = arrayValued(v, arrays);
    const isEach = array ? !whole : sub === "fixed" && each.includes(head) && (v === "true" || v === "false");
    out.push(v === "" ? x.clearModifier(model, `${part}.${name}`) : put(model, part, name, v, isEach, whole));
  }
  return out;
}
