// The Files rail's data: the server's workspace listing, and the small rules the rail and the
// document tabs need. Pure, so the tree logic is testable without a DOM.

/** The class keyword the .mo declares, for the rail's glyph. */
export type ClassKind = "model" | "block" | "connector" | "record" | "function" | "package" | "class";

export type WorkspaceEntry = {
  name: string;
  path: string;
  kind: "package" | "class";
  /** What a class file declares; absent on a package row. */
  classKind?: ClassKind;
  /** 0 for the top package or a loose class, +1 per package level. */
  depth: number;
  /** A package the server's walk stopped in (64 levels or 20000 rows): not all of it is listed. */
  cut?: boolean;
};

/** A row of the workspace that is no Modelica class or package: the other folders (all of each) and files of the top
 *  folder and of its packages. Read only here: a click shows it or opens it in its app (the kit's useFilePreview), as
 *  Settings says. `at`: the entry it comes before, below the classes of its folder; the last ones when left out. */
export type OtherEntry = { name: string; path: string; kind: "folder" | "file"; depth: number; at?: number };

/** The server's `tree`: the workspace's classes and packages (the folder or hub itself is the kit's Workspace). */
export type Workspace = {
  root: string;
  entries: WorkspaceEntry[];
  /** The other folders and files, in tree order. */
  others?: OtherEntry[];
  /** .mo files in plain folders (no package.mo), relative to the root: not in the tree, pointed to when it is empty. */
  loose?: string[];
  /** The walk stopped before the end of the top folder (20000 rows): not all of it is listed. */
  cut?: boolean;
};

const KINDS: readonly string[] = ["model", "block", "connector", "record", "function", "package", "class"];

/** omc's restrictions that are one of the views' kinds under another name: a `type` (an enumeration too) has its
 *  text and nothing to draw. */
const AS: Record<string, ClassKind> = { type: "class", "expandable connector": "connector" };

/** The open class's kind: omc's restriction of it (`own`), so a model the tree doesn't list (a hub's
 *  pedal/ToneFilter.mo, opened by ?open= or Ctrl O) is still a model; before omc answers, its row's. */
export function openClassKind(own: string, entry?: WorkspaceEntry): ClassKind | undefined {
  return own ? (AS[own] ?? (KINDS.includes(own) ? (own as ClassKind) : undefined)) : entry?.classKind;
}

/** The Files tree's words when it has no row: where the folder's models are, when they sit in plain folders. */
export function emptyFiles(loose: string[] | undefined): string {
  if (!loose?.length) return "No .mo files here yet: File › New class (Ctrl Shift N).";
  const shown = loose.slice(0, 5).join(", ") + (loose.length > 5 ? ` and ${loose.length - 5} more` : "");
  return `No package or class at the top of this folder. In its folders: ${shown}. Open one with File › Open file… (Ctrl O).`;
}

/** A path of the workspace as the other apps and the server's /api/file take it: relative to the root, with `/`. */
export function inWorkspace(path: string, root: string): string {
  const r = root.replace(/[\\/]+$/, "");
  return path.startsWith(r) && /^[\\/]/.test(path.slice(r.length))
    ? path.slice(r.length + 1).replace(/\\/g, "/")
    : path;
}

/** Whether `path` is `root` or lies under it. */
export const inside = (path: string, root: string) =>
  path === root || path.startsWith(`${root.replace(/[\\/]+$/, "")}/`);

/** The server's `git` op: HEAD's copy of each tracked .mo, and the ones new or changed; null outside a repository. */
export type GitState = { head: Record<string, string>; untracked: string[]; modified: string[] };

/** The rail's mark for a class file: M changed since HEAD, U not in HEAD. */
export const gitMark = (git: GitState | null | undefined, path: string): string =>
  git?.modified.includes(path) ? "M" : git?.untracked.includes(path) ? "U" : "";

/** One open document: the .mo on disk and the class it holds. */
export type Doc = { file: string; name: string };

/** The folder's name, for the rail's head. */
export function workspaceName(workspace: Workspace | null): string {
  if (!workspace) return "workspace";
  const parts = workspace.root.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? workspace.root;
}

export const isOther = (row: WorkspaceEntry | OtherEntry): row is OtherEntry =>
  row.kind === "folder" || row.kind === "file";

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

/** The .mo files of the folders that are no package, which the server lists among the others: models all the same. Not
 *  those of a package inside such a folder. */
export function plainModels({ others = [] }: Pick<Workspace, "others">): WorkspaceEntry[] {
  const packages = new Set(others.filter((o) => o.name === "package.mo").map((o) => folderOf(o.path)));
  return others
    .filter((o) => o.kind === "file" && /\.mo$/.test(o.name) && !packages.has(folderOf(o.path)))
    .map((o) => ({ name: o.name.slice(0, -3), path: o.path, kind: "class", depth: o.depth }));
}

/** The class a class file's row holds: its name, but for one that the trash put beside a newcomer, "Tank (restored)". */
export const classIn = (name: string) => name.replace(/ \(restored(?: \d+)?\)$/, "");

/** The tree's rows from top to bottom: a folder's other folders and files come after its classes. `modelicaOnly`: of
 *  those, the .mo files and the folders that hold one. */
export function treeRows({ entries, others = [] }: Workspace, modelicaOnly = false): (WorkspaceEntry | OtherEntry)[] {
  const kept = new Set<string>();
  for (const { path, kind } of modelicaOnly ? others : [])
    if (kind === "file" && /\.mo$/i.test(path))
      for (let p = path; p && !kept.has(p); p = p.replace(/[\\/]?[^\\/]*$/, "")) kept.add(p);
  const shown = modelicaOnly ? others.filter((o) => kept.has(o.path)) : others;
  let next = 0;
  const before = (at: number) => {
    const from = next;
    while (next < shown.length && (shown[next].at ?? entries.length) <= at) next++;
    return shown.slice(from, next);
  };
  return [...entries.flatMap((entry, i) => [...before(i), entry]), ...before(entries.length)];
}

/** The file a folder or hub opened with nothing named shows at once: the class its example's check writes results for
 *  (`file = "build/<class>_res.csv"` in `manifest`, its example.toml), else the first .mo the tree lists; with no other
 *  one, a package's package.mo. */
export function openingFile(tree: Workspace, manifest = ""): string | undefined {
  const plain = new Set(plainModels(tree).map((one) => one.path));
  const files = treeRows(tree)
    .filter((row) => row.kind === "class" || plain.has(row.path))
    .map((row) => row.path);
  const named = /^file\s*=\s*"build\/([\w.]+)_res\.(?:csv|mat)"/m.exec(manifest)?.[1].split(".") ?? [];
  // the class's own file, else the one-file package that holds it
  for (let n = named.length; n > 0; n--) {
    const at = `${named.slice(0, n).join("/")}.mo`;
    const file = files.find((one) => inWorkspace(one, tree.root) === at);
    if (file) return file;
  }
  const packaged = tree.entries.find((one) => one.kind === "package");
  return files[0] ?? (packaged && `${packaged.path}/package.mo`);
}

/** Opens a document, or updates its name, keeping the order the user opened it in. */
export function openDoc(docs: Doc[], doc: Doc): Doc[] {
  return docs.some((d) => d.file === doc.file) ? docs.map((d) => (d.file === doc.file ? doc : d)) : [...docs, doc];
}

export function closeDoc(docs: Doc[], file: string): Doc[] {
  return docs.filter((d) => d.file !== file);
}

/** Where to go when the active document closes: the next tab, else the previous, else none. */
export function neighbour(docs: Doc[], file: string): Doc | undefined {
  const at = docs.findIndex((d) => d.file === file);
  if (at < 0) return undefined;
  return docs[at + 1] ?? docs[at - 1];
}
