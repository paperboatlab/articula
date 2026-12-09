// Git, for the Text view's gutter and the rail's M/U: the folder's state, read again when the folder or what is saved
// changes (`again`), and when the window regains focus (a commit in a terminal, say). None without a folder: inside a
// hub no app shows Git.
import { useEffect, useState } from "react";
import type { OmcClient } from "../omc/omc.ts";
import type { GitState } from "./workspace.ts";

export function useGit(omc: OmcClient, root: string | undefined, again: string): GitState | null {
  const [git, setGit] = useState<GitState | null>(null);
  const [focused, setFocused] = useState(0);
  useEffect(() => {
    const bump = () => setFocused((n) => n + 1);
    window.addEventListener("focus", bump);
    return () => window.removeEventListener("focus", bump);
  }, []);
  useEffect(() => {
    if (!root) {
      setGit(null);
      return;
    }
    let live = true;
    omc.op<GitState | null>("git", { root }).then(
      (next) => live && setGit(next || null),
      () => live && setGit(null),
    );
    return () => {
      live = false;
    };
  }, [omc, root, again, focused]);
  return git;
}
