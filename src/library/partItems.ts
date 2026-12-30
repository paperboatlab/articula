// The library's parts as rows of a search: quick add's on the canvas and Ctrl K's. A part is found by its name and its
// other words (shell/searchWords.ts); its package stands beside its name, and its sentence is its library's.
import type { SearchItem } from "@paperboatlab/ui";
import { PART_WORDS } from "../shell/searchWords.ts";
import { KNOWN_METADATA } from "./classes.ts";

/** `add` puts one in the model; `off` is why none can be added now, and the row that comes first; `drawn` is what the
 *  row has of the part's icon (ClassArt.tsx). */
export const partItems = (
  classes: readonly string[],
  add: (cls: string) => void,
  off?: { why: string; first?: string },
  drawn?: (cls: string) => Pick<SearchItem, "glyph" | "drawing">,
): SearchItem[] =>
  classes.map((cls) => {
    const dot = cls.lastIndexOf(".");
    return {
      id: cls,
      label: cls.slice(dot + 1),
      alias: PART_WORDS.get(cls),
      description: KNOWN_METADATA[cls]?.comment,
      detail: cls.slice(0, dot).replace(/^Modelica\./, ""),
      group: "Parts",
      icon: "a-library",
      ...drawn?.(cls),
      disabled: !!off,
      ...off,
      run: () => add(cls),
    };
  });
