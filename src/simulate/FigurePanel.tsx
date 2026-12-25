// The figure of the open run, beside the diagram (articula#653): its plots, each a tab (plots.ts), over time or one
// variable against another, and what stopped it when it didn't reach its end. It is there while a run is open.
import { clockTime, download, Key, Panel, Segmented, Select, Spinner, Tabs, type usePanelFit } from "@paperboatlab/ui";
import { Plot2D, type Plot2DLayer, type PlotAxes } from "@paperboatlab/ui/plot";
import type { KeptRun } from "../omc/omc.ts";
import { HELP } from "../shell/docs.ts";
import type { RunFailure } from "../store/index.tsx";
import { type Kept, type Plot, plotCsv, plotSeries, setAxis, setKind } from "./plots.ts";
import { fmt, runState, runWords } from "./runWords.ts";
import { StopCard } from "./StopCard.tsx";

// a variable's name is plain text: the kit reads TeX otherwise, and a_rel gets a small r
const PLOT_AXES: PlotAxes = {
  xlabel: { text: "time (s)" },
  grid: true,
  legend: { show: true },
  interpreter: "none",
};

/** A plot series' colour from the page's --series-N (the kit's palette), so a run and the one before match. */
const seriesColor = (k: number) =>
  typeof document === "undefined"
    ? undefined
    : getComputedStyle(document.documentElement)
        .getPropertyValue(`--series-${(k % 6) + 1}`)
        .trim() || undefined;

export function FigurePanel({
  away,
  of,
  model,
  row,
  runs,
  shown,
  names,
  failure,
  plots,
  cur,
  onPlots,
  onCur,
  onOpenLine,
  onClose,
  ...panel
}: ReturnType<ReturnType<typeof usePanelFit>["panel"]> & {
  width: number;
  /** No figure is open: the pane isn't there, and takes no room. */
  away: boolean;
  /** The model whose runs these are, by its file where it has one, and its name. */
  of: string;
  model: string;
  row: KeptRun | undefined;
  /** The model's runs with the curves read so far, and those plotted: the open one, and the one before it, dashed. */
  runs: Kept[];
  shown: Set<number>;
  /** The open run's variables; none while it is being read. */
  names: string[] | undefined;
  failure: RunFailure | undefined;
  plots: Plot[];
  cur: number;
  onPlots: (plots: Plot[]) => void;
  onCur: (k: number) => void;
  onOpenLine?: (failure: RunFailure) => void;
  onClose: () => void;
}) {
  const plot = plots[Math.min(cur, plots.length - 1)];
  const setPlot = (p: Plot) => onPlots(plots.map((x) => (x === plot ? p : x)));
  const series = row ? plotSeries(plot, runs, shown, row.run, seriesColor) : [];
  // an x–y curve goes where its points lead (x falls as well as rises): a line layer, not a series on a shared x
  const layers: Plot2DLayer[] =
    plot.kind === "xy"
      ? series.map((s) => ({
          kind: "lines",
          x: s.x ?? [],
          y: s.y ?? [],
          label: s.label,
          color: s.color,
          linewidth: s.lineWidth ?? 1.5,
          linestyle: s.lineStyle === "dashed" ? "dashed" : "solid",
        }))
      : [];
  const axes: PlotAxes =
    plot.kind === "xy"
      ? { ...PLOT_AXES, xlabel: { text: plot.picks[0] ?? "x" }, ylabel: { text: plot.picks[1] ?? "y" } }
      : PLOT_AXES;
  const exportCsv = () =>
    download(
      `${model}-run${row?.run}-${plot.name.replace(/\s+/g, "").toLowerCase()}.csv`,
      new Blob([plotCsv(plot, runs, shown)], { type: "text/csv" }),
    );
  const state = row && runState(row);
  const none = !names
    ? undefined
    : !row?.rows
      ? "It stopped before its first row: there is nothing to plot."
      : plot.kind === "xy"
        ? `Check two variables at the right: x, then y.${plot.picks[0] ? ` x is ${plot.picks[0]}.` : ""}`
        : "Check a variable at the right to plot it.";
  return (
    <Panel
      help={HELP.simulate}
      name={row ? `Run ${row.run}` : "Run"}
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
          disabled={!series.length}
          onClick={exportCsv}
        />
      }
    >
      {row && !away && (
        <>
          <p className="run-says">
            <span title={runWords(row)}>
              {runWords(row)}
              {state && <span className={state.is}> · {state.says}</span>}
            </span>
            <small title={`Simulated in ${row.ms} ms`}>
              {clockTime(row.at)} · {fmt(row.stop)} s
            </small>
          </p>
          {failure && failure.kind !== "stopped" && (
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
          {plot.kind === "xy" && names && (
            <div className="plot-axes" role="group" aria-label="x and y">
              {(["x", "y"] as const).map((axis, i) => (
                <label key={axis}>
                  <span>{axis}</span>
                  <Select<string>
                    label={axis}
                    size="sm"
                    value={plot.picks[i] ?? ""}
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
          <div className="sim-plot">
            {series.length ? (
              <Plot2D
                key={`${of} ${row.run} ${plots.indexOf(plot)} ${plot.kind}`}
                series={plot.kind === "xy" ? [] : series}
                layers={layers}
                axes={axes}
              />
            ) : (
              <p className="vars-none">{none ?? <Spinner size={16} />}</p>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
