// One plot with its variables as chips over it and the variable picker opened beside it (+).
// Reusable by the figure pane (FigurePanel.tsx) and Board cards: takes `runs`, `plot`, and `onChange`.
import { Icon, Key, pageZoom, Segmented, Spinner, useDismiss } from "@paperboatlab/ui";
import { NamesLine, PlotFigure, PlotLink, ResultsPlot } from "@paperboatlab/ui/plot";
import type { RemoteResults } from "@paperboatlab/ui/results";
import { type CSSProperties, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  choose,
  COLOURS,
  fewerTimes,
  type FigurePlot,
  figurePlots,
  groupOf,
  type InFigure,
  type Kept,
  lastName,
  leafOf,
  likely,
  missing,
  nameIn,
  otherUnits,
  type Plot,
  pick,
  putFor,
  type RunFile,
  runLabel,
  setKind,
  signalOf,
  unitOf,
} from "./plots.ts";
import { useOverDrawing } from "./overDrawing.ts";
import { fmt, runColour } from "./runWords.ts";

const PICKER_W = 288;
const PICKER_MAX_H = 470;
const ROW_H = 24;
const OVERSCAN = 6;
const AUTO_FOLD_AT = 200;

const runsOf = (runs: number[]) => runs.map((n) => `Run ${n}`).join(", ");

type PickerRow =
  | { kind: "group"; g: string; count: number; checked: number; expanded: boolean }
  | {
      kind: "var";
      name: string;
      label: string;
      nested: boolean;
      pickIdx: number;
      value?: number | null;
      unit?: string;
    };

/** Where each variable of a run ended, as the picker lists it: of the curves that are here, else what the run's results
 *  file has at its last time, asked once. */
function useLast(run: Kept, file: RunFile | undefined): (name: string) => number | null | undefined {
  const results = file && "results" in file && "at" in file.results ? file.results : undefined;
  const [read, setRead] = useState<{ of: RemoteResults; values: Record<string, unknown> }>();
  useEffect(() => {
    const end = results?.span("main")?.[1];
    if (!results || end === undefined) return;
    let live = true;
    results.at(end).then(
      (values) => live && setRead({ of: results, values }),
      () => undefined, // the plot says why the file can't be read
    );
    return () => void (live = false);
  }, [results]);
  return useCallback(
    (name: string) => {
      const curve = run.series[name];
      if (curve) return curve[curve.length - 1];
      if (!results || read?.of !== results) return undefined;
      const value = read.values[signalOf(results, name) ?? ""];
      return typeof value === "number" ? value : undefined;
    },
    [run, results, read],
  );
}

/** The run's variables, beside the plot they go into: stays open while ticking. Virtualised for 10,000+ variables. */
function VariablePicker({
  anchor,
  plot,
  lead,
  file,
  several,
  swapFor,
  onCancelSwap,
  onChange,
  onClose,
}: {
  anchor: HTMLElement;
  plot: Plot;
  lead: Kept;
  file: RunFile | undefined;
  several: boolean;
  swapFor: string | null;
  onCancelSwap: () => void;
  onChange: (next: Plot) => void;
  onClose: (reason?: "outside" | "escape") => void;
}) {
  const [filter, setFilter] = useState(swapFor ? lastName(swapFor) : "");
  const deferred = useDeferredValue(filter);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(320);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() => anchor.getBoundingClientRect());

  useEffect(() => {
    setFilter(swapFor ? lastName(swapFor) : "");
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [swapFor]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // follow anchor while sliding in or on window resize/scroll
  useEffect(() => {
    let live = true;
    const t0 = performance.now();
    const update = () => {
      if (!live) return;
      const b = anchor.getBoundingClientRect();
      setAt((a) => (a.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom ? a : b));
    };
    const tick = () => {
      if (!live) return;
      update();
      if (performance.now() - t0 < 700) requestAnimationFrame(tick);
    };
    tick();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      live = false;
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    setViewH(el.clientHeight || 320);
    const ro = new ResizeObserver(() => setViewH(el.clientHeight || 320));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // a press on a chip or a + changes the list, so it doesn't close it
  useDismiss(boxRef, onClose, { counts: (t) => !(t as Element | null)?.closest?.("[data-add], .chip") });

  const last = useLast(lead, file);
  const allNames = useMemo(() => (lead.names ?? []).filter((n) => n !== "time"), [lead.names]);
  const pickIndexByName = useMemo(() => {
    const map = new Map<string, number>();
    plot.picks.forEach((p, i) => {
      const resolved = nameIn(lead, plot, p);
      if (resolved) map.set(resolved, i);
      else if (p) map.set(p, i);
    });
    return map;
  }, [plot, lead]);

  const words = useMemo(() => deferred.toLowerCase().trim().split(/\s+/).filter(Boolean), [deferred]);
  const autoFold = allNames.length > AUTO_FOLD_AT && words.length === 0;

  const { rows, matchedCount } = useMemo(() => {
    const groups = new Map<string, string[]>();
    let matched = 0;
    for (let i = 0; i < allNames.length; i++) {
      const n = allNames[i]!;
      if (words.length) {
        const lower = n.toLowerCase();
        let ok = true;
        for (let w = 0; w < words.length; w++) {
          if (!lower.includes(words[w]!)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      matched++;
      const g = groupOf(n);
      let list = groups.get(g);
      if (!list) {
        list = [];
        groups.set(g, list);
      }
      list.push(n);
    }
    const out: PickerRow[] = [];
    for (const [g, names] of groups) {
      if (!g || (names.length === 1 && names[0] === g)) {
        for (const name of names) {
          out.push({
            kind: "var",
            name,
            label: name,
            nested: false,
            pickIdx: swapFor ? -1 : (pickIndexByName.get(name) ?? -1),
            value: last(name),
            unit: lead.units?.[name],
          });
        }
      } else {
        let checked = 0;
        if (!swapFor) {
          for (const name of names) if (pickIndexByName.has(name)) checked++;
        }
        const expanded = words.length > 0 ? true : (toggled[g] ?? !autoFold);
        out.push({ kind: "group", g, count: names.length, checked, expanded });
        if (expanded) {
          for (const name of names) {
            out.push({
              kind: "var",
              name,
              label: leafOf(name),
              nested: true,
              pickIdx: swapFor ? -1 : (pickIndexByName.get(name) ?? -1),
              value: last(name),
              unit: lead.units?.[name],
            });
          }
        }
      }
    }
    return { rows: out, matchedCount: matched };
  }, [allNames, words, lead, last, swapFor, pickIndexByName, toggled, autoFold]);

  const totalH = rows.length * ROW_H;
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  const slice = rows.slice(start, end);

  // the plot and the window are in the window's px, the picker stands in the page's: they differ at interface scale
  const k = pageZoom();
  const vw = (typeof window === "undefined" ? 1280 : window.innerWidth) / k;
  const vh = (typeof window === "undefined" ? 800 : window.innerHeight) / k;
  const rightFits = at.right / k + 8 + PICKER_W <= vw - 8;
  const leftFits = at.left / k - 8 - PICKER_W >= 8;
  const left = rightFits
    ? at.right / k + 8
    : leftFits
      ? at.left / k - PICKER_W - 8
      : Math.max(8, Math.min(at.left / k, vw - PICKER_W - 8));
  const H = Math.min(PICKER_MAX_H, vh - 90);
  const top = Math.max(52, Math.min(at.top / k, vh - H - 12));

  const xy = plot.kind === "xy";
  const handleTick = (name: string) => {
    if (swapFor) {
      onChange(putFor(plot, swapFor, name));
      onClose();
      return;
    }
    const idx = pickIndexByName.get(name);
    const target = idx !== undefined ? (plot.picks[idx] ?? name) : name;
    onChange(pick(plot, target));
  };

  return createPortal(
    <div
      className="choose"
      ref={boxRef}
      role="dialog"
      aria-label="Variables of the plot"
      style={{ left, top, width: PICKER_W, maxHeight: H }}
    >
      <div className="choose-head">
        <Segmented<Plot["kind"]>
          label="Plot kind"
          size="sm"
          value={plot.kind}
          onChange={(kind) => onChange(setKind(plot, kind))}
          options={[
            { value: "time", label: "time" },
            { value: "xy", label: "x–y", hint: "Two variables against each other: check x, then y" },
          ]}
        />
        <small>Run {lead.id}</small>
      </div>
      {swapFor && (
        <p className="choose-swap" role="status">
          <span>
            In the place of <b>{swapFor}</b>
          </span>
          <Key size="sm" kind="quiet" onClick={onCancelSwap}>
            Cancel
          </Key>
        </p>
      )}
      <label className="well vars-find">
        <input
          ref={inputRef}
          placeholder={`Filter ${allNames.length} variables`}
          aria-label="Filter variables"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setScrollTop(0);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
        />
      </label>
      <div
        className="vars-list"
        ref={listRef}
        role="group"
        aria-label="Variables"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {matchedCount === 0 ? (
          <p className="vars-none">
            {filter.trim() ? `No variable has "${filter.trim()}" in its name.` : "No variables."}
          </p>
        ) : (
          <div className="choose-virtual" style={{ height: totalH, position: "relative" }}>
            <div style={{ transform: `translateY(${start * ROW_H}px)` }}>
              {slice.map((row) =>
                row.kind === "group" ? (
                  <button
                    key={`g:${row.g}`}
                    type="button"
                    className="vgh"
                    aria-expanded={row.expanded}
                    onClick={() => setToggled((t) => ({ ...t, [row.g]: !row.expanded }))}
                  >
                    <Icon className="caret" name={row.expanded ? "chevron-down" : "chevron-right"} />
                    <span className="vgn">{row.g}</span>
                    {row.checked > 0 && <small>{row.checked}</small>}
                    <small className="vc">{row.count}</small>
                  </button>
                ) : (
                  <label
                    key={row.name}
                    className={`var${row.nested ? " nested" : ""}`}
                    title={row.name}
                    style={
                      !several && !xy && row.pickIdx >= 0
                        ? ({ "--trace": `var(--series-${(row.pickIdx % COLOURS) + 1})` } as CSSProperties)
                        : undefined
                    }
                  >
                    <input type="checkbox" checked={row.pickIdx >= 0} onChange={() => handleTick(row.name)} />
                    <span className="vn">
                      {row.label}
                      {xy && row.pickIdx >= 0 && row.pickIdx < 2 && (
                        <em className="xy">{row.pickIdx === 0 ? "x" : "y"}</em>
                      )}
                    </span>
                    {(row.value !== undefined || row.unit) && (
                      <span className="vv">
                        {row.value !== undefined && Number.isFinite(row.value) ? fmt(row.value) : ""}
                        {row.unit && (
                          <>
                            {row.value !== undefined && Number.isFinite(row.value) ? " " : ""}
                            <small>{row.unit}</small>
                          </>
                        )}
                      </span>
                    )}
                  </label>
                ),
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

type Notice = (text: string, failed?: boolean) => void;

/** A plot for each variable of several runs, one under the other; their time moves together, and an export from the
 *  plot's More, which stands under the last, has them all. */
function Compared({
  plots,
  unit,
  onNotice,
}: {
  plots: FigurePlot[];
  unit: (name: string) => string | undefined;
  onNotice?: Notice;
}) {
  const link = useMemo(() => new PlotLink(), []);
  const figure = useMemo(() => new PlotFigure(), []);
  const others = (also: NonNullable<FigurePlot["also"]>) => also.map((a) => `${a.name} in ${runsOf(a.runs)}`);
  return (
    <div className="fig-plots">
      {plots.map(({ name = "", also = [], results, shown }) => (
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
          <div className="sim-plot">
            <ResultsPlot
              results={results}
              shown={shown}
              link={link}
              partOf={{ of: figure, title: [name, ...others(also)].join(" · ") }}
              onNotice={onNotice}
            />
          </div>
        </section>
      ))}
    </div>
  );
}

export type RunPlotProps = {
  /** The runs plotted (oldest first). */
  runs: Kept[];
  /** All runs of the model, used to infer likely renamed replacements. Defaults to `runs`. */
  allRuns?: Kept[];
  /** What each run is drawn from (`useRunFiles`). */
  files: ReadonlyMap<number, RunFile>;
  /** Which runs are in the figure and their colour slots. Defaults to all of `runs`. */
  figure?: InFigure;
  /** The single plot definition (`kind`, `picks`, `also`, `auto`). */
  plot: Plot;
  /** Called when the user changes `kind`, `picks`, or replacements (`also`). */
  onChange: (next: Plot) => void;
  /** Show which colour is which run (used on Board cards, which have no differences table). */
  legend?: boolean;
  /** Whether runs have at least one data row (false when stopped before the first row). */
  hasRows?: boolean;
  /** Optional key scope so the plot starts afresh when switching models or plot kinds. */
  plotKey?: string;
  /** What an export from the plot did, or why it failed. */
  onNotice?: Notice;
  className?: string;
  /** A small Board card: its names are one line over the plot (the kit's NamesLine), and it has one plot. */
  small?: boolean;
};

/** One plot with its variable chips over it and the variable picker opened beside it (+). */
export function RunPlot({
  runs,
  files,
  allRuns,
  figure,
  plot,
  onChange,
  legend = false,
  hasRows = true,
  plotKey = "",
  onNotice,
  className,
  small = false,
}: RunPlotProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const [picker, setPicker] = useState<{ open: boolean; swapFor: string | null }>({ open: false, swapFor: null });

  const fig = useMemo<InFigure>(
    () =>
      figure ??
      choose(
        { picked: [], places: {} },
        runs.map((r) => r.id),
      ),
    [figure, runs],
  );
  const shownRuns = useMemo(() => runs.filter((r) => fig.picked.includes(r.id)), [runs, fig.picked]);
  const several = shownRuns.length > 1;
  const xy = plot.kind === "xy";
  const newest = shownRuns.at(-1);
  const searchRuns = allRuns ?? runs;

  const made = figurePlots(plot, runs, fig, files, runLabel);
  const empty = !made.length;
  const fewer = empty ? "" : fewerTimes(plot, runs, fig);
  const failed = shownRuns.flatMap((r) => {
    const file = files.get(r.id);
    return file && "why" in file ? [`Run ${r.id}: ${file.why}`] : [];
  });
  const lostList = missing(plot, shownRuns);
  const lostByName = new Map(lostList.map((m) => [m.name, m]));
  const unitDiffs = otherUnits(plot, runs, fig);
  const called = plot.picks.map((n) => (n && newest && nameIn(newest, plot, n)) || n);
  const visiblePicks = xy ? plot.picks.slice(0, 2) : plot.picks;

  const closePicker = (reason?: "outside" | "escape") => {
    setPicker({ open: false, swapFor: null });
    if (reason === "outside") setTimeout(() => addBtnRef.current?.focus(), 0);
    else addBtnRef.current?.focus();
  };

  // close picker if the open run changes out from under a swap
  useEffect(() => {
    if (picker.swapFor && !lostByName.has(picker.swapFor)) setPicker((p) => ({ ...p, swapFor: null }));
  }, [plot, shownRuns.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const lead = useMemo(() => {
    if (picker.swapFor) {
      const m = lostByName.get(picker.swapFor);
      const lackingRun = m && runs.find((r) => r.id === m.runs.at(-1));
      if (lackingRun) return lackingRun;
    }
    return newest;
  }, [picker.swapFor, lostByName, runs, newest]);

  // no variables read yet, or a results file still being opened
  const waiting = !newest?.names || shownRuns.some((r) => r.results && !files.has(r.id));
  const emptyMessage = waiting
    ? null
    : !hasRows
      ? "It stopped before its first row: there is nothing to plot."
      : xy
        ? `Choose two variables: x, then y.${plot.picks[0] ? ` x is ${called[0]}.` : ""}`
        : lostList.length > 0 && visiblePicks.every((n) => lostByName.has(n))
          ? ""
          : "Choose a variable with +.";

  const key = `${plotKey} ${plot.kind}`;

  // A small card has room for one plot: of several runs' plots, one for each variable, it draws the first.
  const only = small && several && !xy ? made[0]?.name : undefined;
  const marks = legend && several && !empty;
  useOverDrawing(
    rootRef,
    lineRef,
    small,
    visiblePicks.some((n) => unitOf(plot, runs, fig, n)),
  );
  // on a small card, where one variable is drawn, the others' names wait at the line's end
  const aside = (n: string) => only !== undefined && n !== only;
  // what stands in the chips row, and on a small card's line
  const chips = (
    <>
      {visiblePicks.map((n, i) => {
        const here = (newest && nameIn(newest, plot, n)) || n;
        const m = lostByName.get(n);
        const lacks = m && runs.find((r) => r.id === m.runs.at(-1));
        const by = lacks ? likely(n, lacks, searchRuns) : undefined;
        const apart = unitDiffs.filter((u) => u.name === n);
        const chipStyle =
          !several && !xy && !m ? ({ "--trace": `var(--series-${(i % COLOURS) + 1})` } as CSSProperties) : undefined;
        return (
          <span
            key={n}
            role="listitem"
            className={`chip pb-name${m ? " gone" : ""}${aside(n) ? " pb-name-aside" : ""}`}
            style={chipStyle}
          >
            {m ? (
              <button
                type="button"
                className="chip-body"
                title={`Choose another variable in place of ${n}`}
                onClick={() => setPicker({ open: true, swapFor: n })}
              >
                <Icon name="warning" />
                <b className="pb-name-text">{here}</b> <small>not in {runsOf(m.runs)}</small>
              </button>
            ) : (
              <>
                {xy ? <em>{i === 0 ? "x" : "y"}</em> : !several && <i />}
                <b className="pb-name-text">{here}</b>
              </>
            )}
            {apart.map((u) => (
              <small key={`${u.called}:${u.unit}`} className="chip-unit">
                {u.unit ? `${u.unit} in ${runsOf(u.runs)}` : `no unit in ${runsOf(u.runs)}`}
              </small>
            ))}
            {by && (
              <button
                type="button"
                className="chip-use"
                title={`Plot ${by} there, in the same plot`}
                onClick={() => onChange(putFor(plot, n, by))}
              >
                use {by}
              </button>
            )}
            <button
              type="button"
              className="chip-x pb-names-key"
              aria-label={`Take ${here} out`}
              title={`Take ${here} out`}
              onClick={() => onChange(pick(plot, n))}
            >
              <Icon name="chrome-close" />
            </button>
          </span>
        );
      })}
      {small &&
        marks &&
        shownRuns.map((r) => (
          <span key={r.id} className="chips-run pb-names-after">
            <svg viewBox="0 0 14 4" aria-hidden="true">
              <path d="M0 2h14" className="run-trace" style={runColour(fig.places[r.id])} />
            </svg>
            Run {r.id}
          </span>
        ))}
      <button
        ref={addBtnRef}
        type="button"
        className={`chip add${small && visiblePicks.length ? " pb-names-key" : ""}`}
        data-add=""
        aria-expanded={picker.open}
        aria-haspopup="dialog"
        aria-label={visiblePicks.length ? "Add variable" : "Variables"}
        title="Variables"
        onClick={() => (picker.open ? closePicker() : setPicker({ open: true, swapFor: null }))}
      >
        <Icon name="add" />
        {!visiblePicks.length && <span>Variables</span>}
      </button>
    </>
  );

  return (
    <div className={`run-plot${className ? ` ${className}` : ""}`} ref={rootRef} data-plot="">
      {small ? (
        // the line lies over the drawing's top, where the drawing is (overDrawing.ts)
        <div className="chips chips-over" ref={lineRef}>
          <NamesLine
            className="chip-line"
            role="list"
            aria-label="Plotted variables"
            names={called.slice(0, visiblePicks.length)}
            look={JSON.stringify([[...lostByName.keys()], unitDiffs, only, marks && shownRuns.map((r) => r.id)])}
          >
            {chips}
          </NamesLine>
        </div>
      ) : (
        <div className="chips" role="list" aria-label="Plotted variables">
          {chips}
        </div>
      )}

      {fewer && <p className="fig-fewer">{fewer}</p>}
      {failed.map((why) => (
        <p key={why} className="fig-fewer" role="status">
          {why}
        </p>
      ))}
      {marks && !small && (
        <p className="fig-legend">
          {shownRuns.map((r) => (
            <span key={r.id}>
              <svg viewBox="0 0 14 4" aria-hidden="true">
                <path d="M0 2h14" className="run-trace" style={runColour(fig.places[r.id])} />
              </svg>
              Run {r.id}
            </span>
          ))}
        </p>
      )}

      {several && !xy && !empty ? (
        <Compared
          key={key}
          plots={small ? made.slice(0, 1) : made}
          unit={(name) => unitOf(plot, runs, fig, name) || undefined}
          onNotice={onNotice}
        />
      ) : (
        <div className="fig-plots">
          <div className="sim-plot">
            {empty ? (
              emptyMessage === null ? (
                <p className="vars-none">
                  <Spinner size={16} />
                </p>
              ) : (
                !failed.length && emptyMessage !== "" && <p className="vars-none pick-first">{emptyMessage}</p>
              )
            ) : (
              <ResultsPlot key={key} results={made[0]!.results} shown={made[0]!.shown} onNotice={onNotice} />
            )}
          </div>
        </div>
      )}

      {picker.open && lead && rootRef.current && (
        <VariablePicker
          anchor={rootRef.current}
          plot={plot}
          lead={lead}
          file={files.get(lead.id)}
          several={several}
          swapFor={picker.swapFor}
          onCancelSwap={() => setPicker({ open: true, swapFor: null })}
          onChange={onChange}
          onClose={closePicker}
        />
      )}
    </div>
  );
}
