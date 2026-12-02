// The component dialog (OMEdit's parameter dialog): a part's parameters as its class lays them out with
// Dialog(tab, group, enable), read from omc's getModelInstance. Pure, so a test feeds it an instance.
import type { OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "../omc/parse.ts";

/** One row: a field for its kind, the class's value greyed when the part doesn't set it. */
export type Row = {
  name: string;
  comment: string;
  /** "start": a variable's start value and fixed flag, for Dialog(showStartAttribute = true), OMEdit's rule. */
  kind: "bool" | "enum" | "color" | "expr" | "start";
  tab: string;
  group: string;
  unit: string;
  /** The class's binding as written ("world.defaultJointLength"), "" when it has none; a start row's: its start. */
  dflt: string;
  /** omc's value of that binding, when it is a literal ({255, 0, 0}, 0.1). */
  value?: string;
  options?: string[];
  /** Dialog(enable = b) or (enable = not b): the row greys while it is false. */
  enable?: { name: string; not?: boolean } | false;
  /** An array: a start row's fixed is written `each fixed`. */
  vec?: boolean;
};

// getModelInstance's JSON: only the parts the dialog reads
type Mods = string | ({ $value?: string } & Record<string, unknown>);
type Elem = {
  $kind: string;
  name?: string;
  type?: string | Inst;
  baseClass?: string | Inst;
  modifiers?: Mods;
  dims?: { absyn?: string[]; typed?: string[] };
  value?: { binding?: unknown; value?: unknown };
  prefixes?: { public?: boolean; final?: boolean; outer?: boolean; variability?: string };
  comment?: string;
  annotation?: { Dialog?: { tab?: string; group?: string; enable?: unknown; colorSelector?: boolean; showStartAttribute?: boolean } };
};
export type Inst = { name: string; restriction?: string; elements?: Elem[] };

const binding = (m: Mods | undefined) => (typeof m === "string" ? m : typeof m?.$value === "string" ? m.$value : "");
const unquote = (s: string) => s.replace(/^"|"$/g, "");

/** The unit an element's type declares, through its extends (SI.Inertia → MomentOfInertia → kg.m2). */
function unitOf(t: string | Inst | undefined): string {
  if (!t || typeof t === "string") return "";
  for (const e of t.elements ?? []) {
    if (e.$kind !== "extends") continue;
    const u = typeof e.modifiers === "object" ? binding(e.modifiers.unit as Mods) : "";
    if (u) return unquote(u);
    const deeper = unitOf(e.baseClass);
    if (deeper) return deeper;
  }
  return "";
}

const literal = (v: unknown): string | undefined =>
  typeof v === "number" || typeof v === "boolean" ? String(v)
    : Array.isArray(v) && v.every((n) => typeof n === "number") ? `{${v.join(", ")}}` : undefined;

function enableOf(e: unknown): Row["enable"] {
  const one = (c: unknown) => {
    const parts = (c as { $kind?: string; parts?: { name: string }[] })?.$kind === "cref" ? (c as { parts: { name: string }[] }).parts : null;
    return parts?.length === 1 ? parts[0].name : null;
  };
  if (e === false) return false;
  if (one(e)) return { name: one(e)! };
  const u = e as { $kind?: string; op?: string; exp?: unknown };
  if (u?.$kind === "unary_op" && u.op === "not" && one(u.exp)) return { name: one(u.exp)!, not: true };
  return undefined; // anything else: always on (shortcut: no expression evaluator, add one when a class needs it)
}

/** The rows of a class, inherited ones first, as OMEdit shows them: public, non-final parameters and anything with a
 *  Dialog annotation, not connectors; a `showStartAttribute` variable is a start row (its start and fixed). */
export function dialogRows(inst: Inst): Row[] {
  const rows: Row[] = [];
  const walk = (cls: Inst) => {
    for (const e of cls.elements ?? []) {
      if (e.$kind === "extends") {
        if (typeof e.baseClass === "object") walk(e.baseClass);
        continue;
      }
      if (e.$kind !== "component" || !e.name) continue;
      const p = e.prefixes ?? {}, dlg = e.annotation?.Dialog;
      const type = typeof e.type === "object" ? e.type : undefined;
      if (p.public === false || p.final || p.outer || type?.restriction === "connector") continue;
      if (p.variability !== "parameter" && !dlg) continue;
      const start = !!dlg?.showStartAttribute && p.variability !== "parameter";
      const tn = typeof e.type === "string" ? e.type : type?.name ?? "";
      const enumOf = type?.elements?.some((t) => t.$kind === "extends" && t.baseClass === "enumeration")
        ? type.elements!.filter((t) => t.$kind === "component" && t.name).map((t) => `${tn}.${t.name}`) : undefined;
      const value = literal(e.value?.value) ?? literal(e.value?.binding);
      rows.push({
        name: e.name,
        comment: e.comment ?? "",
        kind: start ? "start" : tn === "Boolean" ? "bool" : enumOf ? "enum" : dlg?.colorSelector ? "color" : "expr",
        tab: dlg?.tab || "General",
        group: dlg?.group || "Parameters",
        unit: unquote(typeof e.modifiers === "object" ? binding(e.modifiers.unit as Mods) : "") || unitOf(type),
        dflt: start ? (typeof e.modifiers === "object" ? binding(e.modifiers.start as Mods) : "") : binding(e.modifiers),
        ...(start && (e.dims?.typed?.length || e.dims?.absyn?.length) ? { vec: true } : {}),
        ...(value !== undefined ? { value } : {}),
        ...(enumOf ? { options: enumOf } : {}),
        ...(dlg?.enable !== undefined ? { enable: enableOf(dlg.enable) } : {}),
      });
    }
  };
  walk(inst);
  // a name declared again in a subclass keeps its first place and its last word (a Map keeps the first key's place)
  return [...new Map(rows.map((r) => [r.name, r])).values()];
}

/** Tabs in the order their rows come, General first; a tab's groups in theirs, start rows first in each. */
export function layout(rows: Row[]): { tab: string; groups: { group: string; rows: Row[] }[] }[] {
  const tabs: { tab: string; groups: { group: string; rows: Row[] }[] }[] = [];
  for (const r of rows) {
    let t = tabs.find((x) => x.tab === r.tab);
    if (!t) tabs.push((t = { tab: r.tab, groups: [] }));
    let g = t.groups.find((x) => x.group === r.group);
    if (!g) t.groups.push((g = { group: r.group, rows: [] }));
    g.rows.push(r);
  }
  for (const t of tabs) for (const g of t.groups) g.rows.sort((a, b) => Number(b.kind === "start") - Number(a.kind === "start"));
  return tabs.sort((a, b) => Number(b.tab === "General") - Number(a.tab === "General"));
}

/** Whether a row is on: its enable's Boolean as the part has it (edits over modifiers over the class's). */
export function enabled(row: Row, rows: Row[], value: (name: string) => string): boolean {
  if (row.enable === false) return false;
  if (!row.enable) return true;
  const of = rows.find((r) => r.name === (row.enable as { name: string }).name);
  const v = value(row.enable.name) || of?.dflt || "";
  const on = v !== "false";
  return row.enable.not ? !on : on;
}

/** `{255, 0, 0}` as a CSS colour, or undefined. */
export function rgb(v: string | undefined): string | undefined {
  const n = /^\{\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\}$/.exec(v ?? "");
  return n ? `rgb(${n[1]} ${n[2]} ${n[3]})` : undefined;
}

// the MSL doesn't change while a session lasts: one read a class (MultiBody's take a second or two); a class of the
// workspace (an Arm the user is writing) is read each time the dialog opens, so a parameter it gains shows
const instances = new Map<string, Promise<Row[]>>();

export function classRows(omc: OmcCalls, cls: string): Promise<Row[]> {
  let got = instances.get(cls);
  if (!got) {
    got = omc.call(`getModelInstance(${cls})`).then(async (a) => {
      const rows = dialogRows(JSON.parse(atom(parseValue(a))) as Inst);
      // a colour's default is a package constant (Types.Defaults.JointColor) omc leaves unevaluated: its value, for the swatch
      for (const r of rows) {
        const dot = r.dflt.lastIndexOf(".");
        if (r.kind !== "color" || r.value || !/^[A-Z][\w.]*\.\w+$/.test(r.dflt)) continue;
        const v = atom(parseValue(await omc.call(`getParameterValue(${r.dflt.slice(0, dot)}, "${r.dflt.slice(dot + 1)}")`).catch(() => '""')));
        if (rgb(v)) r.value = v;
      }
      return rows;
    });
    if (cls.startsWith("Modelica.")) {
      got.catch(() => instances.delete(cls));
      instances.set(cls, got);
    }
  }
  return got;
}

/** The part's modifier as the text will read after OK: `phi.start`, `phi.fixed` as `phi(start = …, fixed = …)`;
 *  `changed` marks what the edits change. Unset ("") rows drop out. `each`: arrays, whose fixed is `each fixed`. */
export function modifierParts(now: Record<string, string>, edits: Record<string, string>, each: string[] = []): { text: string; changed: boolean }[] {
  const after: Record<string, string> = { ...now, ...edits };
  const heads = new Map<string, { own?: string; subs: string[]; changed: boolean }>();
  for (const [k, raw] of Object.entries(after)) {
    const v = raw.trim();
    if (!v) continue;
    const dot = k.indexOf("."), head = dot < 0 ? k : k.slice(0, dot);
    const h = heads.get(head) ?? { subs: [], changed: false };
    if (dot < 0) h.own = v;
    else h.subs.push(`${each.includes(head) && k.slice(dot + 1) === "fixed" ? "each " : ""}${k.slice(dot + 1)} = ${v}`);
    h.changed ||= k in edits && (now[k] ?? "") !== v;
    heads.set(head, h);
  }
  for (const k of Object.keys(edits)) if (!edits[k].trim() && now[k] !== undefined) {
    const head = k.split(".")[0];
    heads.set(head, { ...(heads.get(head) ?? { subs: [] }), changed: true });
  }
  return [...heads].filter(([, h]) => h.own !== undefined || h.subs.length)
    .map(([head, h]) => ({ text: `${head}${h.subs.length ? `(${h.subs.join(", ")})` : ""}${h.own !== undefined ? ` = ${h.own}` : ""}`, changed: h.changed }));
}
