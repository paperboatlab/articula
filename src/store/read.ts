// Reading the model back from omc after every edit: the .mo stays the truth, the canvas is a
// view of what omc says. Pure over an `OmcCalls`, so a test feeds it canned answers.

import type { IconPort } from "@paperboatlab/ui/canvas";
import type {
  ComponentInst,
  Connection,
  EntryPoint,
  ModelVar,
  Param,
  Placement,
  StudioModel,
  Undrawn,
} from "../model/types.ts";
import { words } from "../component/dialog.ts";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, list, parseCall, parseValue, type Val } from "../omc/parse.ts";
import { signalOf } from "./bus.ts";
import { asWritten } from "./diff.ts";
import { COMMENT, GRID, placeIn, placementAnnotation, placementText, recordIn, snap, toPx, toUnits } from "./exprs.ts";
import { classLook, type IconCache } from "./looks.ts";
import type { ArtLayer } from "../model/types.ts";

export const CAUSAL = /^(Real|Integer|Boolean)(Input|Output)$/;
const PRIMITIVE = new Set(["Real", "Integer", "Boolean", "String"]);

export const shortName = (cls: string) => cls.slice(cls.lastIndexOf(".") + 1);
export const quoted = (s: string) => `"${s}"`;

/** A component's annotation, `(Placement(transformation(origin={40,-20},…)),…)` → where the plate's centre sits, in px. */
export function placementOf(annotation: string): Placement | null {
  let at: Placement | null = null;
  try {
    const place = recordIn(recordIn(annotation, "Placement"), "transformation");
    changed(place, (t) => (at = placed(t.origin, t.extent, t.turn)));
  } catch {
    // it holds more than numbers
  }
  return at;
}

/** What the class's text says of each of its components: each of `Gain c, d;` has its own (#575). */
type Declared = { name: string; condition: string; annotation: string };
const declaredIn = (omc: OmcCalls, cls: string) =>
  omc.op<Declared[]>("components", { class: cls }).catch((): Declared[] => []);

/** The numbers each Placement was read from, for an undo to tell whether the part's was changed since (#540). */
const asRead = new WeakMap<Placement, number[]>();
const numbers = (origin: number[], extent: number[][], rotation: number) =>
  [...origin, ...extent.flat(), rotation].map((v) => (Number.isFinite(v) ? v : 0));
/** getModelInstance gives six digits of a number. */
const alike = (a?: number[], b?: number[]) =>
  a === b || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]!) <= 1e-5 * Math.abs(v)));

/** A transformation's origin, extent and rotation (any may be missing) → the plate's centre in px; an MSL-style
 *  `extent` with no `origin` sits at the extent's centre. An extent drawn right to left is a mirror; one drawn top to
 *  bottom is a mirror turned half round (flipped first, then turned, as Modelica does); both is a half turn. */
function placed(
  origin: number[] | undefined,
  extent: number[][] | undefined,
  rotation: number | undefined,
): Placement | null {
  const [[x1, y1] = [], [x2, y2] = []] = extent ?? [];
  const at = (o: number | undefined, a: number | undefined, b: number | undefined) =>
    (Number.isFinite(o) ? o! : 0) + (Number(a) + Number(b)) / 2;
  const cx = at(origin?.[0], x1, x2),
    cy = at(origin?.[1], y1, y2);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const [x, y] = toPx(cx, cy);
  const flipX = Number(x1) > Number(x2),
    flipY = Number(y1) > Number(y2);
  const turn = (Number.isFinite(rotation) ? Math.round(rotation! / 90) * 90 : 0) + (flipY ? 180 : 0);
  const place: Placement = {
    x: snap(x),
    y: snap(y),
    rotation: (((turn % 360) + 360) % 360) as Placement["rotation"],
    ...(flipX !== flipY ? { mirror: true } : {}),
  };
  asRead.set(place, numbers(origin ?? [0, 0], extent!, rotation ?? 0));
  return place;
}

/** What a transformation's text says in numbers. `placed`: it has an origin of its own. */
type Transformation = { origin: Pair; extent: [Pair, Pair]; turn: number; placed: boolean };
type Pair = [number, number];

/** The arguments of `record`, `transformation(…)`, once `change` has changed its numbers: one that stays is as it was
 *  written. Null when it gives no extent. */
function changed(record: string, change: (t: Transformation) => void): string | null {
  const args = new Map<string, string>();
  const list = record.slice(record.indexOf("(") + 1, -1).replace(new RegExp(COMMENT, "g"), "");
  for (const [, key, value] of list.matchAll(/(\w+)\s*=\s*(.*?)\s*(?=,\s*\w+\s*=|$)/gs)) args.set(key!, value!);
  const numbers = (key: string) => {
    const of = args
      .get(key)
      ?.split(/[{},\s]+/)
      .filter(Boolean)
      .map(Number);
    if (of?.some((v) => !Number.isFinite(v)))
      throw new Error("This part's Placement holds more than numbers: change it in the Text view");
    return of;
  };
  const extent = numbers("extent");
  if (extent?.length !== 4) return null;
  const t: Transformation = {
    origin: (numbers("origin") ?? [0, 0]) as Pair,
    extent: [extent.slice(0, 2) as Pair, extent.slice(2) as Pair],
    turn: numbers("rotation")?.[0] ?? 0,
    placed: args.has("origin"),
  };
  change(t);
  const pair = (p: Pair) => `{${p.map((v) => String(+v.toFixed(6))).join(", ")}}`;
  const put = (key: string, now: number[], text: string) => {
    const was = numbers(key) ?? now.map(() => 0);
    if (now.some((v, i) => v !== was[i])) args.set(key, text);
  };
  put("origin", t.origin, pair(t.origin));
  put("extent", t.extent.flat(), `{${t.extent.map(pair).join(", ")}}`);
  put("rotation", [t.turn], Number.isInteger(t.turn) ? t.turn.toFixed(1) : String(+t.turn.toFixed(6)));
  return [...args].map(([key, value]) => `${key}=${value}`).join(", ");
}

const middle = ([[x1, y1], [x2, y2]]: [Pair, Pair]): Pair => [(x1 + x2) / 2, (y1 + y2) / 2];

/** Where its extent's middle stands: turned round the origin. */
function centre({ origin, extent, turn }: Transformation): Pair {
  const [cx, cy] = middle(extent);
  const a = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return [origin[0] + cx * cos - cy * sin, origin[1] + cx * sin + cy * cos];
}

/** Moves its origin, or its extent where it has neither an origin nor a turn. */
function shift(t: Transformation, dx: number, dy: number) {
  const by = ([x, y]: Pair): Pair => [x + dx, y + dy];
  if (t.placed || t.turn) t.origin = by(t.origin);
  else t.extent = [by(t.extent[0]), by(t.extent[1])];
}

/** Turns it about its own middle. */
function turn(t: Transformation, by: number) {
  if (!by) return;
  const [cx, cy] = middle(t.extent);
  if (cx || cy) {
    // a turn goes round the origin: it moves to the middle first, or the part would swing round the corner
    t.origin = centre(t);
    t.extent = t.extent.map(([x, y]) => [x - cx, y - cy]) as [Pair, Pair];
  }
  [t.turn, t.placed] = [(((t.turn + by) % 360) + 360) % 360, true];
}

/** `placement`, a part's Placement as its class has it, with the part's place moved to `to`: what an updateComponent
 *  gives. Only the origin (or, without one, the extent's position), the turn and a mirrored extent change; the size, and
 *  a number that stays, are as they were written (#533). A part with no place yet gets one of the usual size. */
export function movedPlace(placement: string, to: Placement): string {
  const place = changed(recordIn(placement, "transformation"), (t) => {
    const from = placed(t.origin, t.extent, t.turn)!;
    const [cx, cy] = middle(t.extent);
    const [tx, ty] = toUnits(to.x, to.y);
    const dx = to.x === from.x ? 0 : tx - t.origin[0] - cx;
    const dy = to.y === from.y ? 0 : ty - t.origin[1] - cy;
    const [[x1, y1], [x2, y2]] = t.extent;
    if (!!from.mirror !== !!to.mirror)
      t.extent = [
        [x2, y1],
        [x1, y2],
      ];
    turn(t, to.rotation - placed(t.origin, t.extent, t.turn)!.rotation);
    shift(t, dx, dy);
  });
  return place === null ? placeIn(placementAnnotation(to)) : `Placement(transformation(${place}))`;
}

/** What an undo gives a part that stands at `from` and stood at `to`, where its Placement was `written` so: that. When
 *  its Placement of now was changed since the part came to `from`, in the text or in another window, that one is moved
 *  to `to`: a size typed meanwhile stays (#540). */
export function placedBack(placement: string, from: Placement | undefined, to: Placement, written?: string): string {
  let now: number[] | undefined;
  try {
    changed(recordIn(placement, "transformation"), (t) => (now = numbers(t.origin, t.extent, t.turn)));
  } catch {
    // it holds more than numbers
  }
  const kept = alike(now, from && asRead.get(from));
  return written !== undefined && kept ? placeIn(written) : movedPlace(placement, to);
}

/** The way out of a block at each of its sides, and its angle. */
const OUT = { right: [1, 0, 0], top: [0, 1, 90], left: [-1, 0, 180], bottom: [0, -1, 270] } as const;
type Side = keyof typeof OUT;

/** `placement` with the connector moved on its class's icon, from the edge `from` to `to` on the edge `side`: what an
 *  updateComponent gives. Its size stays, and how far it stood out of the icon's `extent` (#535); on another side it is
 *  turned with the edge, so it points in or out of the block as before. Without an iconTransformation it stood there as
 *  on the diagram, and gets one like it. */
export function movedOnIcon(placement: string, from: Side, side: Side, to: Pair, extent: number[]): string {
  const [x1, y1, x2, y2] = extent as [number, number, number, number];
  const own = recordIn(placement, "iconTransformation") || recordIn(placement, "transformation");
  const move = (t: Transformation) => {
    const [x, y] = centre(t);
    const out = Math.max(0, x1 - x, x - x2, y1 - y, y - y2);
    turn(t, OUT[side][2] - OUT[from][2]);
    shift(t, to[0] + OUT[side][0] * out - x, to[1] + OUT[side][1] * out - y);
  };
  const usual = "transformation(origin={0, 0}, extent={{-10, -10}, {10, 10}})";
  return `Placement(iconTransformation(${changed(own, move) ?? changed(usual, move)}))`;
}

/** A wire's Line from `getNthConnectionAnnotation`: `{Line(true, {0,0}, 0, {{x,y},…}, …)}`, after its visible its
 *  origin, turn and points. */
export function lineOf(answer: string): Pick<Connection, "points" | "line"> {
  let v: Val;
  try {
    v = parseValue(answer);
  } catch {
    return {};
  }
  const call = parseCall(list(v)[0]);
  if (!call || call.name !== "Line") return {};
  const numbers = (text: string | undefined) => list(parseValue(text ?? "{}")).map((c) => Number(atom(c)));
  const points = list(parseValue(call.args[3] ?? "{}")).map((p) => list(p).map((c) => Number(atom(c))));
  return wired(points, numbers(call.args[1]), Number(call.args[2] ?? 0));
}

/** What the model keeps of a Line's points: the corners between its ends, on the grid, and the whole line. */
function wired(points: number[][], origin?: number[], turn?: number): Pick<Connection, "points" | "line"> {
  const line = points.map(([x, y]) => toPx(x, y));
  const corners = line.slice(1, -1).map(([x, y]): [number, number] => [snap(x), snap(y)]);
  // what an origin or a turn of its own moves, its points alone don't say
  const whole = line.length > 1 && !origin?.some(Boolean) && !turn;
  return { ...(corners.length ? { points: corners } : {}), ...(whole ? { line } : {}) };
}

const auto = (i: number): Placement => ({
  x: snap(160 + (i % 4) * 200),
  y: snap(120 + Math.floor(i / 4) * 160),
  rotation: 0,
});

export type Read = { model: StudioModel; looks: IconCache };

// ponytail: per-class defaults cached for the session; a user class edited in place keeps its old defaults until reload
const defaultsOf = new Map<string, Promise<Record<string, string>>>();
// A class's restriction never changes under Studio; one lookup per class for the session.
const typeCache = new Map<string, boolean>();

/** The per-class caches above without the classes `which` names, or emptied (a test reads the same classes two ways). */
export function forgetClasses(which = (_cls: string) => true) {
  for (const cache of [defaultsOf, typeCache]) for (const cls of cache.keys()) if (which(cls)) cache.delete(cls);
}

const numberOrString = (v: string) => v.startsWith('"') || (v !== "" && Number.isFinite(Number(v)));

/** A class's unset parameters in two, as a part has them: the numbers, which show and edit, and the Strings as written,
 *  which only the texts of its icon say. */
function unset(all: Record<string, string>): Pick<ComponentInst, "defaults" | "words"> {
  const of = (words: boolean) => Object.entries(all).filter(([, v]) => v.startsWith('"') === words);
  const [defaults, words] = [of(false), of(true)];
  return {
    ...(defaults.length ? { defaults: Object.fromEntries(defaults) } : {}),
    ...(words.length ? { words: Object.fromEntries(words) } : {}),
  };
}

/** A class's parameters that are a number or a String, and what they are when not set (`C`: its `start`, 1), so an unset C
 *  still shows and edits, and a text of the icon still says an unset String. */
export function classDefaults(omc: OmcCalls, cls: string): Promise<Record<string, string>> {
  let got = defaultsOf.get(cls);
  if (!got) {
    got = (async () => {
      const out: Record<string, string> = {};
      const names = list(parseValue(await omc.call(`getParameterNames(${cls})`).catch(() => "{}"))).map(atom);
      for (const id of names) {
        let v = atom(parseValue(await omc.call(`getParameterValue(${cls}, ${quoted(id)})`).catch(() => '""')));
        if (v === "")
          v = atom(parseValue(await omc.call(`getComponentModifierValue(${cls}, ${id}.start)`).catch(() => '""')));
        if (numberOrString(v)) out[id] = v;
      }
      return out;
    })();
    defaultsOf.set(cls, got);
  }
  return got;
}

/** The model as the canvas shows it. One `getModelInstance` gives its parts, wires, values and their classes'
 *  defaults (#97: an open was ~180 calls, ~10 ms each through the runtime); a model omc can't instantiate (a
 *  part whose class is missing, a typo the user is about to fix) is read call by call, as before. `onPart`: how
 *  many of the components are read, as each one is (an open says so while it waits). */
export async function readModel(
  omc: OmcCalls,
  name: string,
  file: string | undefined,
  looks: IconCache,
  onPart?: (done: number, of: number) => void,
): Promise<StudioModel> {
  let inst: Inst | undefined;
  try {
    const got = JSON.parse(JSON.parse(await omc.call(`getModelInstance(${name})`))) as Inst;
    if (got?.name === name) inst = got;
  } catch {
    // not instantiable, or an omc without getModelInstance: the calls below
  }
  return inst ? fromInstance(omc, inst, file, looks, onPart) : readByCalls(omc, name, file, looks, onPart);
}

export async function readByCalls(
  omc: OmcCalls,
  name: string,
  file: string | undefined,
  looks: IconCache,
  onPart?: (done: number, of: number) => void,
): Promise<StudioModel> {
  const comps = list(parseValue(await omc.call(`getComponents(${name})`)));
  const inText = [...(await declaredIn(omc, name))];
  const components: ComponentInst[] = [];
  const entries: EntryPoint[] = [];
  const connectors: StudioModel["connectors"] = {};
  const wires: Connection[] = [];
  const nConnections = Number(await omc.call(`getConnectionCount(${name})`)) || 0;
  for (let n = 1; n <= nConnections; n++) {
    const c = list(parseValue(await omc.call(`getNthConnection(${name}, ${n})`)));
    const drawn = lineOf(await omc.call(`getNthConnectionAnnotation(${name}, ${n})`));
    wires.push({ a: atom(c[0]), b: atom(c[1]), ...drawn });
  }

  const typeClass = typeCache;
  const undrawn: Undrawn = { hidden: 0 };
  const vars: ModelVar[] = [];
  let index = 0;
  for (let i = 0; i < comps.length; i++) {
    onPart?.(i, comps.length);
    const c = list(comps[i]);
    const cls = atom(c[0]);
    const id = atom(c[1]);
    if (!cls || !id) continue;
    const variability = atom(c[8]);
    const addVar = () =>
      vars.push({
        name: id,
        type: shortName(cls),
        variability,
        causality: atom(c[10]),
        visibility: atom(c[3]) === "protected" ? "protected" : "public",
        ...(atom(c[2]) ? { comment: atom(c[2]) } : {}),
        ...(list(c[11]).map(atom).some(Boolean) ? { array: true } : {}),
      });
    // top-level parameters and plain variables are not parts: Real, or a `type` such as
    // Modelica.Units.SI.Inductance, or anything declared parameter/constant
    if (PRIMITIVE.has(cls) || variability === "parameter" || variability === "constant") {
      addVar();
      continue;
    }
    if (!typeClass.has(cls))
      typeClass.set(cls, atom(parseValue(await omc.call(`getClassRestriction(${cls})`))) === "type");
    if (typeClass.get(cls)) {
      addVar();
      continue;
    }
    // a protected part is hidden by design; counted so the dock can say nothing vanished
    if (atom(c[3]) === "protected") {
      undrawn.hidden++;
      continue;
    }
    // an array (`R[3]`) and a conditional (`if useG`): drawn as declared; whether the condition holds isn't known here
    const dims = list(c[11]).map(atom).filter(Boolean);
    // a name declared twice, which omc makes no instance of, is two parts: each takes its own declaration
    const at = inText.findIndex((d) => d.name === id);
    const says = at < 0 ? undefined : inText.splice(at, 1)[0];
    const names = list(parseValue(await omc.call(`getComponentModifierNames(${name}, ${quoted(id)})`)));
    const params: Record<string, string> = {};
    for (const m of names) {
      const key = atom(m);
      params[key] = atom(parseValue(await omc.call(`getComponentModifierValue(${name}, ${id}.${key})`)));
    }
    const look = await classLook(omc, looks, cls, id);
    Object.assign(connectors, look.connectors);
    const placement = placementOf(says?.annotation ?? "") ?? auto(index);
    index++;
    const defaults = await classDefaults(omc, cls);
    components.push({
      name: id,
      class: cls,
      ...(atom(c[2]) ? { comment: atom(c[2]) } : {}),
      ...(dims.length ? { dims } : {}),
      ...(says?.condition ? { condition: { text: says.condition, on: true } } : {}),
      params,
      ...unset(defaults),
      placement,
      ...(says && !recordIn(says.annotation, "transformation") ? { unplaced: true as const } : {}),
      ...(look.icon ? { icon: look.icon } : {}),
      ...(look.art?.length ? { art: look.art } : {}),
      ...(look.picture ? { picture: look.picture } : {}),
      ...(look.kinds ? { kinds: look.kinds } : {}),
      ports: look.icon?.ports ?? [],
    });

    const causal = CAUSAL.exec(shortName(cls));
    if (causal && look.connector) {
      const other = wires.find((w) => w.a === id || w.b === id);
      entries.push({
        name: id,
        kind: causal[2] === "Input" ? "input" : "output",
        target: other ? (other.a === id ? other.b : other.a) : "",
      });
    }
  }

  const decl = new Map(
    comps.map((c) => [atom(list(c)[1]), { cls: atom(list(c)[0]), private: atom(list(c)[3]) === "protected" }]),
  );
  const params = await readParams(omc, name, decl);
  const values = new Map(params.map((p) => [p.id, String(p.default)]));
  for (const v of vars) if (values.has(v.name)) v.value = values.get(v.name);
  // getSimulationOptions: {startTime, stopTime, tolerance, numberOfIntervals, interval}
  const stopTime = Number(atom(list(parseValue(await omc.call(`getSimulationOptions(${name})`).catch(() => "{}")))[1]));
  const own = await omc.op<OwnIcon>("icon", { class: name }).catch((): OwnIcon => ({}));
  // its own Diagram(graphics), read without evaluating the class
  const diagram = await diagramOf(omc, name);
  return {
    name,
    ...(file ? { file } : {}),
    components,
    connections: wires,
    params,
    ...(vars.length ? { vars } : {}),
    entries,
    ...iconOf(own),
    ...diagram,
    connectors: { ...own.connectors, ...connectors },
    ...(undrawn.hidden ? { undrawn } : {}),
    ...(stopTime > 0 ? { stopTime } : {}),
  };
}

type OwnIcon = {
  icon?: StudioModel["icon"];
  art?: ArtLayer[];
  bases?: object[];
  /** The connector classes of its icon's ports, its own and those it has from the classes it extends. */
  connectors?: StudioModel["connectors"];
};

/** The coordinates an icon's drawing is saved in (the server's set_icon): [x1, y1, x2, y2]. */
export const plateExtent = ({ w = 1, h = 1 }: { w?: number; h?: number } = {}) =>
  [-100 * w, -100 * h, 100 * w, 100 * h] as [number, number, number, number];

/** The icon's own coordinate system, where it isn't the usual one: `written`, else that of its drawing, which a base
 *  class may give. */
function iconExtentOf(own: OwnIcon, written?: number[][]): Pick<StudioModel, "iconExtent"> {
  const e = written?.flat() ?? own.art?.at(-1)?.extent;
  if (e?.length !== 4 || !e.every(Number.isFinite)) return {};
  const [x1, y1, x2, y2] = e as [number, number, number, number];
  const iconExtent: StudioModel["iconExtent"] = [
    Math.min(x1, x2),
    Math.min(y1, y2),
    Math.max(x1, x2),
    Math.max(y1, y2),
  ];
  return iconExtent.join() === plateExtent(own.icon).join() ? {} : { iconExtent };
}

/** The class's own Diagram(graphics), read without evaluating the class, and their words. */
async function diagramOf(omc: OmcCalls, name: string): Promise<Pick<StudioModel, "diagram" | "drawn">> {
  const { art = [], words } = await omc
    .op<{ art?: ArtLayer[]; words?: string[] }>("diagram", { class: name })
    .catch(() => ({ art: [], words: undefined }));
  return art.length ? { diagram: art, ...(words ? { drawn: words } : {}) } : {};
}

/** The model's icon as the server's `icon` answered it, for either way of reading a model. `iconBases`: how the shapes of
 *  its base classes, the first ones in it, are written; without them set_icon takes those for the class's own. */
function iconOf(own: OwnIcon, written?: number[][]): Pick<StudioModel, "icon" | "iconBases" | "iconExtent"> {
  return {
    ...(own.icon ? { icon: own.icon } : {}),
    ...(own.bases ? { iconBases: own.bases } : {}),
    ...iconExtentOf(own, written),
  };
}

/** A parameter of the model's own, its value `raw` as the .mo writes it. */
function paramOf(id: string, raw: string, more: Pick<Param, "modelica" | "private">): Param {
  if (raw === "true" || raw === "false") return { id, type: "boolean", default: raw === "true", ...more };
  const v = Number(raw);
  if (raw === "" || !Number.isFinite(v)) return { id, type: "text", default: raw, ...more };
  return { id, type: "number", default: v, ...(String(v) === raw ? {} : { written: raw }), ...more };
}

async function readParams(
  omc: OmcCalls,
  model: string,
  decl: Map<string, { cls: string; private: boolean }>,
): Promise<StudioModel["params"]> {
  const out: StudioModel["params"] = [];
  for (const id of list(parseValue(await omc.call(`getParameterNames(${model})`))).map(atom)) {
    const raw = atom(parseValue(await omc.call(`getParameterValue(${model}, ${quoted(id)})`)));
    const d = decl.get(id);
    out.push(paramOf(id, raw, { ...(d?.cls ? { modelica: d.cls } : {}), ...(d?.private ? { private: true } : {}) }));
  }
  return out;
}

// getModelInstance's JSON (omc 1.27): what the reader below takes from it.
type Mods = string | { [key: string]: Mods | boolean };
type Element = {
  $kind?: string;
  generated?: boolean;
  name: string;
  baseClass?: Inst;
  type: string | Inst;
  modifiers?: Mods;
  comment?: string;
  condition?: unknown;
  prefixes?: {
    variability?: string;
    direction?: string;
    public?: boolean;
    final?: boolean;
    replaceable?: boolean | { annotation?: PartNote };
  };
  dims?: { absyn?: string[]; typed?: string[] }; // `typed`: the sizes as they come out: "2"
  annotation?: PartNote;
  value?: { binding?: unknown; value?: unknown }; // `value`: what a formula comes to, where omc can say it
};
type PartNote = { Placement?: { transformation?: { origin?: number[]; extent?: number[][]; rotation?: number } } };
type Cref = { parts: { name: string; subscripts?: unknown[] }[] };
type Inst = {
  name: string;
  restriction?: string;
  prefixes?: { direction?: string };
  elements?: Element[];
  annotation?: {
    experiment?: { StopTime?: number };
    Icon?: { coordinateSystem?: { extent?: number[][] } };
    Diagram?: { graphics?: unknown[] };
  };
  connections?: {
    lhs: Cref;
    rhs: Cref;
    annotation?: { Line?: { points?: number[][]; origin?: number[]; rotation?: number } };
  }[];
};

// a subscript is a number, or omc's expression: a loop's `e[i]`
const crefText = (c: Cref) =>
  c.parts.map((p) => p.name + (p.subscripts?.length ? `[${p.subscripts.map(words).join(",")}]` : "")).join(".");
/** A declaration's own binding as written (`= 300.15`), "" without one. */
const declared = (m: Mods | boolean | undefined) =>
  typeof m === "string" ? m : typeof m === "object" && typeof m.$value === "string" ? m.$value : "";
/** A part's modifiers as getComponentModifierNames/Value name them: `J(phi(start = 0))` → {"phi.start": "0"}; `each`
 *  gets the ones written `each` (`R[3](each R = 10)`: "R"), which undo writes back as they were. */
function flatMods(
  m: Mods | undefined,
  at: string,
  out: Record<string, string>,
  each: string[] = [],
): Record<string, string> {
  if (typeof m === "string") {
    if (at) out[at] = m;
  } else if (m) {
    if (at && typeof m.$value === "string") out[at] = m.$value;
    if (at && m.each === true) each.push(at);
    for (const [k, v] of Object.entries(m))
      if (k !== "$value" && k !== "each" && k !== "final" && typeof v !== "boolean")
        flatMods(v, at ? `${at}.${k}` : k, out, each);
  }
  return out;
}
/** The experiment's StopTime, the model's own or the nearest base class's (getSimulationOptions: 1 without one). */
function stopTimeOf(i: Inst): number | undefined {
  if (i.annotation?.experiment?.StopTime !== undefined) return Number(i.annotation.experiment.StopTime);
  for (const e of i.elements ?? []) {
    const t = e.$kind === "extends" && e.baseClass ? stopTimeOf(e.baseClass) : undefined;
    if (t !== undefined) return t;
  }
  return undefined;
}
/** Its parts. omc adds an `inner` one, `generated`, for an `outer` that has none: the same part once more. */
const components = (i: Inst) => (i.elements ?? []).filter((e) => e.$kind === "component" && !e.generated);
const variabilityOf = (e: Element) => e.prefixes?.variability ?? "unspecified";
/** A part's Placement: its own, else the one after its `constrainedby`, which omc has as the constraint's (#539). */
const placementIn = ({ annotation, prefixes }: Element) => {
  const constraint = typeof prefixes?.replaceable === "object" ? prefixes.replaceable.annotation : undefined;
  return annotation?.Placement ?? constraint?.Placement;
};

/** A component of a class as the instance has it, its own or a base's, and whether a `final` on the way holds it. */
function member(
  cls: Inst,
  name: string,
  over: (Mods | undefined)[] = [],
): { element: Element; final: boolean } | undefined {
  const finally_ = over.some((m) => typeof m === "object" && typeof m[name] === "object" && m[name].final === true);
  for (const e of cls.elements ?? []) {
    if (e.$kind === "component" && e.name === name)
      return { element: e, final: finally_ || e.prefixes?.final === true };
    const inherited =
      e.$kind === "extends" && e.baseClass ? member(e.baseClass, name, [...over, e.modifiers]) : undefined;
    if (inherited) return inherited;
  }
}

/** The array ports of a part whose size can't be given: `final`, as the imported blocks' nout, or no parameter at all
 *  (`y[3]`). The parameter and how many elements there are. */
function heldSizes(part: Element, ports: IconPort[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof part.type === "string") return out;
  for (const { id, array } of ports) {
    if (!array) continue;
    const size = Number(member(part.type, id)?.element.dims?.typed?.[0]);
    const given = /^[A-Za-z_]\w*$/.test(array) && !member(part.type, array, [part.modifiers])?.final;
    if (!given && Number.isInteger(size)) out[array] = size;
  }
  return out;
}
/** What a part's formulas come to, `R = 2*R0`, as omc says it: to six digits, and only where it is one number. */
function worthOf(part: Element, params: Record<string, string>): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof part.type === "string") return out;
  for (const [id, text] of Object.entries(params)) {
    if (Number.isFinite(Number(text))) continue;
    const said = member(part.type, id)?.element.value;
    const is = said?.value ?? said?.binding;
    if (typeof is === "number") out[id] = is;
  }
  return out;
}
/** Whether a declaration is a value, listed beside the diagram, and not a part on it. */
const isValue = (e: Element) =>
  PRIMITIVE.has(typeof e.type === "string" ? e.type : e.type.name) ||
  (typeof e.type !== "string" && e.type.restriction === "type") ||
  variabilityOf(e) === "parameter" ||
  variabilityOf(e) === "constant";
/** How many parts it has from the classes it extends: the diagram doesn't draw them (articula#171). */
const inheritedParts = (i: Inst): number =>
  (i.elements ?? []).reduce(
    (n, { $kind, baseClass }) =>
      $kind === "extends" && typeof baseClass === "object"
        ? n + components(baseClass).filter((e) => !isValue(e)).length + inheritedParts(baseClass)
        : n,
    0,
  );

type Signals = NonNullable<StudioModel["buses"]>[string];
/** What a class has, with what the classes it extends have. */
const withBases = (i: Inst): Inst[] => [
  i,
  ...(i.elements ?? []).flatMap((e) =>
    e.$kind === "extends" && typeof e.baseClass === "object" ? withBases(e.baseClass) : [],
  ),
];
const partOf = (cls: Element["type"] | undefined, name: string) =>
  typeof cls === "object"
    ? withBases(cls)
        .flatMap(components)
        .find((e) => e.name === name)
    : undefined;
const directionOf = (e: Element | undefined) =>
  e?.prefixes?.direction ?? (typeof e?.type === "object" ? e.type.prefixes?.direction : undefined);

/** The signals of the bus `bus` in the class `cls` (StudioModel's `buses`), whose path in the model is `at`: what the
 *  bus declares, and what the class and its parts wire to it. */
function signalsInside(cls: Inst, bus: string, at = "", out: Signals = {}, seen = new Set<string>()): Signals {
  if (seen.has(at + bus)) return out; // two buses wired to one another
  seen.add(at + bus);
  // of the ends inside, the one a signal comes from is the one to say
  const has = (name: string, more: Signals[string]) =>
    (out[name] = more.gives && !out[name]?.gives ? { ...out[name], ...more } : { ...more, ...out[name] });
  const type = partOf(cls, bus)?.type;
  for (const e of typeof type === "object" ? withBases(type).flatMap(components) : [])
    has(e.name, typeof e.type === "object" && e.type.restriction === "expandable connector" ? { bus: true } : {});
  if (!at) return out; // the model's own wires are the diagram's
  // omc says a wire inside a part by its path from the model: `s.hot.y`
  const path = (c: Cref) => (crefText(c).startsWith(at) ? crefText(c).slice(at.length) : crefText(c));
  for (const { lhs, rhs } of withBases(cls).flatMap((c) => c.connections ?? []))
    for (const [end, other] of [
      [path(lhs), path(rhs)],
      [path(rhs), path(lhs)],
    ] as const) {
      const [part = "", port] = other.split(".");
      const its = partOf(cls, part.replace(/\[.*$/, ""));
      const signal = signalOf(end, bus);
      if (signal) {
        // out of a part's output, or of what the class itself is given
        const gives = port ? directionOf(partOf(its?.type, port)) === "output" : directionOf(its) === "input";
        has(signal.name, {
          ...{ end: at + other, ...(gives ? { gives: true } : {}) },
          ...(signal.bus ? { bus: true } : {}),
        });
      } else if (end === bus && !port) signalsInside(cls, other, at, out, seen);
      else if (end === bus && typeof its?.type === "object") signalsInside(its.type, port!, `${at}${part}.`, out, seen);
    }
  return out;
}

/** The values a class has from the classes it extends, each as the outermost `extends` that says one has it: listed
 *  beside the model's own, not edited there. */
function inheritedVars(cls: Inst, over: (Mods | undefined)[] = []): ModelVar[] {
  return (cls.elements ?? []).flatMap((e) => {
    const base = e.$kind === "extends" ? e.baseClass : undefined;
    if (typeof base !== "object") return [];
    const said = [...over, e.modifiers];
    const own = components(base)
      .filter(isValue)
      .map((v): ModelVar => {
        const variability = variabilityOf(v);
        const bound = variability === "parameter" || variability === "constant";
        const value = [...said.map((m) => (typeof m === "object" ? m[v.name] : undefined)), v.modifiers]
          .map(declared)
          .find((s) => s !== "");
        return {
          name: v.name,
          type: shortName(typeof v.type === "string" ? v.type : v.type.name),
          variability,
          causality: v.prefixes?.direction ?? "unspecified",
          visibility: v.prefixes?.public === false ? "protected" : "public",
          inherited: shortName(base.name),
          ...(v.comment ? { comment: v.comment } : {}),
          ...(bound && value ? { value } : {}),
          ...(v.dims?.absyn?.length ? { array: true } : {}),
        };
      });
    return [...own, ...inheritedVars(base, said)];
  });
}

/** classDefaults from a class as the instance has it: its parameters' own bindings, else their `start`. */
function defaultsIn(cls: Inst): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of components(cls)) {
    if (e.prefixes?.variability !== "parameter") continue;
    let v = declared(e.modifiers);
    if (v === "" && typeof e.modifiers === "object") v = declared(e.modifiers.start);
    if (numberOrString(v)) out[e.name] = v;
  }
  return out;
}

async function fromInstance(
  omc: OmcCalls,
  inst: Inst,
  file: string | undefined,
  looks: IconCache,
  onPart?: (done: number, of: number) => void,
): Promise<StudioModel> {
  const name = inst.name;
  const wires: Connection[] = (inst.connections ?? []).map((c) => {
    const { points, origin, rotation } = c.annotation?.Line ?? {};
    return { a: crefText(c.lhs), b: crefText(c.rhs), ...(points ? wired(points, origin, rotation) : {}) };
  });
  const comps = components(inst);
  const inText = comps.some((e) => e.condition !== undefined) ? await declaredIn(omc, name) : [];
  const components_: ComponentInst[] = [];
  const entries: EntryPoint[] = [];
  const connectors: StudioModel["connectors"] = {};
  const buses: NonNullable<StudioModel["buses"]> = {};
  const undrawn: Undrawn = { hidden: 0 };
  const vars: ModelVar[] = [];
  let index = 0;
  for (const [i, e] of comps.entries()) {
    onPart?.(i, comps.length);
    const cls = typeof e.type === "string" ? e.type : e.type.name;
    const restriction = typeof e.type === "string" ? "" : (e.type.restriction ?? "");
    const variability = variabilityOf(e);
    if (isValue(e)) {
      vars.push({
        name: e.name,
        type: shortName(cls),
        variability,
        causality: e.prefixes?.direction ?? "unspecified",
        visibility: e.prefixes?.public === false ? "protected" : "public",
        ...(e.comment ? { comment: e.comment } : {}),
        ...(e.dims?.absyn?.length ? { array: true } : {}),
      });
      continue;
    }
    typeCache.set(cls, false);
    if (e.prefixes?.public === false) {
      undrawn.hidden++;
      continue;
    }
    // an array (`R[3]`) and a conditional (`if useG`): drawn as declared. The instance has the condition's value
    // (false, or {binding: true}), not its text
    const dims = e.dims?.absyn ?? [];
    const condition =
      e.condition === undefined
        ? undefined
        : {
            text: inText.find((d) => d.name === e.name)?.condition ?? "",
            on: e.condition !== false && (e.condition as { binding?: unknown })?.binding !== false,
          };
    const look = await classLook(omc, looks, cls, e.name, restriction);
    Object.assign(connectors, look.connectors);
    const place = placementIn(e);
    const t = place?.transformation;
    const placement = (t && placed(t.origin, t.extent, t.rotation)) ?? auto(index);
    const written = t ? placementText(place!) : "";
    if (written !== undefined) asWritten.set(placement, written);
    index++;
    const each: string[] = [];
    if (!defaultsOf.has(cls) && typeof e.type !== "string") defaultsOf.set(cls, Promise.resolve(defaultsIn(e.type)));
    const defaults = await classDefaults(omc, cls);
    const held = heldSizes(e, look.icon?.ports ?? []);
    const params = flatMods(typeof e.modifiers === "object" ? e.modifiers : undefined, "", {}, each);
    const worth = worthOf(e, params);
    for (const port of look.icon?.ports ?? []) {
      if (look.connectors[port.class]?.kind !== "expandable" || typeof e.type === "string") continue;
      const signals = look.connector ? signalsInside(inst, e.name) : signalsInside(e.type, port.id, `${e.name}.`);
      if (Object.keys(signals).length) buses[look.connector ? e.name : `${e.name}.${port.id}`] = signals;
    }
    components_.push({
      name: e.name,
      class: cls,
      ...(e.comment ? { comment: e.comment } : {}),
      ...(dims.length ? { dims } : {}),
      ...(condition ? { condition } : {}),
      params,
      ...(Object.keys(worth).length ? { worth } : {}),
      ...(each.length ? { each } : {}),
      ...unset(defaults),
      ...(Object.keys(held).length ? { held } : {}),
      placement,
      ...(t ? {} : { unplaced: true as const }),
      ...(look.icon ? { icon: look.icon } : {}),
      ...(look.art?.length ? { art: look.art } : {}),
      ...(look.picture ? { picture: look.picture } : {}),
      ...(look.kinds ? { kinds: look.kinds } : {}),
      ports: look.icon?.ports ?? [],
    });
    const causal = CAUSAL.exec(shortName(cls));
    if (causal && look.connector) {
      const other = wires.find((w) => w.a === e.name || w.b === e.name);
      entries.push({
        name: e.name,
        kind: causal[2] === "Input" ? "input" : "output",
        target: other ? (other.a === e.name ? other.b : other.a) : "",
      });
    }
  }
  const params: StudioModel["params"] = [];
  for (const e of comps) {
    if (e.prefixes?.variability !== "parameter") continue;
    params.push(
      paramOf(e.name, declared(e.modifiers), {
        modelica: typeof e.type === "string" ? e.type : e.type.name,
        ...(e.prefixes?.public === false ? { private: true } : {}),
      }),
    );
  }
  const values = new Map(params.map((p) => [p.id, String(p.default)]));
  for (const v of vars) if (values.has(v.name)) v.value = values.get(v.name);
  // a constant is no parameter: its value is the one it is declared with
  for (const e of comps) {
    const v = vars.find((x) => x.name === e.name && x.variability === "constant");
    if (v && declared(e.modifiers)) v.value = declared(e.modifiers);
  }
  for (const v of inheritedVars(inst)) if (!vars.some((o) => o.name === v.name)) vars.push(v);
  const stopTime = stopTimeOf(inst) ?? 1;
  const inherited = inheritedParts(inst);
  if (inherited) undrawn.inherited = inherited;
  const own = await omc.op<OwnIcon>("icon", { class: name }).catch((): OwnIcon => ({}));
  // its own Diagram(graphics), when it has any: the server's `diagram` reads them as it reads a class's Icon
  const diagram = inst.annotation?.Diagram?.graphics?.length ? await diagramOf(omc, name) : {};
  return {
    name,
    ...(file ? { file } : {}),
    components: components_,
    connections: wires,
    params,
    ...(vars.length ? { vars } : {}),
    entries,
    ...iconOf(own, inst.annotation?.Icon?.coordinateSystem?.extent),
    connectors: { ...own.connectors, ...connectors },
    ...(Object.keys(buses).length ? { buses } : {}),
    ...diagram,
    ...(undrawn.hidden || undrawn.inherited ? { undrawn } : {}),
    ...(stopTime > 0 ? { stopTime } : {}),
  };
}

export { GRID };
