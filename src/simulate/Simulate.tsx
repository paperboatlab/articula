// Simulate: a run with omc in the workspace's session (Ctrl R, or Simulate in the run notch), a plot of the variables
// checked, and the variables browser (OMEdit's, with a filter, grouped by component, each with its final value). Its
// setup (Simulate or Stop, which open model, the stop time, the solver) sits in the run notch (articula#100): `slot`.
// After a run the model's parameters head the list (articula#109): one changed there overrides the next run only, and
// Re-simulate (in the notch) runs the built model again with it (-override), no rebuild; the run before stays, dashed.
// The runs are the server's (server/src/kept.hpp), the same in every window and for everybody in a shared hub: this reads
// the newest whole, and of the others the curves it plots.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AskDialog,
  describe,
  formatNumber,
  Icon,
  Key,
  MessageCard,
  minus,
  NotchChip,
  NumberField,
  PersonDisc,
  Segmented,
  Select,
  SettingRow,
  SettingsSection,
  Spinner,
  Switch,
  Tabs,
  VariableGroup,
  VariableRow,
  readStored,
  useTicker,
  writeStored,
  dialogOpen,
  type Toast,
  type Message,
  type Ask,
  type NotchOwner,
} from "@paperboatlab/ui";
import { Plot2D, type Plot2DLayer, type PlotAxes } from "@paperboatlab/ui/plot";
import {
  isPlots,
  lacking,
  only,
  pick,
  setAxis,
  setKind,
  plotCsv,
  plotSeries,
  runLabel,
  shownAfter,
  type Curves,
  type Kept,
  type Plot,
} from "./plots.ts";
import { SolverSettings } from "./SolverSettings.tsx";
import {
  DEFAULTS,
  fromAnnotations,
  loadSolver,
  LOGS,
  OPTIONS,
  overridesOf,
  refusedFlag,
  saveSolver,
  setupAnnotations,
  SOLVERS,
  summary,
  type SolverChoice,
} from "./solver.ts";
import { MOVED, type Moved, takeOver } from "./kept.ts";
import type { Param, StudioModel } from "../model/types.ts";
import type { Actions, RunFailure, Stimulus } from "../store/index.tsx";
import { explainOmcError } from "../notch/notch.ts";
import { type KeptRun, type Of, runEnded, type SharedRun } from "../omc/omc.ts";
import { HELP, toast } from "../shell/docs.ts";

// a variable's name is plain text: the kit reads TeX otherwise, and a_rel gets a small r
const PLOT_AXES: PlotAxes = {
  xlabel: { text: "time (s)" },
  grid: true,
  legend: { show: true },
  interpreter: "none",
};
/** How many of a run's messages are kept: the oldest goes. As many as the server keeps (simulate.cpp). */
const SAID = 200;
const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

type Run = Awaited<ReturnType<Actions["simulate"]>>;

/** How far a run is: "1.2 of 2 s". */
export const howFar = (time: number, stop: number) => `${fmt(time)} of ${fmt(stop)} s`;

/** A run that stopped, in words (articula#124): its card's head, and the notch's key. */
export function stopWords(f: RunFailure): { head: string; key: string } {
  const at = f.time !== undefined ? String(+f.time.toPrecision(6)) : "";
  if (f.kind === "assert" && at) return { head: `Simulation stopped at t = ${at} s`, key: `Stopped at ${at} s` };
  if (f.kind === "init") return { head: "Initialization failed", key: "Init failed" };
  return { head: "The simulation stopped", key: "Stopped" };
}

/** Where a stopped run's line is, for its card: the file's name, or a library's file from the library ("Modelica 4.1.0/Blocks/Nonlinear.mo"). */
export const stopWhere = (f: RunFailure) =>
  f.readonly ? f.file?.split("/libraries/").pop() : f.file?.split("/").pop();

/** A stopped run's card in the Messages list: its head and its words, at its line. */
export const stopCard = (f: RunFailure): Message => ({
  level: "error",
  text: `${stopWords(f).head}: ${f.text}`,
  ...(f.file ? { file: stopWhere(f), line: f.line, column: f.column } : {}),
});

/** The variables of an assert's condition that the run has: "h < hmax" plots h. */
export const conditionVars = (f: RunFailure, names: string[]) =>
  [...new Set((f.condition ?? "").match(/[A-Za-z_][\w.]*(\[\d+\])?/g) ?? [])].filter((n) => names.includes(n));

/** A stopped run's card (the kit's MessageCard): when and why, the line as a link; under it, plot to the stop, open the
 *  line, and omc's log folded. */
function StopCard({
  failure,
  names,
  onPlot,
  onOpen,
}: {
  failure: RunFailure;
  names: string[];
  onPlot: (vars: string[]) => void;
  onOpen?: () => void;
}) {
  const [log, setLog] = useState(false);
  const words = stopWords(failure),
    vars = conditionVars(failure, names);
  const where = failure.file ? { file: stopWhere(failure), line: failure.line, column: failure.column } : {};
  return (
    <div className="stop-card" role="alert">
      <MessageCard
        message={{ level: "error", text: `${words.head}: ${failure.text}`, ...where }}
        onOpen={onOpen && (() => onOpen())}
      />
      <div className="stop-keys">
        {vars.length > 0 && (
          <Key size="sm" onClick={() => onPlot(vars)}>
            Plot {vars.join(", ")}
            {failure.time !== undefined ? ` to ${+failure.time.toPrecision(6)} s` : ""}
          </Key>
        )}
        {failure.line !== undefined && onOpen && (
          <Key size="sm" title={failure.readonly ? "A library's file: read-only" : undefined} onClick={onOpen}>
            Open line {failure.line}
          </Key>
        )}
        <Key size="sm" kind="quiet" aria-expanded={log} onClick={() => setLog(!log)}>
          {log ? "Hide" : "Show"} the log ({failure.log.split("\n").length} lines)
        </Key>
      </div>
      {log && <pre className="stop-log">{failure.log}</pre>}
    </div>
  );
}
type Overrides = Record<string, number>;

/** The parameters a run can override: the model's numeric top-level ones. */
export const overridable = (model: StudioModel) =>
  model.params.filter((p): p is Extract<Param, { type: "number" }> => p.type === "number");

/** The overrides that differ from those the shown run had: what Re-simulate would change. */
export function changedOf(now: Overrides, ran: Overrides): string[] {
  return [...new Set([...Object.keys(now), ...Object.keys(ran)])].filter((k) => now[k] !== ran[k]).sort();
}

/** A plot series' colour from the page's --series-N (the kit's palette), so a run and the one before match. */
const seriesColor = (k: number) =>
  typeof document === "undefined"
    ? undefined
    : getComputedStyle(document.documentElement)
        .getPropertyValue(`--series-${(k % 6) + 1}`)
        .trim() || undefined;

/** The variables worth plotting first: not derivatives, fewest dots, a few of them. */
export function defaultPicks(names: string[], limit = 3): string[] {
  return [...names]
    .filter((n) => n !== "time" && !n.startsWith("der("))
    .sort((a, b) => a.split(".").length - b.split(".").length || a.localeCompare(b))
    .slice(0, limit);
}

/** Why the model won't balance, in words: a top-level output wired to nothing may have no equation. None unless a
 *  check found it unbalanced: an output set by an equation of the model's own (`y = h`) has no wire (QA 0.3.1, 6.x). */
export function outputWarnings(model: StudioModel, unbalanced?: boolean): string[] {
  if (!unbalanced) return [];
  return model.entries
    .filter((e) => e.kind === "output" && !e.target)
    .map(
      (e) =>
        `${e.name} isn't wired to anything: an output needs an equation, so the model is unbalanced. Wire it to a port or remove it.`,
    );
}

const KINDS: Stimulus["kind"][] = ["constant", "step", "ramp", "sine"];
const K_LABEL: Record<Stimulus["kind"], string> = { constant: "value", step: "height", ramp: "slope", sine: "amp" };

/** How long the model stays as it is before the inputs' values are asked for again. */
const EDITS_PAUSE = 800;

/** One row per top-level input: what drives it in this local run (nothing is exported). `held`: what the run holds one
 *  at that has no stimulus yet. */
function Stimuli({
  inputs,
  held,
  value,
  onChange,
}: {
  inputs: string[];
  held: Record<string, number[]>;
  value: Record<string, Stimulus>;
  onChange: (v: Record<string, Stimulus>) => void;
}) {
  if (!inputs.length) return null;
  return (
    <div className="stimuli" role="group" aria-label="Input stimuli">
      {inputs.map((name) => {
        const [first = 0, ...rest] = held[name] ?? [];
        const alike = rest.every((v) => v === first);
        const s = value[name] ?? { kind: "constant", k: alike ? first : 0 };
        // an array whose elements start at values of their own shows them all, until one number is typed for it
        const shown = value[name] || alike ? s.k : ([first, ...rest].join(", ") as unknown as number);
        const set = (patch: Partial<Stimulus>) => onChange({ ...value, [name]: { ...s, ...patch } });
        return (
          <div key={name} className="stimulus">
            <span className="lbl mono">{name}</span>
            <Select
              label={`Stimulus for ${name}`}
              size="sm"
              value={s.kind}
              options={KINDS.map((k) => ({ value: k, label: k }))}
              onChange={(kind) => set({ kind, ...(s.k === 0 && kind !== "constant" ? { k: 1 } : {}) })}
            />
            <span className="lbl">{K_LABEL[s.kind]}</span>
            <NumberField
              className="well"
              aria-label={`${name} ${K_LABEL[s.kind]}`}
              value={shown}
              onChange={(k) => set({ k })}
            />
            {(s.kind === "step" || s.kind === "ramp") && (
              <>
                <span className="lbl">at t</span>
                <NumberField
                  className="well"
                  aria-label={`${name} start time`}
                  value={s.t0 ?? 0}
                  onChange={(t0) => set({ t0 })}
                />
              </>
            )}
            {s.kind === "sine" && (
              <>
                <span className="lbl">Hz</span>
                <NumberField
                  className="well"
                  aria-label={`${name} frequency`}
                  value={s.f ?? 1}
                  onChange={(f) => set({ f })}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Where a variable lives: its first path segment groups it ("R1.v" under R1; "time" alone). */
const innerOf = (n: string) => (n.startsWith("der(") && n.endsWith(")") ? n.slice(4, -1) : n);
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
/** A value as the setup and the results read it, with the kit's true minus: far ones in exponent form, "–" for none. */
const fmt = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "–"
    : Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3)
      ? minus(v.toExponential(3))
      : formatNumber(v, 5);

/** Simulation setup ▸ Output (articula#111): the result's format and filter, and what it keeps. */
function OutputPane({ v, set }: { v: SolverChoice; set: (p: Partial<SolverChoice>) => void }) {
  return (
    <SettingsSection title="Result file">
      <SettingRow label="Format" hint="mat keeps the parameters (the variables list needs them); csv doesn't">
        <Select
          label="Format"
          value={v.format ?? "mat"}
          options={[
            { value: "mat", label: "mat" },
            { value: "csv", label: "csv" },
          ]}
          onChange={(format) => set({ format })}
        />
      </SettingRow>
      <SettingRow label="Variable filter" hint="A regular expression of the variables kept; empty: all">
        <label className="well">
          <input
            aria-label="Variable filter"
            spellCheck={false}
            value={v.filter ?? ""}
            placeholder=".*"
            onChange={(e) => set({ filter: e.target.value || undefined })}
          />
        </label>
      </SettingRow>
      <SettingRow label="Protected variables" hint="Keep them too (-emit_protected)">
        <Switch
          label="Protected variables"
          checked={!!v.protected}
          onChange={(on) => set({ protected: on || undefined })}
        />
      </SettingRow>
      <SettingRow label="Equidistant grid" hint="Only the output intervals; off, the solver's own steps instead">
        <Switch
          label="Equidistant grid"
          checked={v.equidistant !== false}
          onChange={(on) => set({ equidistant: on ? undefined : false })}
        />
      </SettingRow>
      <SettingRow label="Values at events" hint="A point before and after each event">
        <Switch
          label="Values at events"
          checked={v.events !== false}
          onChange={(on) => set({ events: on ? undefined : false })}
        />
      </SettingRow>
    </SettingsSection>
  );
}

/** Simulation setup ▸ Simulation flags (articula#111): the initialization, the log, overrides, any other flag. */
function FlagsPane({ v, set }: { v: SolverChoice; set: (p: Partial<SolverChoice>) => void }) {
  const lv = v.lv ?? [];
  const badOverride =
    !!v.override?.trim() && v.override.split(",").some((part) => part.trim() && !Object.keys(overridesOf(part)).length);
  const refused = refusedFlag(v);
  return (
    <>
      <SettingsSection title="Runtime flags">
        <SettingRow label="Initialization" hint="-iim">
          <Select
            label="Initialization"
            value={v.iim ?? "symbolic"}
            options={[
              { value: "symbolic", label: "symbolic" },
              { value: "none", label: "none" },
            ]}
            onChange={(iim) => set({ iim: iim === "symbolic" ? undefined : iim })}
          />
        </SettingRow>
        <SettingRow
          label="Override"
          hint={
            badOverride
              ? "name = number, comma-separated: a part isn't"
              : "-override, for every run of this setup: alpha0=0.1, k=2"
          }
        >
          <label className={`well${badOverride ? " error" : ""}`}>
            <input
              aria-label="Override"
              spellCheck={false}
              value={v.override ?? ""}
              placeholder="alpha0=0.1"
              onChange={(e) => set({ override: e.target.value || undefined })}
            />
          </label>
        </SettingRow>
        <SettingRow label="More flags" hint={refused ?? "-name or -name=value, space-separated"}>
          <label className={`well${refused ? " error" : ""}`}>
            <input
              aria-label="More flags"
              spellCheck={false}
              value={v.flags ?? ""}
              placeholder="-noRestart"
              onChange={(e) => set({ flags: e.target.value || undefined })}
            />
          </label>
        </SettingRow>
      </SettingsSection>
      <SettingsSection title="Log (-lv)">
        {LOGS.map(([id, label]) => (
          <SettingRow key={id} label={label} hint={id}>
            <Switch
              label={label}
              checked={lv.includes(id)}
              onChange={(on) => {
                const next = on ? [...lv, id] : lv.filter((x) => x !== id);
                set({ lv: next.length ? next : undefined });
              }}
            />
          </SettingRow>
        ))}
      </SettingsSection>
    </>
  );
}

/** The model's parameters after a run (articula#109), each a row that opens to a number: a change overrides the next run
 *  only (its old value struck through); Keep in model writes it (setElementModifierValue). */
function Parameters({
  params,
  now,
  ran,
  onChange,
  onKeep,
}: {
  params: ReturnType<typeof overridable>;
  /** The overrides as set now. */
  now: Overrides;
  /** The overrides the shown run had. */
  ran: Overrides;
  onChange: (name: string, value: number | undefined) => void;
  onKeep?: (name: string, value: number) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!params.length) return null;
  const changed = changedOf(now, ran);
  return (
    <VariableGroup title="Parameters" detail={changed.length ? `${changed.length} changed` : params.length}>
      {params.map((p) => {
        const value = now[p.id] ?? p.default,
          was = ran[p.id] ?? p.default,
          diff = value !== was;
        return (
          <VariableRow
            key={p.id}
            name={p.id}
            type={["number", p.unit, now[p.id] !== undefined && "this run only"].filter(Boolean).join(" · ")}
            value={
              <>
                {diff && <s className="was">{fmt(was)}</s>}
                {fmt(value)}
              </>
            }
            live={diff}
            open={open === p.id}
            onOpen={() => setOpen((o) => (o === p.id ? null : p.id))}
            onDismiss={() => setOpen(null)}
          >
            <label className="well sm">
              <NumberField
                aria-label={p.id}
                value={value}
                autoFocus
                onChange={(v) => onChange(p.id, v === p.default ? undefined : v)}
                onKeyDown={(e) => e.key === "Enter" && setOpen(null)}
              />
              {p.unit && <em>{p.unit}</em>}
            </label>
            {now[p.id] !== undefined && (
              <div className="param-keys">
                <span>
                  -override {p.id}={now[p.id]}
                </span>
                {onKeep && (
                  <Key
                    size="sm"
                    title={`setElementModifierValue: ${p.id} = ${now[p.id]} in the model`}
                    onClick={() => onKeep(p.id, now[p.id])}
                  >
                    Keep in model
                  </Key>
                )}
                <Key size="sm" kind="quiet" onClick={() => onChange(p.id, undefined)}>
                  The model's {fmt(p.default)}
                </Key>
              </div>
            )}
          </VariableRow>
        );
      })}
    </VariableGroup>
  );
}

/** The variables browser (OMEdit's, with a filter): every result variable grouped by its component,
 *  a check plots it, its final value at the end. */
function Variables({
  run,
  picks,
  onPick,
  children,
}: {
  run: Run | null;
  picks: string[];
  onPick: (name: string) => void;
  children?: ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!run) return <p className="vars-none">Simulate ({describe("Ctrl R")}) to see the variables.</p>;
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = run.names.filter((n) => n !== "time" && words.every((w) => n.toLowerCase().includes(w)));
  const groups = new Map<string, string[]>();
  for (const n of shown) groups.set(groupOf(n), [...(groups.get(groupOf(n)) ?? []), n]);
  const last = (n: string) => {
    const v = run.series[n];
    return v?.[v.length - 1];
  };
  const row = (n: string, nested: boolean) => {
    const i = picks.indexOf(n);
    return (
      <label
        key={n}
        className={`var${nested ? " nested" : ""}`}
        title={n}
        style={i >= 0 ? ({ "--trace": `var(--series-${(i % 6) + 1})` } as CSSProperties) : undefined}
      >
        <input type="checkbox" checked={i >= 0} onChange={() => onPick(n)} />
        <span className="vn">{nested ? leafOf(n) : n}</span>
        <span className="vv">{fmt(last(n))}</span>
      </label>
    );
  };
  return (
    <div className="vars">
      <label className="well vars-find">
        <input
          placeholder={`Filter ${run.names.length - 1} variables`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter variables"
        />
      </label>
      <div className="vars-list" role="group" aria-label="Variables">
        {children}
        {[...groups].map(([g, names]) =>
          !g || (names.length === 1 && names[0] === g) ? (
            names.map((n) => row(n, false))
          ) : (
            <div key={g} className="vgroup">
              <button
                type="button"
                className="vgh"
                aria-expanded={words.length > 0 || open.has(g)}
                onClick={() =>
                  setOpen((o) => {
                    const x = new Set(o);
                    x.has(g) ? x.delete(g) : x.add(g);
                    return x;
                  })
                }
              >
                <Icon className="caret" name={words.length > 0 || open.has(g) ? "chevron-down" : "chevron-right"} />
                {g}
                <small>{names.filter((n) => picks.includes(n)).length || ""}</small>
                <small className="vc">{names.length}</small>
              </button>
              {(words.length > 0 || open.has(g)) && names.map((n) => row(n, true))}
            </div>
          ),
        )}
        {!shown.length && <p className="vars-none">No variable matches.</p>}
      </div>
    </div>
  );
}

type Phase =
  | { state: "idle" }
  | { state: "running"; since: number; stage: string; stop: number; time?: number }
  | { state: "done"; ms: number }
  | { state: "stopped"; failure: RunFailure }
  | { state: "failed" }
  /** By a person; `at`: the time it had reached. */
  | { state: "cancelled"; at?: number };
/** A run, with what omc said as it built the model (articula#153): a Re-simulate builds nothing, so it keeps the build's. */
export function withBuildSaid(last: Run | null | undefined, run: Run): Run {
  return run.rebuilt === false && !run.messages && last?.messages ? { ...run, messages: last.messages } : run;
}
/** The overrides a run took: without those OpenModelica left out (articula#633), which it is never named after. */
export const tookOf = (over: Overrides, unused: Run["unused"] = []): Overrides =>
  Object.fromEntries(Object.entries(over).filter(([k]) => !unused.some((u) => u.name === k)));
/** The runs a plot can draw: those with a row, each with its curves read so far. */
const plottable = ({ run, list, read }: Pick<Session, "run" | "list" | "read">): Kept[] =>
  list
    .filter((r) => r.rows > 0)
    .map((r) => ({
      id: r.run,
      over: r.over,
      ...(r.mine === false ? { by: r.who?.name } : {}),
      ...(run?.kept?.run === r.run ? { t: run.t, series: run.series } : (read[r.run] ?? { t: [], series: {} })),
    }));
const unusedValues = (unused: NonNullable<Run["unused"]>) => unused.map((u) => `${u.name} = ${u.value}`).join(", ");
/** What a run says in the Messages list: the values it went without, then what omc said as it built the model. */
export const runSaid = (run: Run | null): Message[] => [
  ...(run?.unused ?? []).map((u) => ({
    level: "warning" as const,
    text: `${unusedValues([u])} was not used: ${u.why}`,
  })),
  ...(run?.messages ?? []),
];
/** One model's runs (articula#146): what its pane shows, kept while another model's tab is up. `over`: the overrides
 *  as set now; `ran`: those the shown run had; `built`: the model's shape when it was last built. */
type Session = {
  run: Run | null;
  over: Overrides;
  /** The overrides the shown run took; none for one this window didn't ask for. */
  ran: Overrides;
  /** Its runs, as the server keeps them, and what was read of the curves of those but `run`. */
  list: KeptRun[];
  read: Record<number, Curves>;
  shown: Set<number>;
  built: string;
  phase: Phase;
  error: string;
  /** What the last run's program said, the newest of it: as it goes, and after it ends or is stopped. */
  said: Message[];
  /** The stop time typed for it, over the one its experiment(StopTime) had then: it counts until that changes. */
  stop?: { typed: string; over: number };
};
const NO_SESSION: Session = {
  run: null,
  over: {},
  ran: {},
  list: [],
  read: {},
  shown: new Set(),
  built: "",
  phase: { state: "idle" },
  error: "",
  said: [],
};

const NO_SIGNALS: Record<string, Stimulus> = {};

/** An open model: its file, where it has one, and its name. */
type Open = { file?: string; name: string };
/** What a model's session goes by: two files may each have a model of one name. */
const idOf = (m: Open) => m.file ?? m.name;
/** A model's name for the notch's list, with as much of its folder as tells it from another open one of that name. */
export const labelOf = (m: Open, all: Open[]) => {
  const folders = (o: Open, n: number) =>
    (o.file ?? "")
      .split(/[\\/]/)
      .slice(-1 - n, -1)
      .join("/");
  const twins = all.filter((o) => o.name === m.name && o.file !== m.file);
  let n = 1;
  while (twins.some((o) => folders(o, n) === folders(m, n)) && folders(m, n) !== folders(m, n + 1)) n++;
  return twins.length && m.file ? `${m.name} (${folders(m, n)})` : m.name;
};

export function Simulate({
  actions,
  model,
  models = [],
  keyOf = idOf,
  onRunningChange,
  onWatch,
  onRun,
  onSaid,
  onToast,
  onChanged,
  onKeep,
  readOnly,
  onStop,
  onOpenLine,
  slot,
  waits,
  unbalanced,
  inView = true,
}: {
  /** Whether the pane can be seen: false in a folded panel, behind the icon tools and with the focus on Source. */
  inView?: boolean;
  /** The notch's check found that the model isn't balanced: an output wired to nothing may be why. */
  unbalanced?: boolean;
  /** Why Simulate waits (the Text view's text doesn't parse, gap 09): its key greys and says so. */
  waits?: string;
  /** An example opened in place: the words why its setup isn't kept in it. */
  readOnly?: string;
  /** A run stopped (articula#124), or null when the next one starts: for the Messages list and the notch's key. */
  onStop?: (failure: RunFailure | null) => void;
  /** Its card's line: the Text view at it. */
  onOpenLine?: (failure: RunFailure) => void;
  /** How many overrides Re-simulate would change, for the notch's key (articula#109); 0 when none or no run yet. */
  onChanged?: (n: number) => void;
  /** Keep in model: write a parameter's override as its value (setElementModifierValue). */
  onKeep?: (name: string, value: number) => Promise<void>;
  /** The run notch's place for Simulate or Stop, the model, the stop time and the solver (articula#100); null: not
   *  there yet; none given: in a row of its own. */
  slot?: HTMLElement | null;
  actions: Actions;
  model: StudioModel;
  /** The open tabs' models (#73): more than one, and a Select picks which runs. Only open
   *  ones, as omc has a class only once its file is opened. */
  models?: Open[];
  /** What the browser keeps a model's plots, solver and signals under (kept.ts): its file, else its name. */
  keyOf?: (model: Open) => string;
  /** A run is background work: it toasts its start and its end (the kit's useToasts().show). */
  onToast?: (t: Omit<Toast, "id"> & { id?: number }) => number;
  onRunningChange?: (running: boolean) => void;
  /** Whose run of a shared hub this window watches, while it does: the notch shows their disc. */
  onWatch?: (owner: NotchOwner | null) => void;
  /** The shown model's last run, or null for none: as a run ends, and again on a tab switch (articula#146). */
  onRun?: (run: Run | null) => void;
  /** What the shown model's last run says, for the Messages list: as it says it, and again on a tab switch. */
  onSaid?: (messages: Message[]) => void;
}) {
  // which model runs: the current tab's, until another is picked; again when the tabs change
  const [asked, setTarget] = useState(idOf(model));
  useEffect(() => setTarget(idOf(model)), [idOf(model), models.map(idOf).join("\n")]);
  const picked: Open = [model, ...models].find((m) => idOf(m) === asked) ?? model;
  const { name } = picked;
  const target = idOf(picked);
  const own = target === idOf(model);
  const of: Of = { model: name, ...(picked.file ? { from: picked.file } : {}) };
  const kept = keyOf(picked);
  takeOver(name, kept);
  // each model's runs, overrides and last failure (articula#146): a run's reply lands in the model it ran, and a tab
  // shows its own; the runs kept for the plots (articula#119) are each a chip that shows or hides it
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const patch = (m: string, p: Partial<Session> | ((s: Session) => Partial<Session>)) =>
    setSessions((all) => {
      const s = all[m] ?? NO_SESSION;
      return { ...all, [m]: { ...s, ...(typeof p === "function" ? p(s) : p) } };
    });
  const session = sessions[target] ?? NO_SESSION;
  const { run, over, ran, list, read, shown, built: builtShape, phase, error, said } = session;
  const runs = useMemo(() => plottable({ run, list, read }), [run, list, read]);
  // its experiment(StopTime), another tab's as its setup says it, until the field is edited; again when that changes
  const [others, setOthers] = useState<Record<string, number | undefined>>({});
  const stopTime = (own ? model.stopTime : others[target]) ?? 1;
  const stop = session.stop?.over === stopTime ? session.stop.typed : String(stopTime);
  const setStop = (typed: string) => patch(target, { stop: { typed, over: stopTime } });
  const [signals, setSignals] = useState<Record<string, Record<string, Stimulus>>>({});
  const stimuli = signals[kept] ?? NO_SIGNALS;
  const setStimuli = (v: Record<string, Stimulus>) => setSignals((all) => ({ ...all, [kept]: v }));
  // the runs on their way, each with the model it lands in
  const going = useRef(new Set<Open>());
  const onItsWay = ({ file, name }: Open): Open => {
    const at = { file, name };
    going.current.add(at);
    return at;
  };
  // the last run of each model that this window has read or is reading, and the lists as the server last said them
  const known = useRef<Record<string, number>>({});
  const lists = useRef<Record<string, KeptRun[]>>({});
  // a file renamed or moved in Files keeps its signals and its runs, those on their way too
  useEffect(() => {
    const rekeyed = <T,>(all: Record<string, T>, [from, to]: [string, string]): Record<string, T> => {
      const { [from]: was, [to]: _, ...rest } = all;
      return was ? { ...rest, [to]: was } : rest;
    };
    const follow = (e: Event) => {
      const { files, keys } = (e as CustomEvent<Moved>).detail;
      setSignals((all) => rekeyed(all, keys));
      setSessions((all) => rekeyed(all, files));
      known.current = rekeyed(known.current, files);
      lists.current = rekeyed(lists.current, files);
      for (const one of going.current) if (one.file === files[0]) one.file = files[1];
    };
    window.addEventListener(MOVED, follow);
    return () => window.removeEventListener(MOVED, follow);
  }, []);
  const [solver, setSolverState] = useState<SolverChoice>(() => loadSolver(kept));
  // kept in the model (articula#111): its experiment(…) and simulation flags, read back when it opens; on unless the
  // model is an example's (else this browser's)
  const [keep, setKeep] = useState(!readOnly);
  const acts = useRef(actions);
  acts.current = actions;
  useEffect(() => {
    let live = true;
    const saved = loadSolver(kept);
    setSolverState(saved), setKeep(!readOnly && !saved.browser);
    void acts.current.readSetup?.(of).then(
      (read) => {
        if (!live) return;
        const got = fromAnnotations(saved, read);
        if (got) setSolverState(got.solver);
        setOthers((all) => ({ ...all, [target]: got?.stop }));
      },
      () => undefined,
    );
    return () => void (live = false);
  }, [kept]); // eslint-disable-line react-hooks/exhaustive-deps
  const setSolver = (v: SolverChoice, inModel = keep && own && !readOnly) => {
    const next = { ...v, browser: inModel ? undefined : true };
    setSolverState(next), saveSolver(kept, next);
  };
  const [solverOpen, setSolverOpen] = useState(false);
  // what the model had when the setup opened: Done writes it back only when it changed
  const opened = useRef("");
  useEffect(() => {
    if (solverOpen) opened.current = keep ? JSON.stringify(setupAnnotations(solver, Number(stop))) : "";
  }, [solverOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeSetup = () => {
    setSolverOpen(false);
    // one that the next run refuses stays in this browser: the model isn't given what it can't run with
    if (!keep || !own || readOnly || refusedFlag(solver)) return;
    const now = setupAnnotations(solver, Number(stop));
    if (JSON.stringify(now) !== opened.current)
      void actions.keepSetup(now).catch((e: Error) => patch(target, { error: e.message }));
  };
  // Model ▸ Simulation setup… opens it from the menu bar
  useEffect(() => {
    const open = () => setSolverOpen(true);
    window.addEventListener("articula:solver", open);
    return () => window.removeEventListener("articula:solver", open);
  }, []);
  // stimuli and warnings read the current model; another one runs with its inputs as they start. An input that is
  // switched off (`if useV`) has no row, and what was set for it waits until it is on again (articula#568).
  const off = new Set(model.components.filter((c) => c.condition?.on === false).map((c) => c.name));
  const inputs = own ? model.entries.filter((e) => e.kind === "input" && !off.has(e.name)).map((e) => e.name) : [];
  const [held, setHeld] = useState<Record<string, number[]>>({});
  const warnings = own ? outputWarnings(model, unbalanced) : [];
  const setOver = (f: (o: Overrides) => Overrides) => patch(target, (s) => ({ over: f(s.over) }));
  // omc runs one model at a time: Stop shows on every tab while one runs
  const ownRunning = Object.values(sessions).some((s) => s.phase.state === "running");
  // a shared hub's run this window didn't ask for (another person's, or one's own from another window), watched while
  // its model is open here; this window's own is go()'s
  const [heard, setHeard] = useState<(SharedRun & { since: number }) | null>(null);
  const last = useRef<{ n: number; since: number; at: Open }>({ n: 0, since: 0, at: { name: "" } });
  /** The model that a shared run is of. */
  const modelOf = (r: SharedRun): Open => (last.current.n === r.n ? last.current.at : { file: r.file, name: r.model });
  const isOpen = (at: Open) => [model, ...models].some((m) => idOf(m) === idOf(at));
  const watched = !ownRunning && heard && isOpen(modelOf(heard)) ? heard : null;
  const owner: NotchOwner | null = watched && {
    name: watched.who.name,
    color: watched.who.color,
    label: watched.mine ? "Your run" : `${watched.who.name}'s run`,
  };
  const running = ownRunning || !!watched;
  const now = useTicker(running);
  // the models this window's runs on their way are of, and who else stopped one
  const asking = useRef<Open[]>([]);
  const stoppedBy = useRef("");
  // the Messages list, the notch, the 3D view and Export have the shown model's run; one that ends under another tab keeps to its own
  const shownModel = useRef(target);
  shownModel.current = target;
  useEffect(() => void (onStop?.(phase.state === "stopped" ? phase.failure : null), onRun?.(run)), [target]); // eslint-disable-line react-hooks/exhaustive-deps
  // a run that goes, or came to nothing, leaves no warnings of the one before it
  const landedLast = phase.state === "cancelled" ? phase.at !== undefined : !/running|failed/.test(phase.state);
  useEffect(() => onSaid?.([...(landedLast ? runSaid(run) : []), ...said]), [target, run, said, landedLast]); // eslint-disable-line react-hooks/exhaustive-deps
  // the model as built: an edit since (a part, a wire, a value kept in the model) makes the built one stale, so
  // only Simulate (a rebuild) runs the changes then
  const shape = useMemo(
    () => JSON.stringify([model.components, model.connections, model.params]),
    [model.components, model.connections, model.params],
  );
  const [runVersion, setRunVersion] = useState(0);
  const changes = run && own && builtShape === shape ? changedOf(over, ran) : [];
  // the server says whether the build still is the model (an equation edited and saved since makes it stale): asked when
  // there are changes to run, and again whenever the model is read again
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    let live = true;
    setFresh(false);
    if (changes.length)
      void acts.current.buildFresh?.(of).then(
        (f) => live && setFresh(f),
        () => undefined,
      );
    return () => void (live = false);
  }, [changes.length > 0, model, runVersion, target]); // eslint-disable-line react-hooks/exhaustive-deps
  // what the run holds the inputs at, for their rows. omc does nothing else while it works that out, seconds for a large
  // model: asked while the rows are shown, once the edits pause, and once for a model as it is.
  const rowsShown = inView && inputs.length > 0;
  const askedOf = useRef<StudioModel | null>(null);
  const lastAsked = useRef("");
  useEffect(() => {
    askedOf.current = null;
    setHeld({});
  }, [idOf(model)]);
  useEffect(() => {
    if (!rowsShown || askedOf.current === model) return;
    const pause = setTimeout(
      () => {
        askedOf.current = model;
        lastAsked.current = idOf(model);
        void acts.current.heldInputs?.({ model: model.name, from: model.file }).then(
          (h) => askedOf.current === model && setHeld(h),
          // refused, or edited meanwhile: asked again as the model is read again or a run ends
          () => void (askedOf.current === model && (askedOf.current = null)),
        );
      },
      lastAsked.current === idOf(model) ? EDITS_PAUSE : 0,
    );
    return () => clearTimeout(pause);
  }, [model, rowsShown, runVersion]);
  const pending = fresh ? changes : [];
  useEffect(() => onChanged?.(pending.length), [pending.length, onChanged]);
  const ticket = useRef(0);
  const toastId = useRef<number | undefined>(undefined);
  // the plots, kept per model (articula#119): a tab each; the first one's picks were the one plot's (articula.plot:)
  const key = `articula.plots:${kept}`;
  const plotsOf = (m: Open): Plot[] =>
    readStored(`articula.plots:${keyOf(m)}`, isPlots) ?? [
      { name: "Plot 1", kind: "time", picks: readStored(`articula.plot:${keyOf(m)}`, isList) ?? [] },
    ];
  const [plots, setPlotsState] = useState<Plot[]>(() => plotsOf(picked));
  const [cur, setCur] = useState(0);
  useEffect(() => (setPlotsState(plotsOf(picked)), setCur(0)), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPlots = (p: Plot[]) => (setPlotsState(p), writeStored(key, p));
  const plot = plots[Math.min(cur, plots.length - 1)];
  const setPlot = (p: Plot) => setPlots(plots.map((x) => (x === plot ? p : x)));
  const picks = plot.picks;
  /** A first run of `m` plots a few variables, so there is something to look at: in its own plots, whichever show. */
  const plotFirst = (m: Open, names: string[]) => {
    const here = idOf(m) === target;
    const all = here ? plots : plotsOf(m);
    const first = here ? plot : all[0];
    if (first.picks.some((n) => names.includes(n))) return;
    const picked = { ...first, picks: defaultPicks(names, first.kind === "xy" ? 2 : undefined) };
    const next = all.map((p) => (p === first ? picked : p));
    if (here) setPlots(next);
    else writeStored(`articula.plots:${keyOf(m)}`, next);
  };

  useEffect(() => {
    onRunningChange?.(ownRunning);
    return () => onRunningChange?.(false);
  }, [ownRunning, onRunningChange]);
  useEffect(() => {
    onWatch?.(owner);
    return () => onWatch?.(null);
  }, [watched?.n, onWatch]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The runs of `m` as the server keeps them now. */
  const listed = (m: string, now: KeptRun[]) => {
    lists.current[m] = now;
    patch(m, (s) => ({
      list: now,
      read: Object.fromEntries(Object.entries(s.read).filter(([n]) => now.some((r) => r.run === Number(n)))),
    }));
    newest(m);
  };
  const ask = (m: string) =>
    void acts.current.keptRuns?.(m).then(
      (now) => latest.current.listed(m, now),
      () => undefined, // none to show; asked again as the connection is back
    );
  /** The newest run of the shown model, when another window's or another person's: read and shown. This window's own come
   *  with their answer. */
  const newest = (m: string) => {
    const last = lists.current[m]?.at(-1);
    if (!last || m !== target || asking.current.some((at) => idOf(at) === m) || last.run <= (known.current[m] ?? 0))
      return;
    const was = known.current[m];
    known.current[m] = last.run;
    const at = onItsWay(picked);
    void acts.current
      .runResult(m, last.run)
      .then(
        (result) => latest.current.landed(at, result, null),
        (e: Error) => {
          if (known.current[idOf(at)] === last.run) known.current[idOf(at)] = was; // asked for again as the connection is back
          patch(idOf(at), {
            phase: { state: "failed" },
            error: (last.mine === false ? `${last.who?.name}'s run: ` : "") + e.message,
          });
        },
      )
      .finally(() => going.current.delete(at));
  };

  /** A run's results in its model's session: the last run, how it ended, and what the plots show. `using`: the overrides
   *  of this window's own run; null for one it didn't ask for. Answers whether it is a new run: a Re-simulate whose
   *  changes OpenModelica left out is the one before over again (articula#633). */
  const landed = (of: Open, result: Run, using: Overrides | null, since = Date.now()): boolean => {
    const m = idOf(of);
    const { kept } = result;
    const isNew = !kept || kept.run !== known.current[m] || !using;
    if (kept) known.current[m] = Math.max(kept.run, known.current[m] ?? 0);
    const plotted = plotsOf(of).flatMap((p) => p.picks);
    patch(m, (s) => {
      const done = withBuildSaid(s.run, result);
      const list = kept && !s.list.some((r) => r.run === kept.run) ? [...s.list, kept] : s.list;
      const before = s.run?.kept && s.run.kept.run !== kept?.run ? s.run : null;
      return {
        list,
        // of the run before, whose curves were all here, those plotted stay
        ...(before ? { read: { ...s.read, [before.kept!.run]: only(before, plotted) } } : {}),
        ...(isNew && kept?.rows ? { shown: shownAfter(plottable({ run: done, list, read: {} })) } : {}),
        ...(result.rebuilt !== false && using && own ? { built: shape } : {}),
        ran: tookOf(using ?? {}, result.unused),
        run: done,
        error: "",
        // it built but stopped: say when and why in one line; the card has the rest, the Messages list keeps it
        phase:
          result.failure?.kind === "stopped"
            ? { state: "cancelled", at: result.failure.time }
            : result.failure
              ? { state: "stopped", failure: result.failure }
              : { state: "done", ms: kept?.ms ?? Date.now() - since },
        said: result.said ?? [], // none of a run that came to a stop by itself: its card has the log
      };
    });
    const done = withBuildSaid(sessions[m]?.run, result);
    setRunVersion((v) => v + 1);
    if (shownModel.current === m) {
      onRun?.(done);
      if (result.failure && result.failure.kind !== "stopped") onStop?.(result.failure);
    }
    latest.current.plotFirst(of, result.names);
    return isNew;
  };
  useEffect(() => ask(target), [target]); // eslint-disable-line react-hooks/exhaustive-deps
  // the curves the shown plot needs of the runs before; each is asked for once
  const askedFor = useRef(new Set<string>());
  useEffect(() => {
    for (const [n, names] of lacking(plot, runs, shown, run?.kept?.run)) {
      const id = (name: string) => `${target} ${n} ${name}`;
      const wanted = names.filter((name) => !askedFor.current.has(id(name)));
      if (!wanted.length) continue;
      for (const name of wanted) askedFor.current.add(id(name));
      const at = onItsWay(picked);
      void acts.current
        .runCurves(target, n, wanted)
        .then(
          ({ t, series }) =>
            patch(idOf(at), (s) => ({ read: { ...s.read, [n]: { t, series: { ...s.read[n]?.series, ...series } } } })),
          () => {
            for (const name of wanted) askedFor.current.delete(id(name)); // the connection was lost, or the run is gone
          },
        )
        .finally(() => going.current.delete(at));
    }
  }, [plot, runs, shown, target]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Simulate (a rebuild), or Re-simulate (`rerun`): the built model again with the overrides, no compile. */
  const go = async (rerun = false) => {
    // the reply goes to the model that ran, whichever tab is up by then, and wherever its file is
    if (waits) return patch(target, { error: waits });
    const t = Number(stop);
    if (!(t > 0)) return patch(target, { error: "stop time must be above 0" });
    const mine = ++ticket.current;
    const since = Date.now();
    const at = onItsWay(picked);
    asking.current.push(at);
    stoppedBy.current = "";
    patch(target, { phase: { state: "running", since, stage: "starting", stop: t }, error: "", said: [] });
    onStop?.(null);
    const using = own ? over : {};
    const id = (toastId.current = onToast?.({
      ...toast(rerun ? "articula.msg.resimulating" : "articula.msg.simulating", { model: name, stop: t }),
      state: "working",
    }));
    const onStage = (stage: string, more: Message[] = [], time?: number) =>
      patch(idOf(at), ({ phase: p, said }) => {
        const goes = mine === ticket.current && p.state === "running";
        return {
          ...(goes ? { phase: { ...p, stage, time: time ?? p.time } } : {}),
          // its last words may come after Stop
          ...(more.length && (goes || p.state === "cancelled") ? { said: [...said, ...more].slice(-SAID) } : {}),
        };
      });
    // it was asked to stop elsewhere: by somebody else, who is named, or in another window of this person
    const stopped = () =>
      stoppedBy.current
        ? toast("articula.msg.run-stopped-by", { who: stoppedBy.current, model: name })
        : toast("articula.msg.simulation-cancelled");
    try {
      const result = await actions.simulate(
        t,
        Object.fromEntries(Object.entries(stimuli).filter(([n]) => inputs.includes(n))),
        solver,
        onStage,
        of,
        { overrides: { ...overridesOf(solver.override), ...using }, rerun },
      );
      if (mine !== ticket.current) return;
      const isNew = landed(at, result, using, since);
      if (result.failure?.kind === "stopped") onToast?.({ id, ...stopped() });
      else if (result.failure) {
        const words = stopWords(result.failure);
        onToast?.({
          id,
          ...toast("articula.msg.run-stopped", {
            model: name,
            head: words.head.toLowerCase().replace(/^simulation /, ""),
            text: result.failure.text,
          }),
        });
      } else if (result.unused?.length) {
        const why = result.unused.map((u) => (result.unused!.length > 1 ? `${u.name}: ${u.why}` : u.why));
        onToast?.({
          id,
          ...toast("articula.msg.values-unused", {
            model: name,
            values: unusedValues(result.unused),
            why: [...why, ...(isNew ? [] : ["nothing else changed, so the run before stays"])].join("; "),
          }),
        });
      } else {
        onToast?.({
          id,
          ...toast(result.rebuilt === false ? "articula.msg.resimulated" : "articula.msg.simulated", {
            model: name,
            count: result.names.length - 1,
            ms: Date.now() - since,
          }),
        });
      }
    } catch (e) {
      if (mine !== ticket.current) return;
      if (stoppedBy.current) {
        patch(idOf(at), { phase: { state: "cancelled" } });
        return void onToast?.({ id, ...stopped() });
      }
      const why = explainOmcError((e as Error).message);
      patch(idOf(at), { error: why, phase: { state: "failed" } });
      onToast?.({
        id,
        ...toast("articula.msg.simulate-failed", { model: name, why: why || "the Console has omc's messages" }),
        ...((e as { help?: string }).help ? { help: (e as { help?: string }).help } : {}),
      });
    } finally {
      asking.current.splice(asking.current.indexOf(at), 1);
      going.current.delete(at);
      latest.current.newest(idOf(at)); // one that somebody else's window ran meanwhile, or this one's own that was stopped too late
    }
  };

  /** A shared hub says how a run goes: everyone's, this window's own too. */
  const hear = (r: SharedRun) => {
    // this window's own run is go()'s, but for who stopped it
    if (r.mine && asking.current.length) {
      if (r.stoppedBy) stoppedBy.current = r.stoppedBy.name;
      return;
    }
    const first = last.current.n !== r.n;
    if (first) {
      going.current.delete(last.current.at);
      last.current = { n: r.n, since: Date.now() - Math.round((r.seconds ?? 0) * 1000), at: modelOf(r) };
      going.current.add(last.current.at);
    }
    const { since, at } = last.current;
    if (!runEnded(r)) {
      // as it starts, the model's last failure makes room for it
      if (first && isOpen(at)) {
        patch(idOf(at), { error: "" });
        if (shownModel.current === idOf(at)) onStop?.(null);
      }
      return setHeard({ ...r, since });
    }
    setHeard(null);
    if (!isOpen(at)) return;
    const whose = r.mine ? "" : `${r.who.name}'s run: `;
    if (r.stage === "cancelled") {
      patch(idOf(at), { phase: { state: "cancelled" } });
      if (r.mine && r.stoppedBy)
        onToast?.(toast("articula.msg.run-stopped-by", { who: r.stoppedBy.name, model: r.model }));
    } else if (r.stage === "failed")
      patch(idOf(at), { phase: { state: "failed" }, error: whose + explainOmcError(r.error ?? "") });
    // done: it is in the model's list by now, and read from there
  };
  // somebody else's run: stopping it asks first. The question goes when the run does.
  const [question, setQuestion] = useState<{ n: number; ask: Ask } | null>(null);
  // the connection was lost with a run watched: nobody here can say how it goes, so it stops turning. Back, the server
  // says it when it goes still (hear), and one that ended meanwhile is in the list, this window's own too
  const line = (up: boolean) => {
    if (up) return ask(target);
    setHeard(null);
    setQuestion(null);
  };
  /** Stop omc's compile or the model's executable; the run's reply is then dropped. */
  const cancel = () => {
    if (watched) {
      const { n, model: m, who, mine } = watched;
      if (mine) return void actions.cancelSimulate(); // another window of this person
      const ask: Ask = {
        title: `${who.name} is simulating ${m}. Stop it?`,
        help: HELP.simulate,
        ok: "Stop",
        danger: true,
        run: () => void acts.current.cancelSimulate(n),
      };
      return setQuestion({ n, ask });
    }
    ticket.current++;
    setSessions((all) =>
      Object.fromEntries(
        Object.entries(all).map(([k, s]) => [
          k,
          s.phase.state === "running" ? { ...s, phase: { state: "cancelled" } } : s,
        ]),
      ),
    );
    if (toastId.current !== undefined)
      onToast?.({ id: toastId.current, ...toast("articula.msg.simulation-cancelled") });
    void actions.cancelSimulate();
  };
  // Run ▸ Simulate (Ctrl+Enter) and Run ▸ Cancel simulation reach here as events, like the solver's.
  const latest = useRef({ go, cancel, hear, line, landed, listed, newest, plotFirst, running: false });
  latest.current = { go, cancel, hear, line, landed, listed, newest, plotFirst, running };
  useEffect(() => acts.current.onSharedRun?.((r) => latest.current.hear(r)), []);
  useEffect(() => acts.current.onKeptRuns?.((m, now) => latest.current.listed(m, now)), []);
  useEffect(() => acts.current.onSharedLine?.((up) => latest.current.line(up)), []);
  useEffect(() => {
    const start = () => !latest.current.running && void latest.current.go();
    const stop = () => latest.current.running && latest.current.cancel();
    // Ctrl+C stops a simulation, as in MX, while there is nothing selected to copy.
    const key = (e: KeyboardEvent) => {
      if (!latest.current.running || !e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "c") return;
      if (dialogOpen()) return; // behind a dialog it copies, or does nothing
      if (window.getSelection()?.toString() || document.querySelector(".react-flow__node.selected")) return;
      e.preventDefault();
      latest.current.cancel();
    };
    window.addEventListener("articula:simulate", start);
    window.addEventListener("articula:cancel", stop);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("articula:simulate", start);
      window.removeEventListener("articula:cancel", stop);
      window.removeEventListener("keydown", key);
    };
  }, []);

  // the shown model's run, or the one watched in it
  const seen: Phase = watched && idOf(modelOf(watched)) === target ? { state: "running", ...watched } : phase;
  const status =
    seen.state === "running"
      ? seen.time === undefined
        ? `${seen.stage}… ${((now - seen.since) / 1000).toFixed(1)} s`
        : howFar(seen.time, seen.stop)
      : seen.state === "done"
        ? `completed in ${seen.ms} ms`
        : seen.state === "stopped"
          ? stopWords(seen.failure).key.toLowerCase()
          : seen.state === "failed"
            ? "error"
            : seen.state === "cancelled"
              ? `stopped${seen.at === undefined ? "" : ` at ${fmt(seen.at)} s`}`
              : "";

  // Simulate or Stop, the model, the stop time and the solver: in the run notch (`slot`)
  const setup = (
    <>
      {running ? (
        <>
          <Key kind="primary" icon="debug-stop" aria-label="Stop" title="Stop the simulation (Ctrl C)" onClick={cancel}>
            <span className="run-word">Stop</span>
          </Key>
          {owner && (
            <span className="run-whose">
              <PersonDisc small name={owner.name} color={owner.color} />
              <span className="run-word">{owner.label}</span>
            </span>
          )}
        </>
      ) : (
        <>
          {pending.length > 0 && (
            <Key
              kind="primary"
              icon="debug-restart"
              aria-label="Re-simulate"
              disabled={!!waits}
              title={
                waits ??
                `The built model again with -override ${pending.map((k) => `${k}=${over[k] ?? "the model's"}`).join(",")}, no rebuild`
              }
              onClick={() => void go(true)}
            >
              <span className="run-word-main">Re-simulate</span>
            </Key>
          )}
          <Key
            kind={pending.length ? undefined : "primary"}
            className={pending.length ? "run-minor" : undefined}
            icon="play"
            aria-label="Simulate"
            disabled={!!waits}
            title={
              waits ??
              (pending.length
                ? `Rebuild and run, with the changes (${describe("Ctrl R")})`
                : `Simulate (${describe("Ctrl R")})`)
            }
            onClick={() => void go()}
          >
            <span className="run-word">Simulate</span>
          </Key>
          {pending.length > 0 && (
            <Key
              kind="quiet"
              className="run-minor"
              icon="rotate-left"
              aria-label="Revert"
              title="Back to the shown run's values"
              onClick={() => setOver(() => ran)}
            >
              <span className="run-word">Revert</span>
            </Key>
          )}
        </>
      )}
      {models.length > 1 && (
        <Select
          label="Model to simulate"
          size="sm"
          value={target}
          options={models.map((m) => ({ value: idOf(m), label: labelOf(m, models) }))}
          onChange={setTarget}
        />
      )}
      <label className="well sm sim-stop" title="Stop time">
        <span>stop</span>
        <input
          value={stop}
          inputMode="decimal"
          aria-label="Stop time"
          onChange={(e) => setStop(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void go()}
        />
        <span>s</span>
      </label>
      <NotchChip
        className="run-solver"
        title="Simulation setup"
        aria-haspopup="dialog"
        onClick={() => setSolverOpen(true)}
      >
        {summary(solver)}
      </NotchChip>
    </>
  );
  // the newest run's chip is the last of up to 20
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => void chips.current?.scrollTo(0, chips.current.scrollHeight), [runs.length]); // a browser may return a promise
  const series = plotSeries(plot, runs, shown, seriesColor);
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
  const exportCsv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([plotCsv(plot, runs, shown)], { type: "text/csv" }));
    a.download = `${name}-${plot.name.replace(/\s+/g, "").toLowerCase()}.csv`;
    document.body.append(a), a.click(), a.remove();
    URL.revokeObjectURL(a.href);
  };
  return (
    <section className="simulate" aria-label="Simulate">
      {slot
        ? createPortal(setup, slot)
        : slot === undefined && (
            <div className="sim-setup" role="toolbar" aria-label="Simulation setup">
              {setup}
            </div>
          )}
      {question &&
        watched?.n === question.n &&
        createPortal(<AskDialog ask={question.ask} onClose={() => setQuestion(null)} />, document.body)}
      {solverOpen && (
        <SolverSettings
          title="Simulation setup"
          intro={`omc's integrator for ${name}.`}
          solvers={SOLVERS}
          options={OPTIONS}
          solver={solver.method}
          values={{ tolerance: solver.tolerance, intervals: solver.intervals, start: solver.start }}
          defaults={DEFAULTS}
          onSolver={(method) => setSolver({ ...solver, method })}
          onOption={(k, v) => setSolver({ ...solver, [k]: v })}
          onReset={() => setSolver({ method: "dassl" })}
          onClose={closeSetup}
          tabs={[
            {
              value: "output",
              label: "Output",
              content: <OutputPane v={solver} set={(p) => setSolver({ ...solver, ...p })} />,
            },
            {
              value: "flags",
              label: "Simulation flags",
              content: <FlagsPane v={solver} set={(p) => setSolver({ ...solver, ...p })} />,
            },
          ]}
          foot={
            <div className="setup-keep">
              <label title={readOnly}>
                <Switch
                  label="Keep in the model"
                  checked={keep && !readOnly}
                  disabled={!own || !!readOnly}
                  onChange={(on) => (setKeep(on), setSolver(solver, on))}
                />
                <span>
                  <b>Keep in the model</b>: read back from it when it opens, so OMEdit and another machine see the same
                </span>
              </label>
              {keep && refusedFlag(solver) ? (
                <p className="setup-note">Not kept in the model: {refusedFlag(solver)}.</p>
              ) : keep ? (
                <pre className="setup-ann">
                  {(({ experiment, flags }) => `annotation(${experiment},\n  ${flags});`)(
                    setupAnnotations(solver, Number(stop)),
                  )}
                </pre>
              ) : (
                <p className="setup-note">Kept in this browser; the model isn't changed.</p>
              )}
            </div>
          }
          more={
            <Key icon="play" onClick={() => (closeSetup(), void go())}>
              Simulate
            </Key>
          }
        />
      )}
      {status && (
        <p className={`sim-status${seen.state === "failed" || seen.state === "stopped" ? " bad" : ""}`} role="status">
          {seen.state === "running" && <Spinner size={12} />}
          {status}
        </p>
      )}
      <Stimuli inputs={inputs} held={held} value={stimuli} onChange={setStimuli} />
      {warnings.map((w) => (
        <p key={w} className="sim-note" role="status">
          {w}
        </p>
      ))}
      {error && (
        <p className="sim-note bad" role="alert">
          {error}
        </p>
      )}
      {seen === phase && !landedLast && said.length > 0 && (
        <p className="sim-note" role="status">
          {said.at(-1)!.text}
        </p>
      )}
      {seen.state === "stopped" && (
        <StopCard
          failure={seen.failure}
          names={run?.names ?? []}
          onOpen={onOpenLine && (() => onOpenLine(seen.failure))}
          onPlot={(vars) => setPlot({ ...plot, kind: "time", picks: vars })}
        />
      )}
      <div className="plot-bar" role="toolbar" aria-label="Plots">
        <Tabs
          label="Plot"
          value={String(plots.indexOf(plot))}
          onChange={(v) => setCur(Number(v))}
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
            setPlots([...plots, { name: `Plot ${plots.length + 1}`, kind: "time", picks: [] }]), setCur(plots.length)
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
        <Key
          size="sm"
          kind="quiet"
          icon="desktop-download"
          title="The plotted series of the shown runs, as CSV"
          disabled={!series.length}
          onClick={exportCsv}
        >
          CSV
        </Key>
        {plots.length > 1 && (
          <Key
            size="sm"
            kind="quiet"
            icon="chrome-close"
            aria-label="Close this plot"
            title="Close this plot"
            onClick={() => (setPlots(plots.filter((p) => p !== plot)), setCur(Math.max(0, cur - 1)))}
          />
        )}
      </div>
      {plot.kind === "xy" && run && (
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
                  ...run.names.filter((n) => n !== "time").map((n) => ({ value: n, label: n })),
                ]}
              />
            </label>
          ))}
        </div>
      )}
      <div className="sim-plot">
        {series.length ? (
          <Plot2D
            key={`${target} ${runVersion} ${plots.indexOf(plot)} ${plot.kind}`}
            series={plot.kind === "xy" ? [] : series}
            layers={layers}
            axes={axes}
          />
        ) : (
          <p className="vars-none">
            {!run
              ? "Plots appear here after a run."
              : plot.kind === "xy"
                ? `Check two variables below: x, then y.${plot.picks[0] ? ` x is ${plot.picks[0]}.` : ""}`
                : "Check a variable below to plot it."}
          </p>
        )}
      </div>
      {runs.length > 1 && (
        <div className="plot-runs" role="group" aria-label="Runs" ref={chips}>
          {runs.map((r, k) => (
            <button
              key={r.id}
              type="button"
              className="run-chip"
              aria-pressed={shown.has(r.id)}
              title={shown.has(r.id) ? "Hide it in the plots" : "Show it in the plots"}
              style={{ "--trace": plot.kind === "xy" ? seriesColor(k) : undefined } as CSSProperties}
              onClick={() =>
                patch(target, (s) => {
                  const x = new Set(s.shown);
                  x.has(r.id) ? x.delete(r.id) : x.add(r.id);
                  return { shown: x };
                })
              }
            >
              <i className={r.id === runs.at(-1)!.id ? "" : "dash"} />
              {runLabel(r)}
            </button>
          ))}
        </div>
      )}
      <Variables run={run} picks={picks} onPick={(n) => setPlot(pick(plot, n))}>
        {run && own && (
          <Parameters
            params={overridable(model)}
            now={over}
            ran={ran}
            onChange={(name, v) =>
              setOver((o) => {
                const next = { ...o };
                if (v === undefined) delete next[name];
                else next[name] = v;
                return next;
              })
            }
            onKeep={
              onKeep &&
              ((name, v) =>
                void onKeep(name, v).then(() => {
                  // the model has it now: no longer an override, neither set nor in the shown run
                  const drop = (o: Overrides) => {
                    const next = { ...o };
                    delete next[name];
                    return next;
                  };
                  patch(target, (s) => ({ over: drop(s.over), ran: drop(s.ran) }));
                }))
            }
          />
        )}
      </Variables>
    </section>
  );
}
