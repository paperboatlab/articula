// What the next run takes, over the runs: the model's inputs and its parameters, two parts that fold, in the same three
// columns: the name; the input's kind, or the part that a parameter is given to; the value with its unit. What a kind
// asks beside (a step's time, a sine's frequency) stands under it. A parameter changed here overrides the next run only
// (articula#109), with the open run's value struck through; its row's menu (a right-click, or the Menu key) writes it
// into the model or takes it back.
import { ActionMenu, type ActionPoint, NumberField, PictureCardGroup, Select } from "@paperboatlab/ui";
import { useState } from "react";
import type { Param, StudioModel } from "../model/types.ts";
import type { KeptRun } from "../omc/omc.ts";
import type { Stimulus } from "../store/index.tsx";
import { fmt } from "./runWords.ts";

const KINDS: Stimulus["kind"][] = ["constant", "step", "ramp", "sine"];

/** A name in a narrow column, cut in its middle: two long names of one part differ at their ends. */
export function CutName({ name }: { name: string }) {
  const tail = name.length > 12 ? 6 : 0;
  return (
    <span className="val-name" title={name}>
      <span>{name.slice(0, name.length - tail)}</span>
      {tail > 0 && <span>{name.slice(-tail)}</span>}
    </span>
  );
}

/** The parts that a parameter of the model is given to, by name: what it belongs to. */
export function belongsTo(model: Pick<StudioModel, "components">, name: string): string[] {
  const used = new RegExp(`(?<![\\w.'])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w'(])`);
  return model.components
    .filter((c) =>
      [...Object.values(c.params), c.condition?.text ?? ""].some((v) => used.test(v.replace(/"(\\.|[^"\\])*"/g, ""))),
    )
    .map((c) => c.name);
}

function Part({ name, count, children }: { name: string; count: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <PictureCardGroup name={name} count={count} open={open} onFold={() => setOpen((o) => !o)}>
      <div className="vals">{children}</div>
    </PictureCardGroup>
  );
}

/** A number's field, its unit in it; none for a unit that isn't known. `lit`: it is another than the open run's. */
function Value({
  label,
  value,
  unit,
  lit,
  onChange,
}: {
  label: string;
  value: number;
  unit?: string;
  lit?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <label className={`well sm val-field${lit ? " lit" : ""}`}>
      <NumberField aria-label={label} value={value} onChange={onChange} />
      {unit && <em>{unit}</em>}
    </label>
  );
}

/** One row per top-level input: what drives it in this local run (nothing is exported). `held`: what the run holds one
 *  at that has no stimulus yet. `units`: those that are known, by the input's name. */
export function Inputs({
  inputs,
  units,
  held,
  value,
  onChange,
}: {
  inputs: string[];
  units: (name: string) => string | undefined;
  held: Record<string, number[]>;
  value: Record<string, Stimulus>;
  onChange: (v: Record<string, Stimulus>) => void;
}) {
  if (!inputs.length) return null;
  return (
    <Part name="Inputs" count={String(inputs.length)}>
      {inputs.map((name) => {
        const [first = 0, ...rest] = held[name] ?? [];
        const alike = rest.every((v) => v === first);
        const s = value[name] ?? { kind: "constant", k: alike ? first : 0 };
        // an array whose elements start at values of their own shows them all, until one number is typed for it
        const shown = value[name] || alike ? s.k : ([first, ...rest].join(", ") as unknown as number);
        const set = (patch: Partial<Stimulus>) => onChange({ ...value, [name]: { ...s, ...patch } });
        const unit = units(name);
        return (
          <div key={name} className="val">
            <CutName name={name} />
            <Select
              label={`Stimulus for ${name}`}
              size="sm"
              value={s.kind}
              options={KINDS.map((k) => ({ value: k, label: k }))}
              onChange={(kind) => set({ kind, ...(s.k === 0 && kind !== "constant" ? { k: 1 } : {}) })}
            />
            <Value
              label={name}
              value={shown}
              unit={unit && s.kind === "ramp" ? `${unit}/s` : unit}
              onChange={(k) => set({ k })}
            />
            {(s.kind === "step" || s.kind === "ramp") && (
              <>
                <span className="val-asks">at</span>
                <Value label={`${name} start time`} value={s.t0 ?? 0} unit="s" onChange={(t0) => set({ t0 })} />
              </>
            )}
            {s.kind === "sine" && (
              <>
                <span className="val-asks">frequency</span>
                <Value label={`${name} frequency`} value={s.f ?? 1} unit="Hz" onChange={(f) => set({ f })} />
              </>
            )}
          </div>
        );
      })}
    </Part>
  );
}

type Numeric = Extract<Param, { type: "number" }>;
type Overrides = Record<string, number>;

/** The model's numeric parameters for the next run. */
export function Parameters({
  model,
  params,
  now,
  setup,
  had,
  onChange,
  onKeep,
}: {
  model: StudioModel;
  params: Numeric[];
  /** The overrides set by hand for the next run. */
  now: Overrides;
  /** Those that the setup gives every run. */
  setup: Overrides;
  /** What they had in the open run, as it was kept with that one; none while no run is open. */
  had: KeptRun["values"];
  onChange: (name: string, value: number | undefined) => void;
  onKeep?: (name: string, value: number) => void;
}) {
  const [menu, setMenu] = useState<{ id: string; at: ActionPoint; from: HTMLElement | null } | null>(null);
  if (!params.length) return null;
  // the list says what the next run takes, and what the open one had where that was another value
  const rows = params.map((p) => {
    const base = setup[p.id] ?? p.default,
      value = now[p.id] ?? base,
      was = had ? (had[p.id] ?? value) : base;
    return { p, base, value, was, diff: was !== value };
  });
  const changed = rows.filter((r) => r.diff).length;
  const of = rows.find((r) => r.p.id === menu?.id);
  return (
    <Part name="Parameters" count={changed ? `${changed} changed` : String(params.length)}>
      {rows.map(({ p, base, value, was, diff }) => {
        const mine = now[p.id] !== undefined;
        const parts = belongsTo(model, p.id).join(", ");
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: the menu of the row, which its field's Menu key opens too
          <div
            key={p.id}
            className="val"
            title={mine ? `For the next run only: right-click to keep ${p.id} in the model, or to go back` : undefined}
            onContextMenu={(e) => {
              if (!mine) return; // the browser's own, to copy and paste
              e.preventDefault();
              setMenu({ id: p.id, at: { x: e.clientX, y: e.clientY }, from: e.target as HTMLElement });
            }}
          >
            <CutName name={p.id} />
            {diff ? (
              <span className="val-was">
                <s>{typeof was === "number" ? fmt(was) : String(was)}</s>
              </span>
            ) : (
              <span className="val-of" title={parts || undefined}>
                {parts}
              </span>
            )}
            <Value
              label={p.id}
              value={value}
              unit={p.unit}
              lit={diff}
              onChange={(v) => onChange(p.id, v === base ? undefined : v)}
            />
          </div>
        );
      })}
      {menu && of && (
        <ActionMenu
          open
          aria-label={of.p.id}
          point={menu.at}
          restoreFocusTo={menu.from}
          onClose={() => setMenu(null)}
          entries={[
            ...(onKeep ? [{ id: "keep", label: "Keep in model", run: () => onKeep(of.p.id, of.value) }] : []),
            {
              id: "back",
              label: `${setup[of.p.id] === undefined ? "The model's" : "The setup's"} ${fmt(of.base)}`,
              run: () => onChange(of.p.id, undefined),
            },
          ]}
        />
      )}
    </Part>
  );
}
