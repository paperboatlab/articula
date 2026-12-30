// Rename a class (#631): the new name, and under it the models that use the class, which are renamed along; those that
// can't be changed stand apart, with why. It opens at once, and Rename waits for the list.
import { composing, Dialog, Key } from "@paperboatlab/ui";
import { useEffect, useRef, useState } from "react";
import { type ClassUse, type ClassUses, WHY_LEFT } from "../rename.ts";
import type { RenameAsk } from "../state/workflow.ts";
import { Glyph } from "./Rail.tsx";

const Models = ({ say, models }: { say: string; models: ClassUse[] }) =>
  models.length ? (
    <>
      <p className="rename-say">{say}</p>
      <ul className="rename-models">
        {models.map((m) => (
          <li key={m.file}>
            {/* the mark Files gives it */}
            <Glyph entry={m} />
            {m.name}
          </li>
        ))}
      </ul>
    </>
  ) : null;

export function RenameDialog({ ask, onClose }: { ask: RenameAsk; onClose: () => void }) {
  const [value, setValue] = useState(ask.value);
  const [found, setFound] = useState<ClassUses | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  useEffect(() => {
    let on = true;
    // where they can't be listed, the dialog is as for a class that nobody uses: the rename itself says what stops it
    ask.uses.then(
      (uses) => on && setFound(uses),
      () => on && setFound({ uses: [], left: [] }),
    );
    return () => {
      on = false;
    };
  }, [ask]);
  const waits = !value.trim() || !found;
  const answer = () => {
    if (waits) return;
    onClose();
    ask.run(
      value.trim(),
      found.left.map((m) => m.file),
    );
  };
  return (
    <Dialog
      type="form"
      help={ask.help}
      title={ask.title}
      onClose={onClose}
      actions={
        <>
          <Key shortcut="Esc" onClick={onClose}>
            Cancel
          </Key>
          <Key kind="primary" disabled={waits} onClick={answer}>
            Rename
          </Key>
        </>
      }
    >
      <label className="well ask">
        <input
          ref={input}
          value={value}
          aria-label="New class name"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composing(e)) {
              e.preventDefault();
              answer();
            }
          }}
        />
        <em>New class name</em>
      </label>
      {found && (
        <div className="rename-uses">
          <Models say="Renamed along in the models that use it:" models={found.uses} />
          {Object.entries(WHY_LEFT).map(([why, words]) => (
            <Models key={why} say={`Not changed, because ${words}:`} models={found.left.filter((m) => m.why === why)} />
          ))}
        </div>
      )}
    </Dialog>
  );
}
