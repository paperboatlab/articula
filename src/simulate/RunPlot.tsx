// One plot with its variables as chips over it and the variable picker opened beside it (+).
// Reusable by the figure pane (FigurePanel.tsx) and Board cards: takes `runs`, `plot`, and `onChange`.
import { Icon, Key, Segmented, Spinner } from "@paperboatlab/ui";
import { Plot2D, type PlotAxes, type PlotSeries } from "@paperboatlab/ui/plot";
import { type CSSProperties, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  choose,
  COLOURS,
  type Drawn,
  drawn,
  fewerTimes,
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
  setKind,
  timeOf,
  unitOf,
} from "./plots.ts";
import { fmt } from "./runWords.ts";

const TIME = { text: "time (s)" };
// a variable's name is plain text: the kit reads TeX otherwise, and a_rel gets a small r
const BASE_AXES: PlotAxes = { xlabel: TIME, grid: true, legend: { show: false }, interpreter: "none" };
const ONE_AXES: PlotAxes = { grid: true, legend: { show: false }, interpreter: "none" };
const LAST_AXES: PlotAxes = { ...ONE_AXES, xlabel: TIME };

const PICKER_W = 288;
const PICKER_MAX_H = 470;
const ROW_H = 24;
const OVERSCAN = 6;
const AUTO_FOLD_AT = 200;

const runsOf = (runs: number[]) => runs.map((n) => `Run ${n}`).join(", ");

/** A plot series' colour from the page's --series-N (the kit's palette). */
export const seriesColor = (k: number) =>
  typeof document === "undefined"
    ? undefined
    : getComputedStyle(document.documentElement)
        .getPropertyValue(`--series-${(k % COLOURS) + 1}`)
        .trim() || undefined;

// an x–y curve goes where its points lead (x falls as well as rises): a line layer, not a series on a shared x
const asLine = (
  s: PlotSeries,
): {
  kind: "lines";
  x: number[];
  y: number[];
  label?: string;
  color?: string;
  linewidth: number;
  linestyle: "dashed" | "solid";
} => ({
  kind: "lines",
  x: s.x ?? [],
  y: s.y ?? [],
  label: s.label,
  color: s.color,
  linewidth: s.lineWidth ?? 1.5,
  linestyle: s.lineStyle === "dashed" ? "dashed" : "solid",
});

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

/** The run's variables, beside the plot they go into: stays open while ticking. Virtualised for 10,000+ variables. */
function VariablePicker({
  anchor,
  plot,
  lead,
  several,
  swapFor,
  onCancelSwap,
  onChange,
  onClose,
}: {
  anchor: HTMLElement;
  plot: Plot;
  lead: Kept;
  several: boolean;
  swapFor: string | null;
  onCancelSwap: () => void;
  onChange: (next: Plot) => void;
  onClose: (reason?: "key" | "pointer") => void;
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

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || boxRef.current?.contains(t) || t.closest("[data-add], .chip")) return;
      onClose("pointer");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose("key");
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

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
          const v = lead.series[name];
          out.push({
            kind: "var",
            name,
            label: name,
            nested: false,
            pickIdx: swapFor ? -1 : (pickIndexByName.get(name) ?? -1),
            value: v ? v[v.length - 1] : undefined,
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
            const v = lead.series[name];
            out.push({
              kind: "var",
              name,
              label: leafOf(name),
              nested: true,
              pickIdx: swapFor ? -1 : (pickIndexByName.get(name) ?? -1),
              value: v ? v[v.length - 1] : undefined,
              unit: lead.units?.[name],
            });
          }
        }
      }
    }
    return { rows: out, matchedCount: matched };
  }, [allNames, words, lead, swapFor, pickIndexByName, toggled, autoFold]);

  const totalH = rows.length * ROW_H;
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  const slice = rows.slice(start, end);

  const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
  const vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const rightFits = at.right + 8 + PICKER_W <= vw - 8;
  const leftFits = at.left - 8 - PICKER_W >= 8;
  const left = rightFits
    ? at.right + 8
    : leftFits
      ? at.left - PICKER_W - 8
      : Math.max(8, Math.min(at.left, vw - PICKER_W - 8));
  const H = Math.min(PICKER_MAX_H, vh - 90);
  const top = Math.max(52, Math.min(at.top, vh - H - 12));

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

/** A plot for each variable of several runs, one under the other; their time moves together. */
function Compared({
  plots,
  unit,
  interactive,
  legend,
}: {
  plots: Drawn[];
  unit: (name: string) => string | undefined;
  interactive: boolean;
  legend?: boolean;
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
          <div className="sim-plot">
            {series.length ? (
              <Plot2D
                interactive={interactive}
                series={series}
                axes={{
                  ...(i === plots.length - 1 ? LAST_AXES : ONE_AXES),
                  ...(legend ? { legend: { show: i === 0 } } : {}),
                  xlim,
                }}
                viewLimits={view}
                onViewChange={({ atHome, limits }) => setTime(atHome ? null : [limits[0], limits[1]])}
              />
            ) : null}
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
  /** Which runs are in the figure and their colour slots. Defaults to all of `runs`. */
  figure?: InFigure;
  /** The single plot definition (`kind`, `picks`, `also`, `auto`). */
  plot: Plot;
  /** Called when the user changes `kind`, `picks`, or replacements (`also`). */
  onChange: (next: Plot) => void;
  /** Whether the plot supports interactive pan/zoom tools (default true). */
  interactive?: boolean;
  /** Show the run-colour legend on the first compared plot (used on Board cards, which have no differences table). */
  legend?: boolean;
  /** Whether runs have at least one data row (false when stopped before the first row). */
  hasRows?: boolean;
  /** Optional key scope so Plot2D resets zoom when switching models or plot kinds. */
  plotKey?: string;
  className?: string;
};

/** One plot with its variable chips over it and the variable picker opened beside it (+). */
export function RunPlot({
  runs,
  allRuns,
  figure,
  plot,
  onChange,
  interactive = true,
  legend = false,
  hasRows = true,
  plotKey = "",
  className,
}: RunPlotProps) {
  const rootRef = useRef<HTMLDivElement>(null);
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

  const made = drawn(plot, runs, fig, seriesColor);
  const empty = made.every((d) => !d.series.length);
  const fewer = empty ? "" : fewerTimes(plot, runs, fig);
  const lostList = missing(plot, shownRuns);
  const lostByName = new Map(lostList.map((m) => [m.name, m]));
  const unitDiffs = otherUnits(plot, runs, fig);
  const called = plot.picks.map((n) => (n && newest && nameIn(newest, plot, n)) || n);
  const visiblePicks = xy ? plot.picks.slice(0, 2) : plot.picks;

  const closePicker = (reason?: "key" | "pointer") => {
    setPicker({ open: false, swapFor: null });
    if (reason === "pointer") setTimeout(() => addBtnRef.current?.focus(), 0);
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

  const axes: PlotAxes = xy
    ? {
        ...BASE_AXES,
        xlabel: { text: called[0] ?? "x" },
        ylabel: { text: called[1] ?? "y" },
      }
    : BASE_AXES;

  const emptyMessage = !newest?.names
    ? null
    : !hasRows
      ? "It stopped before its first row: there is nothing to plot."
      : xy
        ? `Choose two variables: x, then y.${plot.picks[0] ? ` x is ${called[0]}.` : ""}`
        : lostList.length > 0 && visiblePicks.every((n) => lostByName.has(n))
          ? ""
          : "Choose a variable with +.";

  const key = `${plotKey} ${plot.kind}`;

  return (
    <div className={`run-plot${className ? ` ${className}` : ""}`} ref={rootRef} data-plot="">
      <div className="chips" role="list" aria-label="Plotted variables">
        {visiblePicks.map((n, i) => {
          const here = (newest && nameIn(newest, plot, n)) || n;
          const m = lostByName.get(n);
          const lacks = m && runs.find((r) => r.id === m.runs.at(-1));
          const by = lacks ? likely(n, lacks, searchRuns) : undefined;
          const apart = unitDiffs.filter((u) => u.name === n);
          const chipStyle =
            !several && !xy && !m ? ({ "--trace": `var(--series-${(i % COLOURS) + 1})` } as CSSProperties) : undefined;
          return (
            <span key={n} role="listitem" className={`chip${m ? " gone" : ""}`} style={chipStyle}>
              {m ? (
                <button
                  type="button"
                  className="chip-body"
                  title={`Choose another variable in place of ${n}`}
                  onClick={() => setPicker({ open: true, swapFor: n })}
                >
                  <Icon name="warning" />
                  <b>{here}</b> <small>not in {runsOf(m.runs)}</small>
                </button>
              ) : (
                <>
                  {xy ? <em>{i === 0 ? "x" : "y"}</em> : !several && <i />}
                  <b>{here}</b>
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
                className="chip-x"
                aria-label={`Take ${here} out`}
                title={`Take ${here} out`}
                onClick={() => onChange(pick(plot, n))}
              >
                <Icon name="chrome-close" />
              </button>
            </span>
          );
        })}
        <button
          ref={addBtnRef}
          type="button"
          className="chip add"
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
      </div>

      {fewer && <p className="fig-fewer">{fewer}</p>}

      {several && !xy && made.some((d) => d.series.length > 0) ? (
        <Compared
          key={key}
          plots={made.filter((d) => d.series.length > 0)}
          unit={(name) => unitOf(plot, runs, fig, name) || undefined}
          interactive={interactive}
          legend={legend}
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
                emptyMessage !== "" && <p className="vars-none pick-first">{emptyMessage}</p>
              )
            ) : (
              <Plot2D
                key={key}
                interactive={interactive}
                series={xy ? [] : made[0]!.series}
                layers={xy ? made[0]!.series.map(asLine) : []}
                axes={axes}
              />
            )}
          </div>
        </div>
      )}

      {picker.open && lead && rootRef.current && (
        <VariablePicker
          anchor={rootRef.current}
          plot={plot}
          lead={lead}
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
