// What the browser keeps for one model (its plots, solver and signals) goes by the model's file, in its hub when it
// is in one: two files' models of one name each have their own.
type Place = { root: string; hub?: string };
export const keptAs = (place: Place | null, file: string): string =>
  place?.hub && file.startsWith(`${place.root}/`) ? `${place.hub}:${file.slice(place.root.length + 1)}` : file;

const PREFIXES = ["articula.plots:", "articula.plot:", "articula-solver:", "squero-solver:"];

/** Said on the window after `moved`: what Simulate has of the file and doesn't store follows. */
export const MOVED = "articula:moved";
/** Where a file was and where it is, and its two keys (`keptAs`). */
export type Moved = Record<"files" | "keys", [from: string, to: string]>;

/** A model's file renamed or moved in Files: what was kept for it goes with it. `here`: this window did it. */
export function moved(place: Place | null, was: string, is: string, here = true): void {
  if (was === is) return;
  const [from, to] = [keptAs(place, was), keptAs(place, is)];
  for (const prefix of PREFIXES) {
    const old = localStorage.getItem(prefix + from);
    if (old === null && !here) continue; // another window of this browser has moved it already
    localStorage.removeItem(prefix + to); // what a file that was there before left is not this one's
    if (old === null) continue;
    localStorage.setItem(prefix + to, old);
    localStorage.removeItem(prefix + from);
  }
  window.dispatchEvent(new CustomEvent<Moved>(MOVED, { detail: { files: [was, is], keys: [from, to] } }));
}

/** What was kept under the model's name, as it was before, goes to the first of its files to open. */
export function takeOver(name: string, kept: string): void {
  if (kept === name) return;
  for (const prefix of PREFIXES) {
    const old = localStorage.getItem(prefix + name);
    if (old === null) continue;
    if (localStorage.getItem(prefix + kept) === null) localStorage.setItem(prefix + kept, old);
    localStorage.removeItem(prefix + name);
  }
}
