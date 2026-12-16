// The right card: the source above and Simulate's plots below (Focus picks Source, Both or Plots), beside the stage.
import { type Message, Panel, Segmented, type usePanelFit, type useToasts } from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import type { Dispatch, SetStateAction } from "react";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { checkedBalance } from "../notch/notch.ts";
import type { Focus } from "../shell/commands.ts";
import { HELP } from "../shell/docs.ts";
import type { Doc } from "../shell/workspace.ts";
import { Split, type View } from "../source/Split.tsx";
import type { Actions, RunFailure } from "../store/index.tsx";
import type { Run as TransferRun } from "../transfer/Transfer.tsx";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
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
  lastCheck: { reply: string; messages: Message[] } | null;
  model: StudioModel;
  onRunning: (r: boolean) => void;
  openStop: (f: RunFailure) => void;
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
  const {
    actions,
    api,
    balanced,
    editor,
    fit,
    focus,
    lastCheck,
    model,
    onRunning,
    openStop,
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
  return (
    <Panel
      help={HELP.simulate}
      name="Simulate"
      side="right"
      icon="play"
      width={simWidth}
      {...fit.panel("r")}
      className={`simside focus-${focus}`}
      head={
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
      }
    >
      <Split model={model} actions={actions} view={view} onView={setView} settings={editor} appTheme={shown} />
      <Simulate
        slot={simSlot}
        actions={actions}
        model={model}
        models={shownDocs.map((d) => d.name)}
        onToast={show}
        onRunningChange={onRunning}
        onChanged={setChanged}
        readOnly={readOnly}
        waits={textWaits}
        onStop={(stopped) => dispatch({ type: "messages/stopped", stopped })}
        balanced={!textDirty && (balanced || (!!lastCheck && checkedBalance(lastCheck).kind === "balanced"))}
        onOpenLine={openStop}
        onKeep={(name, value) => api!.setParam(name, String(value))}
        onRun={(r) => (
          setShapeRun(r?.shapes?.length ? r : null),
          setLastRun(r),
          dispatch({ type: "messages/ran", messages: r?.messages ?? [] })
        )}
      />
    </Panel>
  );
}
