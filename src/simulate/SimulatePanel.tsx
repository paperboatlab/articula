// The right card, beside the stage. On the Diagram, Text and 3D tabs a switch in its head says which side it shows:
// Simulate (the inputs, the parameters and the runs) or Variables (the model's own list, variables/VariablesTree). On
// the Icon tab it holds the icon editor's tools (icon/IconPanel). All stay mounted, so each comes back as it was: its
// scroll, what is typed, a run's plots.
import { type NotchOwner, Panel, Segmented, type usePanelFit, type useToasts } from "@paperboatlab/ui";
import { type Dispatch, type DragEvent, type SetStateAction, useLayoutEffect, useRef, useState } from "react";
import type { Dragged } from "../boards/cards.ts";
import { IconHead, IconPanel } from "../icon/IconPanel.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { HELP } from "../shell/docs.ts";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import { useGuestWhy } from "../shell/guest.ts";
import type { Doc } from "../shell/workspace.ts";
import type { Actions, RunFailure } from "../store/index.tsx";
import type { Run as TransferRun } from "../transfer/Transfer.tsx";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
import { keptAs } from "./kept.ts";
import { Simulate } from "./Simulate.tsx";
import { VariablesTree } from "../variables/VariablesTree.tsx";

import { usePage } from "../state/page.tsx";
/** What the panel shows, beside the icon tools. */
export type PanelSide = "simulate" | "variables";

export type SimulatePanelProps = {
  side: PanelSide;
  onSide: (side: PanelSide) => void;
  actions: Actions;
  api: StudioApi;
  /** Where the figure of the open run goes, how wide it is, and what hears whether it is there. */
  figureSlot: HTMLElement | null;
  figureW: number;
  setFigure: Dispatch<SetStateAction<boolean>>;
  bringFigure: (inList: boolean) => void;
  fit: ReturnType<typeof usePanelFit>;
  /** Whose runs these are: models of one name in two folders have nothing in common, and the runs count from 1 in each. */
  folder: string;
  /** The Icon tab shows: the panel holds the icon editor's tools. */
  icon: boolean;
  model: StudioModel;
  /** Runs dragged out of the panel, to a Board. */
  onDragOut: (what: Dragged, e: DragEvent) => void;
  onRunning: (r: boolean) => void;
  onWatch: (owner: NotchOwner | null) => void;
  openStop: (f: RunFailure) => void;
  place: Place | null | undefined;
  readOnly: string | undefined;
  mayPin: boolean;
  setChanged: Dispatch<SetStateAction<number>>;
  setLastRun: Dispatch<SetStateAction<TransferRun | null>>;
  setShapeRun: Dispatch<SetStateAction<ShapeRun | null>>;
  show: ReturnType<typeof useToasts>["show"];
  dismiss: ReturnType<typeof useToasts>["dismiss"];
  shownDocs: Doc[];
  simSlot: HTMLElement | null;
  simWidth: number;
  textWaits: string | undefined;
  /** The notch's check found the model unbalanced. */
  unbalanced: boolean;
};

export function SimulatePanel(o: SimulatePanelProps) {
  const { dispatch } = usePage();
  const runOff = useGuestWhy("simulate"); // Simulate and Re-simulate wait, as for a text that doesn't parse
  const {
    actions,
    api,
    figureSlot,
    figureW,
    fit,
    folder,
    icon,
    model,
    onDragOut,
    onRunning,
    onWatch,
    openStop,
    place,
    readOnly,
    mayPin,
    setChanged,
    bringFigure,
    setFigure,
    setLastRun,
    setShapeRun,
    show,
    dismiss,
    shownDocs,
    simSlot,
    simWidth,
    textWaits,
    unbalanced,
    side,
    onSide,
  } = o;
  // the icon tools and the variables are drawn from their first visit on, and then stay as they were left
  const [seen, setSeen] = useState(false);
  if (icon && !seen) setSeen(true);
  const [listed, setListed] = useState(false);
  if (side === "variables" && !listed) setListed(true);
  const card = fit.panel("r");
  const shown = !card.hidden || !!card.overlay;
  const variables = side === "variables";
  // the side that goes, by the switch or Alt V, takes no focus with it
  const sides = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (document.activeElement?.closest(".panel-side.off") && sides.current?.contains(document.activeElement))
      sides.current.closest(".panel")?.querySelector<HTMLElement>('.panel-head [aria-checked="true"]')?.focus();
  }, [side]);
  return (
    <Panel
      help={HELP.simulate}
      side="right"
      width={simWidth}
      {...card}
      showName={icon}
      className="simside"
      content={icon ? "icon" : "simulate"}
      contents={[
        {
          id: "simulate",
          name: variables ? "Variables" : "Simulate",
          icon: variables ? "a-variables" : "play",
          help: variables ? HELP.variables : HELP.simulate,
          head: (
            <Segmented<PanelSide>
              label="Panel"
              value={side}
              onChange={onSide}
              options={[
                { value: "simulate", label: "Simulate" },
                { value: "variables", label: "Variables" },
              ]}
            />
          ),
          fill: true,
          children: (
            <div className="panel-sides" ref={sides}>
              <div className={`panel-side${variables ? " off" : ""}`} inert={variables || undefined}>
                <Simulate
                  key={folder}
                  slot={simSlot}
                  figure={{
                    slot: figureSlot,
                    panel: fit.panel("f"),
                    width: figureW,
                    onShown: setFigure,
                    bring: bringFigure,
                  }}
                  icon={icon}
                  inView={!icon && !variables && shown}
                  actions={actions}
                  model={model}
                  models={shownDocs}
                  // its file, once it is known whether that is in a hub
                  keyOf={({ file, name }) => (file && place !== undefined ? keptAs(place, file) : name)}
                  onToast={show}
                  onDismiss={dismiss}
                  onDragOut={onDragOut}
                  onRunningChange={onRunning}
                  onWatch={onWatch}
                  onChanged={setChanged}
                  readOnly={readOnly}
                  mayPin={mayPin}
                  waits={runOff ?? textWaits}
                  onStop={(stopped) => dispatch({ type: "messages/stopped", stopped })}
                  unbalanced={unbalanced}
                  onOpenLine={openStop}
                  onKeep={(name, value) => api!.setParam(name, String(value))}
                  onRun={(r) => {
                    setShapeRun(r?.shapes?.length ? r : null);
                    dispatch({ type: "messages/drawn", messages: [] }); // the 3D view says it of this run's shapes
                  }}
                  onExportRun={setLastRun}
                  onSaid={(messages) => dispatch({ type: "messages/ran", messages })}
                />
              </div>
              <div className={`panel-side${variables ? "" : " off"}`} inert={!variables || undefined} data-own-keys>
                {listed && <VariablesTree />}
              </div>
            </div>
          ),
        },
        {
          id: "icon",
          name: "Icon",
          icon: "edit",
          help: HELP.stage, // the icon editor is in the stage's docs
          fill: true,
          tools: seen && <IconHead />,
          children: seen && <IconPanel />,
        },
      ]}
    />
  );
}
