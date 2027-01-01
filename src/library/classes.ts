// The class library behind the component browser and `/` quick-add: Modelica's packages, read
// lazily from omc one package at a time (`getClassNames(P)`), and one flat list of every part for searching (`parts`).

import { indexRows, searchRows, type SearchIndex, type SearchRow } from "@paperboatlab/ui";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, type ComponentPortSummary, KNOWN_METADATA, list, parseValue } from "@paperboatlab/ui/modelica";
import { forgetIcons } from "./classIcon.ts";

export type Kind = "package" | "part";
export type Entry = { name: string; full: string; kind: Kind; comment: string };

export type ComponentCardItem = {
  name: string; // e.g. "Resistor"
  full: string; // e.g. "Modelica.Electrical.Analog.Basic.Resistor"
  category: string; // e.g. "Electrical"
  subpackage: string; // the last two packages it is in, e.g. "Analog.Basic": a card has room for no more
  comment: string; // Docstring / description
  ports?: ComponentPortSummary[];
};

/** Resolves the primary category for a Modelica class path. */
export function domainOf(full: string): string {
  const parts = full.split(".");
  if (parts.length <= 1) return parts[0] || "Custom";
  if (parts[0] === "Modelica") {
    const d = parts[1];
    if (d === "Blocks" && parts[2] === "Sources") return "Sources";
    if (d === "Blocks" && parts[2] === "Math") return "Math";
    if (parts.includes("Sources")) return "Sources";
    return d;
  }
  return parts[0];
}

/** Resolves all matching categories for a Modelica class path. */
export function categoriesOf(full: string): string[] {
  const parts = full.split(".");
  const cats = new Set<string>();
  if (parts.includes("Electrical")) cats.add("Electrical");
  if (parts.includes("Mechanics")) cats.add("Mechanics");
  if (parts.includes("Thermal")) cats.add("Thermal");
  if (parts.includes("Blocks")) cats.add("Blocks");
  if (parts.includes("Math")) cats.add("Math");
  if (parts.includes("Sources")) cats.add("Sources");
  if (parts.includes("Fluid")) cats.add("Fluid");
  if (cats.size === 0) {
    const d = domainOf(full);
    cats.add(d);
  }
  return Array.from(cats);
}

/** Constructs a ComponentCardItem from a full class name and optional comment. */
export function makeComponentItem(full: string, comment = ""): ComponentCardItem {
  const parts = full.split(".");
  const name = parts[parts.length - 1];
  const category = domainOf(full);
  const subpackage = parts.length > 2 ? parts.slice(1, -1).slice(-2).join(".") : category;
  const meta = KNOWN_METADATA[full];
  return {
    name,
    full,
    category,
    subpackage,
    comment: comment || meta?.comment || "",
    ports: meta?.ports ? [...meta.ports] : undefined,
  };
}

type Row = SearchRow & { at: number };
const indexes = new WeakMap<readonly unknown[], SearchIndex<Row>>();

/** `list` by the kit's one search, best first: by the names, then by the rest (`about`); of one name, in the package
 *  tree's order. The index is kept as long as the list: a key press looks in the same one again. */
function find<T>(list: readonly T[], query: string, read: (item: T) => [path: string, about: string], limit?: number) {
  let index = indexes.get(list);
  if (!index) {
    index = indexRows(
      list.map((item, at) => {
        const [id, description] = read(item);
        return { id, name: id.slice(id.lastIndexOf(".") + 1), description, at };
      }),
    );
    indexes.set(list, index);
  }
  return searchRows(index, query, { every: true, limit }).map((found) => list[found.row.at]);
}

/** The parts of `category` that `query` finds, by their names, paths, packages, descriptions and ports. */
export function searchComponents(items: ComponentCardItem[], query: string, category = "All"): ComponentCardItem[] {
  const byCategory = (it: ComponentCardItem) =>
    it.category.toLowerCase() === category.toLowerCase() ||
    categoriesOf(it.full).some((c) => c.toLowerCase() === category.toLowerCase());
  const parts = category === "All" ? items : items.filter(byCategory);
  if (!query.trim()) return parts;
  return find(parts, query, (it) => [
    it.full,
    [it.full, it.comment, it.category, it.subpackage, ...(it.ports ?? []).flatMap((p) => [p.id, p.class ?? ""])].join(
      " ",
    ),
  ]);
}

/** How many parts sit under each package of `names`, at every depth: `A.B.C` counts for A and A.B. */
export function packageCounts(names: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const n of names) {
    for (let i = n.indexOf("."); i > 0; i = n.indexOf(".", i + 1))
      out.set(n.slice(0, i), (out.get(n.slice(0, i)) ?? 0) + 1);
  }
  return out;
}

/** The Standard Library's packages that are there to be opened, read and extended, not to be placed from (#170): all
 *  but the connectors of its Interfaces (`flat`). */
const TO_READ = new Set(["Examples", "Interfaces", "Types"]);
/** Its documentation and its own workings. */
const HIDDEN = new Set(["UsersGuide", "Icons", "Internal", "Utilities"]);

export const isPartPath = (full: string) => !full.split(".").some((s, i) => i > 0 && (TO_READ.has(s) || HIDDEN.has(s)));

/** Whether a class that is no package is one of the Standard Library's to open and not to place: an example, an
 *  interface, a type. Another library's and the folder's are not listed. */
export function opensOnly(full: string): boolean {
  const [library, ...inside] = full.split(".");
  const packages = inside.slice(0, -1);
  return library === "Modelica" && packages.some((s) => TO_READ.has(s)) && !packages.some((s) => HIDDEN.has(s));
}

/** The numbers beside the tree's packages: the parts under each. A class that is only opened is counted from its
 *  Examples, Interfaces or Types package down, so that a library's number stays the number of its parts. */
export function treeCounts(names: string[]): Map<string, number> {
  const out = packageCounts(names.filter((n) => !opensOnly(n)));
  for (const [pkg, n] of packageCounts(names.filter(opensOnly))) if (opensOnly(`${pkg}.X`)) out.set(pkg, n);
  return out;
}

/** Whether a class that is no package is offered to be placed, by the Library and by a search alike: a file's own at the
 *  top, always; one in a package by where it stands and its name. Not the boards' type of what a pin does, which a
 *  board's card writes into the model. */
export const isPart = (full: string) =>
  !full.includes(".") ||
  (full !== "PaperboatHardware.Kind" && isPartPath(full) && /^[A-Z]/.test(full.slice(full.lastIndexOf(".") + 1)));

/** The sub-packages of `pkg`, for the tree: one omc call per child (omc answers one at a time). */
const seen = new Map<string, Promise<Entry[]>>();

export function children(omc: OmcCalls, pkg: string): Promise<Entry[]> {
  let got = seen.get(pkg);
  if (!got) {
    got = read(omc, pkg);
    seen.set(pkg, got);
    // an empty one is asked again: its library may not be loaded yet
    got.then(
      (found) => found.length || seen.delete(pkg),
      () => seen.delete(pkg),
    );
  }
  return got;
}

async function read(omc: OmcCalls, pkg: string): Promise<Entry[]> {
  const names = list(parseValue(await omc.call(`getClassNames(${pkg})`))).map(atom);
  const inMsl = pkg === "Modelica" || pkg.startsWith("Modelica.");
  const out = await Promise.all(
    names
      // the Standard Library's Examples are listed (#170); another library's stay out, as their parts do
      .filter((n) => n && n !== "UsersGuide" && !(pkg === "Modelica" && HIDDEN.has(n)) && (n !== "Examples" || inMsl))
      .map(async (name): Promise<Entry | null> => {
        const full = `${pkg}.${name}`;
        const restriction = atom(parseValue(await omc.call(`getClassRestriction(${full})`).catch(() => '""')));
        return restriction === "package" ? { name, full, kind: "package", comment: "" } : null;
      }),
  );
  return out.filter((e): e is Entry => e !== null);
}

const flats = new WeakMap<OmcCalls, Promise<Classes>>(); // the MSL's classes, per omc connection

/** Every part under `pkg`, qualified, for searching: the server says which of its classes a search may have at all
 *  (no package, none inside another), and `isPart` which of those are placed. The connectors of the Standard Library's
 *  Interfaces packages are placed too, those the server names. */
export async function flat(omc: OmcCalls, pkg: string): Promise<string[]> {
  const { names, connectors } = await classesOf(omc, pkg);
  return names.filter((n) => isPart(n) || (connectors.has(n) && opensOnly(n)));
}

/** The Standard Library's classes that are opened and not placed, from the same read as its parts. */
export async function toOpen(omc: OmcCalls): Promise<string[]> {
  const { names, connectors } = await classesOf(omc, "Modelica");
  return names.filter((n) => opensOnly(n) && !connectors.has(n));
}

type Classes = { names: string[]; connectors: Set<string> };

/**
 * The MSL's are read once for the page (#97): the first time it takes omc ~0.4 s, and a second read landed in the middle
 * of an open; a read that fails or finds nothing (the MSL not loaded yet) is asked again. A package of the user's changes
 * under them (New class), so it is read each time.
 */
function classesOf(omc: OmcCalls, pkg: string): Promise<Classes> {
  if (pkg !== "Modelica") return readClasses(omc, pkg);
  let got = flats.get(omc);
  if (!got) {
    got = readClasses(omc, pkg);
    flats.set(omc, got);
    got.then(
      ({ names }) => names.length || flats.delete(omc),
      () => flats.delete(omc),
    );
  }
  return got;
}

/** What was read of the libraries is read again: one was loaded, installed or replaced. */
export function forgetLibrary(omc: OmcCalls) {
  flats.delete(omc);
  seen.clear();
  forgetIcons(omc);
}

async function readClasses(omc: OmcCalls, pkg: string): Promise<Classes> {
  const { names = [], connectors } = await omc.op<{ names?: string[]; connectors?: string[] }>("parts", {
    package: pkg,
  });
  return { names, connectors: new Set(connectors) };
}

/** Matches of `query` among `names` by short name first, then by path, one typo forgiven: "res" finds Resistor. */
export function search(names: string[], query: string, limit = 40): string[] {
  return query.trim() ? find(names, query, (n) => [n, n], limit) : [];
}
