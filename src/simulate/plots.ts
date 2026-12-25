// Simulate's plots (articula#119): tabs of plots, each a time plot of the variables checked or an x–y plot of two of them
// (OMEdit's parametric plot), over the runs that the server keeps of the model, each run a chip that shows or hides it in
// every plot. Pure: the series a plot draws and its CSV, for Simulate.tsx and the tests.

import type { PlotSeries } from "@paperboatlab/ui/plot";

export type Plot = {
  name: string;
  kind: "time" | "xy";
  /** time: the variables plotted; x–y: the first two are x and y. */
  picks: string[];
  /** x–y only: the time plot's variables, put back when it is a time plot again (x–y keeps two of them). */
  time?: string[];
};

/** Curves of a run, over its time. */
export type Curves = { t: number[]; series: Record<string, (number | null)[]> };

/** A run in the plots: its number, the parameters it had otherwise than the model, and its curves, those read so far. */
export type Kept = Curves & {
  id: number;
  over: Record<string, number | boolean>;
  /** Who ran it, in a shared hub, when not this person. */
  by?: string;
};

/** What of the shown runs `plot` needs and hasn't yet: each run's number and the variables. `whole`: the run whose
 *  curves are all here. */
export function lacking(plot: Plot, runs: Kept[], shown: Set<number>, whole?: number): [number, string[]][] {
  return runs
    .filter((r) => shown.has(r.id) && r.id !== whole)
    .map((r): [number, string[]] => [r.id, plot.picks.filter((n) => n && !r.series[n])])
    .filter(([, names]) => names.length);
}

/** `curves` without those of no name in `names`. */
export const only = ({ t, series }: Curves, names: string[]): Curves => ({
  t,
  series: Object.fromEntries(Object.entries(series).filter(([n]) => names.includes(n))),
});

export const isPlots = (v: unknown): v is Plot[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every(
    (p) =>
      p &&
      typeof p.name === "string" &&
      (p.kind === "time" || p.kind === "xy") &&
      Array.isArray(p.picks) &&
      p.picks.every((x: unknown) => typeof x === "string"),
  );

/** A run's words on its chip and in a legend: "run 2 · alpha0=0.3", or "run 3 · Ada" for somebody else's. */
export const runLabel = (r: Kept) =>
  [`run ${r.id}`, ...(r.by ? [r.by] : []), ...Object.entries(r.over).map(([k, v]) => `${k}=${v}`)].join(" · ");

/** Time or x–y: x–y takes the first two variables, and going back to time brings back all it had. */
export function setKind(plot: Plot, kind: Plot["kind"]): Plot {
  if (plot.kind === kind) return plot;
  if (kind === "xy") return { ...plot, kind, picks: plot.picks.slice(0, 2), time: plot.picks };
  const { time, ...rest } = plot;
  return { ...rest, kind, picks: time ?? plot.picks };
}

/** An x–y plot's x or y, picked (its pickers): the other one stays. */
export function setAxis(plot: Plot, axis: "x" | "y", name: string): Plot {
  const [x, y] = plot.picks;
  const next = axis === "x" ? [name, y] : [x ?? "", name];
  return { ...plot, picks: next[0] ? next.filter((v): v is string => !!v) : ["", name] };
}

/** A check in the variables browser: time plots toggle it; x–y keeps two, x then y (a third replaces y). */
export function pick(plot: Plot, name: string): Plot {
  const has = plot.picks.includes(name);
  if (plot.kind === "time")
    return { ...plot, picks: has ? plot.picks.filter((x) => x !== name) : [...plot.picks, name] };
  if (has) return { ...plot, picks: plot.picks.filter((x) => x && x !== name) };
  const [x] = plot.picks;
  return { ...plot, picks: x ? [x, name] : [name, ...plot.picks.slice(1)].filter(Boolean) };
}

/** The runs shown when a new one comes: it, and the one before when it ran with other overrides (dashed); older ones hidden. */
export function shownAfter(runs: Kept[]): Set<number> {
  const [last, before] = [runs.at(-1), runs.at(-2)];
  const shown = new Set<number>(last ? [last.id] : []);
  if (last && before && JSON.stringify(before.over) !== JSON.stringify(last.over)) shown.add(before.id);
  return shown;
}

const values = (v: (number | null)[]) => v.map((x) => x ?? Number.NaN);

/** What a plot draws over the shown runs. A time plot: a colour per variable, the latest run solid, older ones dashed
 *  (the one just before is "the run before"). x–y: a colour per run, older ones dashed too (as their chips are).
 *  `color(k)`: the k-th series colour. */
export function plotSeries(
  plot: Plot,
  runs: Kept[],
  shown: Set<number>,
  color: (k: number) => string | undefined,
): PlotSeries[] {
  const visible = runs.filter((r) => shown.has(r.id));
  const latest = runs.at(-1)?.id;
  if (plot.kind === "xy") {
    const [x, y] = plot.picks;
    if (!x || !y) return [];
    return visible
      .filter((r) => r.series[x] && r.series[y])
      .map((r) => ({
        x: values(r.series[x]),
        y: values(r.series[y]),
        label: runLabel(r),
        color: color(runs.indexOf(r)),
        ...(r.id === latest ? {} : { lineStyle: "dashed" as const, lineWidth: 1 }),
      }));
  }
  const names = plot.picks.filter((n) => runs.some((r) => r.series[n]));
  return visible.flatMap((r) =>
    names
      .filter((n) => r.series[n])
      .map((n) => ({
        x: r.t,
        y: values(r.series[n]),
        color: color(names.indexOf(n)),
        label: r.id === latest ? n : `${n} · ${runs.at(-2)?.id === r.id ? "the run before" : `run ${r.id}`}`,
        ...(r.id === latest ? {} : { lineStyle: "dashed" as const, lineWidth: 1 }),
      })),
  );
}

/** A name as a CSV cell: quoted when it holds a comma (`x[1,2]`) or a quote. */
export const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** The plot's series as CSV: per shown run its time (or x) column and its variables', side by side. */
export function plotCsv(plot: Plot, runs: Kept[], shown: Set<number>): string {
  const cols: { head: string; v: (number | null)[] }[] = [];
  for (const r of runs.filter((x) => shown.has(x.id))) {
    const tag = runLabel(r);
    if (plot.kind === "xy") {
      const [x, y] = plot.picks;
      if (x && y && r.series[x] && r.series[y])
        cols.push({ head: `${x} (${tag})`, v: r.series[x] }, { head: `${y} (${tag})`, v: r.series[y] });
    } else {
      const names = plot.picks.filter((n) => r.series[n]);
      if (names.length)
        cols.push({ head: `time (${tag})`, v: r.t }, ...names.map((n) => ({ head: `${n} (${tag})`, v: r.series[n] })));
    }
  }
  const rows = Math.max(0, ...cols.map((c) => c.v.length));
  return (
    [
      cols.map((c) => csvField(c.head)).join(","),
      ...Array.from({ length: rows }, (_, i) => cols.map((c) => c.v[i] ?? "").join(",")),
    ].join("\n") + "\n"
  );
}
