// A file or folder dropped on Files from outside (the kit's tree, paperboat-ui's drop.ts), written into the open folder
// or hub: POST api/add.
import { type DropWrite, sendInParts } from "@paperboatlab/ui/files";
import { say } from "../messages.ts";

/** The server holds a request whole in memory, so a file goes in parts of this size. */
const PART = 2 * 1024 * 1024;
/** The largest file a drop brings: kDropMax in server/src/files.cpp. */
const DROP_MAX = 2 ** 31;

// The class a .mo file holds: the first one after its comments and its `within`.
const HEAD =
  /^\s*(?:within\b[^;]*;\s*)?(?:(?:final|encapsulated|partial|expandable|pure|impure)\s+|operator\s+(?=record\b|function\b))*(?:class|model|record|block|connector|type|package|function|operator|optimization)\s+([A-Za-z_]\w*)/;
const classOf = (text: string) => HEAD.exec(text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, " "))?.[1];

/** The folders at the top of a drop, by name: whether each holds a package.mo. */
type Folders = Map<string, Promise<boolean>>;
let dropped: Folders = new Map();
/** A drop being written, by its signal: its folders, and those it has made so far. */
const underway = new WeakMap<AbortSignal, { folders: Folders; made: Set<string> }>();

/** Looks at the folders in a drop, since the tree asks for one without saying what is in it. Call it in the drop event
 *  itself: the browser takes the entries away once the event is over. */
export function lookAtDrop(data: DataTransfer) {
  dropped = new Map();
  for (const item of [...data.items]) {
    const entry = item.webkitGetAsEntry?.();
    if (!entry?.isDirectory) continue;
    const folder = entry as FileSystemDirectoryEntry;
    dropped.set(
      entry.name,
      new Promise((done) =>
        folder.getFile(
          "package.mo",
          {},
          () => done(true),
          () => done(false),
        ),
      ),
    );
  }
}

// The tree numbers what has a name that is taken, `Tank 2.mo`. A .mo file or a package folder under such a name would
// hold the same class as the one that is there: the name it was dropped with, when `name` is one of those.
async function secondOf(name: string, file: File | null, folders: Folders) {
  if (file) {
    const was = file.name;
    if (name === was || !was.endsWith(".mo")) return;
    return classOf(await file.text()) === was.slice(0, -3) ? was : undefined;
  }
  if (folders.has(name)) return;
  const was = name.replace(/ \d+$/, "");
  return (await folders.get(was)) ? was : undefined;
}

export function dropWrite(root: string, headers: () => Record<string, string>): DropWrite {
  return async (path, file, job) => {
    // its size is known before anything is sent: one over the limit is refused here, not after it was copied
    if (file && file.size > DROP_MAX) {
      const { id, title } = say("articula.msg.drop-too-large");
      throw Object.assign(new Error(title), { reason: "refused", msg: id });
    }
    const drop = underway.get(job.signal) ?? { folders: dropped, made: new Set<string>() };
    underway.set(job.signal, drop);
    const cut = path.lastIndexOf("/");
    // inside a folder this drop has made, everything keeps its name
    const second = drop.made.has(path.slice(0, Math.max(cut, 0)))
      ? undefined
      : await secondOf(path.slice(cut + 1), file, drop.folders);
    if (second) {
      const { id, title, detail } = say("articula.msg.drop-class", { name: second });
      // Learn more on the drop's toast is this message's page (#998), not that of a drop that failed
      throw Object.assign(new Error(`${title}. ${detail}`), { reason: "refused", msg: id });
    }
    // the tree's paths are whole ones; a drop at the top is a bare name
    const inside = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
    const url = `api/add?path=${encodeURIComponent(inside)}`;
    const answer = file
      ? await sendInParts(url, file, { ...job, headers: headers(), part: PART })
      : await fetch(`${url}&dir=1`, { method: "POST", headers: headers(), signal: job.signal });
    if (!answer.ok) {
      const said = (await answer.json().catch(() => null)) as { error?: string } | null;
      throw Object.assign(new Error(said?.error ?? answer.statusText), {
        reason: answer.status === 412 ? "taken" : "refused",
      });
    }
    if (!file) drop.made.add(path);
    return { path: `${root}/${inside}` };
  };
}
