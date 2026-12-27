// Simulate's plots (articula#119): tabs of plots, each a time plot of the variables checked or an x–y plot of two of them
// (OMEdit's parametric plot), of the open run; or of several runs compared (articula#653), each in its colour. Pure: the
// curves a figure draws, the table of what the runs differ in and the CSV, for FigurePanel.tsx and the tests.

import type { PlotSeries } from "@paperboatlab/ui/plot";

export type Plot = {
  name: string;
  kind: "time" | "xy";
  /** time: the variables plotted; x–y: the first two are x and y. */
  picks: string[];
  /** x–y only: the time plot's variables, put back when it is a time plot again (x–y keeps two of them). */
  time?: string[];
  /** What takes the place of a variable in the runs that lack it: a part was given another name, and old and new runs are
   *  in one plot. */
  also?: Record<string, string[]>;
  /** Filled by itself, no person's choice yet: it takes what the open run has, and nothing is said of the rest. */
  auto?: boolean;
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
  /** Which version of the model it ran. */
  version?: string;
  pinned?: boolean;
  /** How many times the run has; the curves here may have fewer (articula#647). Unknown of a Board's older copy. */
  rows?: number;
};

/** A variable of a plot in a run: under its own name, or under one that takes its place there; none that it has. */
export const nameIn = (run: Pick<Kept, "names" | "series">, plot: Plot, name: string): string | undefined =>
  [name, ...(plot.also?.[name] ?? [])].find((n) => run.series[n] || run.names?.includes(n));

/** The variables of a plot that some of these runs lack, and which runs. One that isn't read yet lacks none. */
export const missing = (plot: Plot, runs: Kept[]): { name: string; runs: number[] }[] =>
  (plot.auto ? [] : plot.picks)
    .filter(Boolean)
    .map((name) => ({ name, runs: runs.filter((r) => r.names && !nameIn(r, plot, name)).map((r) => r.id) }))
    .filter((m) => m.runs.length);

/** "arm.load.w" is "w", as "der(load.w)" is. */
export const lastName = (n: string) => n.slice(n.lastIndexOf(".") + 1).replace(/\)$/, "");
const isRate = (n: string) => n.startsWith("der(");
/** Where a variable lives: its first path segment groups it ("R1.v" under R1; "time" alone). */
const innerOf = (n: string) => (isRate(n) && n.endsWith(")") ? n.slice(4, -1) : n);
export const groupOf = (n: string) => {
  const i = innerOf(n);
  return i.includes(".") ? i.slice(0, i.indexOf(".")) : "";
};
/** A variable's name under its group: "R1.v" is "v", "der(load.w)" is "der(w)". */
export function leafOf(n: string): string {
  const i = innerOf(n);
  const g = groupOf(n);
  const rest = g ? i.slice(g.length + 1) : i;
  return i === n ? rest : `der(${rest})`;
}

/** What `name` likely is called in the run `lacks`: the only variable of the same last name that the runs with `name`
 *  didn't have. None when there are two, or no run that had it to tell by. */
export function likely(name: string, lacks: Kept, runs: Kept[]): string | undefined {
  const had = runs.filter((r) => r.names?.includes(name));
  if (!had.length) return undefined;
  const old = new Set(had.flatMap((r) => r.names ?? []));
  const now = (lacks.names ?? []).filter(
    (n) => lastName(n) === lastName(name) && isRate(n) === isRate(name) && !old.has(n),
  );
  return now.length === 1 ? now[0] : undefined;
}

/** The newest run of each version of the model but these runs': what they had tells which names are new. */
export function ofOtherVersions(runs: Kept[], than: number[]): number[] {
  const seen = new Set(runs.filter((r) => than.includes(r.id)).map((r) => r.version));
  return [...runs].reverse().flatMap((r) => (seen.has(r.version) ? [] : (seen.add(r.version), [r.id])));
}

/** `plot` with `by` in the place of `name`, for the runs that lack it; a variable in its own place changes nothing. */
export const putFor = (plot: Plot, name: string, by: string): Plot =>
  by === name
    ? plot
    : {
        ...plot,
        picks: plot.picks.filter((n) => n !== by),
        also: { ...plot.also, [name]: [...(plot.also?.[name] ?? []).filter((n) => n !== by), by] },
      };

/** A variable that OpenModelica made for itself ($cse9, $DER.x): a `$` outside a quoted name, which nobody can write.
 *  The server names none; a plot kept in this browser from before may. */
const omcOwn = (n: string) => n.replace(/'(\\.|[^'\\])*'/g, "").includes("$");

/** Plots as they were kept, without those. */
export const withoutOmcOwn = (plots: Plot[]): Plot[] =>
  plots.map((p) => (p.picks.some(omcOwn) ? { ...p, picks: p.picks.filter((n) => !omcOwn(n)) } : p));

/** All the names a plot goes by. */
export const allNames = (plot: Plot): string[] => plot.picks.flatMap((n) => [n, ...(plot.also?.[n] ?? [])]);

/** The runs of a figure: those chosen, the oldest first, and the place of each one's colour, which it keeps for as long
 *  as it is chosen. */
export type InFigure = { picked: number[]; places: Record<number, number> };
export const NO_FIGURE: InFigure = { picked: [], places: {} };

/** `now` with the runs `picked`: each new one gets the first colour that is free. */
export function choose(now: InFigure, picked: number[]): InFigure {
  const sorted = [...new Set(picked)].sort((a, b) => a - b);
  const places = Object.fromEntries(now.picked.filter((n) => sorted.includes(n)).map((n) => [n, now.places[n]]));
  const taken = new Set(Object.values(places));
  for (const n of sorted.filter((n) => !(n in places))) {
    let free = 0;
    while (taken.has(free)) free++;
    places[n] = free;
    taken.add(free);
  }
  return { picked: sorted, places };
}

/** The colours there are: from the seventh run on they come again, dashed. */
export const COLOURS = 6;

const isIn = ({ picked }: InFigure, run: Kept) => picked.includes(run.id);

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
      names: allNames(plot).filter(
        (n) => n && !r.series[n] && (!r.names || plot.picks.some((x) => nameIn(r, plot, x) === n)),
      ),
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
      p.picks.every((x: unknown) => typeof x === "string") &&
      (p.also === undefined ||
        (typeof p.also === "object" && Object.values(p.also ?? {}).every((x) => Array.isArray(x)))),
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

/** A check in the variables browser: time plots toggle it; x–y keeps two, x then y (a third replaces y). One that goes
 *  takes what stood in its place along. */
export function pick({ also, ...plot }: Plot, name: string): Plot {
  if (plot.picks.includes(name)) {
    const { [name]: _, ...left } = also ?? {};
    return {
      ...plot,
      picks: plot.picks.filter((x) => (x || plot.kind === "time") && x !== name),
      ...(Object.keys(left).length ? { also: left } : {}),
    };
  }
  return { ...plot, picks: withOne(plot, name), ...(also ? { also } : {}) };
}
function withOne(plot: Plot, name: string): string[] {
  if (plot.kind === "time") return [...plot.picks, name];
  const [x] = plot.picks;
  return x ? [x, name] : [name, ...plot.picks.slice(1)].filter(Boolean);
}

const values = (v: (number | null)[]) => v.map((x) => x ?? Number.NaN);
const DASHED = { lineStyle: "dashed", lineWidth: 1 } as const;

/** One plot of a figure; when each variable has its own, which it is, and the runs that have it under another name. */
export type Drawn = { name?: string; series: PlotSeries[]; also?: { name: string; runs: number[] }[] };

/** The unit that a run has a variable of a plot in: "" for none, undefined where it lacks it or isn't read. */
const unitIn = (r: Kept, plot: Plot, name: string): string | undefined => {
  const own = nameIn(r, plot, name);
  return own && r.units ? (r.units[own] ?? "") : undefined;
};

/** The unit of a variable's plot: that of the newest run in the figure that has it. */
export const unitOf = (plot: Plot, runs: Kept[], figure: InFigure, name: string): string | undefined =>
  runs
    .filter((r) => isIn(figure, r))
    .map((r) => unitIn(r, plot, name))
    .filter((u) => u !== undefined)
    .at(-1);

/** A run that has it in another unit stays out of its plot: one axis is in one unit. */
const apart = (plot: Plot, runs: Kept[], figure: InFigure, r: Kept, name: string) => {
  const unit = unitIn(r, plot, name);
  return unit !== undefined && unit !== unitOf(plot, runs, figure, name);
};

/** The variables of a plot that some runs have in another unit than the plot's, and which runs; `called`: what those
 *  runs call the variable. */
export function otherUnits(plot: Plot, runs: Kept[], figure: InFigure) {
  return plot.picks.filter(Boolean).flatMap((name) => {
    const by = new Map<string, { name: string; called: string; unit: string; runs: number[] }>();
    for (const r of runs.filter((r) => isIn(figure, r) && apart(plot, runs, figure, r, name))) {
      const called = nameIn(r, plot, name) ?? name,
        unit = unitIn(r, plot, name) ?? "";
      const one = by.get(`${called} ${unit}`) ?? { name, called, unit, runs: [] };
      by.set(`${called} ${unit}`, { ...one, runs: [...one.runs, r.id] });
    }
    return [...by.values()];
  });
}

/** What a figure draws. One run: a colour for each variable. Several: a colour for each run, and over time a plot for
 *  each variable. `color(k)`: the k-th colour. */
export function drawn(plot: Plot, runs: Kept[], figure: InFigure, color: (k: number) => string | undefined): Drawn[] {
  const visible = runs.filter((r) => isIn(figure, r));
  const curve = (r: Kept, name: string | undefined) =>
    name && !apart(plot, runs, figure, r, name) ? r.series[nameIn(r, plot, name) ?? ""] : undefined;
  const several = figure.picked.length > 1;
  const dashed = (r: Kept) => (several && figure.places[r.id] >= COLOURS ? DASHED : {});
  if (plot.kind === "xy") {
    const [x, y] = plot.picks;
    return [
      {
        series: visible.flatMap((r) => {
          const [xs, ys] = [curve(r, x), curve(r, y)];
          if (!xs || !ys) return [];
          const label = several ? `Run ${r.id}` : runLabel(r);
          return [
            { x: values(xs), y: values(ys), label, color: color(several ? figure.places[r.id] : 0), ...dashed(r) },
          ];
        }),
      },
    ];
  }
  if (several)
    return plot.picks.map((name) => ({
      name,
      also: (plot.also?.[name] ?? [])
        .map((n) => ({ name: n, runs: visible.filter((r) => nameIn(r, plot, name) === n).map((r) => r.id) }))
        .filter((a) => a.runs.length),
      series: visible.flatMap((r) => {
        const v = curve(r, name);
        if (!v) return [];
        return [{ x: r.t, y: values(v), label: `Run ${r.id}`, color: color(figure.places[r.id]), ...dashed(r) }];
      }),
    }));
  return [
    {
      series: visible.flatMap((r) =>
        plot.picks.flatMap((name, i) => {
          const v = curve(r, name);
          return v ? [{ x: r.t, y: values(v), color: color(i), label: nameIn(r, plot, name) }] : [];
        }),
      ),
    },
  ];
}

/** What a plot says when a curve it draws has fewer times than its run: "10,001 of 200,001 times shown", and of several
 *  runs which. "" when each has all of them. */
export function fewerTimes(plot: Plot, runs: Kept[], figure: InFigure): string {
  const by = new Map<string, number[]>();
  const shown = runs.filter((r) => isIn(figure, r));
  for (const r of shown) {
    const drawn = plot.picks.some((n) => !apart(plot, runs, figure, r, n) && r.series[nameIn(r, plot, n) ?? ""]);
    if (!r.rows || r.t.length >= r.rows || !drawn) continue;
    const words = `${r.t.length.toLocaleString("en-US")} of ${r.rows.toLocaleString("en-US")} times shown`;
    by.set(words, [...(by.get(words) ?? []), r.id]);
  }
  return [...by]
    .map(([words, ids]) => (shown.length > 1 ? `${words} in ${ids.map((n) => `Run ${n}`).join(", ")}` : words))
    .join(" · ");
}

/** The time that plots one under the other all show: from the first moment a run has to the last one. */
export function timeOf(plots: Drawn[]): [number, number] | undefined {
  const times = plots.flatMap((d) => d.series.flatMap((s) => (s.x?.length ? [s.x[0], s.x[s.x.length - 1]] : [])));
  return times.length ? [Math.min(...times), Math.max(...times)] : undefined;
}

/** A row of the table over the runs compared: a parameter, and its value in each run, `other` than the model had; where
 *  the runs have it in different units, each value says its own. */
export type Difference = {
  name: string;
  unit?: string;
  values: { value: number | boolean | string | undefined; other: boolean; unit?: string }[];
};

/** The parameters that the runs have different values or units of. A run that isn't read yet has none and makes no
 *  difference. */
export function differing(runs: Kept[]): Difference[] {
  const valueIn = (r: Kept, name: string) => r.parameters?.[name]?.value ?? r.over[name];
  const names = new Set(runs.flatMap((r) => [...Object.keys(r.parameters ?? {}), ...Object.keys(r.over)]));
  const read = runs.filter((r) => r.parameters);
  const mixed = (name: string) =>
    new Set(read.flatMap((r) => (r.parameters?.[name] ? [r.parameters[name].unit ?? ""] : []))).size > 1;
  return [...names]
    .filter((name) => mixed(name) || new Set(read.map((r) => valueIn(r, name))).size > 1)
    .map((name) => {
      const each = mixed(name);
      return {
        name,
        unit: each ? undefined : runs.map((r) => r.parameters?.[name]?.unit).find(Boolean),
        values: runs.map((r) => ({
          value: valueIn(r, name),
          other: name in r.over,
          ...(each && r.parameters?.[name]?.unit ? { unit: r.parameters[name].unit } : {}),
        })),
      };
    });
}

/** A name as a CSV cell: quoted when it holds a comma (`x[1,2]`) or a quote. */
export const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** The figure's curves as CSV: per run its time (or x) column and its variables', side by side. */
export function plotCsv(plot: Plot, runs: Kept[], figure: InFigure): string {
  const cols: { head: string; v: (number | null)[] }[] = [];
  for (const r of runs.filter((x) => isIn(figure, x))) {
    const tag = runLabel(r);
    const names = plot.picks.flatMap((n) => {
      const own = n && !apart(plot, runs, figure, r, n) && nameIn(r, plot, n);
      return own && r.series[own] ? [own] : [];
    });
    const all = names.map((n) => ({ head: `${n} (${tag})`, v: r.series[n] }));
    if (plot.kind === "xy" ? names.length === 2 : names.length)
      cols.push(...(plot.kind === "xy" ? [] : [{ head: `time (${tag})`, v: r.t }]), ...all);
  }
  const rows = Math.max(0, ...cols.map((c) => c.v.length));
  return (
    [
      cols.map((c) => csvField(c.head)).join(","),
      ...Array.from({ length: rows }, (_, i) => cols.map((c) => c.v[i] ?? "").join(",")),
    ].join("\n") + "\n"
  );
}
