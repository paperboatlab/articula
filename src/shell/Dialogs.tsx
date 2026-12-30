// The Studio's Load a library dialog, on the kit Dialog (Esc, a press outside, focus back to the opener). Its prompts
// and confirms are the kit's AskDialog.
import { useRef, useState, type FormEvent } from "react";
import { Dialog, Key } from "@paperboatlab/ui";
import { HELP } from "./docs.ts";

const COMMON_LIBRARIES = [
  { name: "Modelica", desc: "Modelica Standard Library (MSL)" },
  { name: "Modelica_Synchronous", desc: "Synchronous control systems library" },
  { name: "ModelicaServices", desc: "Standard services for MSL" },
  { name: "Complex", desc: "Complex number math library" },
  { name: "Buildings", desc: "LBNL Modelica Buildings library" },
];

export function LibraryModal({
  onLoad,
  onClose,
}: {
  onLoad: (lib: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!custom.trim()) return;
    void onLoad(custom.trim());
    onClose();
  };

  return (
    <Dialog
      type="form"
      help={HELP["load-library"]}
      title="Load a Modelica library"
      onClose={onClose}
      actions={
        <>
          <Key onClick={onClose}>Cancel</Key>
          <Key kind="primary" disabled={!custom.trim()} onClick={() => handleSubmit()}>
            Load
          </Key>
        </>
      }
    >
      <div className="lib-quick-list">
        {COMMON_LIBRARIES.map((l) => (
          <button
            key={l.name}
            type="button"
            className="lib-quick-item"
            onClick={() => {
              void onLoad(l.name);
              onClose();
            }}
          >
            <b>{l.name}</b>
            <span className="muted">{l.desc}</span>
          </button>
        ))}
      </div>
      <form onSubmit={handleSubmit}>
        <label className="well ask">
          <input
            ref={inputRef}
            value={custom}
            placeholder="MyLib, or a package.mo in the workspace"
            aria-label="Another library"
            onChange={(e) => setCustom(e.target.value)}
          />
          <em>Another library</em>
        </label>
      </form>
    </Dialog>
  );
}
