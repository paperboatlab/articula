// The window's files with unsaved work, as the Launcher names them when the window closes and saves them from there, and
// as the browser asks about them when the page is left: the models, and a Board whose change the server hasn't written.
// `useUnsaved` is used once, by the App.
import { baseName, useUnsavedFiles } from "@paperboatlab/ui/workspace";
import type { Boards } from "../boards/useBoards.ts";
import { type RefObject, useSyncExternalStore } from "react";
import { saveUnwritten } from "../live/hub.ts";
import { unwritten, watchUnwritten } from "../live/open.ts";
import { goneRefused } from "../store/gone.ts";
import type { Actions } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";

/** Save, as the window's own key does it, but asking nothing: the Launcher's question lies over the window. */
async function saveShown(actions: Actions, editor: TextEditorHandle | null) {
  if (actions.gone) throw new Error(goneRefused(actions.gone));
  if (editor?.dirty) await editor.save();
  else await actions.save(undefined, true);
  await actions.settle();
}

/** `shown`: the shown model's file, while something of it is unsaved and the window isn't leaving it behind. `boards`:
 *  the folder's Boards, unless the window is leaving them behind. `running`: whether a run or check is in progress
 *  (closing the last window stops it). */
export function useUnsaved(
  shown: string | undefined,
  actions: Actions,
  editor: RefObject<TextEditorHandle | null>,
  boards?: () => Boards,
  running = false,
) {
  // a shared hub's: the files this window wrote in that the host hasn't written yet
  const paths = useSyncExternalStore(watchUnwritten, () =>
    unwritten()
      .map((live) => live.path)
      .join("\n"),
  );
  const own = typeof actions.live === "object" ? actions.live.path : undefined;
  const others = paths.split("\n").filter((path) => path && !(shown && path === own));
  const ofBoards = boards?.().unsavedNames ?? [];
  useUnsavedFiles(
    [...(shown ? [shown] : []), ...others.map(baseName), ...ofBoards],
    async () => {
      try {
        if (shown) await saveShown(actions, editor.current);
        await saveUnwritten();
        await boards?.().save();
      } catch (e) {
        // the question says "Not saved: " before it
        throw new Error((e as Error).message.replace(/^Not saved: /, ""));
      }
    },
    running,
  );
}
