// The hubs (paperboat#16), read on start and whenever they are needed (null without Malachite), and what is on its
// way: a folder or hub (the opener), a file and omc's step in opening it.
import { baseName, type Opening as OpeningState, useOpening } from "@paperboatlab/ui/workspace";
import { useCallback, useEffect, useState } from "react";
import type { OmcClient, OmcStatus } from "../omc/omc.ts";
import type { OpenStep } from "../store/index.tsx";
import { openingWords } from "./Opening.tsx";
import type { AppHub } from "./place.tsx";

/** A file on its way to the stage; `late`: past the moment after which the page says so. */
export type Coming = { file: string; late: boolean };

export type HubsOf = {
  omc: OmcClient;
  status: OmcStatus;
};

export function useHubs(o: HubsOf) {
  const { omc, status } = o;
  // The hubs (paperboat#16), read on start and whenever they are offered; null without Malachite (no
  // Malachite, no hub words).
  const [hubs, setHubs] = useState<AppHub[] | null>(null);
  const opener = useOpening(); // a folder or hub on its way: Start and the well say so
  // a file on its way (openDocument, #97): the well says what omc is doing (the kit's Opening), an empty stage
  // says so too, and past a moment (the kit's 300 ms) its Files row spins (an open tab shows from memory, at once)
  const [fileOpen, setFileOpen] = useState<{ file: string; step?: OpenStep; cached?: boolean } | null>(null);
  // a model read before shows from memory: nothing says that it is coming, but the text on its way out takes no letters
  const told = fileOpen?.cached ? null : fileOpen;
  const [spun, setSpun] = useState(false);
  useEffect(() => {
    setSpun(false);
    if (!told) return;
    const t = setTimeout(() => setSpun(true), 300);
    return () => clearTimeout(t);
  }, [told?.file]); // eslint-disable-line react-hooks/exhaustive-deps
  const spinning = spun ? told?.file : undefined;
  const coming: Coming | undefined = fileOpen ? { file: fileOpen.file, late: spun } : undefined;
  const fileWords = told ? openingWords(status, told.step ?? { step: "file" }, "") : null;
  const fileOpening: OpeningState | null = told &&
    fileWords && {
      name: baseName(told.file),
      path: told.file,
      detail: `${fileWords.say} · ${fileWords.detail}`,
    };
  const malachite = hubs !== null;
  const readHubs = useCallback(
    () =>
      omc.op<AppHub[] | null>("hubs").then(
        (h) => setHubs(Array.isArray(h) ? h : null),
        () => setHubs(null),
      ),
    [omc],
  );
  useEffect(() => void readHubs(), [readHubs]);
  return { coming, fileOpening, fileWords, hubs, malachite, opener, readHubs, setFileOpen, spinning };
}
