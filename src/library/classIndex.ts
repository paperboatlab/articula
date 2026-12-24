// The Modelica Standard Library's parts, as the Library, Ctrl K and quick add find them. omc reads the library with the
// first model, so a window that starts on a folder finds none of it at first: it has omc read it then, and the three
// places say so meanwhile.
import type { SearchItem } from "@paperboatlab/ui";
import { useEffect, useRef, useState } from "react";
import type { OmcClient } from "../omc/omc.ts";
import { flat, forgetLibrary } from "./classes.ts";

/** `state`: "off", none is asked for (the Start page); "none", omc hasn't the library and can't read it. */
export type ClassIndex = { names: string[]; state: "off" | "reading" | "here" | "none" };
const NONE: string[] = [];
/** Where nothing is looked for. */
export const NO_INDEX: ClassIndex = { names: NONE, state: "off" };

/** What stands where the parts will be. */
const WORDS = {
  reading: ["Reading the Modelica Standard Library…", "Its parts are found as soon as it is read"],
  none: ["The Modelica Standard Library isn't loaded", "Model ▸ Libraries… installs it"],
};
export const indexWords = ({ state }: ClassIndex) =>
  state === "reading" || state === "none" ? WORDS[state] : undefined;

/** The same as a row of a search, under what is found. */
export function indexRow(index: ClassIndex): SearchItem[] {
  const words = indexWords(index);
  if (!words) return [];
  const [label, why] = words as [string, string];
  return [{ id: "library-index", label, why, group: "Parts", icon: "a-library", disabled: true, run() {} }];
}

/** The library's parts, by their full names. With `read`, omc reads the library first where it hasn't yet. */
export async function libraryParts(omc: Pick<OmcClient, "call" | "op" | "readLibrary">, read: boolean) {
  const parts = () => flat(omc, "Modelica").catch(() => NONE);
  const now = await parts();
  if (now.length || !read) return now;
  await omc.readLibrary();
  return parts();
}

/** `on`: a folder or hub is open and omc runs. `model`: the one that shows, whose opening has omc read the library too.
 *  `loaded`: bumped by each library that was loaded or changed, after which the parts are read again. */
export function useClassIndex(omc: OmcClient, on: boolean, model: string | undefined, loaded: number): ClassIndex {
  const [index, setIndex] = useState<ClassIndex>({ names: NONE, state: "reading" });
  const read = useRef<number>(undefined); // `loaded` as the names were read
  const tried = useRef<number>(undefined); // and as omc was asked to read the library
  useEffect(() => {
    if (!on || read.current === loaded) return;
    let live = true;
    if (read.current !== undefined) forgetLibrary(omc);
    void libraryParts(omc, tried.current !== loaded).then((names) => {
      if (!live) return;
      tried.current = loaded;
      if (names.length) read.current = loaded;
      setIndex({ names, state: names.length ? "here" : "none" });
    });
    return () => {
      live = false;
    };
  }, [omc, on, model, loaded]);
  return on || index.names.length ? index : NO_INDEX;
}
