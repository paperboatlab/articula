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

/** The text with each name in `full` (first segment → its full path) replaced where a name starts. */
export function qualify(text: string, full: Map<string, string>): string {
  let out = "",
    at = 0,
    skip = -1;
  for (const [i, name] of nameStarts(text)) {
    // an annotation's names (Rectangle, Line, Text…) are its own records: made full, its graphics are lost (#148); an
    // enumeration's literals are names it declares (Fluid.Types.CvTypes has a `Cv`, and Fluid imports one)
    if (i < skip) continue;
    if (name === "annotation" || name === "enumeration") skip = closeParen(text, i + name.length);
    // an import's path is full already, and the name it declares stays: `import D = A.B;` made full was
    // `import A.B = A.B;`, which omc can't parse
    if (name === "import") skip = i + text.slice(i).search(/[;"]/); // up to its description or its end
    const to = full.get(name);
    if (!to) continue;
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
  // the names the class itself declares (its parts, its own classes, what it inherits) stay as they are
  const own = new Set<string>();
  const walk = (i: { elements?: unknown[] }) => {
    for (const e of (i.elements ?? []) as { $kind?: string; name?: string; baseClass?: unknown }[]) {
      if (e.name) own.add(e.name);
      if (e.$kind === "extends" && typeof e.baseClass === "object") walk(e.baseClass as { elements?: unknown[] });
    }
  };
  // the same names asked for one by one, of a class omc has no instance of
  const seen = new Set<string>();
  const ask = async (of: string) => {
    if (seen.has(of)) return;
    seen.add(of);
    const said = async (call: string) => list(parseValue((await omc.call(`${call}(${of})`)) || "{}"));
    for (const part of await said("getComponents")) own.add(atom(list(part)[1]));
    for (const name of await said("getClassNames")) own.add(atom(name));
    for (const base of await said("getInheritedClasses")) await ask(atom(base));
  };
  // omc answers nothing at all for a class it can't build on its own (two records of Modelica.Media, #504)
  const inst = await omc.call(`getModelInstance(${cls})`);
  if (inst) walk(JSON.parse(atom(parseValue(inst))));
  else await ask(cls);
  // the class's places, innermost first: its own classes, then each enclosing package with its imports
  const parts = cls.split(".");
  const scopes = parts.map((_, k) => parts.slice(0, parts.length - k).join("."));
  const full = new Map<string, string>();
  const used = new Set(nameStarts(text).map(([, n]) => n));
  for (const scope of scopes) {
    const classes = new Set(list(parseValue(await omc.call(`getClassNames(${scope})`).catch(() => "{}"))).map(atom));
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
      if (scope !== cls && classes.has(u)) full.set(u, `${scope}.${u}`);
      else if (imports.has(u)) full.set(u, imports.get(u)!);
      else
        for (const [p, names] of inEverything)
          if (names.has(u)) {
            full.set(u, `${p}.${u}`);
            break;
          }
    }
  }
  // its own name, at its head and its end
  const head = new RegExp(
    `^(\\s*(?:(?:partial|encapsulated|final|replaceable|expandable|operator|pure|impure)\\s+)*\\w+\\s+)${short}\\b`,
  );
  return qualify(text, full)
    .replace(head, `$1${name}`)
    .replace(new RegExp(`end\\s+${short}\\s*;\\s*$`), `end ${name};`);
}
