// The figure of the open run, beside the diagram (articula#653): its plots, each a tab (plots.ts), over time or one
// variable against another, and what stopped it when it didn't reach its end. It is there while a run is open. Of several
// runs: the table of what they differ in, which has their colours, and a plot for each variable.
import {
  download,
  Icon,
  Key,
  Panel,
  Segmented,
  Select,
  shortWhen,
  Spinner,
  Tabs,
  type usePanelFit,
} from "@paperboatlab/ui";
import { Plot2D, type Plot2DLayer, type PlotAxes, type PlotSeries } from "@paperboatlab/ui/plot";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import { HELP } from "../shell/docs.ts";
import type { RunFailure } from "../store/index.tsx";
import {
  COLOURS,
  type Curves,
  type Drawn,
  differing,
  drawn,
  type InFigure,
  type Kept,
  likely,
  missing,
  type Plot,
  nameIn,
  otherUnits,
  plotCsv,
  unitOf,
  setAxis,
  setKind,
  timeOf,
} from "./plots.ts";
import { fmt, type Now, runColour, runState, runWords } from "./runWords.ts";
import { StopCard } from "./StopCard.tsx";

const TIME = { text: "time (s)" };
// a variable's name is plain text: the kit reads TeX otherwise, and a_rel gets a small r
const PLOT_AXES: PlotAxes = { xlabel: TIME, grid: true, legend: { show: true }, interpreter: "none" };
/** Of one variable of several runs: the table over the plots is the legend, and the last plot says the time. */
const ONE_AXES: PlotAxes = { grid: true, legend: { show: false }, interpreter: "none" };
const LAST_AXES: PlotAxes = { ...ONE_AXES, xlabel: TIME };

/** A plot series' colour from the page's --series-N (the kit's palette). */
const seriesColor = (k: number) =>
  typeof document === "undefined"
    ? undefined
    : getComputedStyle(document.documentElement)
        .getPropertyValue(`--series-${(k % COLOURS) + 1}`)
        .trim() || undefined;

/** What the runs have different values of, each run in its colour: the plots' legend too. */
function Differences({ runs, figure, onOut }: { runs: Kept[]; figure: InFigure; onOut: (run: number) => void }) {
  return (
    <div className="run-diff">
      <table aria-label="What differs">
        <thead>
          <tr>
            <td />
            {runs.map((r) => (
              <th key={r.id} scope="col">
                <button type="button" title={`Take Run ${r.id} out`} onClick={() => onOut(r.id)}>
                  <svg viewBox="0 0 14 4" aria-hidden="true">
                    <path d="M0 2h14" className="run-trace" style={runColour(figure.places[r.id])} />
                  </svg>
                  Run {r.id}
                  {r.pinned && <Icon name="pin" label="Pinned" />}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {differing(runs).map(({ name, unit, values }) => (
            <tr key={name}>
              <th scope="row">
                {name}
                {unit && <small>{unit}</small>}
              </th>
              {values.map(({ value, other, unit }, i) => (
                <td key={runs[i].id} className={other ? "other" : undefined}>
                  {value === undefined ? "–" : typeof value === "number" ? fmt(value) : String(value)}
                  {unit && <small>{unit}</small>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const runsOf = (runs: number[]) => runs.map((n) => `Run ${n}`).join(", ");

/** A chosen variable that some of the runs lack, said where its curve would be, with what may take its place. */
function Gone({
  name,
  runs,
  by,
  onUse,
  onChoose,
}: {
  name: string;
  runs: number[];
  by: string | undefined;
  onUse: (name: string, by: string) => void;
  onChoose: (name: string) => void;
}) {
  return (
    <p className="fig-gone" role="status">
      <Icon name="warning" />
      <span>
        <b>{name}</b> is not in {runsOf(runs)}
      </span>
      {by && (
        <Key size="sm" title={`Plot ${by} there, in the same plot`} onClick={() => onUse(name, by)}>
          Use {by}
        </Key>
      )}
      <Key size="sm" kind="quiet" title="Tick another variable for it" onClick={() => onChoose(name)}>
        Choose…
      </Key>
    </p>
  );
}

/** A plot for each variable of several runs, one under the other; their time moves together. */
function Compared({
  plots,
  unit,
  gone,
}: {
  plots: Drawn[];
  unit: (name: string) => string | undefined;
  /** What is said of the runs that the plot of `name` is without. */
  gone: (name: string) => ReactNode;
}) {
  const [time, setTime] = useState<[number, number] | null>(null);
  const view = useMemo(() => ({ x: time }), [time]);
  const xlim = timeOf(plots);
  return (
    <div className="fig-plots">
      {plots.map(({ name = "", series, also = [] }, i) => (
        <section key={name} className="fig-one" aria-label={name}>
          <p className="fig-name">
            <b>{name}</b>
            {unit(name) && <small>{unit(name)}</small>}
            {also.map((a) => (
              <span key={a.name}>
                · <b>{a.name}</b> in {runsOf(a.runs)}
              </span>
            ))}
          </p>
          {gone(name)}
          <div className="sim-plot">
            {series.length ? (
              <Plot2D
                series={series}
                axes={{ ...(i === plots.length - 1 ? LAST_AXES : ONE_AXES), xlim }}
                viewLimits={view}
                onViewChange={({ atHome, limits }) => setTime(atHome ? null : [limits[0], limits[1]])}
              />
            ) : (
              !gone(name) && <Spinner size={16} />
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

// an x–y curve goes where its points lead (x falls as well as rises): a line layer, not a series on a shared x
const asLine = (s: PlotSeries): Plot2DLayer => ({
  kind: "lines",
  x: s.x ?? [],
  y: s.y ?? [],
  label: s.label,
  color: s.color,
  linewidth: s.lineWidth ?? 1.5,
  linestyle: s.lineStyle === "dashed" ? "dashed" : "solid",
});

export function FigurePanel({
  away,
  of,
  model,
  rows,
  runs,
  figure,
  now,
  names,
  failure,
  plots,
  cur,
  onPlots,
  onCur,
  onPick,
  onUse,
  onChoose,
  onOpenLine,
  readAll,
  onClose,
  ...panel
}: ReturnType<ReturnType<typeof usePanelFit>["panel"]> & {
  width: number;
  /** No figure is open: the pane isn't there, and takes no room. */
  away: boolean;
  /** The model whose runs these are, by its file where it has one, and its name. */
  of: string;
  model: string;
  /** The runs that are chosen, the oldest first. */
  rows: KeptRun[];
  /** The model's runs with what was read of them so far, and which of them are in the figure. */
  runs: Kept[];
  figure: InFigure;
  /** The model's own parameters as they are now, when these are runs of the model in front. */
  now?: Now;
  /** The open run's variables; none while it is being read. Of several runs it is the newest one that is open. */
  names: string[] | undefined;
  failure: RunFailure | undefined;
  plots: Plot[];
  cur: number;
  onPlots: (plots: Plot[]) => void;
  onCur: (k: number) => void;
  onPick: (runs: number[]) => void;
  /** `by` takes the place of a variable that a run lacks; or the person ticks one. */
  onUse: (name: string, by: string) => void;
  onChoose: (name: string) => void;
  onOpenLine?: (failure: RunFailure) => void;
  readAll?: (of: string, run: number, vars: string[]) => Promise<Curves>;
  onClose: () => void;
}) {
  const plot = plots[Math.min(cur, plots.length - 1)];
  const setPlot = (p: Plot) => onPlots(plots.map((x) => (x === plot ? p : x)));
  const row = rows.at(-1);
  const several = rows.length > 1;
  const made = drawn(plot, runs, figure, seriesColor);
  const empty = made.every((d) => !d.series.length);
  const xy = plot.kind === "xy";
  // the plot's variables as the newest of the chosen runs calls them, where one has taken another's place
  const newest = runs.find((r) => r.id === row?.run);
  const called = plot.picks.map((n) => (n && newest && nameIn(newest, plot, n)) || n);
  const lost = missing(
    plot,
    runs.filter((r) => figure.picked.includes(r.id) && rows.some((x) => x.run === r.id && x.rows)),
  );
  const units = otherUnits(plot, runs, figure);
  const gone = (name: string) => {
    const of = lost.find((m) => m.name === name);
    const lacks = of && runs.find((r) => r.id === of.runs.at(-1));
    const apart = units.filter((u) => u.name === name);
    if (!lacks && !apart.length) return null;
    return (
      <Fragment key={name}>
        {lacks && <Gone {...of} by={likely(name, lacks, runs)} onUse={onUse} onChoose={onChoose} />}
        {apart.map((u) => (
          <p key={`${u.called} ${u.unit}`} className="fig-gone" role="status">
            <Icon name="warning" />
            <span>
              <b>{u.called}</b> {u.unit ? `is in ${u.unit}` : "has no unit"} in {runsOf(u.runs)}
            </span>
          </p>
        ))}
      </Fragment>
    );
  };
  const axes: PlotAxes = xy
    ? {
        ...PLOT_AXES,
        xlabel: { text: called[0] ?? "x" },
        ylabel: { text: called[1] ?? "y" },
        legend: { show: !several },
      }
    : PLOT_AXES;
  // a plot of its own for each tab and kind; new runs' numbers go into the one there, where a zoom stays (the kit's)
  const key = `${of} ${plots.indexOf(plot)} ${plot.kind}`;
  const [savingCsv, setSavingCsv] = useState(false);
  const exportCsv = async () => {
    const file = `${model}-run${figure.picked.join("-")}-${plot.name.replace(/\s+/g, "").toLowerCase()}.csv`;
    const needed = readAll
      ? runs.flatMap((r) => {
          if (!figure.picked.includes(r.id)) return [];
          const total = rows.find((x) => x.run === r.id)?.rows ?? r.t.length;
          if (total <= r.t.length) return [];
          const vars = plot.picks.flatMap((n) => {
            const own = n && nameIn(r, plot, n);
            return own && r.series[own] ? [own] : [];
          });
          return vars.length ? [{ id: r.id, vars }] : [];
        })
      : [];
    if (!needed.length || !readAll)
      return download(file, new Blob([plotCsv(plot, runs, figure)], { type: "text/csv" }));
    setSavingCsv(true);
    try {
      const got = await Promise.all(needed.map(async ({ id, vars }) => [id, await readAll(of, id, vars)] as const));
      const byId = new Map(got);
      const full = runs.map((r) => {
        const one = byId.get(r.id);
        return one ? { ...r, t: one.t, series: { ...r.series, ...one.series } } : r;
      });
      download(file, new Blob([plotCsv(plot, full, figure)], { type: "text/csv" }));
    } finally {
      setSavingCsv(false);
    }
  };
  const state = row && runState(row);
  const none = !names
    ? undefined
    : !rows.some((r) => r.rows)
      ? "It stopped before its first row: there is nothing to plot."
      : lost.length
        ? ""
        : xy
          ? `Check two variables at the right: x, then y.${plot.picks[0] ? ` x is ${called[0]}.` : ""}`
          : "Check a variable at the right to plot it.";
  return (
    <Panel
      help={HELP.simulate}
      name={several ? `${rows.length} runs` : row ? `Run ${row.run}` : "Run"}
      count={row ? model : undefined}
      side="right"
      icon="file-media"
      {...panel}
      onHidden={(hide) => (hide ? onClose() : panel.onHidden(false))}
      className={`figure${away ? " away" : ""}`}
      tools={
        <Key
          round
          size="sm"
          kind="quiet"
          icon="desktop-download"
          label="Save the plotted curves (CSV)"
          disabled={empty || savingCsv}
          onClick={() => void exportCsv()}
        />
      }
    >
      {row && !away && (
        <>
          {several ? (
            <Differences
              runs={runs.filter((r) => figure.picked.includes(r.id))}
              figure={figure}
              onOut={(run) => onPick(figure.picked.filter((n) => n !== run))}
            />
          ) : (
            <p className="run-says">
              <span title={runWords(row, now)}>
                {runWords(row, now)}
                {state && <span className={state.is}> · {state.says}</span>}
              </span>
              <small title={`Simulated in ${row.ms} ms`}>
                {shortWhen(row.at)} · {fmt(row.stop)} s
              </small>
            </p>
          )}
          {!several && failure && failure.kind !== "stopped" && (
            <StopCard
              failure={failure}
              names={names ?? []}
              onOpen={onOpenLine && (() => onOpenLine(failure))}
              onPlot={(vars) => setPlot({ ...plot, kind: "time", picks: vars })}
            />
          )}
          <div className="plot-bar" role="toolbar" aria-label="Plots">
            <Tabs
              label="Plot"
              value={String(plots.indexOf(plot))}
              onChange={(v) => onCur(Number(v))}
              tabs={plots.map((p, i) => ({
                value: String(i),
                label: p.name,
                ...(p.kind === "xy" ? { count: "x–y" } : {}),
              }))}
            />
            <Key
              size="sm"
              kind="quiet"
              icon="add"
              aria-label="New plot"
              title="New plot"
              onClick={() => (
                onPlots([...plots, { name: `Plot ${plots.length + 1}`, kind: "time", picks: [] }]), onCur(plots.length)
              )}
            />
            <span className="grow" />
            <Segmented<Plot["kind"]>
              label="Plot kind"
              size="sm"
              value={plot.kind}
              onChange={(kind) => setPlot(setKind(plot, kind))}
              options={[
                { value: "time", label: "time" },
                { value: "xy", label: "x–y", hint: "Two variables against each other: check x, then y" },
              ]}
            />
            {plots.length > 1 && (
              <Key
                size="sm"
                kind="quiet"
                icon="chrome-close"
                aria-label="Close this plot"
                title="Close this plot"
                onClick={() => (onPlots(plots.filter((p) => p !== plot)), onCur(Math.max(0, cur - 1)))}
              />
            )}
          </div>
          {xy && names && (
            <div className="plot-axes" role="group" aria-label="x and y">
              {(["x", "y"] as const).map((axis, i) => (
                <label key={axis}>
                  <span>{axis}</span>
                  <Select<string>
                    label={axis}
                    size="sm"
                    value={called[i] ?? ""}
                    onChange={(v) => setPlot(setAxis(plot, axis, v))}
                    options={[
                      ...(plot.picks[i] ? [] : [{ value: "", label: "pick one" }]),
                      ...names.filter((n) => n !== "time").map((n) => ({ value: n, label: n })),
                    ]}
                  />
                </label>
              ))}
            </div>
          )}
          {several && !xy && plot.picks.length ? (
            <Compared
              key={key}
              plots={made}
              unit={(name) => unitOf(plot, runs, figure, name) || undefined}
              gone={gone}
            />
          ) : (
            <>
              {[...new Set([...lost, ...units].map((m) => m.name))].map(gone)}
              <div className="sim-plot">
                {empty ? (
                  none !== "" && <p className="vars-none">{none ?? <Spinner size={16} />}</p>
                ) : (
                  <Plot2D
                    key={key}
                    series={xy ? [] : made[0].series}
                    layers={xy ? made[0].series.map(asLine) : []}
                    axes={axes}
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
