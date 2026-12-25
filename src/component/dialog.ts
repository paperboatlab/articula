// The component dialog (OMEdit's parameter dialog): a part's parameters as its class lays them out with
// Dialog(tab, group, enable), read from omc's getModelInstance. Pure, so a test feeds it an instance.
import type { OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "../omc/parse.ts";
import { arrayValued } from "../store/plans.ts";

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
  /** What counts for a parameter with no binding: its `start`, its own or its type's, else 0, false or the first
   *  literal. None for a record. */
  start?: string;
  /** omc's value of that binding, when it is a literal ({255, 0, 0}, 0.1). */
  value?: string;
  options?: string[];
  /** Dialog(enable = …): omc's expression and its words; the row greys while it is false. */
  enable?: { text: string; expr: unknown } | false;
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
  annotation?: {
    Dialog?: { tab?: string; group?: string; enable?: unknown; colorSelector?: boolean; showStartAttribute?: boolean };
  };
};
export type Inst = { name: string; restriction?: string; elements?: Elem[] };

const binding = (m: Mods | undefined) => (typeof m === "string" ? m : typeof m?.$value === "string" ? m.$value : "");
const unquote = (s: string) => s.replace(/^"|"$/g, "");

const attribute = (m: Mods | undefined, name: string) => (typeof m === "object" ? binding(m[name] as Mods) : "");

/** A declaration's unit, what it says itself before its type: "" when neither says one. */
function unitHere(e: Elem): string {
  return unquote(
    attribute(e.modifiers, "unit") || typeAttribute(typeof e.type === "object" ? e.type : undefined, "unit"),
  );
}

/** The unit as a field shows it: Modelica's "1" is no unit. */
export const shownUnit = (unit: string | undefined) => (unit === "1" ? "" : (unit ?? ""));

/** An attribute an element's type declares, through its extends (SI.Inertia → MomentOfInertia → unit kg.m2). */
function typeAttribute(t: string | Inst | undefined, name: string): string {
  if (!t || typeof t === "string") return "";
  for (const e of t.elements ?? []) {
    if (e.$kind !== "extends") continue;
    const own = attribute(e.modifiers, name) || typeAttribute(e.baseClass, name);
    if (own) return own;
  }
  return "";
}

const literal = (v: unknown): string | undefined =>
  typeof v === "number" || typeof v === "boolean"
    ? String(v)
    : Array.isArray(v) && v.every((n) => typeof n === "number")
      ? `{${v.join(", ")}}`
      : undefined;

type Node = {
  $kind?: string;
  parts?: { name: string }[];
  name?: string;
  op?: string;
  exp?: unknown;
  lhs?: unknown;
  rhs?: unknown;
};

/** One of omc's expressions (an enable, a wire's index) in Modelica's words: `controllerType == SimpleController.PD or …`. */
export function words(e: unknown): string {
  const n = e as Node;
  if (typeof e === "boolean" || typeof e === "number") return String(e);
  if (n?.$kind === "cref") return (n.parts ?? []).map((p) => p.name).join(".");
  if (n?.$kind === "enum") return (n.name ?? "").split(".").slice(-2).join(".");
  if (n?.$kind === "unary_op") return `${n.op} ${words(n.exp)}`;
  if (n?.$kind === "binary_op") return `${words(n.lhs)} ${n.op} ${words(n.rhs)}`;
  return "…";
}

function enableOf(e: unknown): Row["enable"] {
  return e === false ? false : { text: words(e), expr: e };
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
      const p = e.prefixes ?? {},
        dlg = e.annotation?.Dialog;
      const type = typeof e.type === "object" ? e.type : undefined;
      if (p.public === false || p.final || p.outer || type?.restriction === "connector") continue;
      if (p.variability !== "parameter" && !dlg) continue;
      const start = !!dlg?.showStartAttribute && p.variability !== "parameter";
      const tn = typeof e.type === "string" ? e.type : (type?.name ?? "");
      const enumOf = type?.elements?.some((t) => t.$kind === "extends" && t.baseClass === "enumeration")
        ? type.elements!.filter((t) => t.$kind === "component" && t.name).map((t) => `${tn}.${t.name}`)
        : undefined;
      const value = literal(e.value?.value) ?? literal(e.value?.binding);
      const counts =
        attribute(e.modifiers, "start") ||
        typeAttribute(type, "start") ||
        (tn === "Boolean"
          ? "false"
          : tn === "String"
            ? '""'
            : enumOf
              ? enumOf[0]?.split(".").slice(-2).join(".")
              : !type || type.restriction === "type"
                ? "0"
                : "");
      rows.push({
        name: e.name,
        comment: e.comment ?? "",
        kind: start ? "start" : tn === "Boolean" ? "bool" : enumOf ? "enum" : dlg?.colorSelector ? "color" : "expr",
        tab: dlg?.tab || "General",
        group: dlg?.group || "Parameters",
        unit: unitHere(e),
        dflt: start ? attribute(e.modifiers, "start") : binding(e.modifiers),
        ...(!start && counts ? { start: counts } : {}),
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

/** The unit of each element of a class, inherited ones too: what the popover shows beside a parameter. */
export function unitsOf(inst: Inst): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of inst.elements ?? []) {
    if (e.$kind === "extends") {
      if (typeof e.baseClass === "object") Object.assign(out, unitsOf(e.baseClass));
    } else if (e.name) out[e.name] = unitHere(e);
  }
  return out;
}

/** The public, non-final elements a part's modifier may name, inherited ones too: parameters and variables, then connectors. */
export function elementNames(inst: Inst): string[] {
  const out = new Set<string>(),
    ports = new Set<string>();
  const walk = (cls: Inst) => {
    for (const e of cls.elements ?? []) {
      if (e.$kind === "extends" && typeof e.baseClass === "object") walk(e.baseClass);
      else if (
        e.$kind === "component" &&
        e.name &&
        e.prefixes?.public !== false &&
        !e.prefixes?.outer &&
        !e.prefixes?.final
      )
        (typeof e.type === "object" && e.type.restriction === "connector" ? ports : out).add(e.name);
    }
  };
  walk(inst);
  return [...out, ...ports];
}

/** A part's public, non-final elements, each with its own when it is a connector or record (omc's instance nests
 *  them), so a dotted modifier is checked name by name; `scalar`: a predefined type's, whose modifier names attributes. */
export type Tree = Record<string, { scalar: boolean; sub: Tree }>;

export function elementTree(inst: Inst, depth = 0): Tree {
  const out: Tree = {};
  const walk = (cls: Inst) => {
    for (const e of cls.elements ?? []) {
      if (e.$kind === "extends" && typeof e.baseClass === "object") walk(e.baseClass);
      else if (
        e.$kind === "component" &&
        e.name &&
        e.prefixes?.public !== false &&
        !e.prefixes?.outer &&
        !e.prefixes?.final
      ) {
        const scalar =
          typeof e.type === "object"
            ? e.type.restriction === "type"
            : ["Real", "Integer", "Boolean", "String"].includes(e.type ?? "");
        out[e.name] = {
          scalar,
          sub: !scalar && typeof e.type === "object" && depth < 4 ? elementTree(e.type, depth + 1) : {},
        };
      }
    }
  };
  walk(inst);
  return out;
}

/** The elements of a predefined type (Real, SI.Angle, an enumeration): their modifiers name attributes. */
export function scalarNames(inst: Inst): string[] {
  return Object.entries(elementTree(inst))
    .filter(([, n]) => n.scalar)
    .map(([name]) => name);
}

/** Splits at the commas outside brackets and strings; null when a bracket or a string doesn't close. */
function topLevel(text: string): string[] | null {
  const out: string[] = [];
  let depth = 0,
    at = 0,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if ("({[".includes(c)) depth++;
    else if (")}]".includes(c) && --depth < 0) return null;
    else if (c === "," && depth === 0) {
      out.push(text.slice(at, i).trim());
      at = i + 1;
    }
  }
  if (depth || quoted) return null;
  out.push(text.slice(at).trim());
  return out.filter(Boolean);
}

/** A predefined type's attributes (Real's; Integer's, Boolean's and an enumeration's are among them). */
const ATTRS = [
  "quantity",
  "unit",
  "displayUnit",
  "min",
  "max",
  "start",
  "fixed",
  "nominal",
  "unbounded",
  "stateSelect",
];

/** The Modifiers field (gap 07): `phi(nominal = 0.1), k = 2` as the calls that merge each item into the part's
 *  modifier (`head`, "" for the part itself, and `code` for `$Code(…)`), what the live line shows for them, or the words
 *  for why not. `tree`: the part's elements, by which each name of a modifier is checked (#150). */
export function parseModifiers(
  text: string,
  names: string[],
  cls: string,
  tree: Tree = {},
): { items: { head: string; code: string }[]; shown: Record<string, string>; error?: string } {
  const parts = topLevel(text);
  if (!parts)
    return { items: [], shown: {}, error: "Error: Parser error: Unexpected end of modifier (unbalanced brackets)." };
  const items: { head: string; code: string }[] = [],
    shown: Record<string, string> = {};
  const fail = (error: string) => ({ items: [], shown: {}, error });
  for (const p of parts) {
    // `final J = 2`, `each n = {…}`, `redeclare package Medium = …`: merged at the part as written
    const pre =
      /^((?:(?:each|final)\s+)+|redeclare\s+(?:(?:replaceable|final|each)\s+)*(?:package|model|block|record|function|connector|type|class)\s+)([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/.exec(
        p,
      );
    if (pre) {
      if (!pre[1].startsWith("redeclare") && !names.includes(pre[2]))
        return fail(`Error: Modified element ${pre[2]} not found in class ${cls}.`);
      items.push({ head: "", code: `(${p})` });
      shown[`${pre[1].trim().replace(/\s+/g, " ")} ${pre[2]}`] = pre[3].trim();
      continue;
    }
    const m = /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(\(([\s\S]*)\))?\s*(?:=\s*([\s\S]+))?$/.exec(p);
    if (!m || (!m[2] && !m[4])) return fail(`Error: “${p}” is not name(…) or name = value.`);
    const [, head, paren, inner, value] = m;
    const [first, ...rest] = head.split(".");
    if (!names.includes(first)) return fail(`Error: Modified element ${first} not found in class ${cls}.`);
    // each name after a dot, against its class (a class omc gave no elements for isn't checked): an attribute of a
    // predefined type ends the path and takes no modifier of its own
    let node: Tree[string] | undefined = tree[first],
      at = first;
    for (const [k, seg] of rest.entries()) {
      if (!node) break;
      if (node.scalar) {
        const attr = rest.slice(k).join(".");
        if (!ATTRS.includes(attr))
          return fail(`Error: ${attr} is not an attribute of ${at}: one of ${ATTRS.join(", ")}.`);
        if (paren) return fail(`Error: ${attr}(…) is not a modifier of ${at}: write ${head} = value.`);
        node = undefined;
        break;
      }
      if (Object.keys(node.sub).length && !node.sub[seg])
        return fail(`Error: Modified element ${seg} not found in class ${at}.`);
      node = node.sub[seg];
      at = `${at}.${seg}`;
    }
    // `phi()` is an empty modification: omc would drop phi's modifier, not add to it
    if (paren && !inner!.trim() && value === undefined)
      return fail(`${head}(…) is empty: give it a modifier, such as ${head}(nominal = 1).`);
    for (const sub of topLevel(inner ?? "") ?? []) {
      const kv = /^((?:(?:each|final)\s+)*([A-Za-z_]\w*))\s*=\s*([\s\S]+)$/.exec(sub);
      if (!kv) return fail(`Error: Parser error: “${sub}” in ${head}(…) is not name = value.`);
      // omc takes phi(nominall = 1) and only its check says no
      if (node?.scalar && !ATTRS.includes(kv[2]))
        return fail(`Error: ${kv[2]} is not an attribute of ${head}: one of ${ATTRS.join(", ")}.`);
      if (node && !node.scalar && Object.keys(node.sub).length && !node.sub[kv[2]])
        return fail(`Error: Modified element ${kv[2]} not found in class ${head}.`);
      shown[`${head}.${kv[1]}`] = kv[3].trim();
    }
    if (value !== undefined) shown[head] = value.trim();
    items.push({ head, code: `${paren ?? ""}${value !== undefined ? `${paren ? " " : ""}= ${value.trim()}` : ""}` });
  }
  return { items, shown };
}

/** The Modifiers field's example: a variable on no tab, else one with a start row, else any; never a connector (#155). */
export function modifierExample(d: Pick<ClassDialog, "rows" | "names" | "tree">): string {
  const onTab = (n: string) => d.rows.some((r) => r.name === n);
  const scalars = Object.keys(d.tree).filter((n) => d.tree[n].scalar);
  return `${scalars.find((n) => !onTab(n)) ?? d.rows.find((r) => r.kind === "start")?.name ?? scalars[0] ?? "x"}(nominal = 0.1)`;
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
  for (const t of tabs)
    for (const g of t.groups) g.rows.sort((a, b) => Number(b.kind === "start") - Number(a.kind === "start"));
  return tabs.sort((a, b) => Number(b.tab === "General") - Number(a.tab === "General"));
}

/** Whether a row is on: its enable as the part has it (edits over modifiers over the class's), over Booleans and
 *  enumeration literals with not, and, or, == and <> (#151); what it can't evaluate stays on, as before. */
export function enabled(row: Row, rows: Row[], value: (name: string) => string): boolean {
  if (row.enable === false) return false;
  if (!row.enable) return true;
  const val = (e: unknown): boolean | string | undefined => {
    const n = e as Node;
    if (typeof e === "boolean") return e;
    if (n?.$kind === "enum") return n.name;
    if (n?.$kind === "cref" && n.parts?.length === 1) {
      const row = rows.find((r) => r.name === n.parts![0].name);
      const v = value(n.parts[0].name) || row?.dflt || "";
      // a literal only: true, false or one of the row's enumeration literals; a parameter (= ctype) isn't evaluated here
      return v === "true" ? true : v === "false" ? false : row?.options?.find((o) => o === v || o.endsWith(`.${v}`));
    }
    if (n?.$kind === "unary_op" && n.op === "not") {
      const b = val(n.exp);
      return typeof b === "boolean" ? !b : undefined;
    }
    if (n?.$kind !== "binary_op") return undefined;
    const l = val(n.lhs),
      r = val(n.rhs);
    if (n.op === "and") return l === false || r === false ? false : l === true && r === true ? true : undefined;
    if (n.op === "or") return l === true || r === true ? true : l === false && r === false ? false : undefined;
    if ((n.op !== "==" && n.op !== "<>") || l === undefined || r === undefined) return undefined;
    // an enumeration literal as the text writes it (SimpleController.PI) or in full
    const last = (x: boolean | string) => String(x).split(".").pop();
    return (last(l) === last(r)) === (n.op === "==");
  };
  return val(row.enable.expr) !== false;
}

/** `{255, 0, 0}` as a CSS colour, or undefined. */
export function rgb(v: string | undefined): string | undefined {
  const n = /^\{\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\}$/.exec(v ?? "");
  return n ? `rgb(${n[1]} ${n[2]} ${n[3]})` : undefined;
}

// the MSL doesn't change while a session lasts: one read a class (MultiBody's take a second or two); a class of the
// workspace (an Arm the user is writing) is read each time the dialog opens, so a parameter it gains shows
const instances = new Map<string, Promise<ClassDialog>>();

/** A class's rows, and the names of all its public elements (what the Modifiers field may name). */
export type ClassDialog = { rows: Row[]; names: string[]; tree: Tree; units: Record<string, string> };

export function classRows(omc: OmcCalls, cls: string): Promise<ClassDialog> {
  let got = instances.get(cls);
  if (!got) {
    got = omc.call(`getModelInstance(${cls})`).then(async (a) => {
      const inst = JSON.parse(atom(parseValue(a))) as Inst;
      const rows = dialogRows(inst);
      // a colour's default is a package constant (Types.Defaults.JointColor) omc leaves unevaluated: its value, for the swatch
      for (const r of rows) {
        const dot = r.dflt.lastIndexOf(".");
        if (r.kind !== "color" || r.value || !/^[A-Z][\w.]*\.\w+$/.test(r.dflt)) continue;
        const v = atom(
          parseValue(
            await omc.call(`getParameterValue(${r.dflt.slice(0, dot)}, "${r.dflt.slice(dot + 1)}")`).catch(() => '""'),
          ),
        );
        if (rgb(v)) r.value = v;
      }
      return { rows, names: elementNames(inst), tree: elementTree(inst), units: unitsOf(inst) };
    });
    if (cls.startsWith("Modelica.")) {
      got.catch(() => instances.delete(cls));
      instances.set(cls, got);
    }
  }
  return got;
}

/** The part's modifier as the text will read after OK: `phi.start`, `phi.fixed` as `phi(start = …, fixed = …)`;
 *  `changed` marks what the edits change. Unset ("") rows drop out. `each`: arrays, whose fixed is `each fixed`.
 *  `array`: the part is one, whose values are `each` but an array's (#149); `arrays`: the model's own. */
export function modifierParts(
  now: Record<string, string>,
  edits: Record<string, string>,
  each: string[] = [],
  array = false,
  arrays: ReadonlySet<string> = new Set(),
): { text: string; changed: boolean }[] {
  const all = (v: string) => (array && !arrayValued(v, arrays) ? "each " : "");
  const after: Record<string, string> = { ...now, ...edits };
  const heads = new Map<string, { own?: string; subs: string[]; changed: boolean }>();
  for (const [k, raw] of Object.entries(after)) {
    const v = raw.trim();
    if (!v) continue;
    const dot = k.indexOf("."),
      head = dot < 0 ? k : k.slice(0, dot);
    const h = heads.get(head) ?? { subs: [], changed: false };
    if (dot < 0) h.own = v;
    else
      h.subs.push(
        `${all(v) || (each.includes(head) && k.slice(dot + 1) === "fixed" ? "each " : "")}${k.slice(dot + 1)} = ${v}`,
      );
    h.changed ||= k in edits && (now[k] ?? "") !== v;
    heads.set(head, h);
  }
  for (const k of Object.keys(edits))
    if (!edits[k].trim() && now[k] !== undefined) {
      const head = k.split(".")[0];
      heads.set(head, { ...(heads.get(head) ?? { subs: [] }), changed: true });
    }
  return [...heads]
    .filter(([, h]) => h.own !== undefined || h.subs.length)
    .map(([head, h]) => ({
      text: `${h.own !== undefined ? all(h.own) : ""}${head}${h.subs.length ? `(${h.subs.join(", ")})` : ""}${h.own !== undefined ? ` = ${h.own}` : ""}`,
      changed: h.changed,
    }));
}
