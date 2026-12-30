// Undo and redo through omc: the history holds snapshots of the canvas (shared undo.ts), and
// going back to one means making omc's model equal to it. This turns "model now" and "model then"
// into the omc expressions that get from one to the other, wires out first and in last.

import type { IconPort } from "@paperboatlab/ui/canvas";
import type { Placement } from "../model/types.ts";
import * as x from "./exprs.ts";
import type { Change, DiagramEdit, GraphicEdit } from "./journal.ts";

export type PartSnap = { class: string; params: Record<string, string>; placement: Placement; each?: string[] };
export type WireSnap = { a: string; b: string; points?: [number, number][]; line?: [number, number][] };
/** A parameter of the model itself, with its value as it is written ("": none). */
export type ParamSnap = { class: string; value: string; private: boolean };
/** An own pin's side and place on the model's block icon. */
export type PinSnap = { side: IconPort["side"]; at: number };
type Parts = { components: { name: string; placement: Placement }[] };
/** `drawn`: the words of each graphic of the diagram, in their order; none known without it. */
export type Graph = {
  parts: Record<string, PartSnap>;
  wires: WireSnap[];
  params: Record<string, ParamSnap>;
  drawn?: string[];
  pins?: Record<string, PinSnap>;
};

/** An edit of this window, for its undo (#538): the class's text before it and after it, as omc lists it, what the class
 *  had, and what it did to the journal. A step of the history knows a part's class, values and place, and nothing else
 *  of its declaration. `anew`: `isAnew` of something in it. */
export type Edited = Change & {
  was: string;
  after: string | null;
  had: Graph;
  anew: boolean;
};
/** A part moved to `to`; `as`: how its Placement was written there, for an undo to put back (undefined: not known). */
export type Move = { part: string; class: string; to: Placement; as?: string };
/** Parts, parameters and wires that an edit took, back as the statements they were; none named: the whole class is what
 *  it was before that edit. `changes`: what is taken back for it, the last one first. */
export type Back = { of: Edited; changes: Change[]; parts: string[]; wires: [string, string][] };
/** What an edit sends: a call, a part moved to `to`, whose call is made from its Placement as it is then, a graphic of
 *  the diagram, an arrangement of it, or what an edit took. `free`: it changes nothing, but in a shared hub the edit is
 *  refused as taken where somebody has wired one of these signals of a bus meanwhile. */
export type Edit =
  | string
  | Move
  | Back
  | { graphic: GraphicEdit }
  | { diagram: DiagramEdit & { moves: Move[] } }
  | { pin: string; side: IconPort["side"]; at: number }
  | { free: string[] };
/** Whether an undo of it puts the class's text back, as omc's calls would leave another: of all but moves of a part,
 *  Deletes and their undo. An arrangement's too, whatever it moved: it is undone in one write, as it was made. */
export const isAnew = (one: Edit) =>
  typeof one === "string"
    ? !/^(update(?!Connection)|delete)/.test(one)
    : "graphic" in one
      ? !("now" in one.graphic && one.graphic.now === null)
      : "diagram" in one || ("of" in one && !one.parts.length && !one.wires.length);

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

const bends = (w: WireSnap) => JSON.stringify(w.line ?? w.points ?? []);

type Drawn = { at: number; was: string | null; now: string | null };
/** What makes the diagram's graphics `from` into `to`: others in the places of some, or some taken away, the last one
 *  first, and then some put in, the first one first. */
function redrawn(from: string[], to: string[]): Drawn[] {
  if (from.length === to.length) return from.flatMap((was, at) => (was === to[at] ? [] : [{ at, was, now: to[at]! }]));
  // stay[i][j]: how many can stay, in their order, of those from the i-th and the j-th on
  const stay = Array.from({ length: from.length + 1 }, () => new Array<number>(to.length + 1).fill(0));
  for (let i = from.length - 1; i >= 0; i--)
    for (let j = to.length - 1; j >= 0; j--)
      stay[i]![j] = from[i] === to[j] ? stay[i + 1]![j + 1]! + 1 : Math.max(stay[i + 1]![j]!, stay[i]![j + 1]!);
  const [gone, come]: [Drawn[], Drawn[]] = [[], []];
  for (let i = 0, j = 0; i < from.length || j < to.length; ) {
    if (i < from.length && from[i] === to[j]) i++, j++;
    else if (j === to.length || (i < from.length && stay[i + 1]![j]! >= stay[i]![j + 1]!))
      gone.unshift({ at: i, was: from[i++]!, now: null });
    else come.push({ at: j, was: null, now: to[j++]! });
  }
  return [...gone, ...come];
}

/** The graphics `mine` with what somebody else made of `from`: one they have changed is theirs. */
function drawnWith(mine: string[], from: string[], to: string[]): string[] {
  const all = [...mine];
  for (const { at, was, now } of redrawn(from, to)) {
    const same = was === null ? -1 : all.indexOf(was, all[at] === was ? at : 0);
    // changed here since then, too: it has its place there still
    const here = same < 0 && was !== null && all.length === from.length ? at : same;
    if (here >= 0) all.splice(here, 1, ...(now === null ? [] : [now]));
    else if (now !== null) all.splice(Math.min(at, all.length), 0, now);
  }
  return all;
}

/** What somebody else changed of the model (another window, another program): how it was, and how it was found. */
export type Theirs = { from: Graph; to: Graph };

const sameParam = (p?: ParamSnap, q?: ParamSnap) =>
  p?.class === q?.class && p?.value === q?.value && p?.private === q?.private;

/** A step of the history, with what others changed after it: an undo or a redo takes back what this window did, and a
 *  value, a part, a parameter or a wire that somebody else has changed since stays as theirs (#566). */
export function withTheirs(step: Graph, theirs: Theirs[]): Graph {
  const parts = { ...step.parts };
  const params = { ...step.params };
  const pins = { ...step.pins };
  const wires = new Map(step.wires.map((w) => [key(w), w]));
  let drawn = step.drawn ?? [];
  for (const { from, to } of theirs) {
    drawn = drawnWith(drawn, from.drawn ?? [], to.drawn ?? []);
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
    for (const name of Object.keys({ ...from.params, ...to.params })) {
      const [was, is, mine] = [from.params[name], to.params[name], params[name]];
      if (!is) delete params[name];
      else if (was && mine)
        params[name] = {
          class: is.class === was.class ? mine.class : is.class,
          value: is.value === was.value ? mine.value : is.value,
          private: is.private === was.private ? mine.private : is.private,
        };
      else if (!sameParam(was, is)) params[name] = is;
    }
    for (const name of Object.keys({ ...from.pins, ...to.pins })) {
      const [was, is] = [from.pins?.[name], to.pins?.[name]];
      if (was?.side === is?.side && was?.at === is?.at) continue;
      if (!is) delete pins[name];
      else pins[name] = is;
    }
  }
  // a parameter that this window has added since then, and that somebody else's change reads: it stays
  const last = Object.entries(theirs.at(-1)?.to.params ?? {});
  const keep = (value: string) => {
    for (const [name, is] of last) {
      if (params[name] || !x.reads(name).test(value)) continue;
      params[name] = is;
      keep(is.value);
    }
  };
  for (const p of Object.values(parts)) Object.values(p.params).forEach(keep);
  for (const p of Object.values(params)) keep(p.value);
  return {
    parts,
    wires: [...wires.values()],
    params,
    ...(step.drawn ? { drawn } : {}),
    ...(step.pins || Object.keys(pins).length ? { pins } : {}),
  };
}

/** A modifier as it is to be written: `each` (R[3](each R = 10)), or plain where it was `each` before (a merge at its
 *  parent drops the `each`; a plain set would keep it). The value is checked before the name is written around it: what
 *  a message names is what was typed, and a value can't close the bracket and set another parameter. */
export function put(model: string, part: string, k: string, v: string, each: boolean, wasEach: boolean): string {
  if (!each && !wasEach) return x.setModifier(model, `${part}.${k}`, v);
  const dot = k.lastIndexOf(".");
  return x.setElementModifier(
    model,
    dot < 0 ? part : `${part}.${k.slice(0, dot)}`,
    `(${each ? "each " : ""}${k.slice(dot + 1)} = ${x.typed(v)})`,
  );
}

/** Whether omc's calls make `from` into `to`: they would take a unit with the value, and leave a parameter that was made
 *  private in another place. */
const goesTo = (from: ParamSnap, to: ParamSnap) => (!!to.value || !from.value) && (to.private || !from.private);

/** `graph` with the parameter `from` named `to`, and read so. */
function withName(graph: Graph, from: string, to: string): Graph {
  const says = (value: string) => value.replace(x.reads(from), to);
  const parts = Object.entries(graph.parts).map(([name, part]) => {
    const params = Object.entries(part.params).map(([k, v]) => [k, says(v)]);
    return [name, { ...part, params: Object.fromEntries(params) }];
  });
  const params = Object.entries(graph.params).map(([k, p]) => [k === from ? to : k, { ...p, value: says(p.value) }]);
  return { ...graph, parts: Object.fromEntries(parts), params: Object.fromEntries(params) };
}

/** `edited`: this window's edits of the model, the last one first. What none of them took is made anew. */
export function restoreExprs(model: string, now: Graph, then: Graph, edited: Edited[] = []): Edit[] {
  // a new name first, given or taken back: the rest of the class follows it, and what the history doesn't hold
  const names = edited.flatMap((one) => one.sent.flatMap(x.renamed));
  for (const [is, was] of names.flatMap(([from, to]) => [[from, to] as const, [to, from] as const]))
    if (now.params[is] && !now.params[was] && then.params[was] && !then.params[is])
      return [x.rename(model, is, was), ...restoreExprs(model, withName(now, is, was), then, edited)];
  const out: Edit[] = [];
  const thenWires = new Map(then.wires.map((w) => [key(w), w]));
  const nowWires = new Map(now.wires.map((w) => [key(w), w]));
  // a wire whose line is known is drawn through it again, and keeps all else it says; any other that must change bends
  // is deleted and added again
  const redrawable = (w: WireSnap) => !!thenWires.get(key(w))?.line && x.isNamed(w);
  const dropped = now.wires.filter(
    (w) => !thenWires.has(key(w)) || (bends(thenWires.get(key(w))!) !== bends(w) && !redrawable(w)),
  );
  // once where two branches of an `if` have it: one call takes both
  const cut = new Map(dropped.filter(x.isNamed).map((w) => [key(w), w]));
  for (const w of cut.values()) out.push(x.deleteConnection(model, w.a, w.b));
  for (const name of Object.keys(now.parts)) if (!then.parts[name]) out.push(x.deleteComponent(model, name));
  const params = { ...now.params };
  for (const [name, p] of Object.entries(now.params)) {
    const wanted = then.params[name];
    if (wanted && goesTo(p, wanted)) continue;
    out.push(x.deleteComponent(model, name));
    delete params[name];
  }
  // back first, as they were when they went; what the step says otherwise is set below
  const here = { ...now.parts };
  for (const of of edited) {
    const parts = Object.keys(then.parts).filter((name) => !here[name] && of.had.parts[name]);
    const values = Object.entries(then.params).flatMap(([name, wanted]) => {
      const had = params[name] ? undefined : of.had.params[name];
      return had && goesTo(had, wanted) ? [[name, had] as const] : [];
    });
    const wires = of.had.wires.filter((w) => {
      const wanted = nowWires.has(key(w)) ? undefined : thenWires.get(key(w));
      return wanted && bends(wanted) === bends(w);
    });
    if (!parts.length && !wires.length && !values.length) continue;
    const names = [...parts, ...values.map(([name]) => name)];
    out.push({ of, changes: [of], parts: names, wires: wires.filter(x.isNamed).map((w) => [w.a, w.b]) });
    Object.assign(params, Object.fromEntries(values));
    for (const name of parts) here[name] = of.had.parts[name]!;
    for (const w of wires) nowWires.set(key(w), w);
  }
  for (const [name, p] of Object.entries(then.parts)) {
    const was = here[name];
    const written = asWritten.get(p.placement);
    if (!was) {
      out.push(x.addComponent(model, p.class, name, p.placement, { written: written || undefined }));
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
  for (const [name, p] of Object.entries(then.params)) {
    const was = params[name];
    if (!was) out.push(x.addPlain(model, p.class, name));
    if (was?.private !== p.private) out.push(x.setVariable(model, name, p.private));
    if (p.value !== (was?.value ?? "")) out.push(x.setParameter(model, name, p.value));
  }
  for (const w of then.wires) {
    const before = nowWires.get(key(w));
    if (!before) out.push(x.addConnection(model, w.a, w.b, w.line ?? w.points));
    else if (bends(before) !== bends(w))
      out.push(
        w.line && x.isNamed(w) ? x.routeConnection(model, w, w.line) : x.addConnection(model, w.a, w.b, w.points),
      );
  }
  for (const graphic of redrawn(now.drawn ?? [], then.drawn ?? [])) out.push({ graphic });
  for (const [pin, p] of Object.entries(then.pins ?? {})) {
    const was = now.pins?.[pin];
    if (was && (was.side !== p.side || was.at !== p.at)) out.push({ pin, side: p.side, at: p.at });
  }
  return out;
}

/** The edits of an undo or a redo to `then`. `text`: the class's now. Where only `edited` made the one of the other, and
 *  something was written anew for it, it is the class's text as it was: omc's calls leave a declaration in another place,
 *  without its `final`, an empty `protected`, or an empty `equation` after the first wire (#583, #415). So it is where
 *  `saved` says that some of it is in the file (#624). */
export function goBack(
  model: string,
  now: Graph,
  then: Graph,
  text: string | null,
  edited: Edited[],
  saved: (changes: Change[]) => boolean = () => false,
): Edit[] {
  const edits = restoreExprs(model, now, then, edited);
  if (!edits.length) return edits;
  let anew = edits.some(isAnew);
  let after = text;
  let next = now;
  const changes: Change[] = [];
  for (const one of edited) {
    if (one.after === null || one.after !== after) break;
    // it changed what no step holds, as the simulation setup kept in the model: that stays
    if (one.was !== after && !restoreExprs(model, one.had, next).length) break;
    next = one.had;
    anew ||= one.anew;
    changes.push(one);
    if (!restoreExprs(model, one.had, then).length)
      return anew || saved(changes) ? [{ of: { ...one, after: text }, changes, parts: [], wires: [] }] : edits;
    after = one.was;
  }
  return edits;
}
