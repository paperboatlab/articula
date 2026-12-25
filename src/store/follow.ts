// How the diagram and the icon follow a file that something else writes (#615): one reading at a time, never the whole
// of omc's time, and nothing redrawn under a pointer that drags.
import type { FilesNews } from "../omc/omc.ts";

/** `job`, one at a time, each followed by a rest of three times what it says it took (ms): what is asked meanwhile is one
 *  job after the rest, whose answer all of it gets. A person's own edits wait in the same queue, and reading a large
 *  model takes seconds. */
export function paced<T>(
  job: () => Promise<{ took: number; said: T }>,
  sleep = (ms: number) => new Promise<unknown>((r) => setTimeout(r, ms)),
): () => Promise<T | null> {
  let next: Promise<T | null> | null = null,
    rest: Promise<unknown> = Promise.resolve();
  const run = () => {
    next = null;
    const done = job().catch(() => ({ took: 0, said: null }));
    rest = done.then(({ took }) => sleep(3 * took));
    return done.then(({ said }) => said);
  };
  return () => (next ??= rest.then(run));
}

/** Who took `file` from where it was, and where it is by now, as far as this window has heard (`news`, the last one
 *  last); undefined: nothing of it. */
export function goneWords(file: string, news: FilesNews[]): string | undefined {
  const name = (path: string) => path.split("/").at(-1);
  const folder = (path: string) => path.slice(0, path.lastIndexOf("/"));
  for (const { by, gone } of [...news].reverse())
    for (const { file: was, to } of gone) {
      if (file !== was && !file.startsWith(`${was}/`)) continue;
      const who = by || "Another window";
      if (to === undefined) return `${who} moved ${name(was)} to the trash.`;
      if (folder(to) === folder(was)) return `${who} renamed ${name(was)} to ${name(to)}.`;
      return `${who} moved ${name(was)} to the folder ${name(folder(to))}.`;
    }
}

/** `up` answers once no pointer is pressed. */
export function pointerWatch() {
  let pressed = false,
    waiting: (() => void)[] = [];
  const down = () => (pressed = true);
  const lift = () => {
    pressed = false;
    // a turn later: what the release does comes first
    for (const go of waiting.splice(0)) setTimeout(go);
  };
  window.addEventListener("pointerdown", down, true);
  for (const end of ["pointerup", "pointercancel", "blur"]) window.addEventListener(end, lift, true);
  return {
    up: () => (pressed ? new Promise<void>((go) => waiting.push(go)) : Promise.resolve()),
    stop() {
      window.removeEventListener("pointerdown", down, true);
      for (const end of ["pointerup", "pointercancel", "blur"]) window.removeEventListener(end, lift, true);
      lift();
    },
  };
}
