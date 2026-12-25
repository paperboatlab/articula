// What the browser keeps for one model (its plots, solver and signals) goes by the model's file, in its hub when it
// is in one: two files' models of one name each have their own.
export const keptAs = (place: { root: string; hub?: string } | null, file: string): string =>
  place?.hub && file.startsWith(`${place.root}/`) ? `${place.hub}:${file.slice(place.root.length + 1)}` : file;

/** What was kept under the model's name, as it was before, goes to the first of its files to open. */
export function takeOver(name: string, kept: string): void {
  if (kept === name) return;
  for (const prefix of ["articula.plots:", "articula.plot:", "articula-solver:", "squero-solver:"]) {
    const old = localStorage.getItem(prefix + name);
    if (old === null) continue;
    if (localStorage.getItem(prefix + kept) === null) localStorage.setItem(prefix + kept, old);
    localStorage.removeItem(prefix + name);
  }
}
