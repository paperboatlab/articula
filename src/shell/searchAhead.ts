// With large libraries Ctrl K's list is long, and the kit takes a moment to index it. It is indexed ahead (indexAhead),
// as the parts come from the server and again when another row changes, so that the search finds at its first letter.
import { indexAhead, type SearchItem } from "@paperboatlab/ui";
import { useEffect, useRef } from "react";

/** The kit indexes a shorter list as its box opens, and it isn't felt. */
const LONG = 3000;
export const isLong = (rows: readonly SearchItem[]) => rows.length > LONG;

/** `rows`: all that the search will get. `parts`: those of them that are parts, the same array while they are the same. */
export function useIndexAhead(rows: SearchItem[], parts: SearchItem[]) {
  const latest = useRef(rows);
  latest.current = rows;
  const long = isLong(rows);
  // what the index reads of the other rows, which are made anew at every render
  const others = long
    ? JSON.stringify(rows.flatMap((r) => (r.group === "Parts" ? [] : [[r.id, r.label, r.description, !!r.disabled]])))
    : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `parts` and `others` are what changes the rows
  useEffect(() => {
    if (!long) return;
    let stop: (() => void) | undefined;
    // rows that change again at once are indexed once
    const t = setTimeout(() => (stop = indexAhead(latest.current)), 500);
    return () => {
      clearTimeout(t);
      stop?.();
    };
  }, [long, parts, others]);
}
