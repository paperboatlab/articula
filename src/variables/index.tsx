// The Variables sheet (Alt+V): OMEdit's variable browser, plus a Paperboat tab that turns the
// model's own top-level parameters into Station properties the runtime can set. Icon and port
// drawing lives on the canvas (View ▸ Icon), not here.

import { useEffect, useState } from "react";
import { Panel, RemoveKey, Segmented, SLIM_WIDTH } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import { defaultExportFolder } from "../notch/notch.ts";
import { PaperboatBlock } from "./PaperboatBlock.tsx";
import { VariablesTree } from "./VariablesTree.tsx";
import "./sheet.css";
import { HELP } from "../shell/docs.ts";

/** The sheet's width; a slim bar's; the gap between Simulate's card and the sheet's slot (the row's gutter). */
export const SHEET_W = 396,
  SLIM = SLIM_WIDTH,
  SHEET_GAP = 14;
/** The narrowest Simulate a sheet of this width lies over without reaching past it onto the stage. */
export const sheetOver = (width: number) => width - SLIM - SHEET_GAP;

export type InterfaceSheetProps = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  canExport: boolean;
  /** As laid out (App's usePanelFit): folded for want of room, and opened again over the stage (`overlay`, put away by `onFold`). */
  hidden?: boolean;
  overlay?: boolean;
  onFold?: () => void;
  /** The slot's width in the row: the slim bar's, or the room the open sheet takes beside Simulate (all of it once Simulate is a slim bar). */
  slot?: number;
  /** Its open width, and the drag of its inner edge that changes it (the kit's Panel `onWidth`). */
  width?: number;
  onWidth?: (width: number) => void;
  /** How wide the window lets it be dragged. */
  roomWidth?: number;
};

type SheetTab = "interface" | "paperboat";

function initialTabFromUrl(): SheetTab {
  if (typeof window !== "undefined") {
    const q = new URLSearchParams(window.location.search).get("sheetTab");
    if (q === "paperboat") return "paperboat";
  }
  return "interface";
}

export function InterfaceSheet({
  open,
  onOpen,
  onClose,
  canExport,
  hidden = !open,
  overlay,
  onFold,
  slot,
  width = SHEET_W,
  onWidth,
  roomWidth,
}: InterfaceSheetProps) {
  const api = useStudio();
  const ro = api.readOnly; // an example: nothing to remove
  const [tab, setTab] = useState<SheetTab>(initialTabFromUrl);
  const inputs = api.model.entries.filter((e) => e.kind === "input");
  const outputs = api.model.entries.filter((e) => e.kind === "output");
  const shortModel = api.model.name.split(".").pop() ?? api.model.name;
  const folderHint = `${defaultExportFolder(shortModel)}/`;

  useEffect(() => {
    if (!canExport && tab === "paperboat") setTab("interface");
  }, [canExport, tab]);

  return (
    // The kit's side panel, hidden to its slim bar. Open, it floats over the Simulate card from the window's right
    // edge while Simulate is docked, and takes its own room in the row once Simulate is a slim bar (`slot`): it never
    // covers the stage, except as a look opened from its slim bar in a window too narrow for it.
    <div className="sheet-slot" data-own-keys style={slot === undefined ? undefined : { width: slot }}>
      <Panel
        help={HELP.variables}
        name="Variables"
        side="right"
        icon="a-variables"
        width={width}
        onWidth={onWidth}
        roomWidth={roomWidth}
        defaultWidth={SHEET_W}
        hidden={hidden}
        overlay={overlay}
        onFold={onFold}
        onHidden={(h) => (h ? onClose() : onOpen())}
        count={api.model.vars?.length ?? api.model.params.length}
        className="studio-sheet"
        head={
          <Segmented<SheetTab>
            label="Tab"
            value={tab}
            onChange={setTab}
            options={[
              {
                value: "interface",
                label: "variables",
                hint: "Every top-level variable, then each component's parameters",
              },
              ...(canExport
                ? [
                    {
                      value: "paperboat" as const,
                      label: "paperboat",
                      hint: "Parameters passed to the model at run time, and the linked block",
                    },
                  ]
                : []),
            ]}
          />
        }
      >
        <div className="studio-sheet-body">
          {tab === "interface" ? (
            <>
              <VariablesTree model={api.model} mode="edit" />

              <section className="studio-sheet-section" aria-label="Entry points">
                <div className="studio-sheet-subhead">Entry points</div>
                <div className="studio-entries-grid">
                  <div className="studio-entries-col">
                    <span className="studio-entries-col-head">Inputs</span>
                    {inputs.length === 0 ? (
                      <span className="studio-prop-unit">none</span>
                    ) : (
                      inputs.map((entry) => (
                        <div key={entry.name} className="studio-entry-pill">
                          <span className="studio-entry-tag">in</span>
                          <span className="studio-entry-name" title={entry.target}>
                            {entry.name}
                          </span>
                          {entry.unit && <span className="studio-prop-unit">{entry.unit}</span>}
                          <RemoveKey
                            label={`Remove ${entry.name}`}
                            disabled={!!ro}
                            title={ro}
                            onClick={() => void api.removeEntry(entry.name)}
                          />
                        </div>
                      ))
                    )}
                  </div>
                  <div className="studio-entries-col">
                    <span className="studio-entries-col-head">Outputs</span>
                    {outputs.length === 0 ? (
                      <span className="studio-prop-unit">none</span>
                    ) : (
                      outputs.map((entry) => (
                        <div key={entry.name} className="studio-entry-pill">
                          <span className="studio-entry-tag">out</span>
                          <span className="studio-entry-name" title={entry.target}>
                            {entry.name}
                          </span>
                          {entry.unit && <span className="studio-prop-unit">{entry.unit}</span>}
                          <RemoveKey
                            label={`Remove ${entry.name}`}
                            disabled={!!ro}
                            title={ro}
                            onClick={() => void api.removeEntry(entry.name)}
                          />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            </>
          ) : (
            <>
              <section className="studio-sheet-section" aria-label="Parameter passthrough">
                <div className="studio-sheet-subhead">Parameters passed to Paperboat</div>
                <VariablesTree model={api.model} mode="passthrough" />
                <p className="studio-handoff-note">
                  A <b>passthrough</b> parameter becomes a Station property; Paperboat sets it when the model starts.
                  Everything else stays inside the model. The icon and the connector pins are drawn on the canvas:{" "}
                  <b>View ▸ Icon</b>.
                </p>
              </section>

              <section className="studio-sheet-section" aria-label="Paperboat block">
                <div className="studio-sheet-subhead">Paperboat block</div>
                <PaperboatBlock />
                <p className="studio-handoff-note">
                  Paperboat opens <code>{folderHint}</code> via File › Station… The Modelica icon is drawn in{" "}
                  <b>View ▸ Icon</b>.
                </p>
              </section>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
