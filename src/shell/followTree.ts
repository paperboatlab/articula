// Files follows the folder: a file another program writes there shows without the folder being opened again. The
// server has no watch on it, so the tree is asked for when the window comes back, and every so often while it shows.

import { type Dispatch, type SetStateAction, useEffect } from "react";
import type { OmcClient } from "../omc/omc.ts";
import type { Workspace } from "./workspace.ts";

/** Milliseconds till the next look: longer the longer the last one took, as a folder of thousands of files does. */
export const treeAfter = (took: number) => Math.min(Math.max(3000, 50 * took), 30_000);

export function useFollowTree(
  omc: OmcClient,
  root: string | undefined,
  setWorkspace: Dispatch<SetStateAction<Workspace | null>>,
) {
  useEffect(() => {
    if (!root) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let took = 0;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const began = performance.now();
      const next = await omc.op<Workspace>("tree").catch(() => null); // unread: the rail keeps what it shows
      took = performance.now() - began;
      // the same folder again leaves the rail alone
      if (live && next) setWorkspace((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    const later = () => {
      timer = setTimeout(() => void look().then(() => live && later()), treeAfter(took));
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
