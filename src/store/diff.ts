// Undo and redo through omc: the history holds snapshots of the canvas (shared undo.ts), and
// going back to one means making omc's model equal to it. This turns "model now" and "model then"
// into the omc expressions that get from one to the other, wires out first and in last.

import type { Placement } from "../model/types.ts";
import * as x from "./exprs.ts";

export type PartSnap = { class: string; params: Record<string, string>; placement: Placement; each?: string[] };
export type WireSnap = { a: string; b: string; points?: [number, number][] };
type Parts = { components: { name: string; placement: Placement }[] };
export type Graph = { parts: Record<string, PartSnap>; wires: WireSnap[] };

/** A Delete, for its undo (#538): the class's text before it and after it, as omc lists it, the parts and wires the class
 *  had, and what was sent. A step of the history knows a part's class, values and place, and nothing else of its
 *  declaration. */
export type Deleted = { model: string; file?: string; was: string; after: string | null; had: Graph; sent: object[] };
/** A part moved to `to`; `as`: how its Placement was written there, for an undo to put back (undefined: not known). */
export type Move = { part: string; class: string; to: Placement; as?: string };
/** Parts and wires a Delete took, back as the statements they were. */
export type Back = { of: Deleted; parts: string[]; wires: [string, string][] };

/** Each placement's text as its class had it, to put the part back so; "": it had none. By the placement of a step, not
 *  by where it is: a part turned four times stands where it began, written another way. Beside the placement and not in
 *  it: a step of the history is what the canvas shows, and a pin moved on the icon changes only this. */
export const asWritten = new WeakMap<Placement, string | undefined>();

const key = (w: WireSnap) => [w.a, w.b].sort().join("|");
const isAt = (w: WireSnap, part: string) => [w.a, w.b].some((end) => /^\w+/.exec(end)?.[0] === part);
export const same = (p: Placement, q: Placement) =>
  p.x === q.x && p.y === q.y && p.rotation === q.rotation && !!p.mirror === !!q.mirror;

/** The model read again: a part that stayed, or that an undo put back where `step` has it, keeps the Placement it had
 *  there, which the steps of the history hold, with its text as it is now. */
export function keepPlaces(before: Parts, now: Parts, step?: Graph) {
  const were = new Map(before.components.map((c) => [c.name, c.placement]));
  for (const c of now.components) {
    const was = [step?.parts[c.name]?.placement, were.get(c.name)].find((p) => p && same(p, c.placement));
    if (!was) continue;
    asWritten.set(was, asWritten.get(c.placement));
    c.placement = was;
  }
}

const bends = (w: WireSnap) => JSON.stringify(w.points ?? []);

/** What somebody else changed of the model (another window, another program): how it was, and how it was found. */
export type Theirs = { from: Graph; to: Graph };

/** A step of the history, with what others changed after it: an undo or a redo takes back what this window did, and a
 *  value, a part or a wire that somebody else has changed since stays as theirs (#566). */
export function withTheirs(step: Graph, theirs: Theirs[]): Graph {
  const parts = { ...step.parts };
  const wires = new Map(step.wires.map((w) => [key(w), w]));
  for (const { from, to } of theirs) {
    for (const name of new Set([...Object.keys(from.parts), ...Object.keys(to.parts)])) {
      const [was, is, mine] = [from.parts[name], to.parts[name], parts[name]];
      if (!is) {
        delete parts[name];
        for (const [k, w] of wires) if (isAt(w, name)) wires.delete(k);
        continue;
      }
      const moved = !was || !same(was.placement, is.placement);
      const [said, says] = [was, is].map((p) => (k: string) => `${p?.params[k]}|${p?.each?.includes(k)}`);
      const set = Object.keys({ ...was?.params, ...is.params }).filter((k) => said(k) !== says(k));
      if (was?.class === is.class && !moved && !set.length) continue;
      // added, or of another class now; or a part this window has added since then: it stays, all of it
      if (was?.class !== is.class || !mine) {
        parts[name] = is;
        continue;
      }
      const [params, each] = [{ ...mine.params }, new Set(mine.each)];
      for (const k of set) {
        const value = is.params[k];
        if (value === undefined) delete params[k];
        else params[k] = value;
        if (is.each?.includes(k)) each.add(k);
        else each.delete(k);
      }
      const placement = moved ? is.placement : mine.placement;
      parts[name] = { class: mine.class, params, placement, ...(each.size ? { each: [...each] } : {}) };
    }
    const [had, has] = [from, to].map((g) => new Map(g.wires.map((w) => [key(w), w]))) as [typeof wires, typeof wires];
    for (const k of had.keys()) if (!has.has(k)) wires.delete(k);
    for (const [k, w] of has) {
      const before = had.get(k);
      if (before && bends(before) === bends(w)) continue;
      wires.set(k, w);
      for (const [name, is] of Object.entries(to.parts)) if (!parts[name] && isAt(w, name)) parts[name] = is;
    }
  }
  return { parts, wires: [...wires.values()] };
}

/** A modifier as a snapshot has it: written `each` again (R[3](each R = 10)), or plain again when it was `each` and the
 *  snapshot's isn't (a merge at its parent drops the `each`; a plain set would keep it). */
function put(model: string, part: string, k: string, v: string, each: boolean, wasEach: boolean): string {
  if (!each && !wasEach) return x.setModifier(model, `${part}.${k}`, v);
  const dot = k.lastIndexOf(".");
  return x.setElementModifier(
    model,
    dot < 0 ? part : `${part}.${k.slice(0, dot)}`,
    `(${each ? "each " : ""}${k.slice(dot + 1)} = ${v})`,
  );
}

/** `deleted`: this window's Deletes of the model, the last one first. A part none of them took is made anew. */
export function restoreExprs(
  model: string,
  now: Graph,
  then: Graph,
  deleted: Deleted[] = [],
): (string | Move | Back)[] {
  const out: (string | Move | Back)[] = [];
  const thenWires = new Map(then.wires.map((w) => [key(w), w]));
  const nowWires = new Map(now.wires.map((w) => [key(w), w]));
  // a wire that must change bends is deleted and added again
  const dropped = now.wires.filter((w) => !thenWires.has(key(w)) || bends(thenWires.get(key(w))!) !== bends(w));
  // once where two branches of an `if` have it: one call takes both
  const cut = new Map(dropped.filter(x.isNamed).map((w) => [key(w), w]));
  for (const w of cut.values()) out.push(x.deleteConnection(model, w.a, w.b));
  for (const name of Object.keys(now.parts)) if (!then.parts[name]) out.push(x.deleteComponent(model, name));
  // back first, as they were when they went; what the step says otherwise is set below
  const here = { ...now.parts };
  for (const of of deleted) {
    const parts = Object.keys(then.parts).filter((name) => !here[name] && of.had.parts[name]);
    const wires = of.had.wires.filter((w) => {
      const wanted = nowWires.has(key(w)) ? undefined : thenWires.get(key(w));
      return wanted && bends(wanted) === bends(w);
    });
    if (!parts.length && !wires.length) continue;
    out.push({ of, parts, wires: wires.filter(x.isNamed).map((w) => [w.a, w.b]) });
    for (const name of parts) here[name] = of.had.parts[name]!;
    for (const w of wires) nowWires.set(key(w), w);
  }
  for (const [name, p] of Object.entries(then.parts)) {
    const was = here[name];
    const written = asWritten.get(p.placement);
    if (!was) {
      out.push(x.addComponent(model, p.class, name, p.placement, written || undefined));
      for (const [k, v] of Object.entries(p.params)) out.push(put(model, name, k, v, !!p.each?.includes(k), false));
      continue;
    }
    if (!same(was.placement, p.placement)) out.push({ part: name, class: p.class, to: p.placement, as: written });
    for (const [k, v] of Object.entries(p.params)) {
      const each = !!p.each?.includes(k),
        wasEach = !!was.each?.includes(k);
      if (was.params[k] !== v || each !== wasEach) out.push(put(model, name, k, v, each, wasEach));
    }
    for (const k of Object.keys(was.params)) if (!(k in p.params)) out.push(x.clearModifier(model, `${name}.${k}`));
  }
  for (const w of then.wires) {
    const before = nowWires.get(key(w));
    if (!before || bends(before) !== bends(w)) out.push(x.addConnection(model, w.a, w.b, w.points));
  }
  return out;
}
