// What a figure or a Board card draws each of its runs from: the run's results file, read through the results service
// (paperboat#1164's columns, only those drawn), and, while there is none (a Board card's copy, a run whose file is
// still being written), the curves that were read of it, held in memory.

import { LiveResults, type RemoteResults } from "@paperboatlab/ui/results";
import { useEffect, useRef, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import type { Kept, RunFile } from "./plots.ts";

/** Opens a run's results file. */
export type OpenRun = (file: NonNullable<KeptRun["results"]>) => Promise<RemoteResults>;

const memory = new WeakMap<Kept["series"], { t: number[]; units: Kept["units"]; file: RunFile }>();

/** The curves of a run that were read of it, as a run that is over. */
export function inMemory({ t, series, units }: Pick<Kept, "t" | "series" | "units">): RunFile {
  const had = memory.get(series);
  if (had && had.t === t && had.units === units) return had.file;
  const columns = Object.entries(series).map(([name, values]) => ({ id: name, name, unit: units?.[name], values }));
  const file = { results: LiveResults.over({ t, columns }) };
  memory.set(series, { t, units, file });
  return file;
}

const keyOf = (file: NonNullable<KeptRun["results"]>) => `${file.root}/${file.path}`;

/** By run number, what each of `runs` is drawn from; none for one that has nothing to draw from yet. A file that
 *  couldn't be opened says why, and is asked for again when the runs change. */
export function useRunFiles(runs: Kept[], open: OpenRun): ReadonlyMap<number, RunFile> {
  const [opened, setOpened] = useState<ReadonlyMap<string, RunFile>>(new Map());
  const asked = useRef(new Set<string>());
  const wanted = runs.flatMap((r) => (r.results ? [keyOf(r.results)] : [])).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: by the files wanted
  useEffect(() => {
    for (const { results } of runs) {
      if (!results) continue;
      const key = keyOf(results);
      const had = opened.get(key);
      if (asked.current.has(key) || (had && "results" in had)) continue;
      asked.current.add(key);
      const got = (file: RunFile) => setOpened((now) => new Map(now).set(key, file));
      open(results)
        .then((file) => got({ results: file }))
        .catch((e: Error) => got({ why: e.message }))
        .finally(() => asked.current.delete(key));
    }
  }, [wanted]);
  return new Map(
    runs.flatMap((r) => {
      const file = r.results && opened.get(keyOf(r.results));
      if (file) return [[r.id, file]];
      return Object.keys(r.series).length ? [[r.id, inMemory(r)]] : [];
    }),
  );
}
