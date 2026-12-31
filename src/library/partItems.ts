// The parts as rows of a search: quick add's on the canvas and Ctrl K's. A part is found by its name, its other words
// (shell/searchWords.ts) and its sentence; its package stands beside its name.
import type { SearchItem } from "@paperboatlab/ui";
import { PART_WORDS } from "../shell/searchWords.ts";
import { KNOWN_METADATA } from "./classes.ts";
import type { Part } from "./found.ts";

/** The Standard Library's examples, interfaces and types that aren't placed: rows that open, read-only, under their own
 *  heading, so that the parts' rows stay parts (#170). */
export const classItems = (
  classes: readonly string[],
  open: (cls: string) => void,
  drawn?: (cls: string) => Pick<SearchItem, "glyph" | "drawing">,
): SearchItem[] =>
  classes.map((cls) => {
    const dot = cls.lastIndexOf(".");
    return {
      id: cls,
      label: cls.slice(dot + 1),
      detail: cls.slice(0, dot).replace(/^Modelica\./, ""),
      near: 2.9, // under what else fits as well
      group: "Classes",
      icon: "a-library",
      action: "open",
      ...drawn?.(cls),
      run: () => open(cls),
    };
  });

/** `add` puts one in the model; `off` is why none can be added now, and the row that comes first; `drawn` is what the
 *  row has of the part's icon (ClassArt.tsx). */
export const partItems = (
  parts: readonly Part[],
  add: (cls: string) => void,
  off?: { why: string; first?: string },
  drawn?: (cls: string) => Pick<SearchItem, "glyph" | "drawing">,
): SearchItem[] =>
  parts.map(({ cls, says, near }) => {
    const dot = cls.lastIndexOf(".");
    return {
      id: cls,
      label: cls.slice(dot + 1),
      alias: PART_WORDS.get(cls),
      description: says || KNOWN_METADATA[cls]?.comment,
      detail: dot < 0 ? undefined : cls.slice(0, dot).replace(/^Modelica\./, ""),
      near,
      group: "Parts",
      icon: "a-library",
      ...drawn?.(cls),
      disabled: !!off,
      ...off,
      run: () => add(cls),
    };
  });
