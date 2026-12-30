// The omc expressions behind every Studio edit: pure text builders, so a test
// can say which expression an action sends. Each is one call on the allow-list (engine omc.cpp).
// The canvas works in px (y down, 20px grid); Modelica's diagram is units (y up), 2px a unit.

import type { Placement } from "../model/types.ts";

export const GRID = 20;
export const PX_PER_UNIT = 2;

const NAME = /^[A-Za-z_]\w*$/;
const CLASS = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/;
const PATH = /^[A-Za-z_]\w*(\[\d+\])?(\.[A-Za-z_]\w*(\[\d+\])?)*$/;

function check(re: RegExp, what: string, text: string): string {
  if (!re.test(text)) throw new Error(`not ${what}: ${text}`);
  return text;
}

export const snap = (v: number, step = GRID) => Math.round(v / step) * step;
const num = (v: number) => String(+v.toFixed(3));

/** Canvas px to Modelica units. */
export const toUnits = (x: number, y: number): [number, number] => [x / PX_PER_UNIT + 0, -y / PX_PER_UNIT + 0]; // + 0: no -0
/** Modelica units to canvas px. */
export const toPx = (x: number, y: number): [number, number] => [x * PX_PER_UNIT + 0, -y * PX_PER_UNIT + 0];

/** omc drops an integer `rotation=90` without a word: it has to be a Real, `90.0`. */
export function placementAnnotation(at: Placement): string {
  const [x, y] = toUnits(at.x, at.y);
  const extent = at.mirror ? "{{10, -10}, {-10, 10}}" : "{{-10, -10}, {10, 10}}";
  return `Placement(visible=true, transformation=transformation(origin={${num(x)}, ${num(y)}}, extent=${extent}${at.rotation ? `, rotation=${at.rotation.toFixed(1)}` : ""}))`;
}

/** A part's Placement as its class has it, from getModelInstance's JSON, to put it back as it was: its own size, its place
 *  on the icon, and a `visible` only where it had one. Undefined when it holds more than numbers and booleans. */
export function placementText(placement: Record<string, unknown>): string | undefined {
  // the JSON says 90 for `90.0` too, which is how the placements written here (they have a `visible`) say it
  const real = placement.visible === true;
  const text = (v: unknown, key: string): string => {
    if (typeof v === "boolean") return String(v);
    if (typeof v === "number") return real && key === "rotation" && Number.isInteger(v) ? v.toFixed(1) : String(v);
    if (Array.isArray(v)) return `{${v.map((one) => text(one, key)).join(", ")}}`;
    if (key === "transformation" || key === "iconTransformation") return `${key}(${fields(v as object)})`;
    throw new Error(`no plain value: ${key}`);
  };
  const fields = (of: object) =>
    Object.entries(of)
      .map(([key, v]) => `${check(NAME, "a field", key)}=${text(v, key)}`)
      .join(", ");
  try {
    return `Placement(${fields(placement)})`;
  } catch {
    return undefined;
  }
}

/** A comment in Modelica text, as a pattern. */
export const COMMENT = String.raw`/\*[\s\S]*?\*/|//.*`;

/** The record `name(…)` in an annotation's text; "" when it has none. */
export function recordIn(annotation: string, name: string): string {
  const text = String.raw`"(?:[^"\\]|\\.)*"|${COMMENT}`;
  for (const { 0: found, index } of annotation.matchAll(new RegExp(`${text}|\\b${name}\\(`, "g"))) {
    if (!found.startsWith(name)) continue;
    let depth = 0;
    for (const t of annotation.slice(index).matchAll(new RegExp(`${text}|[()]`, "g"))) {
      if (t[0] === "(") depth++;
      else if (t[0] === ")" && --depth === 0) return annotation.slice(index, index + t.index + 1);
    }
  }
  return "";
}

/** A Placement with its place on the diagram alone: what a move, or its undo, writes. `Placement()` takes it away. */
export const placeIn = (placement: string) => `Placement(${recordIn(placement, "transformation")})`;

export function linePoints(points: [number, number][]): string {
  return `Line(points={${points.map(([x, y]) => `{${num(toUnits(x, y)[0])}, ${num(toUnits(x, y)[1])}}`).join(", ")}})`;
}

/** `written`: the Placement's own text, for a part put back as it was. omc adds a part only when the records are named,
 *  `transformation=transformation(…)`, and says them without. `mods`: its values, in the same call, so that the part
 *  never comes without them. */
export const addComponent = (
  model: string,
  cls: string,
  name: string,
  at: Placement,
  { written, mods = {} }: { written?: string; mods?: Record<string, string> } = {},
) => {
  const place = written?.replace(/(?<!=\s*)\b(transformation|iconTransformation)\(/g, "$1=$1(");
  const values = Object.entries(mods).map(([param, value]) => `${check(NAME, "a parameter", param)} = ${typed(value)}`);
  const own = values.length ? `, modification=$Code((${values.join(", ")}))` : "";
  return `addComponent(${check(NAME, "a component name", name)}, ${check(CLASS, "a class name", cls)}, ${check(CLASS, "a model name", model)}${own}, annotate=${place ?? placementAnnotation(at)})`;
};

/** A component with no diagram placement: a top-level parameter's declaration. */
export const addPlain = (model: string, cls: string, name: string) =>
  `addComponent(${check(NAME, "a component name", name)}, ${check(CLASS, "a class name", cls)}, ${check(CLASS, "a model name", model)})`;

/** The server changes only the place that is given, and keeps what else the part's annotation says (#533). */
export const updateComponent = (model: string, cls: string, name: string, at: Placement, written?: string) =>
  `updateComponent(${check(NAME, "a component name", name)}, ${check(CLASS, "a class name", cls)}, ${check(CLASS, "a model name", model)}, annotate=${written ?? placementAnnotation(at)})`;

export const deleteComponent = (model: string, name: string) =>
  `deleteComponent(${check(NAME, "a component name", name)}, ${check(CLASS, "a model name", model)})`;

/** `a` and `b` are connector paths: "R1.p", or "u" for a connector component of the model. */
export const addConnection = (model: string, a: string, b: string, points?: [number, number][]) =>
  `addConnection(${check(PATH, "a connector", a)}, ${check(PATH, "a connector", b)}, ${check(CLASS, "a model name", model)}${points?.length ? `, annotate=${linePoints(points)}` : ""})`;

/** Whether omc can be told of the wire: an end with an index of a loop's, `e[i].p`, is no connector of the diagram. */
export const isNamed = (w: { a: string; b: string }) => PATH.test(w.a) && PATH.test(w.b);
export const deleteConnection = (model: string, a: string, b: string) =>
  `deleteConnection(${check(PATH, "a connector", a)}, ${check(PATH, "a connector", b)}, ${check(CLASS, "a model name", model)})`;
/** `wire`'s Line drawn through `line`, from its `a` end, in px: its points alone, so that its colour, its words and the
 *  comments round them stay. The server writes it in the class's text: omc's own call writes the annotation anew. */
export const routeConnection = (model: string, wire: { a: string; b: string }, line: [number, number][]) =>
  `updateConnection(${check(CLASS, "a model name", model)}, "${check(PATH, "a connector", wire.a)}", "${check(PATH, "a connector", wire.b)}", annotate=${linePoints(line)})`;

/** `wire` with one end moved, so that it joins `a` and `b`: its connect() says so where it stands, without its Line.
 *  The server writes it in the class's text (page_call): omc's own call would keep the Line to the port left. */
export function moveConnection(model: string, wire: { a: string; b: string }, a: string, b: string) {
  const [to, and] = a === wire.b || b === wire.a ? [b, a] : [a, b]; // the end that stayed keeps its side
  const ends = [wire.a, wire.b, to, and].map((end) => `"${check(PATH, "a connector", end)}"`);
  return `updateConnectionNames(${check(CLASS, "a model name", model)}, ${ends.join(", ")})`;
}

/** Where Modelica text reads `name`, a parameter of the class it is in. */
export const reads = (name: string) => new RegExp(`(?<![\\w.])${name}(?!\\w)`, "g");

/** A value as it was typed. With a bracket or a quote left open it isn't one, and the server refuses the call as one that
 *  is kept from the page: said here in words that name the value. */
export function typed(value: string): string {
  const text = String.raw`"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|${COMMENT}|[()[\]{}"']`;
  const closes: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const open: string[] = [];
  const wrong = () => new Error(`Nothing changed: a bracket or a quote isn't closed in ${value.trim()}`);
  for (const [one] of value.matchAll(new RegExp(text, "g"))) {
    if (closes[one]) open.push(closes[one]);
    else if (one.length === 1 && open.pop() !== one) throw wrong();
  }
  if (open.length) throw wrong();
  return value.trim();
}

/** "R1.R" sets a component's modifier. */
export const setModifier = (model: string, path: string, value: string) =>
  `setComponentModifierValue(${check(CLASS, "a model name", model)}, ${check(PATH, "a modifier", path)}, $Code(=${typed(value) || "0"}))`;

/** A top-level parameter's default ("J"), its binding. As `$Code`: omc runs a call in a bare value as it writes it. */
export const setParameter = (model: string, name: string, value: string) =>
  `setElementModifierValue(${check(CLASS, "a model name", model)}, ${check(NAME, "a parameter name", name)}, $Code(=${typed(value) || "0"}))`;

/** Merges `code` into the part's modifier for an element: `(each fixed = true)` into `r_0(start = …)`, `(nominal = 0.1)`
 *  into `phi(…)`, `= 2` its binding. `code` is Modelica the user wrote: omc parses it, and the allow-list vets any call in it. */
export const setElementModifier = (model: string, path: string, code: string) =>
  `setElementModifierValue(${check(CLASS, "a model name", model)}, ${check(PATH, "a modifier", path)}, $Code(${typed(code)}))`;

/** Removes it: `$Code(())`, an empty modification (omc 1.27 can't parse `$Code()`). */
export const clearModifier = (model: string, path: string) =>
  `setComponentModifierValue(${check(CLASS, "a model name", model)}, ${check(PATH, "a modifier", path)}, $Code(()))`;

/** Makes a top-level component a `parameter`, public or `protected` (private). */
export const setVariable = (model: string, name: string, isPrivate: boolean) =>
  `setComponentProperties(${check(CLASS, "a model name", model)}, ${check(NAME, "a parameter name", name)}, {false, false, false, ${isPrivate}, false}, {"parameter"}, {false, false}, {""})`;

/** Makes a part `inner`: the one that others in the model look for by its name. */
export const setInner = (model: string, name: string) =>
  `setComponentProperties(${check(CLASS, "a model name", model)}, ${check(NAME, "a component name", name)}, {false, false, false, false, false}, {""}, {true, false}, {""})`;

/** A new name for a parameter, wherever the class reads it. The server makes it in the class's text: omc's own call leaves
 *  the old name in modifiers. */
export const rename = (model: string, from: string, to: string) =>
  `renameComponentInClass(${check(CLASS, "a model name", model)}, ${check(NAME, "a parameter name", from)}, ${check(NAME, "a parameter name", to)})`;
/** The names that `rename` was asked for, where `sent` is that. */
export function renamed(sent: object): [from: string, to: string][] {
  const names = "expr" in sent && /^renameComponentInClass\([\w.]+, (\w+), (\w+)\)$/.exec(String(sent.expr));
  return names ? [[names[1]!, names[2]!]] : [];
}

/** A class annotation that Simulation setup keeps in the model (articula#111): `experiment(…)` or
 *  `__OpenModelica_simulationFlags(…)`, built by solver.ts from checked values. omc merges it into the class's annotation. */
export const classAnnotation = (model: string, annotation: string) => {
  if (!/^(experiment|__OpenModelica_simulationFlags)\(/.test(annotation))
    throw new Error(`not a setup annotation: ${annotation}`);
  return `addClassAnnotation(${check(CLASS, "a model name", model)}, annotate=${annotation})`;
};
