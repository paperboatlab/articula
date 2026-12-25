// The right card, beside the stage. On the Diagram, Text and 3D tabs it is Simulate: the source above and the plots
// below (Focus picks Source, Both or Plots). On the Icon tab it holds the icon editor's tools (icon/IconPanel). The
// kit's Panel keeps both mounted, so each comes back as it was: its scroll, what is typed, a run's plots.
import { type Message, type NotchOwner, Panel, Segmented, type usePanelFit, type useToasts } from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import { type Dispatch, type SetStateAction, useState } from "react";
import { IconHead, IconPanel } from "../icon/IconPanel.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { checkedBalance } from "../notch/notch.ts";
import type { Focus } from "../shell/commands.ts";
import { HELP } from "../shell/docs.ts";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import { useGuestWhy } from "../shell/guest.ts";
import type { Doc } from "../shell/workspace.ts";
import { Split, type View } from "../source/Split.tsx";
import type { Actions, RunFailure } from "../store/index.tsx";
import type { Run as TransferRun } from "../transfer/Transfer.tsx";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
import { keptAs } from "./kept.ts";
import { Simulate } from "./Simulate.tsx";

import { usePage } from "../state/page.tsx";
export type SimulatePanelProps = {
  actions: Actions;
  api: StudioApi;
  /** The notch's badge says balanced, settled (a Check or its own count): no output is called unwired. */
  balanced: boolean;
  editor: EditorSettings;
  fit: ReturnType<typeof usePanelFit>;
  focus: Focus;
  /** The Icon tab shows: the panel holds the icon editor's tools. */
  icon: boolean;
  lastCheck: { reply: string; messages: Message[] } | null;
  model: StudioModel;
  onRunning: (r: boolean) => void;
  onWatch: (owner: NotchOwner | null) => void;
  openStop: (f: RunFailure) => void;
  place: Place | null | undefined;
  readOnly: string | undefined;
  setChanged: Dispatch<SetStateAction<number>>;
  setFocus: Dispatch<SetStateAction<Focus>>;
  setLastRun: Dispatch<SetStateAction<TransferRun | null>>;
  setShapeRun: Dispatch<SetStateAction<ShapeRun | null>>;
  setView: Dispatch<SetStateAction<View>>;
  show: ReturnType<typeof useToasts>["show"];
  shown: "light" | "dark";
  shownDocs: Doc[];
  simSlot: HTMLElement | null;
  simWidth: number;
  textDirty: boolean;
  textWaits: string | undefined;
  view: View;
};

export function SimulatePanel(o: SimulatePanelProps) {
  const { dispatch } = usePage();
  const runOff = useGuestWhy("simulate"); // Simulate and Re-simulate wait, as for a text that doesn't parse
  const {
    actions,
    api,
    balanced,
    editor,
    fit,
    focus,
    icon,
    lastCheck,
    model,
    onRunning,
    onWatch,
    openStop,
    place,
    readOnly,
    setChanged,
    setFocus,
    setLastRun,
    setShapeRun,
    setView,
    show,
    shown,
    shownDocs,
    simSlot,
    simWidth,
    textDirty,
    textWaits,
    view,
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
      className={`simside focus-${focus}`}
      content={icon ? "icon" : "simulate"}
      contents={[
        {
          id: "simulate",
          name: "Simulate",
          icon: "play",
          head: (
            <Segmented<Focus>
              label="Focus"
              value={focus}
              onChange={setFocus}
              options={[
                { value: "code", label: "Source", hint: "The source fills the card" },
                { value: "split", label: "Both", hint: "Source above, plots below" },
                { value: "scopes", label: "Plots", hint: "The plots fill the card" },
              ]}
            />
          ),
          children: (
            <>
              <Split model={model} actions={actions} view={view} onView={setView} settings={editor} appTheme={shown} />
              <Simulate
                slot={simSlot}
                inView={!icon && focus !== "code" && (!side.hidden || !!side.overlay)}
                actions={actions}
                model={model}
                models={shownDocs.map((d) => d.name)}
                keyOf={(name) => {
                  // its file, once it is known whether that is in a hub
                  const file = name === model.name ? model.file : shownDocs.find((d) => d.name === name)?.file;
                  return file && place !== undefined ? keptAs(place, file) : name;
                }}
                onToast={show}
                onRunningChange={onRunning}
                onWatch={onWatch}
                onChanged={setChanged}
                readOnly={readOnly}
                waits={runOff ?? textWaits}
                onStop={(stopped) => dispatch({ type: "messages/stopped", stopped })}
                balanced={!textDirty && (balanced || (!!lastCheck && checkedBalance(lastCheck).kind === "balanced"))}
                onOpenLine={openStop}
                onKeep={(name, value) => api!.setParam(name, String(value))}
                onRun={(r) => (setShapeRun(r?.shapes?.length ? r : null), setLastRun(r))}
                onSaid={(messages) => dispatch({ type: "messages/ran", messages })}
              />
            </>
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
