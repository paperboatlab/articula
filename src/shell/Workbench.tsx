// The workbench of an open folder or hub: the left card (Files and the Library), the stage with its notch, the figure of
// the open run beside it, the right card (Simulate and Variables) on its gutter, and the dialogs of a part, Extend… and
// New class.
import type { KeyBinding } from "@codemirror/view";
import {
  describe,
  type Log,
  type MenuEntry,
  type NotchHandle,
  type NotchOwner,
  SLIM_WIDTH,
  Spinner,
  Split as Gutter,
  type TransferMode,
  type usePanelFit,
  type useToasts,
} from "@paperboatlab/ui";
import type { DocStates, EditorSettings } from "@paperboatlab/ui/editor";
import type { FileHistory, TreeDrops } from "@paperboatlab/ui/files";
import type { SharedHub, SharedSettings, Workspace as Place } from "@paperboatlab/ui/workspace";
import {
  type Dispatch,
  type DragEvent,
  type JSX,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useState,
} from "react";
import type { Dragged } from "../boards/cards.ts";
import { ComponentDialog } from "../component/ComponentDialog.tsx";
import { ComponentPopover } from "../component/index.tsx";
import { IconEditorProvider } from "../icon/editor.tsx";
import type { Parts } from "../library/found.ts";
import { ExtendDialog } from "../library/LibraryClass.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { RunNotch } from "../notch/index.tsx";
import type { OmcClient } from "../omc/omc.ts";
import { type PanelSide, SimulatePanel } from "../simulate/SimulatePanel.tsx";
import { stopWords } from "../simulate/StopCard.tsx";
import type { Dialog, DialogsView } from "../state/dialogs.ts";
import type { LastCheck } from "../state/messages.ts";
import type { MessageId, Values } from "../messages.ts";
import type { Actions, RunFailure } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";
import type { Run as TransferRun } from "../transfer/Transfer.tsx";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
import type { Side, Stage, TextView } from "./commands.ts";
import { HELP } from "./docs.ts";
import { type AddedPart, FilesRail } from "./FilesRail.tsx";
import { FIGURE_MIN, GUTTER, SIMULATE_W, STAGE_MIN } from "./layout.ts";
import type { NewClassSpec } from "./newClass.ts";
import { NewClassSheet } from "./NewClassSheet.tsx";
import type { Nested, RailTab } from "./Rail.tsx";
import { OpenTabs, StageView, type StageViewProps } from "./StageView.tsx";
import { isLib } from "./strip.ts";
import type { LibTab } from "./strip.ts";
import type { TrashList } from "./trash.ts";
import type { Doc, GitState, Workspace, WorkspaceEntry } from "./workspace.ts";

export type WorkbenchProps = {
  actions: Actions;
  added: RefObject<AddedPart[]>;
  api: StudioApi | null;
  arrange: StageViewProps["arrange"];
  banner: JSX.Element | null;
  canExport: boolean;
  changed: number;
  checkAll: (pkg: string, load?: string) => Promise<void>;
  checkMarks: Record<string, boolean>;
  checkable: Record<string, number>;
  checking: boolean;
  classes: Parts;
  closeDialog: (dialog: Dialog | "settings" | "help" | "newClass") => void;
  closeDocuments: (asked: string[], autosave?: boolean) => Promise<void>;
  coming: StageViewProps["coming"];
  createNewClass: (spec: NewClassSpec) => Promise<void>;
  current: string | null;
  dialogs: DialogsView;
  docMenu: (file: string) => MenuEntry[];
  docStates: DocStates;
  docs: Doc[];
  duplicate: (entry: WorkspaceEntry) => void;
  editing: string | null;
  editor: EditorSettings;
  editorHandle: RefObject<TextEditorHandle | null>;
  exportWhy: string;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  extending: { cls: string; as: "copy" | "extend" } | null;
  drops: TreeDrops | undefined;
  fileSteps: FileHistory;
  /** The figure of the open run is there; its width, dragged on the gutter to the stage, and the one it has at first. */
  figure: boolean;
  figureW: number;
  figureWidth: () => number;
  fileWords: { say: string; detail: string } | null;
  fit: ReturnType<typeof usePanelFit>;
  /** Files' width, dragged on its inner edge (shell/layout.ts). */
  filesW: number;
  /** The open folder's or hub's path, while it is this window's; none while another window has another one open. */
  folder: string;
  git: GitState | null;
  keep: (id: string | null) => void;
  laid: Record<Side | "f", boolean>;
  lastCheck: LastCheck | null;
  libClass: LibTab | null;
  markOf: StageViewProps["markOf"];
  libraries: number;
  model: StudioModel | undefined;
  moveEntry: (source: WorkspaceEntry, target?: WorkspaceEntry) => void;
  switchFile: (path: string) => void;
  needs: { notice: ReactNode; recheck: () => void };
  nested: Record<string, Nested>;
  newPackage: (entry?: WorkspaceEntry) => void;
  notch: RefObject<NotchHandle | null>;
  notes: ReturnType<typeof useToasts>;
  omc: OmcClient;
  /** Runs dragged out of the Simulate panel, to a Board. */
  onDragOut: (what: Dragged, e: DragEvent) => void;
  onRunning: (r: boolean) => void;
  openDialog: (dialog: Dialog) => void;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openFile: () => void;
  openHelp: (query: string) => void;
  openLib: (lib: LibTab) => void;
  openNewClass: (entry?: WorkspaceEntry) => void;
  openStop: (f: RunFailure) => void;
  openTransfer: (mode: TransferMode, kind?: string) => void;
  pinned: ReadonlySet<string>;
  place: Place | null | undefined;
  popover: string | null;
  preview: string | null;
  qualified: (entry: WorkspaceEntry) => string;
  rail: RailTab;
  railHidden: boolean;
  /** Reveal in Files (a tab's menu): a new request each time; the kit's tree goes to the file. */
  revealed: { path: string } | undefined;
  readOnly: string | undefined;
  removeClass: (entry: WorkspaceEntry) => void;
  removePackage: (entry: WorkspaceEntry) => void;
  removeMany: (entries: WorkspaceEntry[]) => void;
  rename: (entry: WorkspaceEntry) => void;
  runCheck: (quiet?: boolean) => Promise<unknown>;
  running: boolean;
  /** A shared hub's run this window watches (Simulate's), and what hears of it. */
  watched: NotchOwner | null;
  setWatched: (owner: NotchOwner | null) => void;
  saveAs: () => void;
  saveCurrent: (asked?: boolean) => Promise<void>;
  say: (text: string, level?: Log["level"]) => void;
  setChanged: Dispatch<SetStateAction<number>>;
  setChosenFiles: Dispatch<SetStateAction<string[]>>;
  setEditing: Dispatch<SetStateAction<string | null>>;
  setExtending: Dispatch<SetStateAction<{ cls: string; as: "copy" | "extend" } | null>>;
  setLastRun: Dispatch<SetStateAction<TransferRun | null>>;
  setFigure: Dispatch<SetStateAction<boolean>>;
  bringFigure: (inList: boolean) => void;
  setFigureW: (width: number) => void;
  setFilesW: (width: number) => void;
  setPopover: Dispatch<SetStateAction<string | null>>;
  setRail: Dispatch<SetStateAction<RailTab>>;
  setShapeRun: Dispatch<SetStateAction<ShapeRun | null>>;
  setShownLib: Dispatch<SetStateAction<string | null>>;
  setSimSlot: Dispatch<SetStateAction<HTMLElement | null>>;
  setSimWidth: Dispatch<SetStateAction<number>>;
  setStageView: Dispatch<SetStateAction<Stage>>;
  setTextDirty: Dispatch<SetStateAction<boolean>>;
  setTextView: Dispatch<SetStateAction<TextView>>;
  sharedHub: SharedHub | undefined;
  shapeRun: ShapeRun | null;
  shared: SharedSettings;
  /** Which side the right card shows. */
  panelSide: PanelSide;
  onPanelSide: (side: PanelSide) => void;
  show: ReturnType<typeof useToasts>["show"];
  dismiss: ReturnType<typeof useToasts>["dismiss"];
  shown: "light" | "dark";
  shownDocs: Doc[];
  simSlot: HTMLElement | null;
  simWidth: number;
  sourceLine: number;
  spinning: string | undefined;
  stageOptions: { value: Stage; label: string; hint: string }[];
  stageView: Stage;
  stopped: RunFailure | null;
  strip: string[];
  textDirty: boolean;
  textKeys: KeyBinding[];
  textWaits: "The text doesn't parse: Simulate waits for it (see the mark in Text)" | undefined;
  toggle: (id: string, hide?: boolean) => void;
  trash: TrashList | null;
  textView: TextView;
  workspace: Workspace | null;
};

export function Workbench(o: WorkbenchProps) {
  const [unbalanced, setUnbalanced] = useState(false); // the notch's badge, for Simulate's warnings (#275)
  const [figureSlot, setFigureSlot] = useState<HTMLElement | null>(null);
  const {
    actions,
    added,
    api,
    arrange,
    banner,
    canExport,
    changed,
    checkAll,
    checkMarks,
    checkable,
    checking,
    classes,
    closeDialog,
    closeDocuments,
    coming,
    createNewClass,
    current,
    dialogs,
    docMenu,
    docStates,
    docs,
    duplicate,
    editing,
    editor,
    editorHandle,
    exportWhy,
    fail,
    extending,
    figure,
    figureW,
    figureWidth,
    drops,
    fileSteps,
    fileWords,
    filesW,
    fit,
    folder,
    git,
    keep,
    laid,
    lastCheck,
    libClass,
    markOf,
    libraries,
    model,
    moveEntry,
    switchFile,
    needs,
    nested,
    newPackage,
    notch,
    notes,
    omc,
    onDragOut,
    onRunning,
    openDialog,
    openDocument,
    openFile,
    openHelp,
    openLib,
    openNewClass,
    openStop,
    openTransfer,
    pinned,
    place,
    popover,
    preview,
    qualified,
    rail,
    railHidden,
    revealed,
    readOnly,
    removeClass,
    removePackage,
    removeMany,
    rename,
    runCheck,
    running,
    watched,
    setWatched,
    saveAs,
    saveCurrent,
    say,
    bringFigure,
    setChanged,
    setChosenFiles,
    setEditing,
    setExtending,
    setFigure,
    setFigureW,
    setFilesW,
    setLastRun,
    setPopover,
    setRail,
    setShapeRun,
    setShownLib,
    setSimSlot,
    setSimWidth,
    setStageView,
    setTextDirty,
    setTextView,
    sharedHub,
    shapeRun,
    shared,
    panelSide,
    onPanelSide,
    show,
    dismiss,
    shown,
    shownDocs,
    simSlot,
    simWidth,
    sourceLine,
    spinning,
    stageOptions,
    stageView,
    stopped,
    strip,
    textDirty,
    textKeys,
    textWaits,
    toggle,
    trash,
    textView,
    workspace,
  } = o;
  const iconShown = stageView === "icon" && !libClass;
  const right = fit.panel("r");
  return (
    <main className="ws">
      <FilesRail
        {...{
          actions,
          added,
          api,
          checkAll,
          checkMarks,
          checkable,
          drops,
          duplicate,
          fileSteps,
          filesW,
          fit,
          git,
          classes,
          libraries,
          model,
          moveEntry,
          switchFile,
          nested,
          newPackage,
          notes,
          omc,
          openDialog,
          openDocument,
          openHelp,
          openLib,
          openNewClass,
          qualified,
          rail,
          railHidden,
          revealed,
          readOnly,
          removeClass,
          removePackage,
          removeMany,
          rename,
          say,
          setChosenFiles,
          setExtending,
          setFilesW,
          setRail,
          sharedHub,
          show,
          spinning,
          toggle,
          trash,
          workspace,
        }}
      />
      {!api || !model ? (
        <div className="mid bay empty-bay">
          {banner}
          <main className="panel stage" aria-label="No model open" data-focus data-help={HELP.stage}>
            {strip.some(isLib) && (
              <OpenTabs
                {...{
                  actions,
                  closeDocuments,
                  current,
                  docMenu,
                  docs,
                  editor,
                  keep,
                  libClass,
                  markOf,
                  model,
                  omc,
                  openDocument,
                  openFile,
                  pinned,
                  preview,
                  setExtending,
                  setShownLib,
                  shown,
                  shownDocs,
                  strip,
                  textDirty,
                }}
              />
            )}
            {!libClass && (
              <p className="stage-empty" role="status">
                {fileWords ? (
                  <span className="stage-opening">
                    <Spinner size={16} />
                    {fileWords.say}
                    <span className="mono">{fileWords.detail}</span>
                  </span>
                ) : (
                  <span>No model open: pick one in Files, or New model ({describe("Ctrl N")}).</span>
                )}
              </p>
            )}
          </main>
        </div>
      ) : (
        <>
          {/* the Icon tab's editor is in two places: its canvas in the stage, its tools in the right panel */}
          <IconEditorProvider active={iconShown} failed={(e) => fail(e, "articula.msg.not-saved")}>
            <Gutter
              label="Simulate width"
              size={laid.r ? 38 : simWidth}
              defaultSize={SIMULATE_W}
              min={320}
              max={right.roomWidth}
              otherMin={STAGE_MIN + (figure ? (laid.f ? SLIM_WIDTH : figureW) + GUTTER : 0)}
              onSize={(w) => (setSimWidth(w), laid.r && toggle("r", false))}
              onHidden={() => toggle("r", true)}
            >
              <Gutter
                label="Figure width"
                className={`stage-figure${figure ? "" : " away"}${figure && !laid.f ? "" : " fixed"}`}
                size={!figure ? 0 : laid.f ? SLIM_WIDTH : figureW}
                defaultSize={figureWidth()}
                min={FIGURE_MIN}
                max={fit.panel("f").roomWidth}
                otherMin={STAGE_MIN}
                onSize={setFigureW}
              >
                <div className="mid bay">
                  {banner}
                  {needs.notice && (
                    <div data-help={HELP["model-needs"]} style={{ display: "contents" }}>
                      {needs.notice}
                    </div>
                  )}
                  <StageView
                    {...{
                      actions,
                      arrange,
                      fail,
                      api,
                      classes,
                      closeDocuments,
                      coming,
                      current,
                      docMenu,
                      docStates,
                      docs,
                      editor,
                      editorHandle,
                      git,
                      iconClosed: !!right.hidden && !right.overlay,
                      keep,
                      lastCheck,
                      libClass,
                      markOf,
                      model,
                      omc,
                      openDocument,
                      openFile,
                      pinned,
                      preview,
                      readOnly,
                      runCheck,
                      saveAs,
                      setEditing,
                      setExtending,
                      setPopover,
                      setShownLib,
                      setStageView,
                      setTextDirty,
                      setTextView,
                      shapeRun,
                      show,
                      shown,
                      shownDocs,
                      sourceLine,
                      stageOptions,
                      stageView,
                      strip,
                      textDirty,
                      textKeys,
                      textView,
                    }}
                  />
                  <RunNotch
                    openMode={shared.open}
                    canExport={canExport}
                    why={exportWhy}
                    beforeExport={() =>
                      // the station is built from the file: one that can't be saved stops here, and says so
                      saveCurrent().catch((e: Error) => {
                        fail(e, "articula.msg.not-saved");
                        throw e;
                      })
                    }
                    onExport={place ? () => openTransfer("export", "station") : undefined}
                    onLog={say}
                    running={running}
                    owner={watched ?? undefined}
                    checking={checking}
                    onCheck={() => void runCheck()}
                    onSlot={setSimSlot}
                    handle={notch}
                    changed={changed}
                    stopped={stopped ? stopWords(stopped).key : undefined}
                    waits={textWaits}
                    checked={lastCheck}
                    unchecked={textDirty}
                    onUnbalanced={setUnbalanced}
                    libraries={libraries}
                  />
                </div>
                <div className="figure-slot" ref={setFigureSlot} data-own-keys />
              </Gutter>
              <SimulatePanel
                {...{
                  actions,
                  api,
                  figureSlot,
                  side: panelSide,
                  onSide: onPanelSide,
                  figureW: figure ? figureW : 0,
                  fit,
                  folder,
                  icon: iconShown,
                  model,
                  onDragOut,
                  onRunning,
                  onWatch: setWatched,
                  openStop,
                  place,
                  readOnly,
                  mayPin: !!place && !readOnly,
                  bringFigure,
                  setChanged,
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
                }}
              />
            </Gutter>
          </IconEditorProvider>
          {popover && (
            <ComponentPopover
              component={popover}
              onClose={() => setPopover(null)}
              onSetting={(name, value) => void actions.modify(popover, { [name]: value })}
            />
          )}
          {editing && (
            <ComponentDialog
              component={editing}
              onApply={(e, each, items) => actions.modify(editing, e, each, items)}
              onClose={() => setEditing(null)}
            />
          )}
        </>
      )}
      {extending && (
        <ExtendDialog
          key={`${extending.cls}:${extending.as}`}
          omc={omc}
          cls={extending.cls}
          as={extending.as}
          workspace={workspace}
          onClose={() => setExtending(null)}
          onCreate={async (spec) => {
            await createNewClass(spec);
            setShownLib(null);
          }}
        />
      )}
      {dialogs.newClass && (
        <NewClassSheet
          workspace={workspace}
          model={model}
          defaultWithin={dialogs.newClass.within}
          onClose={() => closeDialog("newClass")}
          onCreate={createNewClass}
        />
      )}
    </main>
  );
}
