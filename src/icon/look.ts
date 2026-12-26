import {
  CELL,
  CORNER,
  DASH,
  FILL,
  FONT,
  iconValid,
  SIZE,
  STROKE,
  WEIGHT,
  type BlockDef,
  type Corner,
  type Dash,
  type Fill,
  type IconDef,
  type IconPort,
  type Prim,
  type Pt,
  type Stroke,
  type Weight,
} from "@paperboatlab/ui/canvas";
import type { ArtLayer, EntryPoint, StudioModel } from "../model/types.ts";
import { short } from "../store/looks.ts";
import { CAUSAL, plateExtent } from "../store/read.ts";

/** Rows x columns, as a matrix is counted: "1x2" is one row of two cells (wide), "2x1" two rows (tall). */
export type PlateSizeKey = "1x1" | "1x2" | "2x1";
export const PLATE_SIZES: readonly PlateSizeKey[] = ["1x1", "1x2", "2x1"];
const PLATE_WH: Record<PlateSizeKey, [1 | 2, 1 | 2]> = { "1x1": [1, 1], "1x2": [2, 1], "2x1": [1, 2] };

type Extent = ArtLayer["extent"];
const PAD = 8; // the kit's plate inset for icon art (icon.ts)

/** The pixels a unit of the coordinate system `extent` has on a plate `w` by `h`: one scale for both axes. */
export function unitOn([x1, y1, x2, y2]: Extent, w: number, h: number): number {
  return Math.min((w - 2 * PAD) / (Math.abs(x2 - x1) || 200), (h - 2 * PAD) / (Math.abs(y2 - y1) || 200));
}

/** Where the coordinate system `extent` lies on a plate `w` by `h`, in its middle: [left, top, width, height] in pixels.
 *  It isn't as wide as the inside of the plate, whose cells are wider than high while the icon's are square. */
export function areaOn(extent: Extent, w: number, h: number): Area {
  const [x1, y1, x2, y2] = extent;
  const unit = unitOn(extent, w, h);
  const [dw, dh] = [(Math.abs(x2 - x1) || 200) * unit, (Math.abs(y2 - y1) || 200) * unit];
  return [(w - dw) / 2, (h - dh) / 2, dw, dh];
}

export type Area = [left: number, top: number, width: number, height: number];

/** A shape of the model's icon or of a drawing on it. `id` is its number for as long as the window has the model: it
 *  stays with it when it is moved, saved or changed by somebody else (`named`). */
export type Shape = Prim & { id?: number };

let lastId = 0;
/** `icon` with a number for each new shape: one just drawn, or a copy, which has the number of the shape it is of. */
export function numbered(icon: IconDef): IconDef {
  const seen = new Set<number>();
  const g = icon.g.map((p: Shape) => {
    const id = p.id === undefined || seen.has(p.id) ? ++lastId : p.id;
    seen.add(id);
    return id === p.id ? p : { ...p, id };
  });
  return { ...icon, g };
}

const plain = (p: Shape) => JSON.stringify({ ...sanitizePrim(p), id: undefined });

/** `icon` as it was read, with the numbers its shapes had in `was`, the same icon before: a shape that is as it was, or
 *  in its place when none came or went, is the same one. */
export function named(icon: IconDef, was: IconDef): IconDef {
  const [before, after] = [was.g.map(plain), icon.g.map(plain)];
  const free = new Set(after.keys());
  const take = (at: number | undefined) => (at !== undefined && free.delete(at) ? at : undefined);
  const same = before.map((p) => take([...free].find((at) => after[at] === p)));
  const at = same.map((is, i) => is ?? (before.length === after.length ? take(i) : undefined));
  const ids = new Map(was.g.map((p: Shape, i) => [at[i], p.id]));
  return numbered({ ...icon, g: icon.g.map((p, i): Shape => ({ ...p, id: ids.get(i) })) });
}

/** `drawn` as the server's ops `draw` and `set_icon` take it: each shape of `was`, the icon it was drawn on, says its
 *  place there (`from`) and is as it is there unless it was changed. */
export function drawnOn(was: IconDef, drawn: IconDef): IconDef {
  const at = new Map(was.g.map((p: Shape, i) => [p.id, i]));
  const g = drawn.g.map(({ id, ...p }: Shape) => {
    const from = at.get(id);
    const old = from === undefined ? undefined : was.g[from];
    return old ? { ...(plain(old) === plain(p) ? old : p), id: undefined, from } : p;
  });
  return { w: drawn.w, h: drawn.h, g };
}

/** What an icon has, each by itself: its shapes, its pins and its size. */
const itemsOf = (icon: IconDef) =>
  new Map<string, string>([
    ...icon.g.map((p: Shape) => [`${p.id}`, plain(p)] as const),
    ...(icon.ports ?? []).map((p) => [`pin ${p.id}`, `${p.side} ${p.at}`] as const),
    ["size", plateSizeKey(icon)],
  ]);
const idsOf = (icon: IconDef) => icon.g.map((p: Shape) => p.id).join();

/** What `now` has otherwise than `was`. */
export function changedIn(was: IconDef, now: IconDef): string[] {
  const [a, b] = [itemsOf(was), itemsOf(now)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((key) => a.get(key) !== b.get(key));
}
/** Whether two icons have the same, in the same order. */
export const sameIcon = (a: IconDef, b: IconDef) => !changedIn(a, b).length && idsOf(a) === idsOf(b);

/** What came into the model's icon beside this window's drawing: a parameter's new name, or what somebody else changed
 *  (`from`, `to`). `mine`: what this window had changed too and not saved by then, which stays as it is drawn. */
export type IconTheirs = { names: [string, string][] } | { from: IconDef; to: IconDef; mine: string[] };

/** `step`, the icon as this window once had it, with what came since. What somebody else has changed is as they left it,
 *  and what they deleted is gone, unless it is `mine`. */
export function withTheirsIn(step: IconDef, theirs: IconTheirs[]): IconDef {
  return theirs.reduce((icon, one) => {
    if ("names" in one) return renamedIn(icon, new Map(one.names));
    const { from, to } = one;
    const [had, old, now] = [itemsOf(icon), itemsOf(from), itemsOf(to)];
    const changed = (key: string) =>
      old.has(key) && old.get(key) !== now.get(key) && (had.get(key) === old.get(key) || !one.mine.includes(key));
    const isNew = (key: string) => !old.has(key) && !had.has(key);
    const shape = (id?: number) => to.g.find((p: Shape) => p.id === id);
    const g = icon.g.flatMap((p: Shape) => (changed(`${p.id}`) ? (shape(p.id) ?? []) : p));
    // only they have changed the order, or put one in between: theirs
    const order = idsOf(icon) === idsOf(from) ? new Map(to.g.map((p: Shape, i) => [p.id, i])) : undefined;
    const all: Shape[] = [...g, ...to.g.filter((p: Shape) => isNew(`${p.id}`))];
    if (order) all.sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
    const pin = (id: string) => to.ports?.find((p) => p.id === id);
    const ports = [
      ...(icon.ports ?? []).flatMap((p) => (changed(`pin ${p.id}`) ? (pin(p.id) ?? []) : p)),
      ...(to.ports ?? []).filter((p) => isNew(`pin ${p.id}`)),
    ];
    const { w, h } = changed("size") ? to : icon;
    return { w, h, g: all, ...(ports.length ? { ports } : {}) };
  }, step);
}

/** `icon` where parameters have the new names of `names`, old to new: its texts say `{gain}` where they said `{k}`. */
export function renamedIn(icon: IconDef, names: ReadonlyMap<string, string>): IconDef {
  const said = (s: string) => s.replace(/\{(\w+)\}/g, (all, name) => (names.has(name) ? `{${names.get(name)}}` : all));
  return { ...icon, g: icon.g.map((p) => (p.t === "text" ? { ...p, s: said(p.s) } : p)) };
}

export const PRIM_KINDS: readonly Prim["t"][] = ["line", "poly", "rect", "ellipse", "arc", "text"];

export const WEIGHT_OPTIONS: { value: Weight; label: string }[] = [
  { value: "thin", label: "thin" },
  { value: "normal", label: "normal" },
  { value: "wire", label: "wire" },
];

export const DASH_OPTIONS: { value: Dash; label: string }[] = [
  { value: "solid", label: "solid" },
  { value: "dash", label: "dash" },
  { value: "dot", label: "dot" },
  { value: "dashdot", label: "dash-dot" },
  { value: "axis", label: "axis" },
];

export const CORNER_OPTIONS: { value: Corner; label: string }[] = [
  { value: "0", label: "0" },
  { value: "sm", label: "sm" },
  { value: "md", label: "md" },
];

export const FONT_OPTIONS: { value: "sans" | "mono"; label: string }[] = [
  { value: "sans", label: "sans" },
  { value: "mono", label: "mono" },
];

export const SIZE_OPTIONS: { value: "12" | "12.5" | "13" | "15" | "30"; label: string }[] = [
  { value: "12", label: "12" },
  { value: "12.5", label: "12.5" },
  { value: "13", label: "13" },
  { value: "15", label: "15" },
  { value: "30", label: "30" },
];

export const SIDE_OPTIONS: { value: IconPort["side"]; label: string }[] = [
  { value: "left", label: "left" },
  { value: "right", label: "right" },
  { value: "top", label: "top" },
  { value: "bottom", label: "bottom" },
];

/** Snaps any coordinate to the 0..100 box in multiples of 5 (§3). */
export function snapTo5(n: number): number {
  if (!Number.isFinite(n)) return 50;
  const clamped = Math.max(0, Math.min(100, Math.round(n / 5) * 5));
  return clamped === 0 ? 0 : clamped;
}

export function plateSizeKey(icon: IconDef | undefined): PlateSizeKey {
  if (icon?.w === 2 && (icon?.h ?? 1) === 1) return "1x2";
  if ((icon?.w ?? 1) === 1 && icon?.h === 2) return "2x1";
  return "1x1";
}

/**
 * The icon, saved in the coordinate system `extent`, on another plate, its drawing keeping its proportions: the 0..100
 * grid has the plate's cells, so the shapes are rescaled about the centre to look the same, shrunk only when they no
 * longer fit. Coordinates snap to the grid (a few units of rounding on the long axis).
 */
export function applyPlateSize(icon: IconDef, size: PlateSizeKey, extent = plateExtent(icon)): IconDef {
  const [w, h] = PLATE_WH[size];
  const [, , ow, oh] = areaOn(extent, CELL.w * (icon.w ?? 1), CELL.h * (icon.h ?? 1));
  const [, , nw, nh] = areaOn(plateExtent({ w, h }), CELL.w * w, CELL.h * h);
  const xs: number[] = [],
    ys: number[] = [];
  for (const p of icon.g) {
    if (p.t === "line" || p.t === "poly") for (const [x, y] of p.p) xs.push(x), ys.push(y);
    else if (p.t === "text") xs.push(p.x), ys.push(p.y);
    else xs.push(p.x, p.x + p.w), ys.push(p.y, p.y + p.h);
  }
  const reach = (vs: number[], px: number) => Math.max(0, ...vs.map((v) => (Math.abs(v - 50) * px) / 100)); // px from the centre
  const [rx, ry] = [reach(xs, ow), reach(ys, oh)];
  const k = Math.min(1, rx ? nw / 2 / rx : 1, ry ? nh / 2 / ry : 1);
  const X = (x: number) => snapTo5(50 + ((x - 50) * k * ow) / nw);
  const Y = (y: number) => snapTo5(50 + ((y - 50) * k * oh) / nh);
  const g = icon.g.map((p): Prim => {
    if (p.t === "line" || p.t === "poly") return { ...p, p: p.p.map(([x, y]): Pt => [X(x), Y(y)]) };
    if (p.t === "text") return { ...p, x: X(p.x), y: Y(p.y) };
    const [x, y] = [X(p.x), Y(p.y)];
    return { ...p, x, y, w: Math.max(5, X(p.x + p.w) - x), h: Math.max(5, Y(p.y + p.h) - y) };
  });
  return { ...icon, w, h, g };
}

export type PrimStyle = {
  stroke?: Stroke;
  weight?: Weight;
  dash?: Dash;
  fill?: Fill;
  corner?: Corner;
  font?: "sans" | "mono";
  size?: 12 | 12.5 | 13 | 15 | 30;
};

function cleanStyle(style?: PrimStyle): Pick<Prim, "stroke" | "weight" | "dash" | "fill"> {
  const out: Pick<Prim, "stroke" | "weight" | "dash" | "fill"> = {};
  if (style?.stroke && Object.hasOwn(STROKE, style.stroke)) out.stroke = style.stroke;
  if (style?.weight && Object.hasOwn(WEIGHT, style.weight)) out.weight = style.weight;
  if (style?.dash && Object.hasOwn(DASH, style.dash)) out.dash = style.dash;
  if (style?.fill && Object.hasOwn(FILL, style.fill)) out.fill = style.fill;
  return out;
}

export function createDefaultPrim(kind: Prim["t"], style?: PrimStyle): Prim {
  const base = cleanStyle(style);
  switch (kind) {
    case "line":
      return {
        t: "line",
        p: [
          [20, 50],
          [80, 50],
        ],
        ...base,
      };
    case "poly":
      return {
        t: "poly",
        p: [
          [30, 25],
          [75, 50],
          [30, 75],
        ],
        ...base,
      };
    case "rect":
      return {
        t: "rect",
        x: 20,
        y: 25,
        w: 60,
        h: 50,
        corner: style?.corner && Object.hasOwn(CORNER, style.corner) ? style.corner : "0",
        ...base,
      };
    case "ellipse":
      return { t: "ellipse", x: 30, y: 30, w: 40, h: 40, ...base };
    case "arc":
      return { t: "arc", x: 25, y: 25, w: 50, h: 50, a0: 0, a1: 270, ...base };
    case "text":
      return {
        t: "text",
        x: 50,
        y: 50,
        s: "M",
        font: style?.font && Object.hasOwn(FONT, style.font) ? style.font : "mono",
        size: style?.size && (SIZE as readonly number[]).includes(style.size) ? style.size : 12,
        ...base,
      };
  }
}

/** A primitive from a drag on the canvas: the box the user pulled, or the default on a click, a text where it was. */
export function primFromDrag(kind: Prim["t"], a: Pt, b: Pt, style?: PrimStyle): Prim {
  const [ax, ay] = a;
  const [bx, by] = b;
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  const w = Math.max(5, Math.abs(bx - ax));
  const h = Math.max(5, Math.abs(by - ay));
  if (Math.abs(bx - ax) < 5 && Math.abs(by - ay) < 5) {
    const made = createDefaultPrim(kind, style);
    return made.t === "text" ? { ...made, x: ax, y: ay } : made;
  }
  const base = cleanStyle(style);
  switch (kind) {
    case "line":
      return { t: "line", p: [a, b], ...base };
    case "poly":
      return {
        t: "poly",
        p: [
          [x, y + h],
          [x + w / 2, y],
          [x + w, y + h],
        ],
        ...base,
      };
    case "rect":
      return {
        t: "rect",
        x,
        y,
        w,
        h,
        corner: style?.corner && Object.hasOwn(CORNER, style.corner) ? style.corner : "0",
        ...base,
      };
    case "ellipse":
      return { t: "ellipse", x, y, w, h, ...base };
    case "arc":
      return { t: "arc", x, y, w, h, a0: 0, a1: 270, ...base };
    case "text":
      return {
        t: "text",
        x: ax,
        y: ay,
        s: "Text",
        font: style?.font && Object.hasOwn(FONT, style.font) ? style.font : "sans",
        size: style?.size && (SIZE as readonly number[]).includes(style.size) ? style.size : 12,
        ...base,
      };
  }
}

/** A corner of the selection box, moved to `point`; rectangles, ellipses and arcs only. */
export function resizePrim(prim: Prim, corner: "nw" | "ne" | "sw" | "se", point: Pt): Prim {
  if (prim.t !== "rect" && prim.t !== "ellipse" && prim.t !== "arc") return prim;
  const x1 = prim.x;
  const y1 = prim.y;
  const x2 = prim.x + prim.w;
  const y2 = prim.y + prim.h;
  const [px, py] = [snapTo5(point[0]), snapTo5(point[1])];
  const nx1 = corner.includes("w") ? Math.min(px, x2 - 5) : x1;
  const nx2 = corner.includes("e") ? Math.max(px, x1 + 5) : x2;
  const ny1 = corner.includes("n") ? Math.min(py, y2 - 5) : y1;
  const ny2 = corner.includes("s") ? Math.max(py, y1 + 5) : y2;
  return sanitizePrim({ ...prim, x: nx1, y: ny1, w: nx2 - nx1, h: ny2 - ny1 });
}

/** The box a primitive covers, for the selection outline and its corner handles. */
export function primBounds(p: Prim): { x: number; y: number; w: number; h: number } {
  switch (p.t) {
    case "line":
    case "poly": {
      const xs = p.p.map((pt) => pt[0]);
      const ys = p.p.map((pt) => pt[1]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return { x: minX - 3, y: minY - 3, w: Math.max(6, maxX - minX + 6), h: Math.max(6, maxY - minY + 6) };
    }
    case "rect":
    case "ellipse":
    case "arc":
      return { x: p.x - 2, y: p.y - 2, w: p.w + 4, h: p.h + 4 };
    case "text":
      return { x: p.x - 14, y: p.y - 8, w: 28, h: 16 };
  }
}

export function addPrimToIcon(icon: IconDef, kind: Prim["t"], style?: PrimStyle): IconDef {
  return {
    ...icon,
    g: [...icon.g, createDefaultPrim(kind, style)],
  };
}

export function movePrimBy(prim: Prim, dx: number, dy: number): Prim {
  const sdx = Math.round(dx / 5) * 5;
  const sdy = Math.round(dy / 5) * 5;
  switch (prim.t) {
    case "line":
    case "poly": {
      const xs = prim.p.map((pt) => pt[0]);
      const ys = prim.p.map((pt) => pt[1]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const clampDx = Math.max(-minX, Math.min(100 - maxX, sdx));
      const clampDy = Math.max(-minY, Math.min(100 - maxY, sdy));
      const p: Pt[] = prim.p.map(([x, y]) => [snapTo5(x + clampDx), snapTo5(y + clampDy)]);
      return { ...prim, p };
    }
    case "rect":
    case "ellipse":
    case "arc": {
      const w = Math.max(5, snapTo5(prim.w));
      const h = Math.max(5, snapTo5(prim.h));
      const x = Math.max(0, Math.min(100 - w, snapTo5(prim.x + sdx)));
      const y = Math.max(0, Math.min(100 - h, snapTo5(prim.y + sdy)));
      return { ...prim, x, y, w, h };
    }
    case "text":
      return {
        ...prim,
        x: snapTo5(prim.x + sdx),
        y: snapTo5(prim.y + sdy),
      };
  }
}

/** `g` with the shapes at `which` moved together: held on the plate as one, so they keep their places among themselves. */
export function movePrims(g: readonly Prim[], which: readonly number[], dx: number, dy: number): Prim[] {
  if (which.length < 2) return g.map((p, i) => (which.includes(i) ? movePrimBy(p, dx, dy) : p));
  const xs: number[] = [];
  const ys: number[] = [];
  for (const i of which) {
    const p = g[i];
    if (!p || p.t === "text") continue;
    if (p.t === "line" || p.t === "poly") for (const [x, y] of p.p) xs.push(x), ys.push(y);
    else xs.push(p.x, p.x + p.w), ys.push(p.y, p.y + p.h);
  }
  const held = (by: number, at: number[]) =>
    at.length ? Math.max(-Math.min(...at), Math.min(100 - Math.max(...at), by)) : by;
  const [x, y] = [held(dx, xs), held(dy, ys)];
  return g.map((p, i) => (which.includes(i) ? movePrimBy(p, x, y) : p));
}

export function updatePrimTokens(
  prim: Prim,
  patch: Partial<
    PrimStyle & {
      s: string;
      x: number;
      y: number;
      w: number;
      h: number;
      a0: number;
      a1: number;
    }
  >,
): Prim {
  const next: Record<string, unknown> = { ...prim };
  if (patch.stroke !== undefined && Object.hasOwn(STROKE, patch.stroke)) next.stroke = patch.stroke;
  if (patch.weight !== undefined && Object.hasOwn(WEIGHT, patch.weight)) next.weight = patch.weight;
  if (patch.dash !== undefined && Object.hasOwn(DASH, patch.dash)) next.dash = patch.dash;
  if (patch.fill !== undefined && Object.hasOwn(FILL, patch.fill)) next.fill = patch.fill;
  if (prim.t === "rect" && patch.corner !== undefined && Object.hasOwn(CORNER, patch.corner)) {
    next.corner = patch.corner;
  }
  if (prim.t === "text") {
    if (patch.font !== undefined && Object.hasOwn(FONT, patch.font)) next.font = patch.font;
    if (patch.size !== undefined && (SIZE as readonly number[]).includes(patch.size)) next.size = patch.size;
    if (patch.s !== undefined) next.s = String(patch.s);
  }
  if (prim.t === "arc") {
    if (patch.a0 !== undefined && Number.isFinite(patch.a0)) next.a0 = Math.round(patch.a0);
    if (patch.a1 !== undefined && Number.isFinite(patch.a1)) next.a1 = Math.round(patch.a1);
  }
  if (patch.x !== undefined && "x" in prim) next.x = snapTo5(patch.x);
  if (patch.y !== undefined && "y" in prim) next.y = snapTo5(patch.y);
  if (patch.w !== undefined && "w" in prim) next.w = Math.max(5, snapTo5(patch.w));
  if (patch.h !== undefined && "h" in prim) next.h = Math.max(5, snapTo5(patch.h));
  return sanitizePrim(next as Prim);
}

export function removePrimAt(icon: IconDef, index: number): IconDef {
  return {
    ...icon,
    g: icon.g.filter((_, i) => i !== index),
  };
}

export function sanitizePrim(p: Shape): Shape {
  const base = { ...cleanStyle(p), ...(p.id === undefined ? {} : { id: p.id }) };
  switch (p.t) {
    case "line":
    case "poly": {
      const pts: Pt[] = (
        Array.isArray(p.p) && p.p.length >= 2
          ? p.p
          : [
              [20, 50],
              [80, 50],
            ]
      ).map(([x, y]) => [snapTo5(x), snapTo5(y)]);
      return { t: p.t, p: pts, ...base };
    }
    case "rect":
      return {
        t: "rect",
        x: snapTo5(p.x),
        y: snapTo5(p.y),
        w: Math.max(5, snapTo5(p.w)),
        h: Math.max(5, snapTo5(p.h)),
        ...(p.corner && Object.hasOwn(CORNER, p.corner) ? { corner: p.corner } : {}),
        ...base,
      };
    case "ellipse":
      return {
        t: "ellipse",
        x: snapTo5(p.x),
        y: snapTo5(p.y),
        w: Math.max(5, snapTo5(p.w)),
        h: Math.max(5, snapTo5(p.h)),
        ...base,
      };
    case "arc":
      return {
        t: "arc",
        x: snapTo5(p.x),
        y: snapTo5(p.y),
        w: Math.max(5, snapTo5(p.w)),
        h: Math.max(5, snapTo5(p.h)),
        a0: Number.isFinite(p.a0) ? Math.round(p.a0) : 0,
        a1: Number.isFinite(p.a1) ? Math.round(p.a1) : 270,
        ...base,
      };
    case "text":
      return {
        t: "text",
        x: snapTo5(p.x),
        y: snapTo5(p.y),
        s: typeof p.s === "string" ? p.s : "",
        ...(p.font && Object.hasOwn(FONT, p.font) ? { font: p.font } : {}),
        ...(p.size !== undefined && (SIZE as readonly number[]).includes(p.size) ? { size: p.size } : {}),
        ...base,
      };
  }
}

export function syncPortsWithEntries(icon: IconDef | undefined, entries: EntryPoint[]): IconDef {
  const existingPorts = icon?.ports ?? [];
  const inputs = entries.filter((e) => e.kind === "input");
  const outputs = entries.filter((e) => e.kind === "output");

  const defaultAt = (idx: number, count: number) => snapTo5(((idx + 1) / (count + 1)) * 100);

  const entryIds = new Set(entries.map((e) => e.name));
  const syncedPorts: IconPort[] = entries.map((entry) => {
    const prev = existingPorts.find((p) => p.id === entry.name);
    const isInput = entry.kind === "input";
    const list = isInput ? inputs : outputs;
    const idx = Math.max(
      0,
      list.findIndex((e) => e.name === entry.name),
    );
    const side: IconPort["side"] = prev?.side ?? (isInput ? "left" : "right");
    const at = prev ? snapTo5(prev.at) : defaultAt(idx, list.length);
    // the port's own connector class where it has one of this direction: the connector table knows it by that
    const own = prev && CAUSAL.exec(short(prev.class))?.[2] === (isInput ? "Input" : "Output");
    return {
      id: entry.name,
      class: own ? prev.class : `Modelica.Blocks.Interfaces.Real${isInput ? "Input" : "Output"}`,
      side,
      at,
      ...(isInput ? {} : { variant: "filled" as const }),
    };
  });
  // A connector component's own pin is not an entry: keep it, so a model's physical ports survive a
  // round trip through the icon editor.
  const extras = existingPorts.filter((p) => !entryIds.has(p.id));

  const base: IconDef = icon ?? { w: 1, h: 1, g: [] };
  return sanitizeIconDef({ ...base, ports: [...syncedPorts, ...extras] });
}

export function setPortPlacement(
  icon: IconDef,
  entries: EntryPoint[],
  portId: string,
  side: IconPort["side"],
  at: number,
): IconDef {
  const synced = syncPortsWithEntries(icon, entries);
  const snappedAt = snapTo5(at);
  const ports = (synced.ports ?? []).map((p) => (p.id === portId ? { ...p, side, at: snappedAt } : p));
  return sanitizeIconDef({ ...synced, ports });
}

export function sanitizeIconDef(icon: IconDef, entries?: EntryPoint[]): IconDef {
  const [w, h] = PLATE_WH[plateSizeKey(icon)];
  const g = Array.isArray(icon.g) ? icon.g.map(sanitizePrim) : [];
  let ports = icon.ports?.map((p) => ({
    ...p,
    at: snapTo5(p.at),
  }));
  if (entries) {
    ports = syncPortsWithEntries({ w, h, g, ports }, entries).ports;
  }
  const candidate: IconDef = { w, h, g, ...(ports ? { ports } : {}) };
  return iconValid(candidate) ? candidate : { w: 1, h: 1, g: [] };
}

/** The block's pins, as a station of the model has them: the model's own inputs and outputs, and those of the classes it
 *  extends, which are ports of its icon that no part of its own has. */
export function pinsOf(model: StudioModel): EntryPoint[] {
  const parts = new Set(model.components.map((c) => c.name));
  const inherited = (model.icon?.ports ?? []).flatMap((port): EntryPoint[] => {
    const causal = CAUSAL.exec(short(port.class));
    if (!causal || parts.has(port.id)) return [];
    return [{ name: port.id, kind: causal[2] === "Input" ? "input" : "output", target: "" }];
  });
  return [...model.entries, ...inherited];
}

/** The Paperboat block: a plain plate, the short name, and its input/output pins. Not the Modelica
 *  icon; that lives in the Icon view. */
export function paperboatIcon(model: StudioModel, overridePorts?: IconPort[]): IconDef {
  const pins = pinsOf(model);
  const ids = new Set(pins.map((e) => e.name));
  const ports = (overridePorts ?? syncPortsWithEntries(model.icon, pins).ports ?? []).filter((p) => ids.has(p.id));
  return {
    w: 1,
    h: 1,
    g: [
      { t: "rect", x: 5, y: 10, w: 90, h: 80, corner: "sm", fill: "raised", stroke: "ink" },
      { t: "text", x: 50, y: 50, s: short(model.name), font: "sans", size: 15, stroke: "ink" },
    ],
    ...(ports.length ? { ports } : {}),
  };
}

export function buildPaperboatBlockDef(model: StudioModel, overridePorts?: IconPort[]): BlockDef {
  const shortName = model.name.split(".").pop() ?? model.name;
  const pins = pinsOf(model);
  return {
    type: shortName.toLowerCase(),
    label: shortName,
    kind: "function",
    linked: true,
    feedthrough: false,
    inputs: pins
      .filter((e) => e.kind === "input")
      .map((e) => ({ id: e.name, type: "signal", ...(e.unit ? { unit: e.unit } : {}) })),
    outputs: pins
      .filter((e) => e.kind === "output")
      .map((e) => ({ id: e.name, type: "signal", ...(e.unit ? { unit: e.unit } : {}) })),
    params: [],
    view: { compact: true, icon: paperboatIcon(model, overridePorts) },
  };
}

export function buildLinkedBlockDef(model: StudioModel, overrideIcon?: IconDef): BlockDef {
  const icon = syncPortsWithEntries(overrideIcon ?? model.icon, model.entries);
  const shortName = model.name.split(".").pop() ?? model.name;
  return {
    type: shortName.toLowerCase(),
    label: shortName,
    kind: "function",
    linked: true,
    feedthrough: false,
    inputs: model.entries
      .filter((e) => e.kind === "input")
      .map((e) => ({ id: e.name, type: "signal", ...(e.unit ? { unit: e.unit } : {}) })),
    outputs: model.entries
      .filter((e) => e.kind === "output")
      .map((e) => ({ id: e.name, type: "signal", ...(e.unit ? { unit: e.unit } : {}) })),
    params: [],
    view: {
      compact: true,
      icon,
    },
  };
}
