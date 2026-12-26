// The workflow's dialogs, each shown while it holds what it asks for: Open's asks and pickers (`ask`), the unsaved
// work before a folder or hub goes, a name or a yes (`question`), a class's new name (`renaming`), a save over a file that changed on disk (`changed`),
// Export and Import, the export's picker over a hub, Make a package and its folder, and Switch app. Pure; test/workflowState.test.ts runs it.
import type { Ask, TransferMode } from "@paperboatlab/ui";
import type { SwitchItem } from "@paperboatlab/ui/workspace";
import type { ClassUses } from "../rename.ts";

/** Open's dialogs: Open asks, our picker over the hub, a typed path in a browser, Copy to. */
export type AskFor = "open" | "pickOpen" | "pickSave" | "folder" | "file" | "copyTo";

/** The page asks before the open work goes: what is closing, and what follows. */
export type UnsavedAsk = { closing?: string; then: (autosave: boolean) => Promise<void> | void };

/** Export as ▸ / Import ▸ (the kit's TransferDialog), on a kind. */
export type TransferOpen = { mode: TransferMode; kind?: string };

/** A picker that answers a promise: the export's file over a hub, Make a package's folder in a browser. */
export type ExportPick = { name: string; types: string[]; done: (path: string | null) => void };
export type FolderPick = { title: string; done: (path: string | null) => void };

/** Rename a class (#631): `value` its name, `uses` what the rename would change, `run` with the new name and the files
 *  it was told it can't change. */
export type RenameAsk = {
  title: string;
  help?: string;
  value: string;
  uses: Promise<ClassUses>;
  run: (to: string, leave: string[]) => void;
};

/** A save over a file that holds something else by now, or that is `gone`: which stays (null: neither, not now). */
export type ChangedAsk = { name: string; done: (which: "load" | "keep" | null) => void };

export type WorkflowView = {
  ask: AskFor | null;
  unsaved: UnsavedAsk | null;
  question: Ask | null;
  renaming: RenameAsk | null;
  changed: ChangedAsk | null;
  transfer: TransferOpen | null;
  exportPick: ExportPick | null;
  /** Make a package from these files. */
  making: string[] | null;
  makeFolder: FolderPick | null;
  /** Switch app (Alt A): this workspace's apps and recent files. */
  switcher: SwitchItem[] | null;
};

/** One action per dialog: shown with what it holds, or shut with null. */
export type WorkflowAction = {
  [K in keyof WorkflowView]: { type: "workflow/show"; dialog: K; holds: WorkflowView[K] };
}[keyof WorkflowView];

export const NO_WORKFLOW: WorkflowView = {
  ask: null,
  unsaved: null,
  question: null,
  renaming: null,
  changed: null,
  transfer: null,
  exportPick: null,
  making: null,
  makeFolder: null,
  switcher: null,
};

export function workflowReducer(s: WorkflowView, a: WorkflowAction): WorkflowView {
  return s[a.dialog] === a.holds ? s : { ...s, [a.dialog]: a.holds };
}

/** Each dialog's setter, as the code that opens and shuts it calls it. */
export const workflowSetters = (dispatch: (a: WorkflowAction) => void) => {
  const show =
    <K extends keyof WorkflowView>(dialog: K) =>
    (holds: WorkflowView[K]) =>
      dispatch({ type: "workflow/show", dialog, holds } as WorkflowAction);
  return {
    setAsk: show("ask"),
    setUnsaved: show("unsaved"),
    setQuestion: show("question"),
    setRenaming: show("renaming"),
    setChanged: show("changed"),
    setTransfer: show("transfer"),
    setExportPick: show("exportPick"),
    setMaking: show("making"),
    setAskMakeFolder: show("makeFolder"),
    setSwitcher: show("switcher"),
  };
};
