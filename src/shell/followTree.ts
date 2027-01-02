// Files follows the folder: a file another program writes there shows without the folder being opened again. The
// server has no watch on it, so the tree is asked for when the window comes back, and every so often while it shows.

import { type Dispatch, type SetStateAction, useEffect } from "react";
import type { OmcClient } from "../omc/omc.ts";
import type { Workspace } from "./workspace.ts";

/** Milliseconds till the next look: longer the longer the last two took, as a folder of thousands of files does. One slow
 *  look says nothing: its answer comes after what the server did before it, as opening the first model. */
export const treeAfter = (took: number, before: number) =>
  Math.min(Math.max(3000, 50 * Math.min(took, before)), 30_000);

export function useFollowTree(
  omc: OmcClient,
  root: string | undefined,
  setWorkspace: Dispatch<SetStateAction<Workspace | null>>,
) {
  useEffect(() => {
    if (!root) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let [took, before] = [0, 0];
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const began = performance.now();
      // aside while omc works: a file saved during a run shows then (#1064). Unread: the rail keeps what it shows
      const next = await omc.read<Workspace>("tree").catch(() => null);
      [took, before] = [performance.now() - began, took];
      // the same folder again leaves the rail alone
      if (live && next) setWorkspace((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    const later = () => {
      timer = setTimeout(() => void look().then(() => live && later()), treeAfter(took, before));
    };
    const back = () => void look();
    later();
    window.addEventListener("focus", back);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("focus", back);
    };
  }, [omc, root, setWorkspace]);
}
