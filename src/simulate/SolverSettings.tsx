// Simulate's solver settings, on the kit's Dialog: the solvers grouped by what they're for, the chosen
// one's options grouped by what they change, each option's default shown and resettable. The caller
// says which solvers and options there are; the dialog knows none. With `tabs`, it is the General tab of
// Simulation setup (articula#111), the caller's tabs beside it and its `foot` under them.

import { useState, type ReactNode } from "react";
import { Dialog, Key, NumberField, Select, SettingRow, SettingsSection, Tabs } from "@paperboatlab/ui";
import { HELP } from "../shell/docs.ts";

export type SolverFamily = "explicit" | "adaptive" | "implicit" | "discrete";

export type SolverInfo = {
  id: string;
  label: string;
  family: SolverFamily;
  /** One line: when to pick it. */
  blurb: string;
  /** The option keys it takes, in order. */
  options: string[];
  /** Marked as the one to start with. */
  recommended?: boolean;
};

export type SolverOptionInfo = {
  key: string;
  label: string;
  /** What it changes, in plain words. */
  hint: string;
  group: "Accuracy" | "Steps" | "Output" | "Time";
  unit?: string;
  whole?: boolean;
  /** A value it accepts. */
  valid: (v: number) => boolean;
  /** What 0 means, when 0 is special ("automatic"). */
  zero?: string;
};

export const FAMILIES: Record<SolverFamily, { title: string; blurb: string }> = {
  explicit: { title: "Fixed step", blurb: "Fast and predictable; needs small steps for stiff or fast dynamics." },
  adaptive: { title: "Adaptive", blurb: "Picks its step to meet a tolerance; good for most smooth models." },
  implicit: {
    title: "Implicit (stiff, DAE)",
    blurb: "For stiff systems and constraints: mechanisms, circuits, chemistry.",
  },
  discrete: { title: "Discrete", blurb: "A difference equation, once per clock step." },
};

const ORDER: SolverFamily[] = ["implicit", "adaptive", "explicit", "discrete"];

/**
 * The dialog. `values` are the user's own (absent: the default), `defaults` what the solver
 * uses otherwise; `onOption(key, undefined)` resets one.
 */
export function SolverSettings({
  title = "Solver settings",
  intro,
  solvers,
  options,
  solver,
  values,
  defaults,
  onSolver,
  onOption,
  onReset,
  onClose,
  tabs = [],
  foot,
  more,
}: {
  /** More tabs after General (the solver's): Output, Simulation flags. */
  tabs?: { value: string; label: string; content: ReactNode }[];
  /** Under the tabs, above the keys: Keep in the model. */
  foot?: ReactNode;
  /** The key that goes on (Simulate), in the window's bar. */
  more?: ReactNode;
  title?: string;
  intro?: string;
  solvers: SolverInfo[];
  options: SolverOptionInfo[];
  solver: string;
  values: Record<string, number | undefined>;
  defaults: Record<string, number>;
  onSolver: (id: string) => void;
  onOption: (key: string, value: number | undefined) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState("general");
  const chosen = solvers.find((s) => s.id === solver) ?? solvers[0];
  const shown = (chosen?.options ?? [])
    .map((k) => options.find((o) => o.key === k))
    .filter((o): o is SolverOptionInfo => !!o);
  const groups = [...new Set(shown.map((o) => o.group))];
  const lone = groups.every((g) => shown.filter((o) => o.group === g).length === 1);
  const solverRow = (
    <SettingRow label="Solver" hint={chosen && FAMILIES[chosen.family].blurb}>
      <Select
        label="Solver"
        value={chosen?.id ?? ""}
        onChange={onSolver}
        options={ORDER.flatMap((f) => solvers.filter((s) => s.family === f)).map((s) => ({
          value: s.id,
          label: s.label,
          group: FAMILIES[s.family].title,
          about: s.blurb,
          tag: s.recommended ? "recommended" : undefined,
        }))}
      />
      <small className="unit" />
    </SettingRow>
  );
  const optionRow = (o: SolverOptionInfo) => {
    const own = values[o.key];
    return (
      <SettingRow
        key={o.key}
        label={o.label}
        hint={`${o.hint}${o.zero ? ` 0: ${o.zero}.` : ""}`}
        changed={own === undefined ? undefined : `The default: ${defaults[o.key]}`}
      >
        {own !== undefined && (
          <Key size="sm" kind="quiet" onClick={() => onOption(o.key, undefined)}>
            Reset
          </Key>
        )}
        <NumberField
          className="well"
          aria-label={o.label}
          value={own ?? defaults[o.key] ?? 0}
          valid={o.valid}
          onChange={(v) => onOption(o.key, v)}
        />
        <small className="unit">{o.unit}</small>
      </SettingRow>
    );
  };

  return (
    <Dialog
      help={HELP["simulation-setup"]}
      title={title}
      type="sheet"
      className={`solver-settings${tabs.length ? " setup" : ""}`}
      onClose={onClose}
      focus='button[aria-label="Solver"]' // not the key that goes on: Enter at once would run a simulation
      mainKey={more}
      quietKey={
        <Key size="sm" kind="quiet" onClick={onReset}>
          Defaults
        </Key>
      }
    >
      {tabs.length > 0 && (
        <Tabs
          label="Simulation setup"
          value={tab}
          onChange={setTab}
          tabs={[{ value: "general", label: "General" }, ...tabs.map((t) => ({ value: t.value, label: t.label }))]}
        />
      )}
      {tabs.map(
        (t) =>
          t.value === tab && (
            <div key={t.value} className="setup-pane">
              {t.content}
            </div>
          ),
      )}
      {tab === "general" && (
        <div>
          {intro && <p className="settings-note">{intro}</p>}
          {/* with one row a group, a name would say what its row says: one group, and the explanations get the room */}
          {lone ? (
            <SettingsSection>
              {solverRow}
              {shown.map(optionRow)}
            </SettingsSection>
          ) : (
            <>
              <SettingsSection>{solverRow}</SettingsSection>
              {groups.map((g) => (
                <SettingsSection key={g} title={g}>
                  {shown.filter((o) => o.group === g).map(optionRow)}
                </SettingsSection>
              ))}
            </>
          )}
          {!shown.length && <p className="settings-note">No options.</p>}
        </div>
      )}
      {foot}
    </Dialog>
  );
}
