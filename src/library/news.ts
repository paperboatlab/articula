// A Modelica library installed, updated or removed anywhere (paperboat#258), as the toast says it. A new library is
// loaded into this session at once, so the Library shows it with no restart; an updated one is loaded again the same
// way (loadModel finds the new version once the old one's folder is gone: paperboat's container test checks it). A
// removed one stays loaded until Articula starts again.
import type { LibraryChange } from "../omc/omc.ts";
import { say, type Said } from "../messages.ts";

/** Where a change started, in words: "the Launcher", "the terminal", else the app's name, capitalised. */
export const fromWords = (from: string) =>
  from === "launcher"
    ? "the Launcher"
    : from === "terminal" || !from
      ? "the terminal"
      : from.startsWith("tui:")
        ? "the terminal"
        : from[0].toUpperCase() + from.slice(1);

/** The toast: "Modelica library Buildings 10.0.0 added" · "from the Launcher · in the Library now, no restart"
 *  (the catalogue's library-added, -updated or -removed). */
export function libraryNews(c: LibraryChange): { said: Said; load: string[] } {
  const from = `from ${fromWords(c.from)}`;
  // an update: the same library added at one version and removed at another
  const updated = c.added.flatMap((a) =>
    c.removed.filter((r) => r.name === a.name && r.version !== a.version).map((r) => ({ ...a, was: r.version })),
  );
  const fresh = c.added.filter((a) => !updated.some((u) => u.name === a.name));
  const load = c.added.map((a) => a.name); // new and updated: loadModel loads the version now there
  if (updated.length) {
    const u = updated[0];
    const more = updated.length > 1 ? ` and ${updated.length - 1} more` : "";
    return { said: say("articula.msg.library-updated", { name: u.name, version: u.version, more, from }), load };
  }
  if (fresh.length) {
    const a = fresh[0];
    const more = fresh.length > 1 ? ` and ${fresh.length - 1} more` : "";
    return {
      said: say("articula.msg.library-added", { name: a.name, version: a.version ? ` ${a.version}` : "", more, from }),
      load,
    };
  }
  const r = c.removed[0];
  const more = c.removed.length > 1 ? ` and ${c.removed.length - 1} more` : "";
  return { said: say("articula.msg.library-removed", { name: r?.name ?? "", more, from }), load };
}
