// A run in a few words and as a small picture, for its card (RunCards.tsx) and the head of its figure (FigurePanel.tsx).
import { formatNumber, minus, type PictureCardState } from "@paperboatlab/ui";
import type { CSSProperties } from "react";
import type { KeptRun } from "../omc/omc.ts";
import { COLOURS } from "./plots.ts";

/** A number as the panel shows it. */
export const fmt = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "–"
    : Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3)
      ? minus(v.toExponential(3))
      : formatNumber(v, 5);

/** "J = 0.3 · d = 0.2": the parameters it had otherwise than the model. */
export const overWords = (over: KeptRun["over"]) =>
  Object.entries(over)
    .map(([k, v]) => `${k} = ${typeof v === "number" ? fmt(v) : v}`)
    .join(" · ");

/** The model's own parameters as they are now, by name; null for one written so that no value can be told of it here
 *  (an expression, say). */
export type Now = Record<string, number | boolean | string | null>;

/** What a run had otherwise than the model says `now`, its own parameters by name; as the run was told where the model
 *  in front is another. A value of none of those (a part's, or where a variable starts) stays as the run took it.
 *  `unsure`: whether one of the model's can't be compared. */
const against = ({ over, values }: Pick<KeptRun, "over" | "values">, now?: Now) => {
  if (!now || !values) return { over, unsure: false };
  const all = Object.entries(now);
  return {
    over: Object.fromEntries([
      ...Object.entries(over).filter(([k]) => now[k] === undefined || now[k] === null),
      ...all.flatMap(([k, v]) => (v === null || values[k] === undefined || values[k] === v ? [] : [[k, values[k]!]])),
    ]),
    unsure: all.some(([, v]) => v === null),
  };
};

/** What tells a run from the others: somebody else's name first, then its parameters. */
export const runWords = (run: Pick<KeptRun, "over" | "values" | "who" | "mine">, now?: Now) => {
  const { over, unsure } = against(run, now);
  const had = overWords(over) || (unsure ? "" : "as the model"); // what can't be known isn't said
  return [run.mine === false && run.who?.name, had].filter(Boolean).join(" · ");
};

/** The colour of a run among those compared, by its place (plots.ts), as a style; none for a run that isn't one of them. */
export const runColour = (place: number | undefined) =>
  place === undefined
    ? undefined
    : ({
        "--trace": `var(--series-${(place % COLOURS) + 1})`,
        ...(place < COLOURS ? {} : { "--dash": "4 3" }),
      } as CSSProperties);

/** How far a run is: "1.2 of 2 s". */
export const howFar = (time: number, stop: number) => `${fmt(time)} of ${fmt(stop)} s`;

/** How a run ended that didn't reach its end: stopped by a person, or failed. */
export const runState = ({ failure }: Pick<KeptRun, "failure">): PictureCardState | undefined => {
  if (!failure) return undefined;
  const is = failure.kind === "stopped" ? "stopped" : "failed";
  return { is, says: failure.time === undefined ? is : `${is} at ${fmt(failure.time)} s` };
};

/** A curve in the 54 × 38 picture of its card, as an SVG polyline's points: over all the time the run was to take, so one
 *  that stopped ends where it stopped. None for a curve with no numbers. */
export function trace(t: number[], v: (number | null)[], [from, to]: [number, number]): string {
  const at = v.flatMap((y, i) => (y === null || !Number.isFinite(y) ? [] : [[t[i], y] as const]));
  if (!at.length) return "";
  const low = Math.min(...at.map(([, y]) => y)),
    high = Math.max(...at.map(([, y]) => y));
  return at
    .map(([x, y]) => {
      const right = 2 + (50 * (x - from)) / (to - from || 1);
      const down = high === low ? 19 : 34 - (30 * (y - low)) / (high - low);
      return `${right.toFixed(1)},${down.toFixed(1)}`;
    })
    .join(" ");
}
