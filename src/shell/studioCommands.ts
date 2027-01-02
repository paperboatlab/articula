// Every command of the window, for its menus, Ctrl K and its shortcuts (shell/commands.ts lists them),
// with F1's help, the screenshot's, the Text view's keys and Ctrl K's files.
import type { KeyBinding } from "@codemirror/view";
import {
  chordMatches,
  type Command,
  type Example,
  isEnabled,
  keyWords,
  type MenuEntry,
  type Message,
  type NotchHandle,
  type SearchItem,
  type Theme,
  type TransferMode,
  type usePanelFit,
  useShortcuts,
  type useToasts,
  hubsWindow,
} from "@paperboatlab/ui";
import { useScreenshot } from "@paperboatlab/ui/annotate";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import type { FileHistory } from "@paperboatlab/ui/files";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useMemo, useRef } from "react";
import type { Boards } from "../boards/useBoards.ts";
import { partDrawn } from "../library/ClassArt.tsx";
import { allParts, type Parts } from "../library/found.ts";
import type { Offer } from "../library/examples.ts";
import { sharedPage } from "../live/hub.ts";
import { MAKE_WHY } from "../library/make.ts";
import { classItems, partItems } from "../library/partItems.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import type { ConsoleTab } from "../state/console.ts";
import type { Dialog } from "../state/dialogs.ts";
import { type PageState, useWorkflow } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import { exportKinds, importKinds, type Run as TransferRun } from "../transfer/Transfer.tsx";
import { articulaCommands, type Stage, type TextView } from "./commands.ts";
import { f1Key, HELP, openDocs } from "./docs.ts";
import { classAt } from "./f1.ts";
import { type Guest, guestCommands, guestWhy } from "./guest.ts";
import { omHelp } from "./help.ts";
import { commandRows } from "./menus.ts";
import { inWorkspace, type Workspace, type WorkspaceEntry } from "./workspace.ts";

export type StudioCommandsOf = {
  actions: Actions;
  api: StudioApi | null;
  boards: Boards;
  chosenFiles: string[];
  /** The library's parts, by their full names (quick add's list). */
  classes: Parts;
  closeDocuments: (asked: string[], autosave?: boolean) => Promise<void>;
  closePlace: () => void;
  current: string | null;
  editor: EditorSettings;
  examples: Example[];
  canExport: boolean;
  exportWhy: string;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  launcherFailed: (e: Error) => void;
  fileSteps: FileHistory;
  fit: ReturnType<typeof usePanelFit>;
  focusMode: { on: boolean; toggle: () => void; leave: () => void };
  guest: Guest | undefined;
  guard: (closing: string | undefined, then: (autosave: boolean) => Promise<void> | void) => void;
  keep: (id: string | null) => void;
  lastRun: TransferRun | null;
  malachite: boolean;
  messages: Message[];
  model: StudioModel | undefined;
  newPackage: (entry?: WorkspaceEntry) => void;
  notch: RefObject<NotchHandle | null>;
  notes: ReturnType<typeof useToasts>;
  offerExample: (o: Offer) => void;
  omc: OmcClient;
  openConsole: (tab: ConsoleTab) => void;
  openDialog: (dialog: Dialog) => void;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openExample: (id: string) => Promise<void>;
  openFile: () => void;
  openHelp: (query: string) => void;
  /** A library class read-only, in a tab of its own. */
  openLib: (lib: { cls: string }) => void;
  openNewClass: (entry?: WorkspaceEntry) => void;
  openSettings: (page: string) => void;
  openSwitcher: () => void;
  /** Another app's file (or any of the other rows): the preview window, or its app, as Settings says. */
  switchFile: (path: string) => void;
  openTransfer: (mode: TransferMode, kind?: string) => void;
  pickFolder: () => void;
  place: Place | null | undefined;
  preview: string | null;
  readOnly: string | undefined;
  readPlace: () => Promise<void>;
  recentItems: MenuEntry[];
  refreshWorkspace: () => void;
  runCheck: (quiet?: boolean) => Promise<unknown>;
  running: boolean;
  saveAs: () => void;
  saveCurrent: (asked?: boolean) => Promise<void>;
  setEditor: (next: EditorSettings) => void;
  setSide: (f: (shown: boolean) => boolean) => void;
  showVariables: () => void;
  setStageView: Dispatch<SetStateAction<Stage>>;
  setTheme: (t: Theme) => void;
  showFiles: () => void;
  /** The Text view, on the model's own text or on what is made of it. */
  showText: (text: TextView) => void;
  side: boolean;
  stageOptions: { value: Stage; label: string; hint: string }[];
  stageView: Stage;
  state: PageState;
  theme: Theme;
  toggleConsole: () => void;
  undoWords: { files: boolean; undo: string; redo: string };
  textView: TextView;
  workspace: Workspace | null;
};

export function useStudioCommands(o: StudioCommandsOf) {
  const {
    actions,
    api,
    boards,
    chosenFiles,
    classes,
    closeDocuments,
    closePlace,
    current,
    editor,
    examples,
    canExport,
    exportWhy,
    fail,
    launcherFailed,
    fileSteps,
    fit,
    focusMode,
    guard,
    guest,
    keep,
    lastRun,
    malachite,
    messages,
    model,
    newPackage,
    notch,
    notes,
    offerExample,
    omc,
    openConsole,
    openDialog,
    openDocument,
    openExample,
    openFile,
    openHelp,
    openLib,
    openNewClass,
    openSettings,
    openSwitcher,
    openTransfer,
    switchFile,
    pickFolder,
    place,
    preview,
    readOnly,
    readPlace,
    recentItems,
    refreshWorkspace,
    runCheck,
    running,
    saveAs,
    saveCurrent,
    setEditor,
    setSide,
    setStageView,
    showVariables,
    setTheme,
    showFiles,
    showText,
    side,
    stageOptions,
    stageView,
    state,
    theme,
    toggleConsole,
    undoWords,
    textView,
    workspace,
  } = o;
  const { setQuestion, setMaking } = useWorkflow();
  // F1: the docs window at the page of the panel or dialog with the focus (its help id, the kit's helpAtFocus), shown or
  // hidden with nothing focused; on a part of the diagram, a class in the Library or a name in the text, Help with that
  // class's documentation (classAt). The window's key, so Help… in a menu or Ctrl K always opens Help.
  const latestHelp = useRef(openHelp);
  latestHelp.current = openHelp;
  useEffect(() => {
    const on = f1Key(() => latestHelp.current(classAt(document.activeElement!) ?? ""));
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Help…: the selected text, else the class of the selected part, read when it is chosen.
  const latestApi = useRef(api);
  latestApi.current = api;
  const helpContext = () => {
    const text = window.getSelection()?.toString().trim();
    if (text) return text.split("\n")[0].slice(0, 120);
    const now = latestApi.current;
    const part = now?.model?.components.find((c) => now.selection.includes(c.name));
    return part?.class ?? "";
  };

  // every render: the File menu's handlers close over the workspace and the open model
  // Screenshot and annotate (the kit's): Save writes into the folder's or hub's screenshots/ (the server's
  // POST /api/screenshot); none in an example
  const shot = useScreenshot({
    app: "articula",
    folder: place?.name,
    // what screenshots/ holds already: Save offers a free name, and asks before it replaces one
    existing: async () => {
      const r = await fetch("api/screenshot", { headers: omc.headers });
      if (!r.ok) throw new Error(r.statusText);
      return ((await r.json()) as { files: string[] }).files;
    },
    save:
      place && !readOnly
        ? async (files) => {
            for (const f of files) {
              const r = await fetch(`api/screenshot?name=${f.path.replace(/^screenshots\//, "")}`, {
                method: "POST",
                headers: omc.headers,
                body: f.data,
              });
              if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? r.statusText);
            }
          }
        : null,
    notify: notes.show,
  });
  /** What shows something of the model goes back to it from the Board. */
  const work = (show: () => void) => {
    boards.close();
    show();
  };
  const own = articulaCommands({
    place: place ?? null,
    model: !!model,
    hubs: malachite,
    recent: recentItems,
    readOnly,
    chosen: chosenFiles.length,
    makeWhy: keyWords(MAKE_WHY),
    stationWhy: exportWhy,
    exportKinds: exportKinds({
      model,
      canExport,
      stationWhy: exportWhy || undefined,
      run: lastRun,
      noRun: guestWhy(guest, "export"),
    }),
    importKinds: importKinds(model),
    undo: {
      files: !!undoWords.files,
      undo: undoWords.undo,
      redo: undoWords.redo,
      canUndo: undoWords.files ? fileSteps.canUndo : actions.canUndo,
      canRedo: undoWords.files ? fileSteps.canRedo : actions.canRedo,
    },
    editor,
    setEditor,
    messages: messages.length,
    consoleShown: state.console.shown,
    messagesShown: state.console.shown && state.console.tab === "messages",
    running,
    // only what a person sees is moved, so the Diagram has to be what is shown
    arrangeWhy: !model
      ? "open a model first"
      : (api?.readOnly ??
        (running
          ? "a simulation is running"
          : boards.on
            ? "go back to the model to arrange it"
            : stageView !== "diagram"
              ? "open the Diagram first"
              : !model.components.length
                ? "the model has no parts"
                : "")),
    stages: stageOptions,
    stage: stageView,
    text: textView,
    shown: (s) => (s === "l" ? fit.shown("l") : side),
    focusMode: { on: focusMode.on, onToggle: focusMode.toggle },
    board: { on: boards.on, onToggle: boards.toggle },
    theme,
    examples,
    tabs: { current, preview },
    on: {
      newModel: () =>
        setQuestion({
          help: HELP["new-model"],
          title: "New model",
          label: "Model name",
          value: "NewModel",
          ok: "Create",
          run: async (name) => {
            try {
              await saveCurrent();
            } catch (e) {
              return fail(e as Error, "articula.msg.not-saved");
            }
            // what is typed while it is made goes into the model that shows, before that one goes (#1064)
            const letGo = () =>
              saveCurrent().then(
                () => true,
                (e: Error) => {
                  fail(e, "articula.msg.not-saved");
                  return false;
                },
              );
            await actions
              .newModel(name.endsWith(".mo") ? name : `${name}.mo`, undefined, letGo)
              .catch((e) => fail(e, "articula.msg.model-not-made"));
            await readPlace();
            refreshWorkspace();
          },
        }),
      openFile,
      openFolder: pickFolder,
      connect: hubsWindow(place?.root),
      save: () => void saveCurrent(true).catch((e) => fail(e, "articula.msg.not-saved")),
      saveAs,
      closeFile: () => model?.file && guard(undefined, (autosave) => closeDocuments([model.file!], autosave)),
      closePlace,
      settings: openSettings,
      newClass: () => openNewClass(),
      newPackage: () => newPackage(),
      loadLibrary: () => openDialog("library"),
      transfer: (mode, kind) => openTransfer(mode, kind),
      undoFiles: () => {
        void fileSteps.undo();
      },
      redoFiles: () => {
        void fileSteps.redo();
      },
      undo: actions.undo,
      redo: actions.redo,
      arrange: () => window.dispatchEvent(new Event("articula:arrange")),
      check: () => void runCheck(),
      flat: () => work(() => showText("flat")),
      messages: () => openConsole("messages"),
      simulate: () => (
        setSide(() => true), requestAnimationFrame(() => window.dispatchEvent(new Event("articula:simulate")))
      ),
      cancel: () => window.dispatchEvent(new Event("articula:cancel")),
      solver: () => window.dispatchEvent(new Event("articula:solver")),
      libraries: () => openDialog("packages"),
      runtimes: () => void omc.op("manage_runtimes", {}).catch(launcherFailed),
      search: () => openDialog("search"),
      toggle: (s) => work(() => fit.toggle(s)),
      variables: () => work(showVariables),
      console: toggleConsole,
      notch: () => work(() => notch.current?.toggle()),
      stage: (s) => work(() => setStageView(s)),
      text: (t) => work(() => showText(t)),
      setTheme,
      docs: openDocs,
      help: () => openHelp(helpContext()),
      shortcuts: () => openSettings("shortcuts"),
      about: () => openDialog("about"),
      keep,
      openExample: (id) => void openExample(id),
      offerExample,
      files: () => work(showFiles),
      switchApp: openSwitcher,
      make: () => setMaking(chosenFiles),
    },
  });
  // a shared hub's page: File › Sign out of shared hub
  const signOut = sharedPage(globalThis.location?.pathname ?? "")?.signOutCommand;
  const listed = [...guestCommands(own, guest), ...(signOut ? [signOut] : []), ...shot.commands];
  const commands: Command[] = listed.map((c) => {
    // on the Board, Undo brings back the card that was removed last, and the model under it stays as it is
    if (boards.on && c.id === "undo")
      return {
        ...c,
        label: "Undo Board change",
        enabled: !!boards.undo,
        why: "no card was removed from this Board",
        run: () => boards.undo?.(),
      };
    return boards.on && c.id === "redo"
      ? { ...c, label: "Redo", enabled: false, why: "go back to the model to redo a change of it" }
      : c;
  });
  useShortcuts(commands);
  // Articula's shortcuts in the Text view's editor go ahead of Vim's or Helix's mode (Ctrl B is Vim's page up, Ctrl R
  // its redo): the editor claims the key, so the mode leaves it, and the window's useShortcuts runs the command as
  // it does everywhere else. Only keys that aren't text (with Ctrl or Alt, or F1…), and only while the command runs.
  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  const textKeys = useMemo<KeyBinding[]>(
    () => [
      {
        any: (_view, e) =>
          commandsRef.current.some(
            (c) =>
              c.chord &&
              (c.chord.ctrl || c.chord.alt || /^f\d+$/.test(c.chord.key)) &&
              chordMatches(c.chord, e) &&
              isEnabled(c),
          ),
      },
    ],
    [],
  );
  const helpProvider = useMemo(() => omHelp(omc), [omc]);

  const switchTo = useRef(switchFile);
  switchTo.current = switchFile;
  // a part from Ctrl K goes where a double-click in the library puts it, and the Diagram shows it picked
  const add = useRef<(cls: string) => void>(() => {});
  add.current = (cls) => {
    if (!model || !api) return;
    boards.close();
    setStageView("diagram");
    void classes.read(cls).then(
      () => actions.place(cls).then((name) => name && api.select([name])),
      (e: Error) => actions.say(e.message, true),
    );
  };
  const off = !model ? "open a model first" : api?.readOnly;
  const parts = useMemo<SearchItem[]>(
    () =>
      partItems(
        allParts(classes.names, classes.found, model?.name),
        (cls) => add.current(cls),
        off === undefined ? undefined : { why: off, first: model ? undefined : "file.new" },
        partDrawn(omc),
      ),
    [classes.names, classes.found, model?.name, off, !model, omc],
  );
  const look = useRef<(cls: string) => void>(() => {});
  look.current = (cls) => {
    boards.close();
    openLib({ cls });
  };
  const opened = useMemo<SearchItem[]>(
    () => classItems(classes.open, (cls) => look.current(cls), partDrawn(omc)),
    [classes.open, omc],
  );
  const searchItems = useMemo<SearchItem[]>(
    () => [
      ...commandRows(commands),
      ...parts,
      ...opened,
      ...(workspace?.entries ?? [])
        .filter((e) => e.kind === "class")
        .map(
          (e): SearchItem => ({
            id: `file:${e.path}`,
            label: e.name,
            group: "Files",
            icon: "file",
            detail: e.path.slice((workspace?.root.length ?? 0) + 1),
            run: () => {
              boards.close();
              void openDocument(e.path, undefined, true, true);
            },
          }),
        ),
      // the other files, after the classes: each shows in the preview window or opens in its app
      ...(workspace?.others ?? [])
        .filter((e) => e.kind === "file")
        .map(
          (e): SearchItem => ({
            id: `file:${e.path}`,
            label: e.name,
            group: "Files",
            icon: "file",
            detail: inWorkspace(e.path, workspace?.root ?? ""),
            run: () => switchTo.current(e.path),
          }),
        ),
    ],
    [boards.close, commands, parts, opened, workspace],
  );
  return { commands, helpProvider, parts, searchItems, shot, textKeys };
}
