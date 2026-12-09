// The workflow's dialogs: a question, the trash, Open and Connect, the pickers over a hub, Make a package,
// a typed path in a browser, the unsaved work on leaving, Export and Import.
import {
  type Ask,
  AskDialog,
  HelpScope,
  type Log,
  type TransferMode,
  type useToasts,
  writeStored,
} from "@paperboatlab/ui";
import { type FileEntry, TrashDialog } from "@paperboatlab/ui/files";
import { ConnectHub, OpenFile, SaveFile } from "@paperboatlab/ui/hub";
import { type MakeCalls, MakePackage } from "@paperboatlab/ui/packages";
import {
  AskOpen,
  baseName,
  shell,
  tilde,
  TypedPath,
  Unsaved,
  type useOpening,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import type { Dispatch, JSX, RefObject, SetStateAction } from "react";
import { madeLibraries, MAKE_LEAD, makeLicenceHint } from "../library/make.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import type { Dialog, DialogsView } from "../state/dialogs.ts";
import type { Actions } from "../store/index.tsx";
import { ArticulaTransfer, type Run as TransferRun } from "../transfer/Transfer.tsx";
import { HELP, news } from "./docs.ts";
import type { AppHub, AskFor, PlaceExample, UnsavedAsk } from "./place.tsx";
import type { TrashList } from "./trash.ts";
import type { Workspace } from "./workspace.ts";

export type OpenDialogsProps = {
  actions: Actions;
  api: StudioApi | null;
  ask: AskFor | null;
  askMakeFolder: { title: string; done: (p: string | null) => void } | null;
  closeDialog: (dialog: Dialog | "settings" | "help" | "newClass") => void;
  connect: (id: string) => void;
  copyExample: (to?: string) => void;
  describeFile: (e: FileEntry) => JSX.Element;
  dialogs: DialogsView;
  example: PlaceExample | null;
  exportPick: { name: string; types: string[]; done: (path: string | null) => void } | null;
  exportWhy:
    | ""
    | "only a model or a block can be exported to Paperboat"
    | "add a public parameter or an input/output first";
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  home: string | undefined;
  hub: AppHub | undefined;
  hubs: AppHub[] | null;
  lastKind: RefObject<Record<string, string>>;
  lastRun: TransferRun | null;
  loadLibrary: RefObject<(lib: string) => Promise<void>>;
  makeCalls: MakeCalls;
  making: string[] | null;
  model: StudioModel | undefined;
  modelFile: string;
  newHub: () => void;
  omc: OmcClient;
  openConnect: () => undefined;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openFolder: (path: string) => void;
  opener: ReturnType<typeof useOpening>;
  pickExport: (name: string, types: string[]) => Promise<string | null>;
  pickLocal: () => void;
  pickMakeFolder: (title: string) => Promise<string | null>;
  place: Place | null | undefined;
  question: Ask | null;
  refreshWorkspace: () => void;
  restoredHere: (rel: string) => void;
  saveAsTo: (path: string) => Promise<void>;
  saveCurrent: () => Promise<void>;
  say: (text: string, level?: Log["level"]) => void;
  setAsk: Dispatch<SetStateAction<AskFor | null>>;
  setAskMakeFolder: Dispatch<SetStateAction<{ title: string; done: (p: string | null) => void } | null>>;
  setExportPick: Dispatch<
    SetStateAction<{ name: string; types: string[]; done: (path: string | null) => void } | null>
  >;
  setLibraries: Dispatch<SetStateAction<number>>;
  setMaking: Dispatch<SetStateAction<string[] | null>>;
  setQuestion: Dispatch<SetStateAction<Ask | null>>;
  setTransfer: Dispatch<SetStateAction<{ mode: TransferMode; kind?: string } | null>>;
  setUnsaved: Dispatch<SetStateAction<UnsavedAsk | null>>;
  show: ReturnType<typeof useToasts>["show"];
  transfer: { mode: TransferMode; kind?: string } | null;
  trash: TrashList | null;
  trashChanged: () => void;
  unsaved: UnsavedAsk | null;
  workspace: Workspace | null;
};

export function OpenDialogs(o: OpenDialogsProps) {
  const {
    actions,
    api,
    ask,
    askMakeFolder,
    closeDialog,
    connect,
    copyExample,
    describeFile,
    dialogs,
    example,
    exportPick,
    exportWhy,
    fail,
    home,
    hub,
    hubs,
    lastKind,
    lastRun,
    loadLibrary,
    makeCalls,
    making,
    model,
    modelFile,
    newHub,
    omc,
    openConnect,
    openDocument,
    openFolder,
    opener,
    pickExport,
    pickLocal,
    pickMakeFolder,
    place,
    question,
    refreshWorkspace,
    restoredHere,
    saveAsTo,
    saveCurrent,
    say,
    setAsk,
    setAskMakeFolder,
    setExportPick,
    setLibraries,
    setMaking,
    setQuestion,
    setTransfer,
    setUnsaved,
    show,
    transfer,
    trash,
    trashChanged,
    unsaved,
    workspace,
  } = o;
  return (
    <>
      {question && <AskDialog ask={question} onClose={() => setQuestion(null)} />}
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
            onConnect={openConnect}
            onClose={() => setAsk(null)}
          />
        </HelpScope>
      )}
      {ask === "connect" && hubs && (
        <HelpScope id={HELP["connect-hub"]}>
          <ConnectHub
            app="Articula"
            hubs={hubs}
            opening={opener.opening}
            onConnect={(id) => (setAsk(null), connect(id))}
            onNew={() => (setAsk(null), newHub())}
            onClose={() => setAsk(null)}
          />
        </HelpScope>
      )}
      {ask === "pickOpen" && place && hub && (
        <HelpScope id={HELP["open-from-hub"]}>
          <OpenFile
            what="a model"
            types={["mo"]}
            kinds="Models"
            hub={hub}
            list={() => omc.op<FileEntry[]>("hub_files", { root: place.root })}
            describe={describeFile}
            onClose={() => setAsk(null)}
            onOpen={(path) => (setAsk(null), void openDocument(`${place.root}/${path}`))}
          />
        </HelpScope>
      )}
      {ask === "pickSave" && place && hub && (
        <HelpScope id={HELP["save-to-hub"]}>
          <SaveFile
            what="the model"
            types={["mo"]}
            hub={hub}
            list={() => omc.op<FileEntry[]>("hub_files", { root: place.root })}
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
              void saveCurrent().then(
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
          root={place.root}
          run={lastRun}
          exportsTo={example?.exports}
          hub={place.kind === "hub"}
          pickOut={place.kind === "hub" ? (hub ? pickExport : undefined) : shell() ? pickExport : undefined}
          stationWhy={exportWhy || undefined}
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
