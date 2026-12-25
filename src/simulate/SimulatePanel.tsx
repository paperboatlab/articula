// The right card, beside the stage. On the Diagram, Text and 3D tabs it is Simulate: the runs and their variables. On the
// Icon tab it holds the icon editor's tools (icon/IconPanel). The kit's Panel keeps both mounted, so each comes back as
// it was: its scroll, what is typed, a run's plots.
import { type Message, type NotchOwner, Panel, type usePanelFit, type useToasts } from "@paperboatlab/ui";
import { type Dispatch, type SetStateAction, useState } from "react";
import { IconHead, IconPanel } from "../icon/IconPanel.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { checkedBalance } from "../notch/notch.ts";
import { HELP } from "../shell/docs.ts";
import { useGuestWhy } from "../shell/guest.ts";
import type { Doc } from "../shell/workspace.ts";
import type { Actions, RunFailure } from "../store/index.tsx";
import type { Run as TransferRun } from "../transfer/Transfer.tsx";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
import { runSaid, Simulate } from "./Simulate.tsx";

import { usePage } from "../state/page.tsx";
export type SimulatePanelProps = {
  actions: Actions;
  api: StudioApi;
  /** Where the figure of the open run goes, how wide it is, and what hears whether it is there. */
  figureSlot: HTMLElement | null;
  figureW: number;
  setFigure: Dispatch<SetStateAction<boolean>>;
  /** The notch's badge says balanced, settled (a Check or its own count): no output is called unwired. */
  balanced: boolean;
  fit: ReturnType<typeof usePanelFit>;
  /** Whose runs these are: models of one name in two folders have nothing in common, and the runs count from 1 in each. */
  folder: string;
  /** The Icon tab shows: the panel holds the icon editor's tools. */
  icon: boolean;
  lastCheck: { reply: string; messages: Message[] } | null;
  model: StudioModel;
  onRunning: (r: boolean) => void;
  onWatch: (owner: NotchOwner | null) => void;
  openStop: (f: RunFailure) => void;
  readOnly: string | undefined;
  mayPin: boolean;
  setChanged: Dispatch<SetStateAction<number>>;
  setLastRun: Dispatch<SetStateAction<TransferRun | null>>;
  setShapeRun: Dispatch<SetStateAction<ShapeRun | null>>;
  show: ReturnType<typeof useToasts>["show"];
  shownDocs: Doc[];
  simSlot: HTMLElement | null;
  simWidth: number;
  textDirty: boolean;
  textWaits: string | undefined;
};

export function SimulatePanel(o: SimulatePanelProps) {
  const { dispatch } = usePage();
  const runOff = useGuestWhy("simulate"); // Simulate and Re-simulate wait, as for a text that doesn't parse
  const {
    actions,
    api,
    balanced,
    figureSlot,
    figureW,
    fit,
    folder,
    icon,
    lastCheck,
    model,
    onRunning,
    onWatch,
    openStop,
    readOnly,
    mayPin,
    setChanged,
    setFigure,
    setLastRun,
    setShapeRun,
    show,
    shownDocs,
    simSlot,
    simWidth,
    textDirty,
    textWaits,
  } = o;
  // the icon tools are drawn from their first visit on, and then stay as they were left
  const [seen, setSeen] = useState(false);
  if (icon && !seen) setSeen(true);
  const side = fit.panel("r");
  return (
    <Panel
      help={HELP.simulate}
      side="right"
      width={simWidth}
      {...side}
      className="simside"
      content={icon ? "icon" : "simulate"}
      contents={[
        {
          id: "simulate",
          name: "Simulate",
          icon: "play",
          children: (
            <Simulate
              key={folder}
              slot={simSlot}
              figure={{ slot: figureSlot, panel: fit.panel("f"), width: figureW, onShown: setFigure }}
              icon={icon}
              inView={!icon && (!side.hidden || !!side.overlay)}
              actions={actions}
              model={model}
              models={shownDocs.map((d) => d.name)}
              onToast={show}
              onRunningChange={onRunning}
              onWatch={onWatch}
              onChanged={setChanged}
              readOnly={readOnly}
              mayPin={mayPin}
              waits={runOff ?? textWaits}
              onStop={(stopped) => dispatch({ type: "messages/stopped", stopped })}
              balanced={!textDirty && (balanced || (!!lastCheck && checkedBalance(lastCheck).kind === "balanced"))}
              onOpenLine={openStop}
              onKeep={(name, value) => api!.setParam(name, String(value))}
              onRun={(r) => (
                setShapeRun(r?.shapes?.length ? r : null),
                setLastRun(r),
                dispatch({ type: "messages/ran", messages: runSaid(r) })
              )}
            />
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
