// The workflow's dialogs: a question, the trash, Open, the pickers over a hub, Make a package,
// a typed path in a browser, the unsaved work on leaving, Export and Import.
import { AskDialog, HelpScope, hubsWindow, type Log, type useToasts, writeStored } from "@paperboatlab/ui";
import { type FileEntry, TrashDialog } from "@paperboatlab/ui/files";
import { OpenFile, SaveFile } from "@paperboatlab/ui/hub";
import { type MakeCalls, MakePackage } from "@paperboatlab/ui/packages";
import {
  AskOpen,
  baseName,
  shell,
  tilde,
  TypedPath,
  Unsaved,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import { useState, type Dispatch, type JSX, type RefObject, type SetStateAction } from "react";
import { madeLibraries, MAKE_LEAD, makeLicenceHint } from "../library/make.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import type { Dialog, DialogsView } from "../state/dialogs.ts";
import { useWorkflow } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import { ArticulaTransfer, type Exporting, type Run as TransferRun } from "../transfer/Transfer.tsx";
import { RenameDialog } from "./RenameDialog.tsx";
import { HELP, news } from "./docs.ts";
import { hubList, unreplaceable, useIsGuest } from "./guest.ts";
import type { AppHub, PlaceExample } from "./place.tsx";
import { ChangedOnDisk } from "./ChangedOnDisk.tsx";
import type { TrashList } from "./trash.ts";
import type { Workspace } from "./workspace.ts";

export type OpenDialogsProps = {
  actions: Actions;
  api: StudioApi | null;
  closeDialog: (dialog: Dialog | "settings" | "help" | "newClass") => void;
  copyExample: (to?: string) => void;
  describeFile: (e: FileEntry) => JSX.Element;
  dialogs: DialogsView;
  example: PlaceExample | null;
  canExport: boolean;
  exportWhy: string;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  home: string | undefined;
  hub: AppHub | undefined;
  hubs: AppHub[] | null;
  lastKind: RefObject<Record<string, string>>;
  lastRun: TransferRun | null;
  loadLibrary: RefObject<(lib: string) => Promise<void>>;
  makeCalls: MakeCalls;
  model: StudioModel | undefined;
  modelFile: string;
  omc: OmcClient;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openFolder: (path: string) => void;
  pickExport: (name: string, types: string[]) => Promise<string | null>;
  pickLocal: () => void;
  pickMakeFolder: (title: string) => Promise<string | null>;
  place: Place | null | undefined;
  refreshWorkspace: () => void;
  restoredHere: (rel: string) => void;
  saveAsTo: (path: string) => Promise<void>;
  saveCurrent: (asked?: boolean) => Promise<void>;
  say: (text: string, level?: Log["level"]) => void;
  setLibraries: Dispatch<SetStateAction<number>>;
  show: ReturnType<typeof useToasts>["show"];
  trash: TrashList | null;
  trashChanged: () => void;
  workspace: Workspace | null;
};

export function OpenDialogs(o: OpenDialogsProps) {
  const {
    actions,
    api,
    closeDialog,
    copyExample,
    describeFile,
    dialogs,
    example,
    canExport,
    exportWhy,
    fail,
    home,
    hub,
    hubs,
    lastKind,
    lastRun,
    loadLibrary,
    makeCalls,
    model,
    modelFile,
    omc,
    openDocument,
    openFolder,
    pickExport,
    pickLocal,
    pickMakeFolder,
    place,
    refreshWorkspace,
    restoredHere,
    saveAsTo,
    saveCurrent,
    say,
    setLibraries,
    show,
    trash,
    trashChanged,
    workspace,
  } = o;
  const {
    ask,
    setAsk,
    unsaved,
    setUnsaved,
    question,
    setQuestion,
    renaming,
    setRenaming,
    changed,
    transfer,
    setTransfer,
    exportPick,
    setExportPick,
    making,
    setMaking,
    makeFolder: askMakeFolder,
    setAskMakeFolder,
  } = useWorkflow();
  const [exporting, setExporting] = useState<Exporting | null>(null);
  const guest = useIsGuest();
  // the hub the pickers are over; a guest has only the shared one, as `hubs` is the host's
  const picked = guest && place ? ({ id: place.root, name: place.name } as AppHub) : hub;
  return (
    <>
      {question && <AskDialog ask={question} onClose={() => setQuestion(null)} />}
      {renaming && <RenameDialog ask={renaming} onClose={() => setRenaming(null)} />}
      {changed && (
        <ChangedOnDisk
          name={changed.name}
          since="Articula read it, and your changes aren't saved"
          onLoad={() => changed.done("load")}
          onKeep={() => changed.done("keep")}
          onNotNow={() => changed.done(null)}
        />
      )}
      {dialogs.trash && workspace && (
        <HelpScope id={HELP.trash}>
          <TrashDialog
            where={tilde(workspace.root, home)}
            keep={trash?.keep}
            list={trash?.list ?? null}
            onClose={() => closeDialog("trash")}
            onRestore={(t) =>
              actions.trashRestore(t.id).then(
                (r) => restoredHere(r.path),
                (e: Error) => fail(e),
              )
            }
            onDelete={(t) => actions.trashDelete(t.id).then(trashChanged, (e: Error) => fail(e))}
            onEmpty={() => actions.trashEmpty().then(trashChanged, (e: Error) => fail(e))}
          />
        </HelpScope>
      )}

      {ask === "open" && (
        <HelpScope id={HELP["open-local"]}>
          <AskOpen
            what="a model"
            types={["mo"]}
            hubs={hubs?.length ?? 0}
            onLocal={() => (setAsk(null), pickLocal())}
            onConnect={() => (setAsk(null), hubsWindow(place?.root)?.())}
            onClose={() => setAsk(null)}
          />
        </HelpScope>
      )}
      {ask === "pickOpen" && place && picked && (
        <HelpScope id={HELP["open-from-hub"]}>
          <OpenFile
            what="a model"
            types={["mo"]}
            kinds="Models"
            hub={picked}
            list={() => hubList(omc, place.root, guest)}
            describe={describeFile}
            onClose={() => setAsk(null)}
            onOpen={(path) => (setAsk(null), void openDocument(`${place.root}/${path}`))}
          />
        </HelpScope>
      )}
      {ask === "pickSave" && place && picked && (
        <HelpScope id={HELP["save-to-hub"]}>
          <SaveFile
            what="the model"
            types={["mo"]}
            hub={picked}
            // a guest's Save as never replaces a file (shell/place.tsx numbers a taken name)
            list={() => hubList(omc, place.root, guest).then((files) => (guest ? unreplaceable(files) : files))}
            name={modelFile ? baseName(modelFile) : `${model?.name}.mo`}
            onClose={() => setAsk(null)}
            onSave={(path) => (setAsk(null), void saveAsTo(`${place.root}/${path}`))}
          />
        </HelpScope>
      )}
      {making && place && (
        <HelpScope id={HELP["make-package"]}>
          <MakePackage
            paths={making}
            root={place.root}
            hub={place.kind === "hub" ? place.name : undefined}
            home={home}
            lead={MAKE_LEAD}
            licenceHint={makeLicenceHint}
            calls={makeCalls}
            show={show}
            pickFolder={pickMakeFolder}
            folderKey="articula.make.folder"
            onMade={(m) => {
              if (m.installed)
                void Promise.allSettled(madeLibraries(m.addons).map((lib) => loadLibrary.current(lib))).then(() =>
                  setLibraries((n) => n + 1),
                );
            }}
            onClose={() => setMaking(null)}
          />
        </HelpScope>
      )}
      {askMakeFolder && (
        <HelpScope id={HELP["choose-folder"]}>
          <TypedPath
            title={askMakeFolder.title}
            onClose={() => {
              askMakeFolder.done(null);
              setAskMakeFolder(null);
            }}
            onOpen={(p) => {
              askMakeFolder.done(p);
              setAskMakeFolder(null);
            }}
          />
        </HelpScope>
      )}
      {ask === "copyTo" && (
        <HelpScope id={HELP["copy-example"]}>
          <TypedPath
            title="Copy the example to"
            onClose={() => setAsk(null)}
            onOpen={(p) => (setAsk(null), copyExample(p))}
          />
        </HelpScope>
      )}
      {(ask === "folder" || ask === "file") && (
        <HelpScope id={HELP["typed-path"]}>
          <TypedPath
            title={ask === "folder" ? "Open folder" : "Open a local file"}
            what={ask}
            initial={place && ask === "folder" ? "" : place ? `${place.root}/` : ""}
            onClose={() => setAsk(null)}
            onOpen={(p) => (setAsk(null), ask === "folder" ? openFolder(p) : void openDocument(p))}
          />
        </HelpScope>
      )}
      {unsaved && model && (
        <HelpScope id={HELP.unsaved}>
          <Unsaved
            name={modelFile ? baseName(modelFile) : model.name}
            closing={unsaved.closing}
            onSave={() => {
              const go = unsaved.then;
              setUnsaved(null);
              void saveCurrent(true).then(
                () => go(true),
                (e) => fail(e, "articula.msg.not-saved"),
              );
            }}
            onDiscard={() => {
              const go = unsaved.then;
              setUnsaved(null);
              void go(false);
            }}
            onClose={() => setUnsaved(null)}
          />
        </HelpScope>
      )}
      {transfer && place && (
        <ArticulaTransfer
          mode={transfer.mode}
          kind={transfer.kind}
          omc={omc}
          api={api}
          model={model}
          centre={actions.centre}
          root={place.root}
          run={lastRun}
          exportsTo={example?.exports}
          hub={place.kind === "hub"}
          pickOut={place.kind === "hub" ? (hub ? pickExport : undefined) : shell() ? pickExport : undefined}
          canExport={canExport}
          stationWhy={exportWhy || undefined}
          save={() => saveCurrent()}
          exporting={exporting}
          setExporting={setExporting}
          onKind={(m, k) => {
            lastKind.current = { ...lastKind.current, [m]: k };
            writeStored("articula.transfer", lastKind.current);
          }}
          onDone={(done, mode) => {
            say(`${done.title}: ${done.detail}`);
            show(news(done));
            if (mode === "export") refreshWorkspace();
          }}
          onFail={(e, mode) => fail(e, mode === "export" ? "articula.msg.export-failed" : "articula.msg.import-failed")}
          onClose={() => setTransfer(null)}
        />
      )}
      {exportPick && place && hub && (
        <HelpScope id={HELP["export-to-hub"]}>
          <SaveFile
            what="the export"
            types={exportPick.types}
            hub={hub}
            list={() => omc.op<FileEntry[]>("hub_files", { root: place.root })}
            name={exportPick.name}
            onClose={() => (exportPick.done(null), setExportPick(null))}
            onSave={(path) => (exportPick.done(path), setExportPick(null))}
          />
        </HelpScope>
      )}
    </>
  );
}
