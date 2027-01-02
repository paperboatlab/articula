// The parts a search finds outside the Standard Library: of the installed libraries and of the open folder's own files.
// The server lists them from their text (`library_parts`, `folder_parts`), so a key only looks through lists the page
// has, and omc reads a library, or a file of the folder, when a part of it is placed.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { say } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { atom, parseValue } from "@paperboatlab/ui/modelica";
import { type ClassIndex, NO_INDEX } from "./classIndex.ts";
import { isPart } from "./classes.ts";
import { calm, forgetIcons } from "./classIcon.ts";
import { libRange, type Use, versionFor } from "./needs.ts";

/** [full name, sentence], as the server lists a part. */
type Row = [cls: string, says: string];
/** An installed library: the version that was listed, of those there are. */
export type Listed = { name: string; version: string; versions: string[]; parts: Row[] };
/** The folder's classes that are no packages, and of each the others of them that it extends or holds. */
export type Folder = { parts: Row[]; holds: Record<string, string[]> };
export type Found = Folder & { libraries: Listed[] };
export const NOTHING_FOUND: Found = { parts: [], holds: {}, libraries: [] };
const NO_FOLDER: Folder = { parts: [], holds: {} };

/** A row of a search of parts: its class, its sentence, and how near it is (the kit's `near`: the Standard Library's are
 *  as near as anything of this app, an installed library's nearer, the folder's own nearest, among rows that fit as
 *  well). */
export type Part = { cls: string; says?: string; near?: number };

/** `model` and the classes that hold it, at any depth: none of them goes into it, as it would hold itself. */
export function holding(model: string | undefined, holds: Folder["holds"]): ReadonlySet<string> {
  const out = new Set(model ? [model] : []);
  for (let grew = !!model; grew; ) {
    grew = false;
    for (const [cls, held] of Object.entries(holds))
      if (!out.has(cls) && held.some((h) => out.has(h))) grew = !!out.add(cls);
  }
  return out;
}

/** Every part a search lists, each class once: the folder's own, the installed libraries', then `standard`. */
export function allParts(standard: readonly string[], found: Found, model: string | undefined): Part[] {
  const seen = new Set(holding(model, found.holds));
  const out: Part[] = [];
  const add = (part: Part) => {
    if (seen.has(part.cls)) return;
    seen.add(part.cls);
    out.push(part);
  };
  for (const [cls, says] of found.parts) if (isPart(cls)) add({ cls, says, near: 3.2 });
  for (const library of found.libraries)
    for (const [cls, says] of library.parts) if (isPart(cls)) add({ cls, says, near: 3.1 });
  for (const cls of standard) add({ cls });
  return out;
}

/** The version of each library that the model's uses() asks for, where there is more than one to choose from. */
const asked = (libraries: Listed[], uses: Use[]) =>
  Object.fromEntries(
    libraries.flatMap((l) => {
      const use = l.versions.length > 1 && uses.find((u) => u.name === l.name);
      const version = use && versionFor(l.versions, libRange(use.version));
      return version ? [[l.name, version]] : [];
    }),
  );

/** `on`: a folder or hub is open and the Standard Library is read. `loaded`: bumped by each library that was loaded or
 *  changed. `tree`: the folder's files, as Files shows them. */
export function useFoundParts(
  omc: OmcClient,
  on: boolean,
  loaded: number,
  tree: unknown,
  model: string | undefined,
): Found {
  const [libraries, setLibraries] = useState<Listed[]>([]);
  const [folder, setFolder] = useState<Folder>(NO_FOLDER);
  const [versions, setVersions] = useState("{}");

  // once the window is up and nothing is typed or on its way, and again when a library comes or goes
  useEffect(() => {
    if (!on) return;
    let live = true;
    void calm(omc)
      .then(() => omc.beside<{ libraries: Listed[] }>("library_parts", { versions: JSON.parse(versions) }, 180_000))
      .then((got) => live && got?.libraries && setLibraries(got.libraries));
    return () => void (live = false);
  }, [omc, on, loaded, versions]);

  useEffect(() => {
    if (!model || !libraries.some((l) => l.versions.length > 1)) return;
    let live = true;
    void omc.op<Use[]>("uses", { model }).then(
      (uses) => live && setVersions(JSON.stringify(asked(libraries, uses))),
      () => {},
    );
    return () => void (live = false);
  }, [omc, model, libraries]);

  // the folder's own, as Files has them; and as another model is opened, which a change in this one shows in
  useEffect(() => {
    if (!on) return;
    let live = true;
    void omc.beside<Folder>("folder_parts", {}, 60_000).then((got) => {
      if (!live || !got?.parts) return;
      setFolder((was) => {
        if (JSON.stringify(was) === JSON.stringify(got)) return was;
        // one that is gone may come back as something else
        const names = new Set(got.parts.map(([cls]) => cls));
        const gone = new Set(was.parts.flatMap(([cls]) => (names.has(cls) ? [] : [cls])));
        forgetIcons(omc, (cls) => gone.has(cls));
        return got;
      });
    });
    return () => void (live = false);
  }, [omc, on, tree, model]);

  return useMemo(() => (on ? { ...folder, libraries } : NOTHING_FOUND), [on, folder, libraries]);
}

/** Whether omc has read `cls`. */
export async function isRead(omc: OmcClient, cls: string): Promise<boolean> {
  return !!atom(parseValue(await omc.call(`getClassRestriction(${cls})`).catch(() => '""')));
}

/** Has omc read an installed library: the version the open model's uses() names, else the newest. */
export async function readInstalled(omc: OmcClient, name: string, versions: string[], model: string | undefined) {
  const uses = model ? await omc.op<Use[]>("uses", { model }).catch(() => undefined) : undefined;
  const use = uses?.find((u) => u.name === name);
  await omc.readLibrary(name, use ? versionFor(versions, libRange(use.version)) : undefined);
}

/** Has omc read what `cls` is in, where it hasn't, and says what it read: its installed library, or its file of the
 *  folder. `reading`: a library is about to be read, which takes a moment. */
export async function readPart(
  omc: OmcClient,
  found: Found,
  cls: string,
  model: string | undefined,
  reading: (library: string) => void,
): Promise<"library" | "folder" | undefined> {
  if (await isRead(omc, cls)) return;
  const top = cls.split(".")[0];
  const library = found.libraries.find((l) => l.name === top);
  const own = found.parts.some(([c]) => c === cls);
  if (own) await omc.once("load_part", { class: cls });
  else if (library) {
    reading(top);
    await readInstalled(omc, top, library.versions, model);
  } else return;
  if (!(await isRead(omc, cls))) throw new Error(say("articula.msg.part-not-read", { cls }).title);
  return own ? "folder" : "library";
}

/** The Standard Library's parts (classIndex.ts) with the others, for the Library and the searches. */
export type Parts = ClassIndex & {
  found: Found;
  /** Has omc read what `cls` is in, where it hasn't, saying so while a library is read. */
  read(cls: string): Promise<void>;
};

/** Where nothing is looked for. */
export const NO_PARTS: Parts = { ...NO_INDEX, found: NOTHING_FOUND, read: async () => {} };

export function useParts(
  omc: OmcClient,
  index: ClassIndex,
  app: {
    loaded: number;
    tree: unknown;
    model: string | undefined;
    /** Says that `library` is being read, which takes a moment; returns how to take it back. */
    reading(library: string): () => void;
    /** omc has read a library: the Library and the lists are read again. */
    changed(): void;
  },
): Parts {
  const found = useFoundParts(omc, index.state === "here" || index.state === "none", app.loaded, app.tree, app.model);
  const latest = useRef({ found, app });
  latest.current = { found, app };
  const read = useCallback(
    async (cls: string) => {
      const { found, app } = latest.current;
      let done: (() => void) | undefined;
      try {
        const what = await readPart(omc, found, cls, app.model, (library) => (done = app.reading(library)));
        if (what === "library") latest.current.app.changed();
        // drawn from their text until now: omc's drawing has their connectors too
        if (what === "folder") forgetIcons(omc, (c) => found.parts.some(([own]) => own === c));
      } finally {
        done?.();
      }
    },
    [omc],
  );
  return useMemo(() => ({ ...index, found, read }), [index, found, read]);
}
