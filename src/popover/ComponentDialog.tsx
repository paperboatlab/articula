// The component dialog: a double-click on a part opens its parameters as the class lays them out (OMEdit's), the kit's
// Dialog with Tabs and settings sections. Nothing is written until OK: then every change is one edit, one undo step.
import { useEffect, useMemo, useState } from "react";
import { Dialog, Key, Tabs } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import { classRows, enabled, layout, modifierParts, rgb, type Row } from "./dialog.ts";
import "./popover.css";

/** StateSelect.prefer, Init.NoInit: an enumeration's value without its package. */
const lastTwo = (s: string) => s.split(".").slice(-2).join(".");

export function ComponentDialog({ component, onApply, onClose }: {
  component: string;
  /** Writes the edits ("" back to the class's value); rejects with omc's words. */
  onApply: (edits: Record<string, string>) => Promise<void>;
  onClose: () => void;
}) {
  const api = useStudio();
  const ro = api.readOnly;
  const comp = api.model.components.find((c) => c.name === component);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState("");
  const [tab, setTab] = useState("General");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const cls = comp?.class ?? "";

  useEffect(() => {
    let live = true;
    if (cls) classRows(api.omc, cls).then((r) => live && setRows(r), (e: Error) => live && setFailed(e.message));
    return () => { live = false; };
  }, [api.omc, cls]);

  const tabs = useMemo(() => layout(rows ?? []), [rows]);
  if (!comp) return null;
  const params = comp.params;
  const own = (name: string) => edits[name] ?? params[name] ?? "";
  const set = (name: string, v: string) => setEdits((e) => ({ ...e, [name]: v }));
  const parts = modifierParts(params, edits);
  const changes = Object.entries(edits).filter(([k, v]) => (v.trim() === "" ? k in params : params[k] !== v.trim())).length;
  const shown = tabs.find((t) => t.tab === tab) ?? tabs[0];
  const short = cls.slice(cls.lastIndexOf(".") + 1);

  const ok = async () => {
    if (ro || busy) return;
    setBusy(true);
    try {
      await onApply(edits);
      onClose();
    } catch (e) {
      setFailed((e as Error).message);
      setBusy(false);
    }
  };

  const field = (r: Row) => {
    const v = own(r.name), isSet = v !== "", off = !enabled(r, rows!, own);
    const common = { "aria-label": r.name, disabled: off, readOnly: !!ro, title: ro };
    let ctl;
    if (r.kind === "bool") {
      const on = (v || r.dflt) === "true";
      ctl = (
        <label className={`cd-check${isSet ? "" : " dflt"}`}>
          <input type="checkbox" checked={on} disabled={off || !!ro} aria-label={r.name} onChange={(e) => set(r.name, String(e.target.checked))} />
          {isSet ? v : `${r.dflt || "false"} · default`}
        </label>
      );
    } else if (r.kind === "enum") {
      ctl = (
        <span className={`well sm${isSet ? " set" : ""}`}>
          <select {...common} disabled={off || !!ro} value={v} onChange={(e) => set(r.name, e.target.value)}>
            <option value="">{r.dflt ? `${lastTwo(r.dflt)} · default` : "default"}</option>
            {r.options!.map((o) => <option key={o} value={o}>{lastTwo(o)}</option>)}
          </select>
        </span>
      );
    } else {
      ctl = (
        <>
          {r.kind === "color" && <span className="cd-swatch" style={{ background: rgb(v) ?? rgb(r.value) }} />}
          <span className={`well sm${isSet ? " set" : ""}${r.kind === "color" ? " short" : ""}`}>
            <input {...common} value={v} placeholder={r.dflt || "required"} spellCheck={false}
              onChange={(e) => set(r.name, e.target.value)} onKeyDown={(e) => e.key === "Enter" && void ok()} />
          </span>
        </>
      );
    }
    const from = isSet ? "set here" : !r.dflt ? "required" : r.dflt.startsWith("world.") ? "from world" : `${short}'s`;
    return (
      <div key={r.name} className={`set-row${isSet ? " isset" : ""}${off ? " off" : ""}`}>
        <div className="sl"><b>{r.name}</b>{r.comment && <small title={r.comment}>{r.comment}</small>}</div>
        <div className="sctl">
          {ctl}
          <span className="cd-unit">{r.unit}</span>
          <span className={`cd-from${isSet ? " set" : ""}`}>{from}</span>
          <button type="button" className="studio-key cd-reset" disabled={!!ro} aria-label={`Reset ${r.name}`} title="Back to the class's value" onClick={() => set(r.name, "")}>×</button>
        </div>
      </div>
    );
  };

  return (
    <Dialog title={comp.name} tags={[short]} className="tall cdlg" onClose={onClose}
      actions={<>
        <span className="cd-count">{changes} change{changes === 1 ? "" : "s"} · one undo step</span>
        <Key kind="primary" disabled={!!ro || busy || !changes} title={ro} busy={busy} onClick={() => void ok()}>OK</Key>
        <Key onClick={onClose}>Cancel</Key>
      </>}>
      <div className="cd-sub">{comp.comment && <span>{comp.comment}</span>}<span className="m">{cls}</span></div>
      {tabs.length > 0 && (
        <Tabs label="Parameter tabs" value={shown?.tab ?? "General"} onChange={setTab}
          tabs={tabs.map((t) => {
            const n = t.groups.reduce((s, g) => s + g.rows.filter((r) => own(r.name) !== "").length, 0);
            return { value: t.tab, label: t.tab, ...(n ? { count: n } : {}) };
          })} />
      )}
      <div className="cd-body">
        {!rows && !failed && <p className="settings-note">Reading {short}…</p>}
        {rows && !tabs.length && <p className="settings-note">{short} has no parameters</p>}
        {shown?.groups.map((g) => {
          const en = g.rows.find((r) => r.enable)?.enable;
          return (
            <section key={g.group} className="settings-section">
              <h3>{g.group}{en && <small>enable = {en.not ? "not " : ""}{en.name}{enabled(g.rows.find((r) => r.enable)!, rows!, own) ? "" : " (off)"}</small>}</h3>
              {g.rows.map(field)}
            </section>
          );
        })}
      </div>
      <div className="cd-livecap">In {api.model.name}{api.model.file ? ".mo" : ""}, live</div>
      <div className="cd-live" aria-label="The declaration after OK">
        <span className="ty">{cls}</span> {comp.name}(
        {parts.map((p, i) => <span key={p.text}>{i ? ", " : ""}{p.changed ? <mark>{p.text}</mark> : p.text}</span>)}
        ){comp.comment && <> <span className="st">"{comp.comment}"</span></>};
      </div>
      {failed && <p className="cd-error" role="alert">{failed}</p>}
    </Dialog>
  );
}
