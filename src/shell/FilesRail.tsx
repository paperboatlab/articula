// The left card: Files (the folder's or hub's tree, its steps and its trash) and the Library.
import { copyText, type Log, type usePanelFit, type useToasts } from "@paperboatlab/ui";
import { type FileHistory, fileStepMenu, type TreeDrops, trashMenuItem } from "@paperboatlab/ui/files";
import type { SharedHub } from "@paperboatlab/ui/workspace";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ClassIndex } from "../library/classIndex.ts";
import { Library } from "../library/Library.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import type { Dialog } from "../state/dialogs.ts";
import { useWorkflow } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import { toast } from "./docs.ts";
import { type Nested, Rail, type RailTab } from "./Rail.tsx";
import type { LibTab } from "./strip.ts";
import type { TrashList } from "./trash.ts";
import type { GitState, Workspace, WorkspaceEntry } from "./workspace.ts";

/** A part that a double-click in the Library added, and its note `id`, whose Remove takes that part back. */
export type AddedPart = { id: number; name: string; model: string; file?: string; seen?: boolean };

export type FilesRailProps = {
  actions: Actions;
  added: RefObject<AddedPart[]>;
  api: StudioApi | null;
  checkAll: (pkg: string, load?: string) => Promise<void>;
  checkMarks: Record<string, boolean>;
  checkable: Record<string, number>;
  /** Files and folders dropped on the tree from outside; none where nothing may be written. */
  drops: TreeDrops | undefined;
  duplicate: (entry: WorkspaceEntry) => void;
  fileSteps: FileHistory;
  /** Its width, and the drag of its inner edge that changes it. */
  filesW: number;
  fit: ReturnType<typeof usePanelFit>;
  git: GitState | null;
  classes: ClassIndex;
  libraries: number;
  model: StudioModel | undefined;
  moveEntry: (source: WorkspaceEntry, target?: WorkspaceEntry) => void;
  /** A file of Files' other rows: the preview window, or its app, as Settings says (switcher.tsx). */
  switchFile: (path: string) => void;
  nested: Record<string, Nested>;
  sharedHub: SharedHub | undefined;
  newPackage: (entry?: WorkspaceEntry) => void;
  notes: ReturnType<typeof useToasts>;
  omc: OmcClient;
  openDialog: (dialog: Dialog) => void;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openHelp: (query: string) => void;
  openLib: (lib: LibTab) => void;
  openNewClass: (entry?: WorkspaceEntry) => void;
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
  say: (text: string, level?: Log["level"]) => void;
  setChosenFiles: Dispatch<SetStateAction<string[]>>;
  setExtending: Dispatch<SetStateAction<{ cls: string; as: "copy" | "extend" } | null>>;
  setFilesW: (width: number) => void;
  setRail: Dispatch<SetStateAction<RailTab>>;
  show: ReturnType<typeof useToasts>["show"];
  spinning: string | undefined;
  toggle: (id: string, hide?: boolean) => void;
  trash: TrashList | null;
  workspace: Workspace | null;
};

export function FilesRail(o: FilesRailProps) {
  const {
    actions,
    added,
    api,
    checkAll,
    checkMarks,
    checkable,
    classes,
    drops,
    duplicate,
    fileSteps,
    filesW,
    fit,
    git,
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
  } = o;
  const { setMaking } = useWorkflow();
  return (
    <Rail
      tab={rail}
      onTab={setRail}
      collapsed={railHidden}
      width={filesW}
      roomWidth={fit.panel("l").roomWidth}
      onWidth={setFilesW}
      overlay={fit.overlay === "l"}
      onFold={() => fit.fold("l")}
      onToggle={(h) => toggle("l", h)}
      workspace={workspace}
      readOnly={!!readOnly}
      git={git}
      active={model?.file}
      reveal={revealed}
      opening={spinning}
      onOpen={(file, kept) => void openDocument(file, undefined, true, !kept)}
      onOther={switchFile}
      onNewClass={openNewClass}
      onNewPackage={newPackage}
      onDuplicate={duplicate}
      onRename={rename}
      onDelete={(entry) => (entry.kind === "package" ? removePackage(entry) : removeClass(entry))}
      onDeleteMany={removeMany}
      onMove={moveEntry}
      drops={drops}
      onUndo={() => void fileSteps.undo()}
      onRedo={() => void fileSteps.redo()}
      onChoose={setChosenFiles}
      onMake={setMaking}
      filesMenu={
        readOnly
          ? undefined
          : [...fileStepMenu(fileSteps), "-", trashMenuItem(trash?.list.length ?? 0, () => openDialog("trash"))]
      }
      nested={nested}
      people={sharedHub?.files}
      marks={checkMarks}
      classOf={qualified}
      checkCount={(entry) =>
        entry.kind === "class"
          ? nested[entry.path]?.filter((c) => c.kind !== "package" && !c.partial).length
          : checkable[entry.path]
      }
      onCheckAll={(entry) =>
        void checkAll(qualified(entry), entry.kind === "package" ? `${entry.path}/package.mo` : undefined)
      }
      onCopyPath={(entry) => {
        void copyText(entry.path);
        say(`Copied ${entry.path}`);
      }}
    >
      <Library
        omc={omc}
        model={model?.name ?? ""}
        index={classes}
        loaded={libraries}
        onPlace={(cls) =>
          model &&
          api &&
          void actions.place(cls).then((name) => {
            if (!name) return; // the notice says why
            // a double-click adds: it says so, and Remove takes that part back (not whatever was done last: Undo would),
            // in the model it was added to: the toast goes when that model does, and after a while
            api.select([name]);
            const id = show({
              ...toast("articula.msg.part-added", { name, model: model.name, class: cls }),
              actions: [
                {
                  label: "Remove",
                  run: () => {
                    notes.dismiss(id);
                    if (added.current.some((one) => one.id === id)) void actions.remove([name], []);
                  },
                },
              ],
            });
            added.current.push({ id, name, model: model.name, file: model.file });
            setTimeout(() => notes.dismiss(id), 10_000);
          })
        }
        onOpenClass={(cls) => openLib({ cls })}
        onExtend={(cls, as = "extend") => setExtending({ cls, as })}
        onHelp={(cls) => openHelp(cls)}
      />
    </Rail>
  );
}
