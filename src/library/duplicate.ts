// Duplicate into the workspace (gap 08): a library class's own text, as a class of the user's. omc's copyClass refuses
// a class of a library, and the text alone doesn't stand at the top: it names classes relative to where it lived
// (Frames.Orientation, SI.Angle, Interfaces.Frame_a). Each such name is made full, as Modelica would find it from
// the class's place: its enclosing packages' classes and their imports.
import type { OmcCalls } from "../omc/omc.ts";
import { atom, list, parseValue } from "../omc/parse.ts";

/** Where a name starts in Modelica text (outside strings, quoted names and comments, not after a dot): [index, name]. */
export function nameStarts(text: string): [number, string][] {
  const out: [number, string][] = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    // a string, or a quoted name (Logic.'L'): one token, no name starts inside it
    if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      i++;
      continue;
    }
    if (text.startsWith("//", i)) {
      i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
      continue;
    }
    if (text.startsWith("/*", i)) {
      i = text.indexOf("*/", i) < 0 ? text.length : text.indexOf("*/", i) + 2;
      continue;
    }
    if (/[A-Za-z_]/.test(c) && !/[\w.]/.test(text[i - 1] ?? "")) {
      const m = /^[A-Za-z_]\w*/.exec(text.slice(i))!;
      out.push([i, m[0]]);
      i += m[0].length;
      continue;
    }
    i++;
  }
  return out;
}

/** Where the parenthesis opened at or after `from` closes (strings skipped). */
function closeParen(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return text.length;
}

/** Whether the name at `i` is that of a modifier or of a named argument, as `quantity` of `(quantity = "x")`: it names
 *  nothing outside what it stands in. */
const namesArgument = (text: string, i: number, name: string) =>
  /(?:[(,]|\beach|\bfinal)\s*$/.test(text.slice(0, i)) && /^(?:\.\w+)*\s*=(?!=)/.test(text.slice(i + name.length));

/** Where the annotation that ends at `end` names a function: after `derivative =` or `derivative(…) =`, and in each
 *  `x = f(…)` of `inverse(…)`. */
function functionsNamed(text: string, names: [number, string][], from: number, end: number): Set<number> {
  const out = new Set<number>();
  const next = (i: number) => text.length - text.slice(i).trimStart().length;
  for (const [i, name] of names) {
    if (i <= from || i >= end) continue;
    let j = next(i + name.length);
    if (name === "derivative") {
      if (text[j] === "(") j = next(closeParen(text, j) + 1);
      if (text[j] === "=") out.add(next(j + 1));
    } else if (name === "inverse" && text[j] === "(") {
      const close = closeParen(text, j);
      for (const [f] of names)
        if (f > j && f < close && /=\s*$/.test(text.slice(j, f)) && /^\w+(?:\.\w+)*\s*\(/.test(text.slice(f)))
          out.add(f);
    }
  }
  return out;
}

/** A class written inside the text, from its head to its end, and the names it declares: they are its alone there. */
type Inner = { from: number; to: number; names: Set<string> };

/** The text with each name in `full` (first segment → its full path) replaced where a name starts. */
export function qualify(text: string, full: Map<string, string>, inner: Inner[] = []): string {
  let out = "",
    at = 0,
    skip = -1,
    noted = -1,
    functions = new Set<number>();
  const names = nameStarts(text);
  for (const [i, name] of names) {
    // an annotation's names (Rectangle, Line, Text…) are its own records: made full, its graphics are lost (#148). The
    // functions of a derivative and of an inverse are the library's all the same
    if (name === "annotation" && i >= noted) {
      noted = closeParen(text, i + name.length);
      functions = functionsNamed(text, names, i, noted);
    }
    if (i < skip || (i < noted && !functions.has(i))) continue;
    // an enumeration's literals are names it declares (Fluid.Types.CvTypes has a `Cv`, and Fluid imports one)
    if (name === "enumeration") skip = closeParen(text, i + name.length);
    // an import's path is full already, and the name it declares stays: `import D = A.B;` made full was
    // `import A.B = A.B;`, which omc can't parse
    if (name === "import") skip = i + text.slice(i).search(/[;"]/); // up to its description or its end
    const to = full.get(name);
    if (!to || namesArgument(text, i, name) || inner.some((c) => i > c.from && i < c.to && c.names.has(name))) continue;
    out += text.slice(at, i) + to;
    at = i + name.length;
  }
  return out + text.slice(at);
}

/** `cls`'s text as `name`, every relative name made full: what Duplicate writes (the file's `within` is the server's). */
export async function duplicateText(omc: OmcCalls, cls: string, name: string): Promise<string> {
  const short = cls.slice(cls.lastIndexOf(".") + 1);
  const text = atom(parseValue(await omc.call(`list(${cls})`)));
  if (!text) throw new Error(`omc has no text for ${cls}`);
  // `model extends Name` holds only what it changes in the Name its package inherits: omc has no text of the whole, and
  // outside that package there is nothing of that name to extend (#1000)
  const changes = new RegExp(
    `^\\s*(?:(?:partial|encapsulated|final|redeclare|replaceable|expandable|operator|pure|impure)\\s+)*\\w+\\s+extends\\s+${short}\\b`,
  );
  if (changes.test(text))
    throw new Error(
      `${short} can't be duplicated. It is written “extends ${short}”: its text is only what it changes in the ${short} its package inherits, so a copy of it wouldn't be the whole class.`,
    );
  // the names the class itself declares (its parts, its own classes, what it inherits) stay as they are
  const own = new Set<string>();
  const walk = (i: { elements?: unknown[] }) => {
    for (const e of (i.elements ?? []) as { $kind?: string; name?: string; baseClass?: unknown }[]) {
      if (e.name) own.add(e.name);
      if (e.$kind === "extends" && typeof e.baseClass === "object") walk(e.baseClass as { elements?: unknown[] });
    }
  };
  // the names a class declares and inherits, asked one by one: its parts and its classes. Of an enclosing scope, the
  // constants alone are what a class inside it can name, and what omc can't say of it is none
  const declared = async (of: string, scope: boolean, seen = new Set<string>()): Promise<string[]> => {
    if (seen.has(of)) return [];
    seen.add(of);
    const said = async (call: string, more = "") => {
      const answer = omc.call(`${call}(${of}${more})`);
      return list(parseValue((await (scope ? answer.catch(() => "") : answer)) || "{}"));
    };
    const names = (await said("getComponents"))
      .filter((part) => !scope || atom(list(part)[8]) === "constant")
      .map((part) => atom(list(part)[1]));
    // its own protected classes are its names too; an enclosing scope's can't be named from a copy outside it
    names.push(...(await said("getClassNames", scope ? "" : ", showProtected=true")).map(atom));
    for (const base of await said("getInheritedClasses")) names.push(...(await declared(atom(base), scope, seen)));
    return names;
  };
  // omc answers nothing at all for a class it can't build on its own (two records of Modelica.Media, #504)
  const inst = await omc.call(`getModelInstance(${cls})`);
  if (inst) walk(JSON.parse(atom(parseValue(inst))));
  else for (const n of await declared(cls, false)) own.add(n);
  // a class written inside this one declares names of its own: f_nonlinear's input `data` isn't the package's constant
  // (Modelica.Media.IdealGases.Common.SingleGasNasa.T_h)
  const written = nameStarts(text);
  const inner: Inner[] = [];
  const classesIn = async (of: string) => {
    const said = await omc.call(`getClassNames(${of}, showProtected=true)`).catch(() => "");
    for (const n of list(parseValue(said || "{}")).map(atom)) {
      const at = (before: RegExp) => written.find(([i, x]) => x === n && before.test(text.slice(0, i)))?.[0];
      const from = at(/\b(?:class|model|record|block|connector|type|package|function)\s+(?:extends\s+)?$/),
        to = at(/\bend\s+$/);
      // one with no end is written in one statement, and declares nothing
      if (from === undefined || to === undefined) continue;
      inner.push({ from, to, names: new Set(await declared(`${of}.${n}`, false)) });
      await classesIn(`${of}.${n}`);
    }
  };
  await classesIn(cls);
  // what a `for` counts with is its own name too
  for (const [, n] of text.matchAll(/(?:\bfor|,)\s+([A-Za-z_]\w*)\s+in\b/g)) own.add(n);
  // the class's places, innermost first: its own classes, then each enclosing package, with what it inherits, and its
  // imports
  const parts = cls.split(".");
  const scopes = parts.map((_, k) => parts.slice(0, parts.length - k).join("."));
  const full = new Map<string, string>();
  const used = new Set(nameStarts(text).map(([, n]) => n));
  for (const scope of scopes) {
    const inside = new Set(scope === cls ? [] : await declared(scope, true));
    const imports = new Map<string, string>(),
      everything: string[] = []; // `import A.B.*`: every class of A.B
    const n = Number(await omc.call(`getImportCount(${scope})`).catch(() => "0")) || 0;
    for (let k = 1; k <= n; k++) {
      const [path, alias, kind] = list(parseValue(await omc.call(`getNthImport(${scope}, ${k})`))).map(atom);
      if (kind === "named" && alias) imports.set(alias, path);
      else if (kind === "qualified" && path) imports.set(path.slice(path.lastIndexOf(".") + 1), path);
      else if (kind === "unqualified" && path) everything.push(path.replace(/\.\*$/, ""));
    }
    const inEverything = await Promise.all(
      everything.map(
        async (p) =>
          [p, new Set(list(parseValue(await omc.call(`getClassNames(${p})`).catch(() => "{}"))).map(atom))] as const,
      ),
    );
    // Modelica's order: the scope's own classes, then its named and qualified imports, then its unqualified ones
    for (const u of used) {
      if (full.has(u) || own.has(u) || u === short) continue;
      if (inside.has(u)) full.set(u, `${scope}.${u}`);
      else if (imports.has(u)) full.set(u, imports.get(u)!);
      else
        for (const [p, names] of inEverything)
          if (names.has(u)) {
            full.set(u, `${p}.${u}`);
            break;
          }
    }
  }
  return renamed(qualify(text, full, inner), short, name);
}

/** A class's text, that of `short`, as that of `name`: its own name at its head and its end. */
export function renamed(text: string, short: string, name: string): string {
  const head = new RegExp(
    `^(\\s*(?:(?:partial|encapsulated|final|replaceable|expandable|operator|pure|impure)\\s+)*\\w+\\s+)${short}\\b`,
  );
  return text.replace(head, `$1${name}`).replace(new RegExp(`end\\s+${short}\\s*;\\s*$`), `end ${name};`);
}
