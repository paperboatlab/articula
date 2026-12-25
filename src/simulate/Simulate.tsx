// Simulate: a run with omc in the workspace's session (Ctrl R, or Simulate in the run notch), the runs kept of the
// models, a card each (RunCards.tsx), and under them the variables browser of the open one (OMEdit's, with a filter,
// grouped by component, each with its final value). What is checked there is plotted beside the diagram (FigurePanel.tsx,
// into `figure`). A run's setup (Simulate or Stop, which open model, the stop time, the solver) sits in the run notch
// (articula#100): `slot`. The model's parameters head the list (articula#109): one changed there overrides the next run
// only, and Re-simulate (in the notch) runs the built model again with it (-override), no rebuild; the run before stays,
// dashed. The runs are the server's (server/src/kept.hpp), the same in every window and for everybody in a shared hub:
// this reads the open one whole, and of the one before the curves it plots.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AskDialog,
  describe,
  Icon,
  Key,
  NotchChip,
  NumberField,
  PersonDisc,
  Select,
  SettingRow,
  SettingsSection,
  Switch,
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
  type usePanelFit,
} from "@paperboatlab/ui";
import { FigurePanel } from "./FigurePanel.tsx";
import {
  allNames,
  choose,
  isPlots,
  lacking,
  lastName,
  missing,
  NO_FIGURE,
  nameIn,
  ofOtherVersions,
  only,
  pick,
  putFor,
  type InFigure,
  type Kept,
  type Plot,
  type Read,
} from "./plots.ts";
import { RunCards, type RunGroup } from "./RunCards.tsx";
import { fmt, howFar, overWords } from "./runWords.ts";
import { SolverSettings } from "./SolverSettings.tsx";
import { stopWords } from "./StopCard.tsx";
import {
  DEFAULTS,
  fromAnnotations,
  loadSolver,
  LOGS,
  OPTIONS,
  overridesOf,
  saveSolver,
  setupAnnotations,
  SOLVERS,
  summary,
  type SolverChoice,
} from "./solver.ts";
import type { Param, StudioModel } from "../model/types.ts";
import type { Actions, RunFailure, Stimulus } from "../store/index.tsx";
import { explainOmcError } from "../notch/notch.ts";
import { type KeptRun, type KeptRuns, runEnded, type SharedRun } from "../omc/omc.ts";
import { HELP, toast } from "../shell/docs.ts";
import { useGuestWhy } from "../shell/guest.ts";

const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

type Run = Awaited<ReturnType<Actions["simulate"]>>;

type Overrides = Record<string, number>;

/** The parameters a run can override: the model's numeric top-level ones. */
export const overridable = (model: StudioModel) =>
  model.params.filter((p): p is Extract<Param, { type: "number" }> => p.type === "number");

/** The overrides that differ from those the shown run had: what Re-simulate would change. */
export function changedOf(now: Overrides, ran: Overrides): string[] {
  return [...new Set([...Object.keys(now), ...Object.keys(ran)])].filter((k) => now[k] !== ran[k]).sort();
}

/** The overrides as another run opens, which had `next`: its own, and what was changed since the shown one stays so. */
export function movedTo(next: Overrides, now: Overrides, ran: Overrides): Overrides {
  const out = { ...next };
  for (const k of changedOf(now, ran))
    if (k in now) out[k] = now[k];
    else delete out[k];
  return out;
}

/** The variables worth plotting first: not derivatives, fewest dots, a few of them. */
export function defaultPicks(names: string[], limit = 3): string[] {
  return [...names]
    .filter((n) => n !== "time" && !n.startsWith("der("))
    .sort((a, b) => a.split(".").length - b.split(".").length || a.localeCompare(b))
    .slice(0, limit);
}

/** Why the model won't balance, in words: a top-level output wired to nothing may have no equation. None when the
 *  last Check balanced it: an output set by an equation of the model's own (`y = h`) has no wire (QA 0.3.1, 6.x). */
export function outputWarnings(model: StudioModel, balanced?: boolean): string[] {
  if (balanced) return [];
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
      <SettingRow label="Equidistant grid" hint="Only the output intervals; off, every solver step too">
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
        <SettingRow label="More flags" hint="-name or -name=value, space-separated">
          <label className="well">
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
  lost,
  swap,
  coloured,
  onPick,
  children,
}: {
  run: Run | null;
  /** What the plot has of this run, each variable by its name here; none where the run lacks it. */
  picks: (string | undefined)[];
  /** The plot's variables that the run lacks. */
  lost: string[];
  /** The next tick takes the place of a variable that the run lacks. */
  swap?: { name: string; onCancel: () => void };
  /** Each has its colour in the plot: not while several runs have theirs. */
  coloured: boolean;
  onPick: (name: string) => void;
  children?: ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const swapping = swap?.name;
  useEffect(() => setFilter(swapping ? lastName(swapping) : ""), [swapping]);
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
    const i = swap ? -1 : picks.indexOf(n);
    return (
      <label
        key={n}
        className={`var${nested ? " nested" : ""}`}
        title={n}
        style={coloured && i >= 0 ? ({ "--trace": `var(--series-${(i % 6) + 1})` } as CSSProperties) : undefined}
      >
        <input type="checkbox" checked={i >= 0} onChange={() => onPick(n)} />
        <span className="vn">{nested ? leafOf(n) : n}</span>
        <span className="vv">{fmt(last(n))}</span>
      </label>
    );
  };
  return (
    <div className="vars">
      {swap && (
        <p className="vars-swap" role="status">
          <span>
            In the place of <b>{swap.name}</b>
          </span>
          <Key size="sm" kind="quiet" onClick={swap.onCancel}>
            Cancel
          </Key>
        </p>
      )}
      <label className="well vars-find">
        <input
          placeholder={`Filter ${run.names.length - 1} variables`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter variables"
        />
      </label>
      <div className="vars-list" role="group" aria-label="Variables">
        {lost.length > 0 && !swap && run.kept && (
          <div className="vgroup lost" role="group" aria-label={`Not in Run ${run.kept.run}`}>
            <p className="vgh">
              Not in Run {run.kept.run}
              <small className="vc">{lost.length}</small>
            </p>
            {lost.map((n) => (
              <label key={n} className="var nested" title={`${n}: plotted for the runs that have it`}>
                <input type="checkbox" checked onChange={() => onPick(n)} />
                <span className="vn">{n}</span>
                <span className="vv">–</span>
              </label>
            ))}
          </div>
        )}
        {!swap && children}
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
                <small>{(!swap && names.filter((n) => picks.includes(n)).length) || ""}</small>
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

/** A run, with what omc said as it built the model (articula#153): a Re-simulate builds nothing, so it keeps the build's. */
export function withBuildSaid(last: Run | null | undefined, run: Run): Run {
  return run.rebuilt === false && !run.messages && last?.messages ? { ...run, messages: last.messages } : run;
}
/** The overrides a run took: without those OpenModelica left out (articula#633), which it is never named after. */
export const tookOf = (over: Overrides, unused: Run["unused"] = []): Overrides =>
  Object.fromEntries(Object.entries(over).filter(([k]) => !unused.some((u) => u.name === k)));
/** The runs as a figure has them: each with what was read of it so far. */
const forFigure = ({ run, list, read }: Pick<Session, "run" | "list" | "read">): Kept[] =>
  list.map((r) => ({
    id: r.run,
    over: r.over,
    version: r.version,
    pinned: r.pinned,
    ...(r.mine === false ? { by: r.who?.name } : {}),
    ...((run?.kept?.run === r.run ? run : read[r.run]) ?? { t: [], series: {} }),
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
/** One model's runs (articula#146), kept while another model's tab is up. */
type Session = {
  /** The run whose variables show: the newest of those in the figure, or of all while there is none; and its number,
   *  which it has before it is read. */
  run: Run | null;
  open: number;
  /** The overrides as set now, and those the shown run took; none for one that wasn't opened here. */
  over: Overrides;
  ran: Overrides;
  /** Its runs, as the server keeps them, and what was read of the curves of those but `run`. */
  list: KeptRun[];
  next: number;
  read: Record<number, Read>;
  /** The runs that the figure shows, or did as it was closed. */
  figure: InFigure;
  /** The model's shape when it was last built. */
  built: string;
  /** This window's run on its way: its number, how far it is, and the time it goes to. One that was asked to stop is
   *  here until what it had calculated has come. */
  going: {
    run: number;
    over: Overrides;
    since: number;
    stage: string;
    stop: number;
    time?: number;
    stopping?: boolean;
  } | null;
  error: string;
};
const NO_SESSION: Session = {
  run: null,
  open: 0,
  over: {},
  ran: {},
  list: [],
  next: 1,
  read: {},
  figure: NO_FIGURE,
  built: "",
  going: null,
  error: "",
};
/** Another person's run on its way in a shared hub, or one's own from another window, with its number. */
type Heard = SharedRun & { run: number; since: number };
/** What of a kept run's values the parameters here can have. */
const numbers = (over: KeptRun["over"]): Overrides =>
  Object.fromEntries(Object.entries(over).flatMap(([k, v]) => (typeof v === "number" ? [[k, v]] : [])));
/** The failure that a run is told by; none for one that a person stopped. */
const failureOf = (run: Run | null) => (run?.failure && run.failure.kind !== "stopped" ? run.failure : undefined);

/** `s` with another run in the place of the open one, of which the plotted curves stay. */
const inPlace = (s: Session, run: Run, picked: string[]): Partial<Session> => ({
  run,
  ...(s.run?.kept && s.run.kept.run !== run.kept?.run
    ? { read: { ...s.read, [s.run.kept.run]: only(s.run, picked) } }
    : {}),
});

export function Simulate({
  actions,
  model,
  models = [],
  onRunningChange,
  onWatch,
  onRun,
  onToast,
  onChanged,
  onKeep,
  readOnly,
  mayPin,
  onStop,
  onOpenLine,
  slot,
  figure,
  icon = false,
  waits,
  balanced,
  inView = true,
}: {
  /** The figure of the open run: its place beside the diagram, its panel in the window's row, and what hears whether it
   *  is there. */
  figure?: {
    slot: HTMLElement | null;
    panel: ReturnType<ReturnType<typeof usePanelFit>["panel"]>;
    width: number;
    onShown: (shown: boolean) => void;
  };
  /** The Icon tab shows: the figure waits. */
  icon?: boolean;
  /** Whether the pane can be seen: false in a folded panel, behind the icon tools and with the focus on Source. */
  inView?: boolean;
  /** The last Check balanced the model (the notch's badge): no output is called unwired. */
  balanced?: boolean;
  /** Why Simulate waits (the Text view's text doesn't parse, gap 09): its key greys and says so. */
  waits?: string;
  /** An example opened in place: the words why its setup isn't kept in it. */
  readOnly?: string;
  /** A folder or hub is open that can keep a pinned run. */
  mayPin?: boolean;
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
  models?: string[];
  /** A run is background work: it toasts its start and its end (the kit's useToasts().show). */
  onToast?: (t: Omit<Toast, "id"> & { id?: number }) => number;
  onRunningChange?: (running: boolean) => void;
  /** Whose run of a shared hub this window watches, while it does: the notch shows their disc. */
  onWatch?: (owner: NotchOwner | null) => void;
  /** The shown model's last run, or null for none: as a run ends, and again on a tab switch (articula#146). */
  onRun?: (run: Run | null) => void;
}) {
  // which model runs: the current tab's, until another is picked; again when the tabs change
  const [target, setTarget] = useState(model.name);
  useEffect(() => setTarget(model.name), [model.name, models.join("\n")]);
  const own = target === model.name;
  const mayRun = !useGuestWhy("simulate");
  // the model's experiment(StopTime), until the field is edited; again when the model or its annotation changes
  const [stop, setStop] = useState(String(model.stopTime ?? 1));
  useEffect(() => setStop(String(model.stopTime ?? 1)), [model.name, model.stopTime]);
  const [stimuli, setStimuli] = useState<Record<string, Stimulus>>({});
  const [solver, setSolverState] = useState<SolverChoice>(() => loadSolver(target));
  // kept in the model (articula#111): its experiment(…) and simulation flags, read back when it opens; on unless the
  // model is an example's (else this browser's)
  const [keep, setKeep] = useState(!readOnly);
  const acts = useRef(actions);
  acts.current = actions;
  useEffect(() => {
    let live = true;
    const saved = loadSolver(target);
    setSolverState(saved), setKeep(!readOnly && !saved.browser);
    void acts.current.readSetup?.(target).then(
      (read) => {
        const got = live && fromAnnotations(saved, read);
        if (!got) return;
        setSolverState(got.solver);
        if (got.stop) setStop(String(got.stop));
      },
      () => undefined,
    );
    return () => void (live = false);
  }, [target]);
  const setSolver = (v: SolverChoice, kept = keep && own && !readOnly) => {
    const next = { ...v, browser: kept ? undefined : true };
    setSolverState(next), saveSolver(target, next);
  };
  const [solverOpen, setSolverOpen] = useState(false);
  // what the model had when the setup opened: Done writes it back only when it changed
  const opened = useRef("");
  useEffect(() => {
    if (solverOpen) opened.current = keep ? JSON.stringify(setupAnnotations(solver, Number(stop))) : "";
  }, [solverOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeSetup = () => {
    setSolverOpen(false);
    if (!keep || !own || readOnly) return;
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
  const warnings = own ? outputWarnings(model, balanced) : [];
  // each model's runs, overrides and last error (articula#146): a run's reply lands in the model it ran, and a tab shows
  // its own
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const patch = (m: string, p: Partial<Session> | ((s: Session) => Partial<Session>)) =>
    setSessions((all) => {
      const s = all[m] ?? NO_SESSION;
      return { ...all, [m]: { ...s, ...(typeof p === "function" ? p(s) : p) } };
    });
  const { run, over, ran, built: builtShape, error } = sessions[target] ?? NO_SESSION;
  // the model whose run shows: another than the one to simulate, once a card of it is opened
  const [other, setOther] = useState<string | null>(null);
  const view = other ?? target;
  const seen = sessions[view] ?? NO_SESSION;
  const runs = useMemo(() => forFigure(seen), [seen.run, seen.list, seen.read]); // eslint-disable-line react-hooks/exhaustive-deps
  const [figureOpen, setFigureOpen] = useState(false);
  const rows = seen.list.filter((r) => seen.figure.picked.includes(r.run));
  const figureShown = figureOpen && !icon && rows.length > 0;
  const onFigure = figure?.onShown;
  useLayoutEffect(() => onFigure?.(figureShown), [figureShown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onFigure?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const setOver = (f: (o: Overrides) => Overrides) => patch(target, (s) => ({ over: f(s.over) }));
  // omc runs one model at a time: Stop shows on every tab while one runs
  const ownRunning = Object.values(sessions).some((s) => s.going && !s.going.stopping);
  // a shared hub's run this window didn't ask for (another person's, or one's own from another window), watched while
  // its model is open here; this window's own is go()'s
  const [heard, setHeard] = useState<Heard | null>(null);
  const last = useRef({ n: 0, run: 0, since: 0 });
  const isOpen = (m: string) => m === model.name || models.includes(m);
  const watched = !ownRunning && heard && isOpen(heard.model) ? heard : null;
  const owner: NotchOwner | null = watched && {
    name: watched.who.name,
    color: watched.who.color,
    label: watched.mine ? "Your run" : `${watched.who.name}'s run`,
  };
  const running = ownRunning || !!watched;
  const now = useTicker(running || !!heard);
  // the models this window's runs on their way are of, and who else stopped one
  const asking = useRef<string[]>([]);
  const stoppedBy = useRef("");
  // the Messages list, the notch, the 3D view and Export have the shown model's run; one that ends under another tab keeps to its own
  const shownModel = useRef(target);
  shownModel.current = target;
  useEffect(() => {
    setOther(null);
    onStop?.(failureOf(run) ?? null);
    onRun?.(run);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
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
      void acts.current.buildFresh?.(target).then(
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
  }, [model.name]);
  useEffect(() => {
    if (!rowsShown || askedOf.current === model) return;
    const pause = setTimeout(
      () => {
        askedOf.current = model;
        lastAsked.current = model.name;
        void acts.current.heldInputs?.(model.name).then(
          (h) => askedOf.current === model && setHeld(h),
          // refused, or edited meanwhile: asked again as the model is read again or a run ends
          () => void (askedOf.current === model && (askedOf.current = null)),
        );
      },
      lastAsked.current === model.name ? EDITS_PAUSE : 0,
    );
    return () => clearTimeout(pause);
  }, [model, rowsShown, runVersion]);
  const pending = fresh ? changes : [];
  useEffect(() => onChanged?.(pending.length), [pending.length, onChanged]);
  const ticket = useRef(0);
  const toastId = useRef<number | undefined>(undefined);
  // the plots, kept per model (articula#119): a tab each; the first one's picks were the one plot's (articula.plot:)
  const key = `articula.plots:${view}`;
  const plotsOf = (m: string): Plot[] =>
    readStored(`articula.plots:${m}`, isPlots) ?? [
      { name: "Plot 1", kind: "time", picks: readStored(`articula.plot:${m}`, isList) ?? [] },
    ];
  const [plots, setPlotsState] = useState<Plot[]>(() => plotsOf(view));
  const [cur, setCur] = useState(0);
  useEffect(() => (setPlotsState(plotsOf(view)), setCur(0)), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPlots = (p: Plot[]) => (setPlotsState(p), writeStored(key, p));
  const plot = plots[Math.min(cur, plots.length - 1)];
  const setPlot = (p: Plot) => setPlots(plots.map((x) => (x === plot ? p : x)));
  // the open run's names of what the plot has, and what it lacks
  const picks = plot.picks.map((n) => (seen.run ? nameIn(seen.run, plot, n) : n));
  const lost = seen.run ? plot.picks.filter((n, i) => n && !picks[i]) : [];
  // the variable that the next tick takes the place of
  const [swapFor, setSwapFor] = useState<string | null>(null);
  useEffect(() => setSwapFor(null), [view, cur, seen.open]);
  const swap = (name: string, by: string) => (setPlot(putFor(plot, name, by)), setSwapFor(null));

  useEffect(() => {
    onRunningChange?.(ownRunning);
    return () => onRunningChange?.(false);
  }, [ownRunning, onRunningChange]);
  useEffect(() => {
    onWatch?.(owner);
    return () => onWatch?.(null);
  }, [watched?.n, onWatch]); // eslint-disable-line react-hooks/exhaustive-deps

  // the last run of each model that this window has read or is reading, and the lists as the server last said them
  const known = useRef<Record<string, number>>({});
  const lists = useRef<Record<string, KeptRun[]>>({});
  /** The runs of `m` as the server keeps them now. */
  const listed = (m: string, { runs: now, next }: KeptRuns) => {
    lists.current[m] = now;
    const has = (run: number | undefined) => now.some((r) => r.run === run);
    const { open = 0, figure: was = NO_FIGURE } = sessions[m] ?? {};
    const lost = !!open && !has(open); // it was deleted, or made room for a new one
    const left = was.picked.filter(has);
    if (lost) known.current[m] = 0;
    // the one stopped before it took the number of the one that goes
    const later = asking.current.filter((x) => x === m).length > 1;
    patch(m, (s) => ({
      list: now,
      next,
      going: s.going && later ? { ...s.going, run: next } : s.going,
      read: Object.fromEntries(Object.entries(s.read).filter(([n]) => has(Number(n)))),
      figure: choose(s.figure, s.figure.picked.filter(has)),
      ...(lost ? { run: null, open: 0 } : {}),
    }));
    if (lost && figureOpen && m === view) {
      if (left.length) return pickRuns(m, left);
      setFigureOpen(false);
    }
    newest(m);
  };
  const ask = () =>
    void acts.current.keptRuns?.().then(
      (all) => {
        for (const [m, kept] of Object.entries(all)) latest.current.listed(m, kept);
      },
      () => undefined, // none to show; asked again as the connection is back
    );
  /** The newest run of the model to simulate, when another window's or another person's: read for its variables, while no
   *  other is open. `using`: it is this window's own that was stopped, with these overrides. The others of this window
   *  come with their answer. */
  const newest = (m: string, using: Overrides | null = null) => {
    const last = lists.current[m]?.at(-1);
    if (!last || m !== shownModel.current || asking.current.includes(m) || last.run <= (known.current[m] ?? 0)) return;
    const open = sessions[m]?.open;
    if (!using && figureOpen && view === m && lists.current[m].some((r) => r.run === open)) return;
    const was = known.current[m];
    known.current[m] = last.run;
    void acts.current.runResult(m, last.run).then(
      (result) => latest.current.landed(m, result, using),
      (e: Error) => {
        if (known.current[m] === last.run) known.current[m] = was; // asked for again as the connection is back
        patch(m, { error: (last.mine === false ? `${last.who?.name}'s run: ` : "") + e.message });
      },
    );
  };

  /** What of `m`'s plots there is to keep of a run that makes room for another. */
  const picked = (m: string) => plotsOf(m).flatMap(allNames);
  /** A run's results in its model's session. `using`: the overrides of this window's own run, whose figure opens; null for
   *  one it didn't ask for. Answers whether it is a new run: a Re-simulate whose changes OpenModelica left out is the one
   *  before over again (articula#633). */
  const landed = (m: string, result: Run, using: Overrides | null): boolean => {
    const { kept } = result;
    const isNew = !kept || kept.run !== known.current[m] || !using;
    if (kept) known.current[m] = Math.max(kept.run, known.current[m] ?? 0);
    if (kept && !lists.current[m]?.some((r) => r.run === kept.run))
      lists.current[m] = [...(lists.current[m] ?? []), kept];
    patch(m, (s) => {
      const list = kept && !s.list.some((r) => r.run === kept.run) ? [...s.list, kept] : s.list;
      // those pinned stay in the figure
      const stay =
        figureOpen && m === view ? s.figure.picked.filter((n) => list.some((r) => r.run === n && r.pinned)) : [];
      return {
        ...inPlace(s, withBuildSaid(s.run, result), picked(m)),
        list,
        open: kept?.run ?? 0,
        ...(kept && (isNew || !s.figure.picked.includes(kept.run))
          ? { figure: choose(stay.length ? s.figure : NO_FIGURE, [...stay, kept.run]) }
          : {}),
        ...(result.rebuilt !== false && using && own ? { built: shape } : {}),
        ran: tookOf(using ?? {}, result.unused),
        error: "",
      };
    });
    setRunVersion((v) => v + 1);
    if (shownModel.current === m) {
      onRun?.(withBuildSaid(sessions[m]?.run, result));
      const failure = failureOf(result);
      if (failure) onStop?.(failure);
      if (using) setOther(null), setFigureOpen(true);
    }
    plotSome(m, result.names);
    return isNew;
  };
  /** A first run plots a few variables, so there is something to look at. What was chosen stays, whatever the run has:
   *  but for a model's only run, when it has none of what was chosen another day, or in another folder. */
  const plotSome = (m: string, names: string[]) => {
    const now = m === view ? plots : plotsOf(m);
    const at = m === view ? now.indexOf(plot) : 0;
    const only = (lists.current[m]?.length ?? 0) < 2;
    if (only ? now[at].picks.some((n) => names.includes(n)) : now[at].picks.length) return;
    const next = now.map((p, i) =>
      i === at ? { ...p, picks: defaultPicks(names, p.kind === "xy" ? 2 : 3), also: undefined } : p,
    );
    writeStored(`articula.plots:${m}`, next);
    if (m === view) setPlotsState(next);
  };
  /** The runs of `m` that the figure is to show, beside the diagram; none closes it. The variables and the parameters are
   *  the newest one's from then on, but for the parameters changed since. */
  const pickRuns = (m: string, runs: number[]) => {
    const kept = (lists.current[m] ?? []).filter((r) => runs.includes(r.run));
    const last = kept.at(-1);
    if (!last) return setFigureOpen(false);
    const n = last.run;
    setOther(m === target ? null : m);
    setFigureOpen(true);
    const took = numbers(last.over);
    const same = sessions[m]?.run?.kept?.run === n;
    patch(m, (s) => ({
      figure: choose(
        s.figure,
        kept.map((r) => r.run),
      ),
      open: n,
      ran: took,
      over: movedTo(took, s.over, s.ran),
      error: "",
    }));
    if (same) return;
    void acts.current.runResult(m, n).then(
      (result) => latest.current.arrived(m, n, result),
      (e: Error) => patch(m, { error: e.message }),
    );
  };
  const arrived = (m: string, n: number, result: Run) => {
    if (sessions[m]?.open !== n) return; // another was opened meanwhile
    patch(m, (s) => inPlace(s, result, picked(m)));
    if (shownModel.current === m) onRun?.(result);
    plotSome(m, result.names);
  };
  /** Runs deleted, for everybody, until Undo in the toast brings them back. */
  const remove = (m: string, numbers: number[]) => {
    const failed = (e: Error) => patch(m, { error: e.message });
    const said =
      numbers.length === 1
        ? toast("articula.msg.run-deleted", { run: numbers[0], model: m })
        : toast("articula.msg.runs-deleted", { count: numbers.length, model: m });
    const pinsStay = lists.current[m]?.some((r) => r.pinned && !numbers.includes(r.run));
    const detail = numbers.length > 1 && pinsStay ? "Those pinned are kept" : undefined;
    const undo = () => void acts.current.removeRuns(m, numbers, true).catch(failed);
    void acts.current
      .removeRuns(m, numbers)
      .then(() => void onToast?.({ ...said, detail, actions: [{ label: "Undo", run: undo }] }), failed);
  };
  // a large run takes a while to be written: its pin shows at once
  const [pinning, setPinning] = useState<Record<string, boolean>>({});
  const pin = (m: string, n: number, pinned: boolean) => {
    const id = `${m} ${n}`;
    setPinning((all) => ({ ...all, [id]: pinned }));
    void acts.current
      .pinRun(m, n, pinned)
      .catch((e: Error) => patch(m, { error: e.message }))
      .finally(() => setPinning(({ [id]: _, ...rest }) => rest));
  };
  useEffect(() => ask(), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => newest(target), [target]); // eslint-disable-line react-hooks/exhaustive-deps
  // the curves the shown plot needs of the runs before; each is asked for once
  const askedFor = useRef(new Set<string>());
  useEffect(() => {
    if (!figureShown) return;
    // where a run lacks a variable, what another version of the model had tells which of its names are new
    const toTell = missing(
      plot,
      runs.filter((r) => seen.figure.picked.includes(r.id)),
    )
      .filter((m) => !runs.some((r) => r.names?.includes(m.name)))
      .flatMap((m) => ofOtherVersions(runs, m.runs).find((n) => !runs.find((r) => r.id === n)?.names) ?? [])
      .map((run) => ({ run, names: [], about: true }));
    for (const { run: n, names, about } of [...lacking(plot, runs, seen.figure, seen.open), ...toTell]) {
      const id = (name: string) => `${view} ${n} ${name}`;
      const first = about && !askedFor.current.has(id(""));
      const wanted = names.filter((name) => !askedFor.current.has(id(name)));
      if (!wanted.length && !first) continue;
      const asked = [...wanted, ...(first ? [""] : [])].map(id);
      for (const one of asked) askedFor.current.add(one);
      void acts.current.runCurves(view, n, wanted, first).then(
        (got) =>
          patch(view, (s) => ({
            read: { ...s.read, [n]: { ...s.read[n], ...got, series: { ...s.read[n]?.series, ...got.series } } },
          })),
        () => {
          for (const one of asked) askedFor.current.delete(one); // the connection was lost, or the run is gone
        },
      );
    }
  }, [plot, runs, seen.figure, view, figureShown]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Simulate (a rebuild), or Re-simulate (`rerun`): the built model again with the overrides, no compile. */
  const go = async (rerun = false) => {
    const m = target; // the reply goes to the model that ran, whichever tab is up by then
    if (waits) return patch(m, { error: waits });
    const t = Number(stop);
    if (!(t > 0)) return patch(m, { error: "stop time must be above 0" });
    const mine = ++ticket.current;
    const since = Date.now();
    asking.current.push(m);
    stoppedBy.current = "";
    const using = own ? over : {};
    const overrides = { ...overridesOf(solver.override), ...using };
    const going = { run: sessions[m]?.next ?? 1, over: overrides, since, stage: "starting", stop: t };
    patch(m, { going, error: "" });
    onStop?.(null);
    const id = (toastId.current = onToast?.({
      ...toast(rerun ? "articula.msg.resimulating" : "articula.msg.simulating", { model: target, stop: t }),
      state: "working",
    }));
    const onStage = (stage: string, time?: number) =>
      mine === ticket.current && patch(m, ({ going }) => ({ going: going && { ...going, stage, time } }));
    // it was asked to stop elsewhere: by somebody else, who is named, or in another window of this person
    const stopped = () =>
      stoppedBy.current
        ? toast("articula.msg.run-stopped-by", { who: stoppedBy.current, model: m })
        : toast("articula.msg.simulation-cancelled");
    try {
      const result = await actions.simulate(
        t,
        Object.fromEntries(Object.entries(stimuli).filter(([n]) => inputs.includes(n))),
        solver,
        onStage,
        target,
        { overrides, rerun },
      );
      if (mine !== ticket.current) return;
      const isNew = latest.current.landed(m, result, using);
      if (result.failure?.kind === "stopped") onToast?.({ id, ...stopped() });
      else if (result.failure) {
        const words = stopWords(result.failure);
        onToast?.({
          id,
          ...toast("articula.msg.run-stopped", {
            model: target,
            head: words.head.toLowerCase().replace(/^simulation /, ""),
            text: result.failure.text,
          }),
        });
      } else if (result.unused?.length) {
        const why = result.unused.map((u) => (result.unused!.length > 1 ? `${u.name}: ${u.why}` : u.why));
        onToast?.({
          id,
          ...toast("articula.msg.values-unused", {
            model: target,
            values: unusedValues(result.unused),
            why: [...why, ...(isNew ? [] : ["nothing else changed, so the run before stays"])].join("; "),
          }),
        });
      } else {
        onToast?.({
          id,
          ...toast(result.rebuilt === false ? "articula.msg.resimulated" : "articula.msg.simulated", {
            model: target,
            count: result.names.length - 1,
            ms: Date.now() - since,
          }),
        });
      }
    } catch (e) {
      if (mine !== ticket.current) return;
      if (stoppedBy.current) {
        return void onToast?.({ id, ...stopped() });
      }
      const why = explainOmcError((e as Error).message);
      patch(m, { error: why });
      onToast?.({
        id,
        ...toast("articula.msg.simulate-failed", { model: target, why: why || "the Console has omc's messages" }),
        ...((e as { help?: string }).help ? { help: (e as { help?: string }).help } : {}),
      });
    } finally {
      asking.current.splice(asking.current.indexOf(m), 1);
      patch(m, (s) => (s.going?.since === since ? { going: null } : {}));
      // one that somebody else's window ran meanwhile, or this one's own that was stopped here
      latest.current.newest(m, mine === ticket.current ? null : using);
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
    if (first)
      last.current = {
        n: r.n,
        run: sessions[r.model]?.next ?? 1,
        since: Date.now() - Math.round((r.seconds ?? 0) * 1000),
      };
    const { run, since } = last.current;
    if (!runEnded(r)) {
      // as it starts, the model's last failure makes room for it
      if (first && isOpen(r.model)) {
        patch(r.model, { error: "" });
        if (shownModel.current === r.model) onStop?.(null);
      }
      return setHeard({ ...r, run, since });
    }
    setHeard(null);
    if (!isOpen(r.model)) return;
    const whose = r.mine ? "" : `${r.who.name}'s run: `;
    if (r.stage === "cancelled" && r.mine && r.stoppedBy)
      onToast?.(toast("articula.msg.run-stopped-by", { who: r.stoppedBy.name, model: r.model }));
    if (r.stage === "failed") patch(r.model, { error: whose + explainOmcError(r.error ?? "") });
    // done: it is in the model's list by now, and read from there
  };
  // somebody else's run: stopping it asks first. The question goes when the run does.
  const [question, setQuestion] = useState<{ n: number; ask: Ask } | null>(null);
  // the connection was lost with a run watched: nobody here can say how it goes, so it stops turning. Back, the server
  // says it when it goes still (hear), and one that ended meanwhile is in the list, this window's own too
  const line = (up: boolean) => {
    if (up) return ask();
    setHeard(null);
    setQuestion(null);
  };
  const cancelHeard = ({ n, model: m, who, mine }: Heard) => {
    if (mine) return void actions.cancelSimulate(); // another window of this person
    const ask: Ask = {
      title: `${who.name} is simulating ${m}. Stop it?`,
      help: HELP.simulate,
      ok: "Stop",
      danger: true,
      run: () => void acts.current.cancelSimulate(n),
    };
    setQuestion({ n, ask });
  };
  /** Stop omc's compile or the model's executable: what the run had calculated is in the list as its reply comes. */
  const cancel = () => {
    if (watched) return cancelHeard(watched);
    ticket.current++;
    setSessions((all) =>
      Object.fromEntries(
        Object.entries(all).map(([k, s]) => [k, s.going ? { ...s, going: { ...s.going, stopping: true } } : s]),
      ),
    );
    if (toastId.current !== undefined)
      onToast?.({ id: toastId.current, ...toast("articula.msg.simulation-cancelled") });
    void actions.cancelSimulate();
  };
  // Run ▸ Simulate (Ctrl+Enter) and Run ▸ Cancel simulation reach here as events, like the solver's.
  const latest = useRef({ go, cancel, hear, line, landed, listed, newest, arrived, running: false });
  latest.current = { go, cancel, hear, line, landed, listed, newest, arrived, running };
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

  // the models' runs: the one to simulate first, then the others by their newest
  const says = ({ stage, since, stop, time }: { stage: string; since: number; stop: number; time?: number }) =>
    time === undefined ? `${stage}… ${((now - since) / 1000).toFixed(1)} s` : howFar(time, stop);
  const goingOf = (m: string): RunGroup["going"] => {
    const { going, list } = sessions[m] ?? NO_SESSION;
    if (going && !list.some((r) => r.run === going.run))
      return {
        run: going.run,
        words: overWords(going.over) || "as the model",
        ...(going.stopping ? { says: "stopping…" } : { says: says(going), onStop: cancel }),
      };
    if (heard?.model !== m || ownRunning) return undefined;
    return { run: heard.run, words: heard.who.name, says: says(heard), onStop: () => cancelHeard(heard) };
  };
  const newestAt = (m: string) => sessions[m]?.list.at(-1)?.at ?? 0;
  const others = Object.keys(sessions).sort((a, b) => newestAt(b) - newestAt(a));
  const groups = [...new Set([target, ...(heard ? [heard.model] : []), ...others])]
    .map(
      (m): RunGroup => ({
        model: m,
        runs: (sessions[m]?.list ?? []).map((r) => ({ ...r, pinned: pinning[`${m} ${r.run}`] ?? r.pinned })),
        going: goingOf(m),
        picks: allNames((m === view ? plots : plotsOf(m))[0]),
      }),
    )
    .filter((g) => g.runs.length || g.going);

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
          options={models.map((m) => ({ value: m, label: m }))}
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
        heard?.n === question.n &&
        createPortal(<AskDialog ask={question.ask} onClose={() => setQuestion(null)} />, document.body)}
      {solverOpen && (
        <SolverSettings
          title="Simulation setup"
          intro={`omc's integrator for ${target}.`}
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
              {keep ? (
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
      {figure?.slot &&
        createPortal(
          <FigurePanel
            {...figure.panel}
            width={figure.width}
            away={!figureShown}
            model={view}
            rows={rows}
            runs={runs}
            figure={seen.figure}
            names={seen.run?.kept?.run === seen.open ? seen.run?.names : undefined}
            failure={seen.run?.kept?.run === seen.open ? failureOf(seen.run) : undefined}
            plots={plots}
            cur={cur}
            onPlots={setPlots}
            onCur={setCur}
            onPick={(runs) => pickRuns(view, runs)}
            onUse={swap}
            onChoose={setSwapFor}
            onOpenLine={onOpenLine}
            onClose={() => setFigureOpen(false)}
          />,
          figure.slot,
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
      {groups.length > 0 && (
        <RunCards
          groups={groups}
          shown={target}
          open={figureShown ? { model: view, figure: seen.figure } : null}
          read={(m, n, name) => acts.current.runPicture(m, n, name)}
          onPick={pickRuns}
          onPin={mayRun && mayPin ? pin : undefined}
          onRemove={mayRun ? remove : undefined}
        />
      )}
      <Variables
        run={seen.run}
        picks={picks}
        lost={lost}
        swap={swapFor ? { name: swapFor, onCancel: () => setSwapFor(null) } : undefined}
        coloured={rows.length < 2}
        onPick={(n) => {
          if (swapFor) return swap(swapFor, n);
          setPlot(pick(plot, plot.picks[picks.indexOf(n)] ?? n));
          // there is somewhere to see it
          if (!figureShown && !picks.includes(n)) pickRuns(view, rows.length ? seen.figure.picked : [seen.open]);
        }}
      >
        {run && own && !other && (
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
