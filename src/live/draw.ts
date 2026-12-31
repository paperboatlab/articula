// The diagram in a shared hub (articula#517): an edit is what the page's calls change in the live text. The server
// writes the calls into the text it is sent (its op `draw`, which saves nothing), and the window makes what differs one
// drawing: the others get it as they get typing, and it is one step of this person's diagram history.
import { Text } from "@codemirror/state";
import { commandKey, dialogOpen, usePanelShown } from "@paperboatlab/ui";
import type { IconDef } from "@paperboatlab/ui/canvas";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { OmcCalls, OmcClient } from "../omc/omc.ts";
import type { GraphicEdit } from "../store/journal.ts";
import { between, meet } from "./lines.ts";
import type { LiveFile, LiveText } from "./types.ts";

/** What the shown model's file is to the live text (useLiveFile). */
export type LiveModel = LiveFile | "wait" | "outside";

/** What the server's op `draw` makes of a class: the page's calls, the graphics of its diagram, its icon as drawn.
 *  `free`: signals of a bus that nothing in the text may be wired to yet. */
export type LiveEdit = { exprs?: string[]; free?: string[]; graphics?: GraphicEdit[]; icon?: IconEdit };

/** An icon as it was read (`was`, with what else the reading said of it) and as it is now: each shape that was in `was`
 *  says its place there, `from`. `old`: words that shapes of it had, the last ones last: one that is brought back to what
 *  it was has them again. */
export type IconEdit = {
  was: IconDef;
  now: IconDef;
  bases?: object[];
  extent: [number, number, number, number];
  old?: string[];
};

/** Somebody else's change of what a drawing changes was taken first, or keeps coming: nothing of it is in the text, and
 *  the edit can be worked out again on what is there now. */
export class Overtaken extends Error {
  constructor() {
    super("Nothing changed: somebody else is changing the same lines");
  }
}

/** Makes `edit` to the class `model` in the live text of `file`, as one drawing (`how`: as LiveText.draw has it). What
 *  others typed while the server answered stays: the drawing moves along with it, or is asked for again where it is on
 *  the same lines, and throws Overtaken where they keep changing. Whether the host had another's change of those lines
 *  before the drawing reached it is for LiveText.overtaken() to say, once it is saved.
 *  Answers the words of the icon's shapes that have others now. */
export async function drawLive(
  omc: OmcCalls & Partial<Pick<OmcClient, "down" | "line">>,
  live: LiveText,
  file: string,
  model: string,
  edit: LiveEdit,
  how?: "typed",
) {
  const joined = () => {
    if (!live.status().joined) throw new Error("Nothing changed: the shared hub doesn't answer");
  };
  for (let turn = 0; turn < 3; turn++) {
    await omc.line?.();
    if (omc.down) throw new Error("Nothing changed: the shared hub doesn't answer");
    joined();
    // what was typed here goes first: the drawing alone is what may be taken back
    if (!(await live.flush())) throw new Error("Nothing changed: the shared hub doesn't answer");
    const { doc } = live.state();
    const ask = { path: file, model, text: live.text(), edit };
    let answer: { text: string; gone?: string[] };
    try {
      answer = await omc.op("draw", ask);
    } catch (e) {
      // the line dropped under it: `draw` saves nothing, so it is asked again, of the text as it is by then
      if (!omc.down) throw e;
      turn--;
      continue;
    }
    const { text, gone = [] } = answer;
    joined();
    const drawing = between(doc, Text.of(text.replace(/^\ufeff/, "").split(/\r\n?|\n/)));
    const since = between(doc, live.state().doc);
    if (meet(drawing, since, doc)) continue;
    live.draw(drawing.map(since), how);
    return gone;
  }
  throw new Overtaken();
}

/** Whether this person has a drawing in `live` to take back, or to make again, and the keys that do it, as the kit's
 *  useUndo has them on the desktop; undefined there. `seen`: the diagram shows, or its text; else there is none. */
export function useDraws(live: LiveModel | undefined, seen: boolean, undo: () => void, redo: () => void) {
  const text = seen && typeof live === "object" ? live : undefined;
  const subscribe = useCallback((fn: () => void) => text?.subscribe(fn) ?? (() => {}), [text]);
  const [some, more] = [() => !!text?.canUndoDraw(), () => !!text?.canRedoDraw()];
  const canUndo = useSyncExternalStore(subscribe, some, some);
  const canRedo = useSyncExternalStore(subscribe, more, more);
  const shown = usePanelShown();
  useEffect(() => {
    if (!text || !shown) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (!commandKey(e) || dialogOpen() || at?.closest?.("input, textarea, select") || at?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) {
        if (canRedo) redo();
      } else if (canUndo) undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [text, shown, canUndo, canRedo, undo, redo]);
  return live && { canUndo, canRedo };
}
