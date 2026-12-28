// The figure of the open run, beside the diagram (articula#653): one plot with its variables over it (RunPlot.tsx),
// over time or one variable against another, and what stopped it when it didn't reach its end. Of several runs: the
// table of what they differ in, which has their colours and is the legend.
import { download, Icon, Key, Panel, shortWhen, type usePanelFit } from "@paperboatlab/ui";
import { type DragEvent, useEffect, useRef, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import { HELP } from "../shell/docs.ts";
import type { RunFailure } from "../store/index.tsx";
import { type Curves, differing, type InFigure, type Kept, nameIn, type Plot, plotCsv } from "./plots.ts";
import { RunPlot, seriesColor } from "./RunPlot.tsx";
import { fmt, type Now, runColour, runState, runWords } from "./runWords.ts";
import { StopCard } from "./StopCard.tsx";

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
  plot,
  onPlot,
  onPick,
  onOpenLine,
  onDrag,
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
  plot: Plot;
  onPlot: (plot: Plot) => void;
  onPick: (runs: number[]) => void;
  onOpenLine?: (failure: RunFailure) => void;
  /** The figure's head dragged out of the panel, to a Board. */
  onDrag?: (e: DragEvent) => void;
  readAll?: (of: string, run: number, vars: string[]) => Promise<Curves>;
  onClose: () => void;
}) {
  const head = useRef<HTMLSpanElement>(null);
  const dragRef = useRef(onDrag);
  dragRef.current = onDrag;
  const canDrag = !!onDrag && !away && rows.some((r) => r.rows > 0);
  useEffect(() => {
    const bar = head.current?.closest<HTMLElement>(".panel-head");
    if (!bar || !canDrag) return;
    bar.draggable = true;
    bar.title = "Drag the plot to a Board";
    const start = (e: globalThis.DragEvent) => {
      if ((e.target as Element | null)?.closest("button")) return e.preventDefault();
      dragRef.current?.(e as unknown as DragEvent);
    };
    bar.addEventListener("dragstart", start);
    return () => {
      bar.draggable = false;
      bar.removeAttribute("title");
      bar.removeEventListener("dragstart", start);
    };
  }, [canDrag]);
  const row = rows.at(-1);
  const several = rows.length > 1;
  const shownRuns = runs.filter((r) => figure.picked.includes(r.id));
  const empty =
    !shownRuns.length ||
    !plot.picks.length ||
    !shownRuns.some((r) => plot.picks.some((n) => r.series[n] || (plot.also?.[n] ?? []).some((a) => r.series[a])));
  const [savingCsv, setSavingCsv] = useState(false);
  const exportCsv = async () => {
    const file = `${model}-run${figure.picked.join("-")}.csv`;
    const needed = readAll
      ? shownRuns.flatMap((r) => {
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
  const words = row ? runWords(row, now) : "";
  return (
    <Panel
      help={HELP.simulate}
      name={several ? `${rows.length} runs` : row ? `Run ${row.run}` : "Run"}
      head={canDrag ? <span ref={head} hidden /> : undefined}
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
              runs={shownRuns}
              figure={figure}
              onOut={(run) => onPick(figure.picked.filter((n) => n !== run))}
            />
          ) : (
            (words || state || row.at) && (
              <p className="run-says">
                <span title={words || undefined}>
                  {words}
                  {state && (
                    <span className={state.is}>
                      {words && " · "}
                      {state.says}
                    </span>
                  )}
                </span>
                <small title={`Simulated in ${row.ms} ms`}>
                  {shortWhen(row.at)} · {fmt(row.stop)} s
                </small>
              </p>
            )
          )}
          {!several && failure && failure.kind !== "stopped" && (
            <StopCard
              failure={failure}
              names={names ?? []}
              onOpen={onOpenLine && (() => onOpenLine(failure))}
              onPlot={(vars) => onPlot({ ...plot, kind: "time", picks: vars })}
            />
          )}
          <RunPlot
            runs={shownRuns}
            allRuns={runs}
            figure={figure}
            plot={plot}
            onChange={onPlot}
            hasRows={rows.some((r) => !!r.rows)}
            plotKey={of}
          />
        </>
      )}
    </Panel>
  );
}

export { seriesColor };
