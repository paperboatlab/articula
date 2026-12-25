// What the browser keeps for one model (its plots, solver and signals) goes by the model's file, in its hub when it
// is in one: two files' models of one name each have their own.
export const keptAs = (place: { root: string; hub?: string } | null, file: string): string =>
  place?.hub && file.startsWith(`${place.root}/`) ? `${place.hub}:${file.slice(place.root.length + 1)}` : file;

const PREFIXES = ["articula.plots:", "articula.plot:", "articula-solver:", "squero-solver:"];

/** Said on the window after `moved`, with the two keys: Simulate's signals, which aren't stored, follow. */
export const MOVED = "articula:moved";

/** A model's file renamed or moved in Files: what was kept for it goes with it. */
export function moved(from: string, to: string): void {
  if (from === to) return;
  for (const prefix of PREFIXES) {
    const old = localStorage.getItem(prefix + from);
    localStorage.removeItem(prefix + to); // what a file that was there before left is not this one's
    if (old === null) continue;
    localStorage.setItem(prefix + to, old);
    localStorage.removeItem(prefix + from);
  }
  window.dispatchEvent(new CustomEvent(MOVED, { detail: [from, to] }));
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
