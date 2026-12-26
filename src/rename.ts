// A class renamed in Files (#631): the models that use it, which are renamed along, and the words that say so.

import type { ClassKind } from "./shell/workspace.ts";

/** A model that uses a class: `file` from the folder or hub, `name` as Files lists it, `kind` and `classKind` as the
 *  tree has them, for its mark. */
export type ClassUse = { file: string; name: string; kind: "class" | "package"; classKind?: ClassKind };

/** What a rename would change (the server's `class_uses`): the models it renames along, and those it can't change. */
export type ClassUses = { uses: ClassUse[]; left: (ClassUse & { why: "read-only" | "mistake" | "example" })[] };

/** The server's `rename_class`: the class's new file and name, the names of the other models it changed and their files.
 *  `back`: given to the rename that takes this one back, which then gives every file the text it had. */
export type Renamed = { file: string; model: string; also: string[]; changed: string[]; back: string };

/** Why a model is left as it is, after "Not changed, because". */
export const WHY_LEFT = {
  "read-only": "the file is read-only",
  mistake: "it has a mistake in it",
  example: "it stands in an example",
} as const;

/** "Renamed Pump to Impeller, also in CoolingLoop, Plant and Tests"; from four on, "also in 12 models". */
export function renamedWords(from: string, to: string, also: readonly string[]): string {
  const said = `Renamed ${from} to ${to}`;
  if (!also.length) return said;
  if (also.length > 3) return `${said}, also in ${also.length} models`;
  const last = also[also.length - 1];
  return `${said}, also in ${also.length > 1 ? `${also.slice(0, -1).join(", ")} and ${last}` : last}`;
}
