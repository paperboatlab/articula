// Simulate's plots (articula#119): tabs of plots, each a time plot of the variables checked or an x–y plot of two of them
// (OMEdit's parametric plot), of the open run and, while it is new, of the one before it; or of several runs compared
// (articula#653), each in its colour. Pure: the curves a figure draws, the table of what the runs differ in and the CSV,
// for FigurePanel.tsx and the tests.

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

/** What a run is about: all its variables, the parameters it had, and the variables' units. */
export type About = {
  names?: string[];
  parameters?: Record<string, { value: number | boolean | string; unit?: string }>;
  units?: Record<string, string>;
};

/** What was read of a run. */
export type Read = Curves & About;

/** A run in the plots: its number, the parameters it had otherwise than the model, and what was read of it so far. */
export type Kept = Read & {
  id: number;
  over: Record<string, number | boolean>;
  /** Who ran it, in a shared hub, when not this person. */
  by?: string;
};

/** The runs of a figure: those chosen, the oldest first, and the place of each one's colour, which it keeps for as long
 *  as it is chosen; and the one before a new one, dashed. */
export type InFigure = { picked: number[]; places: Record<number, number>; before?: number };
export const NO_FIGURE: InFigure = { picked: [], places: {} };

/** `now` with the runs `picked`: each new one gets the first colour that is free. */
export function choose(now: InFigure, picked: number[], before?: number): InFigure {
  const sorted = [...new Set(picked)].sort((a, b) => a - b);
  const places = Object.fromEntries(now.picked.filter((n) => sorted.includes(n)).map((n) => [n, now.places[n]]));
  const taken = new Set(Object.values(places));
  for (const n of sorted.filter((n) => !(n in places))) {
    let free = 0;
    while (taken.has(free)) free++;
    places[n] = free;
    taken.add(free);
  }
  return { picked: sorted, places, ...(before === undefined ? {} : { before }) };
}

/** The colours there are: from the seventh run on they come again, dashed. */
export const COLOURS = 6;

const isIn = ({ picked, before }: InFigure, run: Kept) => picked.includes(run.id) || run.id === before;

/** What of the runs in a figure `plot` needs and hasn't yet: the variables of each run, and what it is `about`. `whole`:
 *  the run that is all here. */
export function lacking(
  plot: Plot,
  runs: Kept[],
  figure: InFigure,
  whole?: number,
): { run: number; names: string[]; about: boolean }[] {
  return runs
    .filter((r) => isIn(figure, r) && r.id !== whole)
    .map((r) => ({
      run: r.id,
      names: plot.picks.filter((n) => n && !r.series[n] && (!r.names || r.names.includes(n))),
      about: !r.names,
    }))
    .filter((x) => x.names.length || x.about);
}

/** What was read of a run, without the curves of no name in `picks`. */
export const only = ({ t, series, names, parameters, units }: Read, picks: string[]): Read => ({
  t,
  series: Object.fromEntries(Object.entries(series).filter(([n]) => picks.includes(n))),
  names,
  parameters,
  units,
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

/** A run's words in a legend and a CSV: "run 2 · alpha0=0.3", or "run 3 · Ada" for somebody else's. */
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

/** The run that is dashed under the new one `open`: the one before it, when it ran with other overrides. */
export function beforeOf(runs: Kept[], open: number): number | undefined {
  const at = runs.findIndex((r) => r.id === open);
  const before = runs[at - 1];
  return before && JSON.stringify(before.over) !== JSON.stringify(runs[at].over) ? before.id : undefined;
}

const values = (v: (number | null)[]) => v.map((x) => x ?? Number.NaN);
const DASHED = { lineStyle: "dashed", lineWidth: 1 } as const;

/** One plot of a figure, and the variable it is of when each has its own. */
export type Drawn = { name?: string; series: PlotSeries[] };

/** What a figure draws. One run: a colour for each variable, and the run before it dashed; x–y a colour for each run.
 *  Several: a colour for each run, and over time a plot for each variable. `color(k)`: the k-th colour. */
export function drawn(plot: Plot, runs: Kept[], figure: InFigure, color: (k: number) => string | undefined): Drawn[] {
  const visible = runs.filter((r) => isIn(figure, r));
  const [x, y] = plot.picks;
  if (figure.picked.length > 1) {
    const of = (r: Kept, x: number[], y: (number | null)[]): PlotSeries => {
      const place = figure.places[r.id];
      return { x, y: values(y), label: `Run ${r.id}`, color: color(place), ...(place < COLOURS ? {} : DASHED) };
    };
    if (plot.kind === "xy")
      return [
        {
          series: visible.filter((r) => r.series[x] && r.series[y]).map((r) => of(r, values(r.series[x]), r.series[y])),
        },
      ];
    return plot.picks.map((name) => ({
      name,
      series: visible.filter((r) => r.series[name]).map((r) => of(r, r.t, r.series[name])),
    }));
  }
  const dashed = (r: Kept) => (r.id === figure.before ? DASHED : {});
  if (plot.kind === "xy")
    return [
      {
        series: visible
          .filter((r) => r.series[x] && r.series[y])
          .map((r) => ({
            x: values(r.series[x]),
            y: values(r.series[y]),
            label: runLabel(r),
            color: color(r.id === figure.before ? 1 : 0),
            ...dashed(r),
          })),
      },
    ];
  const names = plot.picks.filter((n) => visible.some((r) => r.series[n]));
  return [
    {
      series: visible.flatMap((r) =>
        names
          .filter((n) => r.series[n])
          .map((n) => ({
            x: r.t,
            y: values(r.series[n]),
            color: color(names.indexOf(n)),
            label: r.id === figure.before ? `${n} · the run before` : n,
            ...dashed(r),
          })),
      ),
    },
  ];
}

/** The time that plots one under the other all show: from the first moment a run has to the last one. */
export function timeOf(plots: Drawn[]): [number, number] | undefined {
  const times = plots.flatMap((d) => d.series.flatMap((s) => (s.x?.length ? [s.x[0], s.x[s.x.length - 1]] : [])));
  return times.length ? [Math.min(...times), Math.max(...times)] : undefined;
}

/** A row of the table over the runs compared: a parameter, and its value in each run, `other` than the model had. */
export type Difference = {
  name: string;
  unit?: string;
  values: { value: number | boolean | string | undefined; other: boolean }[];
};

/** The parameters that the runs have different values of. A run that isn't read yet has none and makes no difference. */
export function differing(runs: Kept[]): Difference[] {
  const valueIn = (r: Kept, name: string) => r.parameters?.[name]?.value ?? r.over[name];
  const names = new Set(runs.flatMap((r) => [...Object.keys(r.parameters ?? {}), ...Object.keys(r.over)]));
  return [...names]
    .filter((name) => new Set(runs.filter((r) => r.parameters).map((r) => valueIn(r, name))).size > 1)
    .map((name) => ({
      name,
      unit: runs.map((r) => r.parameters?.[name]?.unit).find(Boolean),
      values: runs.map((r) => ({ value: valueIn(r, name), other: name in r.over })),
    }));
}

/** A name as a CSV cell: quoted when it holds a comma (`x[1,2]`) or a quote. */
export const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** The figure's curves as CSV: per run its time (or x) column and its variables', side by side. */
export function plotCsv(plot: Plot, runs: Kept[], figure: InFigure): string {
  const cols: { head: string; v: (number | null)[] }[] = [];
  for (const r of runs.filter((x) => isIn(figure, x))) {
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
