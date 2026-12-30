// New class, in the kit's Dialog: the five kinds, the target package, an optional base class, and the skeleton the
// server will write. It computes the file and asks the app to create it; the app opens it next.

import { useState, type FormEvent } from "react";
import { Dialog, Key, Select } from "@paperboatlab/ui";
import type { StudioModel } from "../model/types.ts";
import type { Workspace } from "./workspace.ts";
import {
  KINDS,
  defaultWithin as modelWithin,
  fileFor,
  packageOptions,
  skeleton,
  type ClassKind,
  type NewClassSpec,
} from "./newClass.ts";
import { HELP } from "./docs.ts";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function NewClassSheet({
  workspace,
  model,
  defaultWithin,
  onClose,
  onCreate,
}: {
  workspace: Workspace | null;
  model?: StudioModel;
  /** The package the rail or menu asked for; defaults to the open model's package. */
  defaultWithin?: string;
  onClose: () => void;
  onCreate: (spec: NewClassSpec) => void | Promise<void>;
}) {
  const options = packageOptions(workspace);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ClassKind>("model");
  const [within, setWithin] = useState(() => {
    const wanted = defaultWithin ?? (model ? modelWithin(model) : "");
    return options.some((o) => o.value === wanted) ? wanted : "";
  });
  const [base, setBase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const valid = IDENTIFIER.test(trimmed);
  const file = fileFor(workspace, within, trimmed || "NewClass");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreate({ file, name: trimmed, kind, within, base: base.trim() || undefined });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      type="sheet"
      help={HELP["new-class"]}
      title="New class"
      tags={[within || "workspace root"]}
      className="new-class"
      focus="#new-class-name"
      onClose={() => !busy && onClose()}
      actions={
        <>
          <Key onClick={onClose} disabled={busy}>
            Cancel
          </Key>
          <Key type="submit" form="new-class-form" kind="primary" disabled={!valid || busy} busy={busy}>
            {busy ? "Creating…" : "Create class"}
          </Key>
        </>
      }
    >
      <form id="new-class-form" className="new-class-body" onSubmit={submit}>
        <div>
          <div className="new-class-field">
            <label htmlFor="new-class-name">name</label>
            <span className="well">
              <input
                id="new-class-name"
                value={name}
                placeholder="ExpansionValve"
                onChange={(e) => setName(e.target.value)}
              />
            </span>
          </div>
          <div className="new-class-field">
            <label>kind</label>
            <div className="new-class-kinds">
              {KINDS.map((entry) => (
                <button
                  key={entry.kind}
                  type="button"
                  className={`new-class-kind${kind === entry.kind ? " on" : ""}`}
                  aria-pressed={kind === entry.kind}
                  onClick={() => setKind(entry.kind)}
                >
                  <b>{entry.label}</b>
                  <span>{entry.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="new-class-field">
            <label>package</label>
            <Select label="package" value={within} options={options} onChange={setWithin} />
          </div>
          <div className="new-class-field">
            <label htmlFor="new-class-base">base class (optional)</label>
            <span className="well">
              <input
                id="new-class-base"
                value={base}
                placeholder="Chiller.Interfaces.PartialTwoPort"
                onChange={(e) => setBase(e.target.value)}
              />
            </span>
          </div>
          <div className="new-class-field" style={{ marginBottom: 0 }}>
            <label>file</label>
            <span className="new-class-file" title={file}>
              {file}
            </span>
          </div>
          {error && (
            <small className="field-error" role="alert">
              {error}
            </small>
          )}
        </div>
        <div>
          <div className="new-class-field" style={{ marginBottom: 0 }}>
            <label>skeleton</label>
            <pre className="new-class-skeleton">{skeleton(kind, trimmed || "NewClass", within, base.trim())}</pre>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
