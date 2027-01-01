// The component dialog: a double-click on a part opens its parameters as the class lays them out (OMEdit's), the kit's
// Dialog with Tabs and settings sections. Nothing is written until OK: then every change is one edit, one undo step.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { composing, Dialog, Key, Select, Tabs } from "@paperboatlab/ui";
import {
  type ClassDialog,
  enabled,
  layout,
  modifierExample,
  modifierParts,
  parseModifiers,
  rgb,
  type Row,
  shownUnit,
} from "@paperboatlab/ui/modelica";
import { useStudio } from "../model/types.ts";
import { classRows } from "./dialog.ts";
import { arraysOf } from "../store/plans.ts";
import "./popover.css";
import { HELP } from "../shell/docs.ts";

/** StateSelect.prefer, Init.NoInit: an enumeration's value without its package. */
const lastTwo = (s: string) => s.split(".").slice(-2).join(".");

export function ComponentDialog({
  component,
  onApply,
  onClose,
}: {
  component: string;
  /** Writes the edits ("" back to the class's value) and the Modifiers field's items; rejects with omc's words. */
  onApply: (edits: Record<string, string>, each: string[], items: { head: string; code: string }[]) => Promise<void>;
  onClose: () => void;
}) {
  const api = useStudio();
  const ro = api.readOnly;
  const comp = api.model.components.find((c) => c.name === component);
  const [got, setGot] = useState<ClassDialog | null>(null);
  const rows = got?.rows ?? null;
  const [extra, setExtra] = useState(""); // the Modifiers field
  const [typing, setTyping] = useState(false);
  const modsField = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState("");
  const [tab, setTab] = useState("General");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const cls = comp?.class ?? "";

  useEffect(() => {
    let live = true;
    if (cls)
      classRows(api.omc, cls).then(
        (r) => live && setGot(r),
        (e: Error) => live && setFailed(e.message),
      );
    return () => {
      live = false;
    };
  }, [api.omc, cls]);

  const tabs = useMemo(() => layout(rows ?? []), [rows]);
  if (!comp) return null;
  const params = comp.params;
  const own = (name: string) => edits[name] ?? params[name] ?? "";
  const set = (name: string, v: string) => setEdits((e) => ({ ...e, [name]: v }));
  const each = (rows ?? []).filter((r) => r.vec).map((r) => r.name);
  const mods = parseModifiers(extra, got?.names ?? [], cls.slice(cls.lastIndexOf(".") + 1), got?.tree);
  const arrays = arraysOf(api.model);
  const parts = modifierParts(params, { ...edits, ...mods.shown }, each, !!comp.dims, arrays);
  const onTab = (h: string) => rows?.some((r) => r.name === h);
  // what the part sets that no tab shows (Revolute's phi(…)): the Modifiers field is its place
  const kept = modifierParts(
    Object.fromEntries(Object.entries(params).filter(([k]) => !onTab(k.split(".")[0]))),
    {},
    each,
    !!comp.dims,
    arrays,
  ).map((p) => p.text);
  const offTab = (got?.names ?? []).filter((n) => !onTab(n));
  const suggest = (n: string) => {
    const before = extra.trim() ? `${extra.trim().replace(/,$/, "")}, ${n}(` : `${n}(`;
    setExtra(`${before})`);
    requestAnimationFrame(() => modsField.current?.setSelectionRange(before.length, before.length));
  };
  // a start row is set by its start or its fixed
  const setIn = (r: Row) =>
    (r.kind === "start" ? [`${r.name}.start`, `${r.name}.fixed`] : [r.name]).filter((k) => own(k) !== "").length;
  // OMEdit's rule: a variable's start shows only when its class says showStartAttribute; what the part sets for one that
  // doesn't stays as written
  const unshown =
    rows && !rows.some((r) => r.kind === "start")
      ? [
          ...new Set(
            Object.keys(params)
              .filter((k) => /\.(start|fixed)$/.test(k))
              .map((k) => k.split(".")[0]),
          ),
        ].filter((h) => !rows.some((r) => r.name === h))
      : [];
  const changes =
    Object.entries(edits).filter(([k, v]) => (v.trim() === "" ? k in params : params[k] !== v.trim())).length +
    mods.items.length;
  const shown = tabs.find((t) => t.tab === tab) ?? tabs[0];
  const short = cls.slice(cls.lastIndexOf(".") + 1);

  const ok = async () => {
    if (ro || busy || mods.error) return;
    setBusy(true);
    try {
      await onApply(edits, each, mods.items);
      onClose();
    } catch (e) {
      setFailed((e as Error).message);
      setBusy(false);
    }
  };

  const startRow = (r: Row) => {
    const st = own(`${r.name}.start`),
      fx = own(`${r.name}.fixed`),
      isSet = !!(st || fx);
    return (
      <div key={r.name} className={`set-row cd-start${isSet ? " isset" : ""}`}>
        <div className="sl">
          <b>
            {r.name}
            {isSet && <i className="set-dot" role="img" aria-label="Set here" />}
          </b>
          {r.comment && <small title={r.comment}>{r.comment}</small>}
        </div>
        <div className="sctl">
          <span className={`well sm short${st ? " set" : ""}`}>
            <input
              aria-label={`${r.name} start`}
              readOnly={!!ro}
              title={ro}
              value={st}
              spellCheck={false}
              placeholder={r.dflt ? `${r.dflt} · ${short}'s` : "0 · Modelica's"}
              onChange={(e) => set(`${r.name}.start`, e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !composing(e) && void ok()}
            />
          </span>
          <label
            className={`cd-check cd-fixed${fx ? "" : " dflt"}`}
            title={fx ? undefined : "Not set: fixed = false, Modelica's default for a variable"}
          >
            <input
              type="checkbox"
              checked={fx === "true"}
              disabled={!!ro}
              aria-label={`${r.name} fixed`}
              onChange={(e) => set(`${r.name}.fixed`, String(e.target.checked))}
            />
            fixed
          </label>
          <span className="cd-unit">{shownUnit(r.unit)}</span>
          <button
            type="button"
            className="studio-key cd-reset"
            disabled={!!ro}
            aria-label={`Reset ${r.name}`}
            title="Back to the class's start"
            onClick={() => setEdits((e) => ({ ...e, [`${r.name}.start`]: "", [`${r.name}.fixed`]: "" }))}
          >
            ×
          </button>
        </div>
      </div>
    );
  };

  const field = (r: Row) => {
    if (r.kind === "start") return startRow(r);
    const v = own(r.name),
      isSet = v !== "",
      off = !enabled(r, rows!, own);
    const common = { "aria-label": r.name, disabled: off, readOnly: !!ro, title: ro };
    let ctl: ReactNode;
    if (r.kind === "bool") {
      const on = (v || r.dflt) === "true";
      ctl = (
        <label className={`cd-check${isSet ? "" : " dflt"}`}>
          <input
            type="checkbox"
            checked={on}
            disabled={off || !!ro}
            aria-label={r.name}
            onChange={(e) => set(r.name, String(e.target.checked))}
          />
          {isSet ? v : `${r.dflt || "false"} · default`}
        </label>
      );
    } else if (r.kind === "enum") {
      ctl = (
        <Select
          label={r.name}
          size="sm"
          className={`cd-select${isSet ? " set" : ""}`}
          disabled={off}
          readOnly={!!ro}
          value={v}
          onChange={(o) => set(r.name, o)}
          options={[
            { value: "", label: r.dflt ? `${lastTwo(r.dflt)} · default` : "default" },
            ...r.options!.map((o) => ({ value: o, label: lastTwo(o) })),
          ]}
        />
      );
    } else {
      ctl = (
        <>
          {r.kind === "color" && <span className="cd-swatch" style={{ background: rgb(v) ?? rgb(r.value) }} />}
          <span className={`well sm${isSet ? " set" : ""}${r.kind === "color" ? " short" : ""}`}>
            <input
              {...common}
              value={v}
              placeholder={r.dflt || "required"}
              spellCheck={false}
              onChange={(e) => set(r.name, e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !composing(e) && void ok()}
            />
          </span>
        </>
      );
    }
    const from = isSet ? "set here" : !r.dflt ? "required" : r.dflt.startsWith("world.") ? "from world" : `${short}'s`;
    return (
      <div
        key={r.name}
        className={`set-row${isSet ? " isset" : ""}${off ? " off" : ""}`}
        title={r.enable ? `enable = ${r.enable.text}` : undefined}
      >
        <div className="sl">
          <b>
            {r.name}
            {isSet && <i className="set-dot" role="img" aria-label="Set here" />}
          </b>
          {r.comment && <small title={r.comment}>{r.comment}</small>}
        </div>
        <div className="sctl">
          {ctl}
          <span className="cd-unit">{shownUnit(r.unit)}</span>
          <span className={`cd-from${isSet ? " set" : ""}`}>{from}</span>
          <button
            type="button"
            className="studio-key cd-reset"
            disabled={!!ro}
            aria-label={`Reset ${r.name}`}
            title="Back to the class's value"
            onClick={() => set(r.name, "")}
          >
            ×
          </button>
        </div>
      </div>
    );
  };

  return (
    <Dialog
      help={HELP.component}
      title={comp.name}
      tags={[short]}
      type="sheet"
      className="cdlg"
      onClose={onClose}
      foot={
        <span className="cd-count">
          {changes} change{changes === 1 ? "" : "s"} · one undo step
        </span>
      }
      mainKey={
        <Key
          size="sm"
          kind="primary"
          disabled={!!ro || busy || !changes || !!mods.error}
          title={ro}
          busy={busy}
          onClick={() => void ok()}
        >
          OK
        </Key>
      }
    >
      <div className="cd-sub">
        {comp.comment && <span>{comp.comment}</span>}
        <span className="m">{cls}</span>
      </div>
      {tabs.length > 0 && (
        <Tabs
          label="Parameter tabs"
          value={shown?.tab ?? "General"}
          onChange={setTab}
          tabs={tabs.map((t) => {
            const n = t.groups.reduce((s, g) => s + g.rows.reduce((k, r) => k + setIn(r), 0), 0);
            return { value: t.tab, label: t.tab, ...(n ? { count: n } : {}) };
          })}
        />
      )}
      <div className="cd-body">
        {!rows && !failed && <p className="settings-note">Reading {short}…</p>}
        {rows && !tabs.length && <p className="settings-note">{short} has no parameters</p>}
        {unshown.length > 0 && shown?.tab === "General" && (
          <p className="settings-note cd-inline">
            No Initialization tab, as in OMEdit: {short}{" "}
            {unshown.length > 1 ? `marks none of ${unshown.join(", ")}` : `doesn't mark ${unshown[0]}`}{" "}
            <code>showStartAttribute</code>. What the text sets for them stays as written (see Modifiers).
          </p>
        )}
        {shown?.groups.map((g) => {
          // the group's enable, when every row of it has the same one; else each row's is its own (#151)
          const one =
            g.rows[0].enable &&
            g.rows.every((r) => r.enable && r.enable.text === (g.rows[0].enable as { text: string }).text)
              ? g.rows[0]
              : null;
          return (
            <section key={g.group} className="settings-section">
              <h3>
                {g.group}
                {one?.enable && (
                  <small>
                    enable = {one.enable.text}
                    {enabled(one, rows!, own) ? "" : " (off)"}
                  </small>
                )}
              </h3>
              {g.rows.some((r) => r.kind === "start") && (
                <p className="settings-note cd-flush">Start values: Dialog(showStartAttribute = true)</p>
              )}
              {g.rows.map(field)}
            </section>
          );
        })}
      </div>
      <div className={`cd-mods${typing ? " focus" : ""}`}>
        <label className="cd-lab" htmlFor={`${comp.name}-mods`}>
          <span>Modifiers</span>
          <span className="m">Modelica, merged into {comp.name}(…)</span>
        </label>
        <span className={`well sm${mods.error ? " error" : ""}`}>
          <input
            ref={modsField}
            id={`${comp.name}-mods`}
            aria-label="Modifiers"
            aria-invalid={!!mods.error}
            readOnly={!!ro}
            title={ro}
            spellCheck={false}
            value={extra}
            placeholder={`e.g. ${got ? modifierExample(got) : "x(nominal = 0.1)"}`}
            onChange={(e) => setExtra(e.target.value)}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            onKeyDown={(e) => e.key === "Enter" && !composing(e) && void ok()}
          />
        </span>
        {mods.error && (
          <p className="cd-moderr" role="alert">
            {mods.error} Nothing is written.
          </p>
        )}
        {typing && !ro && offTab.length > 0 && (
          <div className="cd-sugg" aria-label="Elements on no tab">
            {offTab.map((n) => (
              <button key={n} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => suggest(n)}>
                {n}(…)
              </button>
            ))}
          </div>
        )}
      </div>
      {kept.length > 0 && <div className="cd-livecap">On no tab, kept as written: {kept.join(", ")}</div>}
      <div className="cd-livecap">
        In {api.model.name}
        {api.model.file ? ".mo" : ""}, live
      </div>
      <div className="cd-live" aria-label="The declaration after OK">
        <span className="ty">{cls}</span> {comp.name}
        {comp.dims && `[${comp.dims.join(", ")}]`}(
        {parts.map((p, i) => (
          <span key={p.text}>
            {i ? ", " : ""}
            {p.changed ? <mark>{p.text}</mark> : p.text}
          </span>
        ))}
        )
        {comp.comment && (
          <>
            {" "}
            <span className="st">"{comp.comment}"</span>
          </>
        )}
        ;
      </div>
      {failed && (
        <p className="cd-error" role="alert">
          {failed}
        </p>
      )}
    </Dialog>
  );
}
