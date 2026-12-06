// A Modelica library installed, updated or removed anywhere (paperboat#258), as the toast says it. An added library is
// loaded into this session at once, so the Library shows it with no restart; a removed one stays loaded in omc until
// Articula starts again.
import type { LibraryChange } from "../omc/omc.ts";

/** Where a change started, in words: "the Launcher", "the terminal", else the app's name, capitalised. */
export const fromWords = (from: string) =>
  from === "launcher" ? "the Launcher" : from === "terminal" || !from ? "the terminal" : from.startsWith("tui:") ? "the terminal" : from[0].toUpperCase() + from.slice(1);

/** The toast: "Modelica library Buildings 10.0.0 added" · "from the Launcher · in the Library now, no restart". */
export function libraryNews(c: LibraryChange): { title: string; detail: string; load: string[] } {
  const from = `from ${fromWords(c.from)}`;
  const load = c.added.map((a) => a.name);
  if (c.added.length) {
    const a = c.added[0];
    const more = c.added.length > 1 ? ` and ${c.added.length - 1} more` : "";
    const verb = c.package?.was ? "updated" : "added";
    return { title: `Modelica library ${a.name}${a.version ? ` ${a.version}` : ""} ${verb}${more}`, detail: `${from} · in the Library now, no restart`, load };
  }
  const r = c.removed[0];
  const more = c.removed.length > 1 ? ` and ${c.removed.length - 1} more` : "";
  return { title: `Modelica library ${r?.name ?? ""} removed${more}`, detail: `${from} · this session keeps it until Articula restarts`, load };
}
