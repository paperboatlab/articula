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
  withoutOmcOwn,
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
  badOverride,
  DEFAULTS,
  fromAnnotations,
  loadSolver,
  LOGS,
  notKept,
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
import { type KeptRun, type KeptRuns, type Of, runEnded, type SharedRun } from "../omc/omc.ts";
import { HELP, toast } from "../shell/docs.ts";
import { useGuestWhy } from "../shell/guest.ts";

/** How many of a run's messages are kept: the oldest goes. As many as the server keeps (simulate.cpp). */
const SAID = 200;
const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

type Run = Awaited<ReturnType<Actions["simulate"]>>;

type Overrides = Record<string, number>;

/** The parameters a run can override: the model's numeric top-level ones. */
export const overridable = (model: StudioModel) =>
  model.params.filter((p): p is Extract<Param, { type: "number" }> => p.type === "number");

/** A parameter's value as the model has it written, to compare a run's with (runWords.ts): a string is in quotes, and
 *  anything else in words, an expression say, has no value here. */
const writtenNow = (p: Param) => {
  if (p.type !== "text") return p.default;
  try {
    const said: unknown = JSON.parse(p.default);
    return typeof said === "string" ? said : null;
  } catch {
    return null;
  }
};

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
  const bad = badOverride(v.override);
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
            bad
              ? `name = number, comma-separated: ${bad} isn't`
              : "-override, for every run of this setup: alpha0=0.1, k=2"
          }
        >
          <label className={`well${bad ? " error" : ""}`}>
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
  setup,
  had,
  onChange,
  onKeep,
}: {
  params: ReturnType<typeof overridable>;
  /** The overrides set by hand for the next run. */
  now: Overrides;
  /** Those that the setup gives every run. */
  setup: Overrides;
  /** What they had in the open run, as it was kept with that one. */
  had: KeptRun["values"];
  onChange: (name: string, value: number | undefined) => void;
  onKeep?: (name: string, value: number) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!params.length) return null;
  // the list says what the next run takes, and what the open one had where that was another value
  const rows = params.map((p) => {
    const base = setup[p.id] ?? p.default,
      value = now[p.id] ?? base,
      was = had?.[p.id] ?? value;
    return { p, base, value, was, diff: was !== value };
  });
  const changed = rows.filter((r) => r.diff).length;
  return (
    <VariableGroup title="Parameters" detail={changed ? `${changed} changed` : params.length}>
      {rows.map(({ p, base, value, was, diff }) => {
        return (
          <VariableRow
            key={p.id}
            name={p.id}
            type={["number", p.unit, now[p.id] !== undefined && "this run only"].filter(Boolean).join(" · ")}
            value={
              <>
                {diff && <s className="was">{typeof was === "number" ? fmt(was) : String(was)}</s>}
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
                onChange={(v) => onChange(p.id, v === base ? undefined : v)}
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
                  {setup[p.id] === undefined ? "The model's" : "The setup's"} {fmt(base)}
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
  /** The next tick takes the place of a variable that a run lacks: `of` that run, whose variables are listed then. */
  swap?: { name: string; of?: Pick<Kept, "names" | "series">; onCancel: () => void };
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
  const has = swap?.of?.names ? { names: swap.of.names, series: swap.of.series } : run;
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = has.names.filter((n) => n !== "time" && words.every((w) => n.toLowerCase().includes(w)));
  const groups = new Map<string, string[]>();
  for (const n of shown) groups.set(groupOf(n), [...(groups.get(groupOf(n)) ?? []), n]);
  const last = (n: string) => {
    const v = has.series[n];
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
        {last(n) !== undefined && <span className="vv">{fmt(last(n))}</span>}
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
          placeholder={`Filter ${has.names.length - 1} variables`}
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
  /** What the program of the run asked for here says, the newest of it: as it goes, and after it came to nothing. Null
   *  once it is a run of its own, which has it. */
  said: Message[] | null;
  /** The stop time typed for it, over the one its experiment(StopTime) had then: it counts until that changes. */
  stop?: { typed: string; over: number };
  /** The model's name, as the server's list of its runs says it: the model needn't be open. */
  name?: string;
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
  said: null,
};
/** Another person's run on its way in a shared hub, or one's own from another window, with its number. */
type Heard = SharedRun & { run: number; since: number };
/** What a kept run gives the next one: the values that a person set for it, of those the parameters here can have. The
 *  others were the setup's, which the next run takes as it is by then. */
const byHand = ({ over, values, hand = [] }: KeptRun): Overrides =>
  Object.fromEntries(
    hand.flatMap((k) => {
      const v = over[k] ?? values?.[k]; // one that was what the model has is in no `over`
      return typeof v === "number" ? [[k, v]] : [];
    }),
  );
/** The failure that a run is told by; none for one that a person stopped. */
const failureOf = (run: Run | null) => (run?.failure && run.failure.kind !== "stopped" ? run.failure : undefined);

/** `s` with another run in the place of the open one, of which the plotted curves stay. */
const inPlace = (s: Session, run: Run, picked: string[]): Partial<Session> => ({
  run,
  ...(s.run?.kept && s.run.kept.run !== run.kept?.run
    ? { read: { ...s.read, [s.run.kept.run]: only(s.run, picked) } }
    : {}),
});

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
  onExportRun,
  onSaid,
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
  unbalanced,
  inView = true,
}: {
  /** The figure of the open run: its place beside the diagram, its panel in the window's row, and what hears whether it
   *  is there. */
  figure?: {
    slot: HTMLElement | null;
    panel: ReturnType<ReturnType<typeof usePanelFit>["panel"]>;
    width: number;
    onShown: (shown: boolean) => void;
    /** It comes out (layout.ts `bringFigure`). */
    bring: (inList: boolean) => void;
  };
  /** The Icon tab shows: the figure waits. */
  icon?: boolean;
  /** Whether the pane can be seen: false in a folded panel, behind the icon tools and with the focus on Source. */
  inView?: boolean;
  /** The notch's check found that the model isn't balanced: an output wired to nothing may be why. */
  unbalanced?: boolean;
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
  /** The run that Export writes: the shown model's open one, or its newest while none is open. */
  onExportRun?: (run: Run | null) => void;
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
  const runOff = useGuestWhy("simulate"); // and who may not run code stops nobody's run
  const mayRun = !runOff;
  const kept = keyOf(picked);
  takeOver(name, kept);
  // each model's runs, overrides and last error (articula#146), by its file: a run's reply lands in the model it ran, and
  // a tab shows its own
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const patch = (m: string, p: Partial<Session> | ((s: Session) => Partial<Session>)) =>
    setSessions((all) => {
      const s = all[m] ?? NO_SESSION;
      return { ...all, [m]: { ...s, ...(typeof p === "function" ? p(s) : p) } };
    });
  const session = sessions[target] ?? NO_SESSION;
  const { run, over, ran, built: builtShape, error, said } = session;
  /** The model of a session: an open one, or one that has runs and isn't. */
  const modelAt = (m: string): Open => {
    const name = sessions[m]?.name ?? m;
    return [model, ...models].find((o) => idOf(o) === m) ?? (name === m ? { name } : { file: m, name });
  };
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
      // the server has said by now which runs the file has where it is
      const list = lists.current[files[1]];
      setSessions((all) => {
        const now = rekeyed(all, files);
        return list ? { ...now, [files[1]]: { ...NO_SESSION, ...now[files[1]], list } } : now;
      });
      known.current = rekeyed(known.current, files);
      lists.current = rekeyed(lists.current, files);
      if (list) lists.current[files[1]] = list;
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
    // one that the next run refuses, or reads only a part of, stays in this browser: the model isn't given what it can't
    // run with, and keeps what it says
    if (!keep || !own || readOnly || notKept(solver)) return;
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
  // the model whose run shows: another than the one to simulate, once a card of it is opened
  const [other, setOther] = useState<string | null>(null);
  const [figureOpen, setFigureOpen] = useState(false);
  // with its figure closed there is no other one in view
  const view = (figureOpen && other) || target;
  const seen = sessions[view] ?? NO_SESSION;
  const runs = useMemo(() => forFigure(seen), [seen.run, seen.list, seen.read]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = seen.list.filter((r) => seen.figure.picked.includes(r.run));
  const figureShown = figureOpen && !icon && rows.length > 0;
  /** A figure that a narrow window has folded comes out. `inList`: without taking the pane's place. */
  const bringOut = (inList: boolean) => figure?.bring(inList);
  const pane = useRef<HTMLElement>(null);
  /** The caret stands in a field of the pane. */
  const typing = () =>
    !!pane.current?.contains(document.activeElement) &&
    !!document.activeElement?.matches("input:not([type=checkbox], [type=radio]), textarea");
  const onFigure = figure?.onShown;
  useLayoutEffect(() => onFigure?.(figureShown), [figureShown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onFigure?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const setOver = (f: (o: Overrides) => Overrides) => patch(target, (s) => ({ over: f(s.over) }));
  // omc runs one model at a time: Stop shows on every tab while one runs
  const ownRunning = Object.values(sessions).some((s) => s.going && !s.going.stopping);
  // a shared hub's run this window didn't ask for (another person's, or one's own from another window), watched while
  // its model is open here; this window's own is go()'s
  const [heard, setHeard] = useState<Heard | null>(null);
  const last = useRef<{ n: number; run: number; since: number; at: Open }>({
    n: 0,
    run: 0,
    since: 0,
    at: { name: "" },
  });
  /** The model that a shared run is of. */
  const modelOf = (r: SharedRun): Open => (last.current.n === r.n ? last.current.at : { file: r.file, name: r.model });
  const isOpen = (at: Open) => [model, ...models].some((o) => idOf(o) === idOf(at));
  const watched = !ownRunning && heard && isOpen(modelOf(heard)) ? heard : null;
  const owner: NotchOwner | null = watched && {
    name: watched.who.name,
    color: watched.who.color,
    label: watched.mine ? "Your run" : `${watched.who.name}'s run`,
  };
  const running = ownRunning || !!watched;
  const now = useTicker(running || !!heard);
  // the models this window's runs on their way are of, and who else stopped one
  const asking = useRef<Open[]>([]);
  const stoppedBy = useRef("");
  // the Messages list, the notch, the 3D view and Export have the shown model's run; one that ends under another tab keeps to its own
  const shownModel = useRef(target);
  shownModel.current = target;
  useEffect(() => {
    setOther(null);
    onStop?.(failureOf(run) ?? null);
    onRun?.(run);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  // a run's results: asked for once, however many wait for one that is on its way
  const reading = useRef(new Map<string, Promise<Run>>());
  const resultOf = (m: string, n: number) => {
    const id = `${m} ${n}`;
    const asked = reading.current.get(id) ?? acts.current.runResult(m, n).finally(() => reading.current.delete(id));
    reading.current.set(id, asked);
    return asked;
  };
  // Export writes the open run, or the newest while none is open, whichever card was opened last. One behind the Icon
  // tab, where the figure waits, is still open.
  const ofShown = sessions[target] ?? NO_SESSION;
  const onCard = figureOpen && rows.length > 0 && view === target;
  const exported = onCard ? ofShown.open : ofShown.list.at(-1)?.run;
  // the runs asked for here that have ended: what was left to one of them is looked for again
  const [ended, setEnded] = useState(0);
  // another model is shown: Export has nothing until that one's run is there
  useEffect(() => void onExportRun?.(null), [target]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const loaded = ofShown.run;
    // a result that couldn't be kept has no number, and is the newest there is
    if (!exported || (loaded && (!loaded.kept || loaded.kept.run === exported))) return onExportRun?.(loaded);
    // an open card asked for its own, and this window's run brings its result
    if (!onExportRun || onCard || asking.current.some((at) => idOf(at) === target)) return;
    let live = true;
    void resultOf(target, exported).then(
      (result) => live && onExportRun(result),
      () => undefined, // gone meanwhile: the list that says so comes
    );
    return () => void (live = false);
  }, [target, exported, onCard, ofShown.run, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  // a run that goes, or came to nothing, leaves no warnings of the one before it
  useEffect(() => onSaid?.(said ?? [...runSaid(run), ...(run?.said ?? [])]), [target, run, said]); // eslint-disable-line react-hooks/exhaustive-deps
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
  /** The curves asked for, each as "model run name". */
  const askedFor = useRef(new Set<string>());
  // the plots, kept per model (articula#119): a tab each; the first one's picks were the one plot's (articula.plot:)
  const plotsAt = (m: string) => `articula.plots:${keyOf(modelAt(m))}`;
  const key = plotsAt(view);
  const plotsOf = (m: string): Plot[] =>
    withoutOmcOwn(
      readStored(plotsAt(m), isPlots) ?? [
        { name: "Plot 1", kind: "time", picks: readStored(`articula.plot:${keyOf(modelAt(m))}`, isList) ?? [] },
      ],
    );
  const [plots, setPlotsState] = useState<Plot[]>(() => plotsOf(view));
  const [cur, setCur] = useState(0);
  useEffect(() => (setPlotsState(plotsOf(view)), setCur(0)), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // a plot whose variables a person changes is theirs from then on
  const setPlots = (p: Plot[]) => {
    const next = p.map((x) => (x.auto && !plots.some((was) => was.picks === x.picks) ? { ...x, auto: undefined } : x));
    setPlotsState(next);
    writeStored(key, next);
  };
  const plot = plots[Math.min(cur, plots.length - 1)];
  const setPlot = (p: Plot) => setPlots(plots.map((x) => (x === plot ? p : x)));
  // the open run's names of what the plot has, and what it lacks
  const picks = plot.picks.map((n) => (seen.run ? nameIn(seen.run, plot, n) : n));
  const lost = seen.run && !plot.auto ? plot.picks.filter((n, i) => n && !picks[i]) : [];
  // one that filled itself takes what the open run has, when that lacks one of its variables
  useEffect(() => {
    const names = seen.run?.names;
    if (!plot.auto || !names || plot.picks.every((n, i) => !n || picks[i])) return;
    const filled = { ...plot, picks: defaultPicks(names, plot.kind === "xy" ? 2 : 3), also: undefined };
    const next = plots.map((x) => (x === plot ? filled : x));
    setPlotsState(next);
    writeStored(key, next);
  }, [seen.run, plot]); // eslint-disable-line react-hooks/exhaustive-deps
  // the variable that the next tick takes the place of
  const [swapFor, setSwapFor] = useState<string | null>(null);
  useEffect(() => setSwapFor(null), [view, cur, seen.open]);
  // Choose… lists what the run has that lacks the variable, the newest of those that do
  const short = swapFor
    ? missing(
        plot,
        runs.filter((r) => rows.some((x) => x.run === r.id && x.rows && seen.figure.picked.includes(r.id))),
      ).find((m) => m.name === swapFor)
    : undefined;
  const without = runs.find((r) => r.id === short?.runs.at(-1));
  const swap = (name: string, by: string) => (setPlot(putFor(plot, name, by)), setSwapFor(null));

  useEffect(() => {
    onRunningChange?.(ownRunning);
    return () => onRunningChange?.(false);
  }, [ownRunning, onRunningChange]);
  useEffect(() => {
    onWatch?.(owner);
    return () => onWatch?.(null);
  }, [watched?.n, onWatch]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The runs of `m` as the server keeps them now. */
  const listed = (m: string, { model: name, runs: now, next }: KeptRuns) => {
    lists.current[m] = now;
    const has = (run: number | undefined) => now.some((r) => r.run === run);
    // what was read of a run that goes goes with it, below: brought back, its curves are asked for again
    for (const id of askedFor.current)
      if (id.startsWith(`${m} `) && !has(Number(id.slice(m.length + 1).split(" ")[0]))) askedFor.current.delete(id);
    const { open = 0, figure: was = NO_FIGURE } = sessions[m] ?? {};
    const lost = !!open && !has(open); // it was deleted, or made room for a new one
    const left = was.picked.filter(has);
    if (lost) known.current[m] = 0;
    // the one stopped before it took the number of the one that goes
    const later = asking.current.filter((at) => idOf(at) === m).length > 1;
    patch(m, (s) => ({
      name: name ?? s.name,
      list: now,
      next,
      going: s.going && later ? { ...s.going, run: next } : s.going,
      read: Object.fromEntries(Object.entries(s.read).filter(([n]) => has(Number(n)))),
      figure: choose(s.figure, s.figure.picked.filter(has)),
      ...(lost ? { run: null, open: 0 } : {}),
      // with no run left, none shows what was changed: it goes with them, and a card brought back has its own
      ...(now.length || s.going ? {} : { over: {}, ran: {} }),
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
   *  other is open. The others of this window come with their answer. */
  const newest = (m: string) => {
    const last = lists.current[m]?.at(-1);
    if (!last || m !== target || asking.current.some((at) => idOf(at) === m) || last.run <= (known.current[m] ?? 0))
      return;
    const open = sessions[m]?.open;
    if (figureOpen && view === m && lists.current[m].some((r) => r.run === open)) return;
    const was = known.current[m];
    known.current[m] = last.run;
    const at = onItsWay(modelAt(m));
    void resultOf(m, last.run)
      .then(
        (result) => latest.current.landed(idOf(at), result, null),
        (e: Error) => {
          if (known.current[idOf(at)] === last.run) known.current[idOf(at)] = was; // asked for again as the connection is back
          patch(idOf(at), { error: (last.mine === false ? `${last.who?.name}'s run: ` : "") + e.message });
        },
      )
      .finally(() => going.current.delete(at));
  };

  /** What of `m`'s plots there is to keep of a run that makes room for another. */
  const picksOf = (m: string) => plotsOf(m).flatMap(allNames);
  /** `inPlace`; the curves that this trims of the run before are asked for again once a plot needs them. */
  const replaced = (m: string, s: Session, run: Run): Partial<Session> => {
    const next = inPlace(s, run, picksOf(m));
    const was = s.run?.kept?.run;
    const left = was === undefined ? undefined : next.read?.[was]?.series;
    if (left) {
      const of = `${m} ${was} `; // and nothing more: what the run is about, which stays
      for (const id of askedFor.current)
        if (id.startsWith(of) && id !== of && !left[id.slice(of.length)]) askedFor.current.delete(id);
    }
    return next;
  };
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
        ...replaced(m, s, withBuildSaid(s.run, result)),
        list,
        open: kept?.run ?? 0,
        // somebody else's run opens no figure, and none comes up with it on another tab: the next tick takes it there
        ...(!using && !(figureOpen && m === view && s.figure.picked.length)
          ? { figure: NO_FIGURE }
          : kept && (isNew || !s.figure.picked.includes(kept.run))
            ? { figure: choose(stay.length ? s.figure : NO_FIGURE, [...stay, kept.run]) }
            : {}),
        ...(result.rebuilt !== false && using && own ? { built: shape } : {}),
        ran: tookOf(using ?? {}, result.unused),
        error: "",
        said: null,
      };
    });
    setRunVersion((v) => v + 1);
    if (shownModel.current === m) {
      onRun?.(withBuildSaid(sessions[m]?.run, result));
      const failure = failureOf(result);
      if (failure) onStop?.(failure);
      if (using) setOther(null), setFigureOpen(true), bringOut(typing());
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
    if (only ? allNames(now[at]).some((n) => names.includes(n)) : now[at].picks.length) return;
    const next = now.map((p, i) =>
      i === at ? { ...p, picks: defaultPicks(names, p.kind === "xy" ? 2 : 3), also: undefined, auto: true } : p,
    );
    writeStored(plotsAt(m), next);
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
    const took = byHand(last);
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
      said: null,
    }));
    if (same) return;
    void resultOf(m, n).then(
      (result) => latest.current.arrived(m, n, result),
      (e: Error) => patch(m, { error: e.message }),
    );
  };
  const arrived = (m: string, n: number, result: Run) => {
    if (sessions[m]?.open !== n) return; // another was opened meanwhile
    patch(m, (s) => replaced(m, s, result));
    if (shownModel.current === m) onRun?.(result);
    plotSome(m, result.names);
  };
  /** Runs deleted, for everybody, until Undo in the toast brings them back. */
  const remove = (m: string, numbers: number[]) => {
    const failed = (e: Error) => patch(m, { error: e.message });
    const { name } = modelAt(m);
    const said =
      numbers.length === 1
        ? toast("articula.msg.run-deleted", { run: numbers[0], model: name })
        : toast("articula.msg.runs-deleted", { count: numbers.length, model: name });
    const pinsStay = lists.current[m]?.some((r) => r.pinned && !numbers.includes(r.run));
    const detail = numbers.length > 1 && pinsStay ? "Those pinned are kept" : undefined;
    void acts.current.removeRuns(m, numbers).then((lost) => {
      // a pinned run whose results file was gone has nothing to bring back
      const back = numbers.filter((n) => !lost?.includes(n));
      const undo = () => void acts.current.removeRuns(m, back, true).catch(failed);
      onToast?.({ ...said, detail, ...(back.length ? { actions: [{ label: "Undo", run: undo }] } : {}) });
    }, failed);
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
      const at = onItsWay(modelAt(view));
      void acts.current
        .runCurves(view, n, wanted, first)
        .then(
          (got) =>
            patch(idOf(at), (s) => ({
              read: { ...s.read, [n]: { ...s.read[n], ...got, series: { ...s.read[n]?.series, ...got.series } } },
            })),
          () => {
            for (const one of asked) askedFor.current.delete(one); // the connection was lost, or the run is gone
          },
        )
        .finally(() => going.current.delete(at));
    }
  }, [plot, runs, seen.figure, view, figureShown]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Simulate (a rebuild), or Re-simulate (`rerun`): the built model again with the overrides, no compile. */
  const go = async (rerun = false) => {
    if (latest.current.running) return; // one at a time, by whatever it was asked
    // the reply goes to the model that ran, whichever tab is up by then, and wherever its file is
    if (waits) return patch(target, { error: waits });
    const t = Number(stop);
    if (!(t > 0)) return patch(target, { error: "stop time must be above 0" });
    const mine = ++ticket.current;
    const since = Date.now();
    const at = onItsWay(picked);
    asking.current.push(at);
    stoppedBy.current = "";
    const using = own ? over : {};
    const overrides = { ...overridesOf(solver.override), ...using };
    const goes = { run: session.next, over: overrides, since, stage: "starting", stop: t };
    patch(target, { going: goes, error: "", said: [] });
    onStop?.(null);
    const id = (toastId.current = onToast?.({
      ...toast(rerun ? "articula.msg.resimulating" : "articula.msg.simulating", { model: name, stop: t }),
      state: "working",
    }));
    const onStage = (stage: string, more: Message[] = [], time?: number) =>
      patch(idOf(at), ({ going: g, said }) => ({
        ...(mine === ticket.current && g ? { going: { ...g, stage, time: time ?? g.time } } : {}),
        // its last words may come after Stop
        ...(more.length && g?.since === since ? { said: [...(said ?? []), ...more].slice(-SAID) } : {}),
      }));
    // it was asked to stop elsewhere: by somebody else, who is named, or in another window of this person
    const stopped = () =>
      stoppedBy.current
        ? toast("articula.msg.run-stopped-by", { who: stoppedBy.current, model: name })
        : toast("articula.msg.simulation-cancelled");
    // what came of it once it was stopped here
    let stopping: Run | undefined;
    try {
      const result = await actions.simulate(
        t,
        Object.fromEntries(Object.entries(stimuli).filter(([n]) => inputs.includes(n))),
        solver,
        onStage,
        of,
        { overrides, hand: Object.keys(using), rerun },
      );
      // a Stop that came as the run was over changed nothing: what is said of it is what happened
      const late = mine !== ticket.current;
      if (late) stopping = result;
      if (late && result.failure?.kind === "stopped") return;
      const isNew = late || latest.current.landed(idOf(at), result, using);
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
        return void onToast?.({ id, ...stopped() });
      }
      const why = explainOmcError((e as Error).message);
      patch(idOf(at), { error: why });
      onToast?.({
        id,
        ...toast("articula.msg.simulate-failed", { model: name, why: why || "the Console has omc's messages" }),
        ...((e as { help?: string }).help ? { help: (e as { help?: string }).help } : {}),
      });
    } finally {
      asking.current.splice(asking.current.indexOf(at), 1);
      going.current.delete(at);
      setEnded((n) => n + 1);
      patch(idOf(at), (s) => (s.going?.since === since ? { going: null } : {}));
      // all runs were deleted while this one went, and it left none: none shows what was set, so it goes too
      if (!stopping?.kept) patch(idOf(at), (s) => (s.list.length || s.going ? {} : { over: {}, ran: {} }));
      // what one that was stopped here had calculated, under its own values: one stopped while it was built has none, and
      // no other run takes them
      if (stopping?.kept && !asking.current.some((x) => idOf(x) === idOf(at)))
        latest.current.landed(idOf(at), stopping, using);
      // one that somebody else's window ran meanwhile
      latest.current.newest(idOf(at));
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
      const at = onItsWay(modelOf(r));
      const since = Date.now() - Math.round((r.seconds ?? 0) * 1000);
      last.current = { n: r.n, run: sessions[idOf(at)]?.next ?? 1, since, at };
    }
    const { run, since, at } = last.current;
    if (!runEnded(r)) {
      // as it starts, the model's last failure makes room for it
      if (first && isOpen(at)) {
        patch(idOf(at), { error: "" });
        if (shownModel.current === idOf(at)) onStop?.(null);
      }
      return setHeard({ ...r, run, since });
    }
    setHeard(null);
    if (!isOpen(at)) return;
    const whose = r.mine ? "" : `${r.who.name}'s run: `;
    if (r.stage === "cancelled" && r.mine && r.stoppedBy)
      onToast?.(toast("articula.msg.run-stopped-by", { who: r.stoppedBy.name, model: r.model }));
    if (r.stage === "failed") patch(idOf(at), { error: whose + explainOmcError(r.error ?? "") });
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
    if (!mayRun) return;
    // one that is over is being read, and will be here: a Stop is nothing to it, and nothing is said
    const own = Object.values(sessions).find((s) => s.going && !s.going.stopping)?.going;
    if ((watched ?? own)?.stage === "reading") return;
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
        ...(going.stopping ? { says: "stopping…" } : { says: says(going), onStop: mayRun ? cancel : undefined }),
      };
    if (!heard || idOf(modelOf(heard)) !== m || ownRunning) return undefined;
    const stop = mayRun ? () => cancelHeard(heard) : undefined;
    return { run: heard.run, words: heard.who.name, says: says(heard), onStop: stop };
  };
  const newestAt = (m: string) => sessions[m]?.list.at(-1)?.at ?? 0;
  // what a run of `m` is told against: the parameters of the model in front, as they are now
  const valuesNow = (m: string) =>
    m === idOf(model) && sessions[m]?.list.length
      ? Object.fromEntries(model.params.map((p) => [p.id, writtenNow(p)]))
      : undefined;
  const byNewest = Object.keys(sessions).sort((a, b) => newestAt(b) - newestAt(a));
  const heardOf = heard && modelOf(heard);
  const all = [...new Set([target, ...(heardOf ? [idOf(heardOf)] : []), ...byNewest])].map((m) =>
    heardOf && idOf(heardOf) === m ? heardOf : modelAt(m),
  );
  const groups = all
    .map((at): RunGroup => {
      const m = idOf(at);
      return {
        model: m,
        name: labelOf(at, all),
        runs: (sessions[m]?.list ?? []).map((r) => ({ ...r, pinned: pinning[`${m} ${r.run}`] ?? r.pinned })),
        going: goingOf(m),
        picks: allNames((m === view ? plots : plotsOf(m))[0]),
        now: valuesNow(m),
      };
    })
    .filter((g) => g.runs.length || g.going);

  // Simulate or Stop, the model, the stop time and the solver: in the run notch (`slot`)
  const setup = (
    <>
      {running ? (
        <>
          <Key
            kind="primary"
            icon="debug-stop"
            aria-label="Stop"
            title={runOff ?? "Stop the simulation (Ctrl C)"}
            disabled={!mayRun}
            onClick={cancel}
          >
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
  return (
    <section className="simulate" aria-label="Simulate" ref={pane}>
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
              {keep && notKept(solver) ? (
                <p className="setup-note">Not kept in the model: {notKept(solver)}.</p>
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
            <Key
              icon="play"
              disabled={running}
              title={running ? "a simulation is running" : undefined}
              onClick={() => (closeSetup(), void go())}
            >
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
            of={view}
            model={modelAt(view).name}
            rows={rows}
            runs={runs}
            figure={seen.figure}
            now={valuesNow(view)}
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
            readAll={(m, n, vars) => acts.current.runCurves(m, n, vars, false, true)}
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
      {said && said.length > 0 && (
        <p className="sim-note" role="status">
          {said.at(-1)!.text}
        </p>
      )}
      {groups.length > 0 && (
        <RunCards
          groups={groups}
          shown={target}
          open={figureShown ? { model: view, figure: seen.figure } : null}
          read={(m, n, name) => acts.current.runPicture(m, n, name)}
          onPick={(m, runs, how) => {
            // a folded figure comes out for a press on a card alone, and stays open for one on the card that is open
            // already; a tick or a run added goes on in the list
            const folded = figureShown && !!figure?.panel.hidden;
            bringOut(how !== "one");
            if (!folded || runs.length || how !== "one") pickRuns(m, runs);
          }}
          onPin={mayRun && mayPin ? pin : undefined}
          onRemove={mayRun ? remove : undefined}
        />
      )}
      <Variables
        run={seen.run}
        picks={picks}
        lost={lost}
        swap={swapFor ? { name: swapFor, of: without, onCancel: () => setSwapFor(null) } : undefined}
        coloured={rows.length < 2}
        onPick={(n) => {
          if (swapFor || !picks.includes(n)) bringOut(true); // a tick: there is to be something to see
          if (swapFor) return swap(swapFor, n);
          setPlot(pick(plot, plot.picks[picks.indexOf(n)] ?? n));
          // there is somewhere to see it
          if (!figureShown && !picks.includes(n)) pickRuns(view, rows.length ? seen.figure.picked : [seen.open]);
        }}
      >
        {run && own && view === target && (
          <Parameters
            params={overridable(model)}
            now={over}
            setup={overridesOf(solver.override)}
            had={seen.list.find((r) => r.run === seen.open)?.values}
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
