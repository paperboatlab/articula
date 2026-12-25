// The Paperboat block, edited as a block: one plate, its name, and the input/output pins. The
// Modelica icon is a separate thing (View ▸ Icon); this is what Paperboat shows when it links the
// model as a block.

import { useEffect, useMemo, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { CompactBlock } from "@paperboatlab/ui/canvas";
import { Key, NumberField } from "@paperboatlab/ui";
import { type IconPort } from "@paperboatlab/ui/canvas";
import { useStudio } from "../model/types.ts";
import { buildPaperboatBlockDef, pinsOf, snapTo5, syncPortsWithEntries } from "../icon/look.ts";
import { SideSelect } from "./SideSelect.tsx";

/** Why an inherited pin stays where it is. */
const INHERITED = "an inherited pin: the class that declares it places it";

function portsOf(model: ReturnType<typeof useStudio>["model"]): IconPort[] {
  const pins = pinsOf(model);
  const ids = new Set(pins.map((e) => e.name));
  return (syncPortsWithEntries(model.icon, pins).ports ?? []).filter((p) => ids.has(p.id));
}

export function PaperboatBlock() {
  const api = useStudio();
  const ro = api.readOnly; // an example: the pins show, they don't move
  // with what's drawn in Icon and not saved yet: a save here writes that too (articula#419)
  const shownModel = api.iconDraft ? { ...api.model, icon: api.iconDraft } : api.model;
  const [ports, setPorts] = useState<IconPort[]>(() => portsOf(shownModel));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setPorts(portsOf(shownModel));
    setSaved(false);
  }, [shownModel.icon, api.model.entries]);

  const original = useMemo(() => portsOf(shownModel), [shownModel.icon, api.model.entries]);
  const dirty = JSON.stringify(ports) !== JSON.stringify(original);
  const def = buildPaperboatBlockDef(shownModel, ports);
  const update = (id: string, side: IconPort["side"], at: number) =>
    setPorts((prev) => prev.map((p) => (p.id === id ? { ...p, side, at: snapTo5(at) } : p)));

  const save = async () => {
    setError("");
    try {
      const icon = api.iconDraft ?? api.model.icon ?? { w: 1, h: 1, g: [] };
      await api.setIcon({ ...icon, ports });
      setSaved(true);
      setTimeout(() => setSaved(false), 1200);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="paperboat-block">
      <div className="paperboat-block-preview">
        <ReactFlowProvider>
          <CompactBlock id="paperboat-block" def={def} params={{}} selected={false} connectors={api.model.connectors} />
        </ReactFlowProvider>
      </div>
      <div className="paperboat-block-ports">
        {ports.length === 0 ? (
          <p className="studio-handoff-note">
            No pins yet. Add an input or output in the Variables tab; then place it here.
          </p>
        ) : (
          ports.map((port) => {
            const own = api.model.entries.find((e) => e.name === port.id);
            const entry = own ?? pinsOf(shownModel).find((e) => e.name === port.id);
            const fixed = ro ?? (own ? undefined : INHERITED);
            return (
              <div key={port.id} className="paperboat-block-port">
                <span className="paperboat-block-name">{port.id}</span>
                <span className="var-tag">{entry?.kind ?? "pin"}</span>
                <SideSelect
                  label={`${port.id} side`}
                  readOnly={fixed}
                  value={port.side}
                  onChange={(side) => update(port.id, side, port.at)}
                />
                <NumberField
                  className="studio-look-at-input"
                  aria-label={`${port.id} at`}
                  readOnly={!!fixed}
                  title={fixed}
                  value={port.at}
                  onChange={(at) => update(port.id, port.side, at)}
                />
              </div>
            );
          })
        )}
      </div>
      <div className="paperboat-block-foot">
        <span className="studio-prop-unit">
          {saved ? "Saved pin placement" : dirty ? "Unsaved pin placement" : "Pins match the model"}
        </span>
        <Key size="sm" kind="primary" disabled={!dirty} onClick={() => void save()}>
          Save pins
        </Key>
      </div>
      {error && (
        <p className="studio-var-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
