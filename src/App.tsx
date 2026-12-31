// Articula: an OpenModelica editor (agent-docs/rebrand; the window of Julix and Malachite): the bar (mark, menus, the
// workspace well, Check, the Console key, the runtimes key, the Panels key, the window keys); Files and Library at the
// left; the model's views in the middle (diagram, icon, 3D, text) with the run notch in their foot (Simulate, the
// check, the station: articula#100); the source and Simulate's plots at the right; the Console a window (Ctrl `).
// Without a workspace, the Start page in the bay (the one file workflow: plans/2026-11-26_11-05_one_file_workflow.md).
// Provides StudioContext; the popover opens on a component click, the right card's Variables side on Alt V. Studio holds what the
// window's parts share and hands it to them: the hooks in shell/, check/ and transfer/, the page's state in state/,
// the parts as components (TopBar, Workbench, OpenDialogs, WindowDialogs).

import {
  Banner,
  DocsScope,
  HelpScope,
  hubsWindow,
  NoConnection,
  type NotchHandle,
  type NotchOwner,
  settingItems,
  type TransferMode,
  useBarFit,
  useTheme,
  writeStored,
} from "@paperboatlab/ui";
import { lastWindow, toAnotherApp } from "@paperboatlab/ui/hold-window";
import { DocsWindow } from "@paperboatlab/ui/reader";
import { DocStates, orderTabs, type TabClose, tabMenu, tabsToClose } from "@paperboatlab/ui/editor";
import { GoneBanner } from "@paperboatlab/ui/files";
import {
  AccessEnded,
  type LoadedSettings,
  loadSettings,
  Morph,
  onServerReplaced,
  OtherPlace,
  parseRecent,
  type RecentEntry,
  ServerGone,
  shell,
  Start,
  useSharedHub,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import { BoardSwitch } from "@paperboatlab/ui/board";
import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BoardPane, type BoardSide } from "./boards/BoardPane.tsx";
import { useBoards } from "./boards/useBoards.ts";
import { useCheck } from "./check/useCheck.ts";
import { useClassIndex } from "./library/classIndex.ts";
import { useParts } from "./library/found.ts";
import { omcMake } from "./library/make.ts";
import { omcNeeds, useModelNeeds } from "./library/Needs.tsx";
import { StudioContext, type StudioModel } from "./model/types.ts";
import { endedWords, inHub, inSharedHub, useAccessEnded, useTakenOutBy } from "./live/hub.ts";
import { socketOf } from "./omc/address.ts";
import { type FilesNews, OmcClient, type OmcStatus, type OpenPlace } from "./omc/omc.ts";
import { useFollowTree } from "./shell/followTree.ts";
import { useClassViews } from "./shell/classViews.ts";
import { type HeldCode, useCodeNotice } from "./shell/codeNotice.tsx";
import type { Stage, TextView } from "./shell/commands.ts";
import { docsAt, docsWindow, GUIDE_ITEMS, HELP, toast } from "./shell/docs.ts";
import { useFiles } from "./shell/files.ts";
import type { AddedPart } from "./shell/FilesRail.tsx";
import { useGit } from "./shell/git.ts";
import { GuestContext, guestRecent, useGuest } from "./shell/guest.ts";
import { useHubs } from "./shell/hubs.ts";
import { useLayout } from "./shell/layout.ts";
import type { NewClassSpec } from "./shell/newClass.ts";
import { OpenDialogs } from "./shell/OpenDialogs.tsx";
import { Opening } from "./shell/Opening.tsx";
import { opened, type PlaceExample, usePlace } from "./shell/place.tsx";
import type { RailTab } from "./shell/Rail.tsx";
import { usePaperboatRows } from "./shell/paperboatRows.ts";
import { useServerEvents } from "./shell/serverEvents.ts";
import { isLong, useIndexAhead } from "./shell/searchAhead.ts";
import { SETTING_PAGES } from "./shell/SettingsDialog.tsx";
import { settingsIO, useStudioSettings } from "./shell/settings.ts";
import { isLib, lastModel, type LibTab } from "./shell/strip.ts";
import { useStudioCommands } from "./shell/studioCommands.ts";
import { useSwitcher } from "./shell/switcher.tsx";
import { useStrip } from "./shell/tabs.ts";
import { TopBar } from "./shell/TopBar.tsx";
import { useUnsaved } from "./shell/unsaved.ts";
import { WindowDialogs } from "./shell/WindowDialogs.tsx";
import { Workbench } from "./shell/Workbench.tsx";
import { type Doc, openDoc, type Workspace, workspaceName } from "./shell/workspace.ts";
import { moved } from "./simulate/kept.ts";
import { stopCard } from "./simulate/StopCard.tsx";
import type { ConsoleTab } from "./state/console.ts";
import type { Dialog } from "./state/dialogs.ts";
import { listed, parseWaits } from "./state/messages.ts";
import { PageProvider, usePage, useWorkflow } from "./state/page.tsx";
import { exampleWords, UNREAD, useStudioStore } from "./store/index.tsx";
import type { TextEditorHandle } from "./text/TextStage.tsx";
import { useTransfer } from "./transfer/useTransfer.ts";
import type { ShapeRun } from "./viewport3d/Viewport3D.tsx";

function serverUrl(): string {
  const given = new URLSearchParams(location.search).get("server");
  if (given) return given;
  return !location.host ? "ws://localhost:30472" : socketOf(location.href);
}
/** The server the page works with (its socket), and the one that served the page (its HTTP: the flush), by the name
 *  the kit knows each by: one server, unless ?server= names another. Another in the place of either, and the window
 *  says so (ServerGone); nothing of the page's reaches it. */
const SERVER = serverUrl();
const PAGE_SERVER = SERVER === socketOf(location.href) ? SERVER : "/";

export function App() {
  const [status, setStatus] = useState<OmcStatus>({ state: "checking", version: "" });
  const [omc, setOmc] = useState<{ client: OmcClient; settings: LoadedSettings } | null>(null);
  useEffect(() => {
    // a shared hub's page finds its server again after a dropped connection
    const client = new OmcClient(SERVER, setStatus, { rejoins: inSharedHub(location.pathname) });
    let live = true;
    // the settings first (theme, size: the first frame has them), then the studio; the editor's old copy here goes
    writeStored("articula.editor", null);
    void loadSettings(settingsIO(client, PAGE_SERVER)).then((settings) => {
      if (!live) return;
      client.ahead("workspace", "tree"); // the folder and its files, before all the studio asks as it mounts
      setOmc({ client, settings });
    });
    return () => {
      live = false;
      client.close();
    };
  }, []);
  return omc ? (
    <ReactFlowProvider>
      <PageProvider>
        <Studio omc={omc.client} status={status} loaded={omc.settings} />
      </PageProvider>
    </ReactFlowProvider>
  ) : null;
}

function Studio({ omc, status, loaded }: { omc: OmcClient; status: OmcStatus; loaded: LoadedSettings }) {
  const { shared, set, theme, setTheme, editor, setEditor } = useStudioSettings(omc, PAGE_SERVER, loaded);
  // An example opened in place (paperboat#75) is read-only: the server's word on the workspace (`example`), the
  // URL's until the workspace is read. The store refuses every edit with these words; the views lock.
  const [example, setExample] = useState<PlaceExample | null>(opened ? { id: opened.id, name: opened.name } : null);
  const readOnly = example ? exampleWords(example.name) : undefined;
  // the stage's view of the model (#62): the diagram, the last MultiBody run in 3D, or the .mo
  const [stageView, setStageView] = useState<Stage>("diagram");
  const [textView, setTextView] = useState<TextView>("model");
  // the window's kept editor states (paperboat-ui#205): each file's text keeps its undo, cursor and scroll while
  // another shows, and its diagram its undo; another folder or hub keeps none of this one's
  const [docStates] = useState(() => new DocStates());
  const { api, actions, error, stage, reread } = useStudioStore(omc, status, readOnly, docStates, stageView === "icon");
  const guest = useGuest(omc, inSharedHub(location.pathname));
  const [popover, setPopover] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // the component dialog's part
  // library classes opened read-only (gap 08), each a lock tab (`lib:<class>`, shell/strip.ts), and the one shown (null:
  // the model shows); one looked at is the strip's preview, kept they stand side by side; Extend…'s class
  const [libs, setLibs] = useState<LibTab[]>([]);
  const [shownLib, setShownLib] = useState<string | null>(null);
  /** The model's text, or what is made of it, over whatever the stage shows. */
  const showText = (text: TextView = "model") => (setShownLib(null), setTextView(text), setStageView("text"));
  const libClass = shownLib ? (libs.find((l) => l.cls === shownLib) ?? null) : null;
  const [extending, setExtending] = useState<{ cls: string; as: "copy" | "extend" } | null>(null);
  const {
    figure,
    bringFigure,
    figureW,
    figureWidth,
    fit,
    filesW,
    focusMode,
    laid,
    panelSide,
    setPanelSide,
    setFigure,
    setFigureW,
    setFilesW,
    setHidden,
    setSide,
    setSimWidth,
    side,
    simWidth,
    toggle,
  } = useLayout();
  const [running, setRunning] = useState(false);
  // a shared hub's run that this window watches: somebody else's, or one's own from another window
  const [watched, setWatched] = useState<NotchOwner | null>(null);
  const simulating = running || !!watched;
  // the workspace and its open documents (#43): the rail lists the folder, the tabs switch files
  const [docs, setDocs] = useState<Doc[]>([]);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  // the strip's order and its preview (the kit's openTab, the hub's Preview tabs note): models and lock tabs alike
  const [order, setOrder] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [listing, setWorkspace] = useState<Workspace | null>(null);
  // The rail opens on the files of the Studio's folder, as MX does; the library is a click away.
  const [rail, setRail] = useState<RailTab>("files");
  const railHidden = laid.l;
  const [revealed, setRevealed] = useState<{ path: string }>(); // Reveal in Files: a new request each time
  const [workspaceTick, setWorkspaceTick] = useState(0);
  // Documents and their folder listings read once: switching back is a state restore, not omc again.
  const modelCache = useRef(new Map<string, StudioModel>());
  const shownRoot = listing?.root;
  useEffect(() => (shownRoot === undefined ? undefined : () => docStates.clear()), [shownRoot, docStates]);
  const [shapeRun, setShapeRun] = useState<ShapeRun | null>(null);
  // the workflow's dialogs (state/workflow.ts)
  const { setAskMakeFolder } = useWorkflow();
  const shown = useTheme(theme);
  const { state, dispatch } = usePage();
  const { dialogs } = state;
  const openDialog = (dialog: Dialog) => dispatch({ type: "dialogs/open", dialog });
  const closeDialog = (dialog: Dialog | "settings" | "help" | "newClass") =>
    dispatch({ type: "dialogs/close", dialog });
  const openSettings = (page: string) => dispatch({ type: "dialogs/settings", page });
  const openHelp = (query: string) => dispatch({ type: "dialogs/help", query });
  // the Console: a window from the bar's key (Ctrl `), as Simplicial's, never a docked panel
  const conKey = useRef<HTMLButtonElement>(null);
  const notch = useRef<NotchHandle>(null);
  const [simSlot, setSimSlot] = useState<HTMLElement | null>(null);
  // parameters changed since the last run (articula#109): the notch's key says Re-simulate
  const [changed, setChanged] = useState(0);
  // a run started from the notch shows its plots: the Simulate panel comes out
  const onRunning = useCallback((r: boolean) => {
    setRunning(r);
    if (r) setHidden((h) => (h.r ? { ...h, r: false } : h));
    if (r) setPanelSide("simulate"); // where the run's card is
    // a run started on the Icon tab is watched on the diagram, beside the plots; the drawing is kept
    if (r) setStageView((s) => (s === "icon" ? "diagram" : s));
  }, []);
  // the model's messages (state/messages.ts): Check's, the text's, the last run's and a stopped run's card
  const { checked, parsed, ranSaid, drawn, lastCheck, stopped, selected: selectedMessage } = state.messages;
  const messages = useMemo(
    () => listed({ stopped, parsed, checked, ranSaid, drawn }, stopCard),
    [stopped, parsed, checked, ranSaid, drawn],
  );
  const textWaits = parseWaits(state.messages);
  const [checking, setChecking] = useState(false);
  // Closing the last window ends the server, and what runs with it: the browser, or the Paperboat window, asks first
  // ("is still working", Keep open or Close anyway). Switching to another app ends nothing: it asks nothing.
  const working = running || checking;
  useEffect(() => {
    if (!working || guest) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (lastWindow() && !toAnotherApp()) e.preventDefault();
    };
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [working, guest]);
  const [sourceLine, setSourceLine] = useState(0);
  const [textDirty, setTextDirty] = useState(false);
  const editorHandle = useRef<TextEditorHandle | null>(null);
  /** The window is on its way to another app, its unsaved work settled: the page doesn't ask again on leaving. */
  const [leaving, setLeaving] = useState(false);
  const leftAt = useRef(0);
  const { cut, engine, fail, launcherFailed, libraries, loadLibrary, notes, recheckNeeds, say, setLibraries, show } =
    useServerEvents({ actions, dispatch, guest, omc, status });
  const ended = useAccessEnded(actions.live, cut);
  const takenBy = useTakenOutBy(ended);
  // the window that says so was closed: the line over the page goes on saying it
  const [readEnded, setReadEnded] = useState(false);
  useEffect(() => void (ended || setReadEnded(false)), [ended]);
  // another server answers there: ServerGone says so, and nothing typed here goes on
  const [replaced, setReplaced] = useState(false);
  useEffect(() => onServerReplaced(() => setReplaced(true), SERVER), []);
  // the "added" toasts of double-clicks (gap 08): each one's Remove is for its own part, in the model it was made in
  const added = useRef<AddedPart[]>([]);
  const { coming, fileOpening, fileWords, hubs, malachite, opener, readHubs, setFileOpen, spinning } = useHubs({
    omc,
    status,
  });
  const model = api?.model;
  const modelFile = model?.file ?? "";

  // What the model shown needs (paperboat#259, articula#204): its uses() checked with `paperboat package check` as its
  // file opens, what isn't met in the kit's NeedsNotice at the top of the bay; an install loads the library at once
  const needsIO = useMemo(
    () => omcNeeds(omc, (lib, version) => loadLibrary.current(lib, version).then(() => setLibraries((n) => n + 1))),
    [omc],
  );
  const needs = useModelNeeds(
    needsIO,
    !libClass && model?.file ? { file: model.file, model: model.name } : null,
    docs.map((d) => d.file),
    {
      onDetails: (why) => {
        for (const line of why.split("\n").filter(Boolean)) say(line, "error");
        openConsole("log");
      },
      onError: launcherFailed,
    },
    !!guest,
  );
  recheckNeeds.current = needs.recheck;
  // Make a package from these… (paperboat#259, articula#204): the models chosen in Files (Shift or Ctrl click), in the kit's flow
  const [chosenFiles, setChosenFiles] = useState<string[]>([]);
  const pickMakeFolder = (title: string): Promise<string | null> => {
    const sh = shell();
    return sh ? sh.pickFolder(title) : new Promise((done) => setAskMakeFolder({ title, done }));
  };

  const { current, keep, openLib, placeTab, strip } = useStrip({
    actions,
    docs,
    editor,
    libs,
    model,
    order,
    pinned,
    preview,
    running,
    setDocs,
    setLibs,
    setOrder,
    setPreview,
    setShownLib,
    shownLib,
    textDirty,
  });

  // ── The workspace (the one file workflow): a folder, a hub, or none (the Start page); the server
  // switches it, and keeps the recent list every app shares. undefined: not read yet.
  const [place, setPlace] = useState<Place | null | undefined>(undefined);
  // the listing shows only while its folder or hub is the window's: a file of the one just left would open there, and
  // take every window back to it
  const workspace = listing && listing.root === place?.root ? listing : null;
  const index = useClassIndex(omc, !!place && status.state !== "failed", model?.name, libraries);
  const classes = useParts(omc, index, {
    loaded: libraries,
    tree: workspace,
    model: model?.name,
    reading: (library) => {
      const id = show({ ...toast("articula.msg.library-reading", { library }), state: "working" });
      return () => notes.dismiss(id);
    },
    changed: () => setLibraries((n) => n + 1),
  });
  const { lastRun, setLastRun, lastKind, openTransfer: openDialogFor, pickExport } = useTransfer(place);
  const makeCalls = useMemo(() => omcMake(omc, place?.root), [omc, place?.root]); // Add files…: the folder's .mo files
  const [booted, setBooted] = useState(false); // the splash finished its unfold and handed over
  const placeRoot = useRef<string | null>(null);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [home, setHome] = useState<string>();
  const readRecent = useCallback(
    () =>
      omc.op<{ home?: string }>("recent").then(
        (r) => {
          setRecent(parseRecent(r).recent);
          setHome(r.home);
        },
        () => undefined,
      ),
    [omc],
  );
  const hub = place?.kind === "hub" ? hubs?.find((h) => h.id === place.hub) : undefined;
  // The Board (articula#653): in place of the model with its panels, which are slim bars at its sides then. Both stay
  // laid out, one over the other (the kit's BoardSwitch), so going back finds everything as it was.
  const {
    boards,
    runs: runLists,
    read: readCurves,
    startDrag,
    changePlot,
  } = useBoards({
    omc,
    root: place?.root ?? null,
    show: notes.show,
    fail: (e) => fail(e as Error),
  });
  const boardsNow = useRef(boards);
  boardsNow.current = boards;
  // another model or view was opened, or focus mode turned on or off: the model shows
  const { close: leaveBoard } = boards;
  useEffect(leaveBoard, [model?.file, shownLib, stageView, textView, focusMode.on, leaveBoard]);
  const { canExport, exportWhy, markOf, stageOptions } = useClassViews({
    model,
    omc,
    setStageView,
    shapeRun,
    stageView,
    workspace,
  });
  useEffect(() => {
    if (popover && model && !model.components.some((c) => c.name === popover)) setPopover(null);
    if (editing && model && !model.components.some((c) => c.name === editing)) setEditing(null);
  }, [popover, editing, model]);

  // an "added" toast goes with its model, and with its part: undone or renamed, the name may be another part's next
  useEffect(() => {
    added.current = added.current.filter((one) => {
      const here = model?.name === one.model && model.file === one.file;
      const there = here && model.components.some((c) => c.name === one.name);
      if (here && (there || !one.seen)) return ((one.seen ||= there), true);
      notes.dismiss(one.id);
      return false;
    });
  }, [model, notes.dismiss]);

  // A new document starts with no messages and no highlighted line, unless a stopped run's line opened it (pendingLine).
  const pendingLine = useRef(0);
  useEffect(() => {
    dispatch({ type: "messages/clear" });
    // one that omc can't read shows its own text, at the mistake
    if (model?.unread) {
      setTextView("model");
      setStageView("text");
    }
    setSourceLine(pendingLine.current || (model?.unread?.line ?? 0));
    pendingLine.current = 0;
  }, [model?.name, model?.file]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every open model joins the tab strip; the model the server opened first is the first tab.
  useEffect(() => {
    const file = model?.file;
    if (!file) return;
    setDocs((list) => openDoc(list, { file, name: model.name }));
    // one that omc can't read is asked for again: another file may have been its fault
    if (model.unread) modelCache.current.delete(file);
    else modelCache.current.set(file, model);
  }, [model, model?.file, model?.name]);

  // The workspace's tree, for the Files rail. A read is never fatal: the rail is empty when the server
  // can't list the folder.
  useEffect(() => {
    const root = place?.root;
    if (!root) {
      setWorkspace(null);
      return;
    }
    let live = true;
    omc.op<Workspace>("tree").then(
      (next) => live && setWorkspace(next),
      () => live && setWorkspace(null),
    );
    return () => {
      live = false;
    };
  }, [omc, place?.root, workspaceTick]);
  useFollowTree(omc, place?.root, setWorkspace);

  // Git, for the Text view's gutter and the rail's M/U (inside a hub no app shows Git)
  const git = useGit(
    omc,
    place?.kind === "folder" ? place.root : undefined,
    `${workspaceTick}|${actions.dirty}|${textDirty}`,
  );
  const workingFile = model?.file ? model.file.slice(model.file.lastIndexOf("/") + 1) : model?.name;
  const fileDirty = actions.unsaved || textDirty;
  const unsaved = fileDirty || boards.unsent();
  // Text edits the file, so what another view changed goes into it first: saved from Text, the file alone would lose
  // that change, and Text would show the model as it was (#418)
  useEffect(() => {
    if (stageView === "text" && actions.dirty) void actions.save().catch((e) => fail(e, "articula.msg.not-saved"));
  }, [stageView, actions.dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  // leaving the page (a reload, a morph, the window closing) asks while something typed isn't saved
  useUnsaved(
    fileDirty && !leaving ? workingFile : undefined,
    actions,
    editorHandle,
    leaving ? undefined : () => boardsNow.current,
  );
  useEffect(() => {
    document.title = workingFile ? `${fileDirty ? "● " : ""}${workingFile} · Articula` : "Articula";
  }, [workingFile, fileDirty]);
  const {
    banner,
    downloadCopy,
    closeDocuments,
    closePlace,
    copyExample,
    exampleSays,
    examples,
    guard,
    leave,
    offer,
    asked,
    offerExample,
    openDocument,
    openExample,
    openFile,
    openFolder,
    pickFolder,
    pickLocal,
    readPlace,
    refreshWorkspace,
    saveAs,
    saveAsTo,
    saveCurrent,
    settle,
    stay,
    switchPlace,
    went,
  } = usePlace({
    actions,
    current,
    docStates,
    docs,
    editorHandle,
    example,
    fail,
    fileDirty,
    guest: !!guest,
    home,
    leftAt,
    malachite,
    model,
    modelCache,
    omc,
    opener,
    place,
    placeRoot,
    placeTab,
    readHubs,
    readRecent,
    say,
    setDocs,
    setExample,
    setFileOpen,
    setLibs,
    setPinned,
    setLeaving,
    setPlace,
    setShownLib,
    setWorkspaceTick,
    shared,
    show,
    strip,
  });
  // the folder's code, held back until it is allowed: one line for the folder, under an example's
  const showCode = ({ class: cls, path, line, inside }: HeldCode) => {
    // outside the folder: read-only, as a library's file, so the folder stays open
    if (!inside) return openLib({ cls, file: path, line });
    showText();
    if (path === model?.file) return setSourceLine(line);
    pendingLine.current = line;
    void openDocument(path, undefined, true, true);
  };
  const held = useCodeNotice(omc, place?.root, showCode, reread, fail, actions.openFile);
  const {
    apps,
    onDrop,
    openRecent,
    openSwitcher,
    preview: fileWindow,
    recentItems,
    showFiles,
    switchFile,
  } = useSwitcher({
    asked,
    fail,
    listing,
    malachite,
    omc,
    openDocument,
    place,
    ready: actions.ready,
    shown: !!model,
    recent: guestRecent(recent, guest),
    setRail,
    setRecent,
    settle,
    shared,
    show,
    stay,
    switchPlace,
    toggle,
    went,
  });
  // who else is in the shared hub, by the Paperboat that shares it: their discs in the bar and beside their files
  const sharedHub = useSharedHub(
    inSharedHub(location.pathname) ? "articula" : undefined,
    (place?.root && model?.file && inHub(place.root, model.file)) || null,
  );
  // a hub that has gone silent closes nothing: the line is let go, and the page says that it has no connection
  const silent = sharedHub?.answers === false;
  useEffect(() => omc.hubSilent(silent), [omc, silent]);
  const openInHub = (path: string) =>
    /\.mo$/i.test(path) ? void openDocument(`${place!.root}/${path}`) : switchFile(path);
  // another window switched the server's folder or hub: with nothing unsaved this one is loaded again for what is open
  // now; with something, it keeps it and says so (the kit's OtherPlace), and once its own is open again its changes are made anew
  const [elsewhere, setElsewhere] = useState<OpenPlace | null>(null);
  useEffect(() => omc.onElsewhere(setElsewhere), [omc]);
  const loadOpen = () => {
    const url = new URL(location.href);
    for (const key of ["open", "example", "name", "to"]) url.searchParams.delete(key);
    url.hash = "";
    location.replace(url);
  };
  const wasElsewhere = useRef(false);
  useEffect(() => {
    if (elsewhere) {
      wasElsewhere.current = true;
      if (!unsaved) loadOpen();
    } else if (wasElsewhere.current) {
      wasElsewhere.current = false;
      void actions.again().catch((e: Error) => fail(e, "articula.msg.model-not-opened"));
      refreshWorkspace();
      boards.resume();
    }
  }, [elsewhere, unsaved]); // eslint-disable-line react-hooks/exhaustive-deps
  // a shared hub's server is back after a dropped connection: what others changed meanwhile is asked for (the shown
  // model by the store, a run that goes by the server itself)
  const rejoined = useRef(() => {});
  rejoined.current = () => {
    refreshWorkspace();
    setLibraries((n) => n + 1);
    recheckNeeds.current();
    boards.resume();
  };
  useEffect(() => omc.onLine((up) => up && rejoined.current()), [omc]);
  // another page made, renamed, moved or removed a class: Files shows it here too, and the shown model hears of its own
  const others = useRef((_: FilesNews) => {});
  const follows = useRef<(from: string, to: string) => boolean>(() => false);
  others.current = (news) => {
    for (const { file, to } of news.gone) if (to) moved(place ?? null, file, to, false);
    refreshWorkspace();
    // in a shared hub the documents go along with a rename; the rest is said
    const sharing = inSharedHub(location.pathname) || !!omc.share;
    actions.heard({ ...news, gone: news.gone.filter((g) => !(g.to && sharing && follows.current(g.file, g.to))) });
  };
  useEffect(() => omc.onFiles((news) => others.current(news)), [omc]);
  const shownDocs = orderTabs(
    docs.map((d) => d.file),
    pinned,
  ).map((f) => docs.find((d) => d.file === f)!);
  const tabSet = {
    tabs: strip,
    pinned,
    preview,
    dirty: (f: string) => f === model?.file && (actions.unsaved || textDirty),
  };
  const docMenu = (file: string) =>
    tabMenu(file, tabSet, {
      close: (paths) => void closeDocuments(paths),
      keep,
      pin: (f, on) =>
        setPinned((now) => {
          const next = new Set(now);
          if (on) next.add(f);
          else next.delete(f);
          return next;
        }),
      // Files shown through the panel fit (a folded panel opens too), and the kit's tree goes to the file
      reveal: isLib(file)
        ? undefined
        : () => {
            setRail("files");
            toggle("l", false);
            setRevealed({ path: file });
          },
    }).map((item) =>
      typeof item === "object" &&
      "run" in item &&
      /^tab-(this|others|right|saved|all)$/.test(item.id) &&
      !item.disabled &&
      shownDocs.length < 2 &&
      lastModel(strip, tabsToClose(item.id.slice(4) as TabClose, file, tabSet))
        ? { ...item, disabled: true, why: "The last model stays open" }
        : item,
    );

  /** Write the class, then open it as a document; the Files rail picks it up from the new model. */
  const createNewClass = async (spec: NewClassSpec) => {
    if (editorHandle.current?.dirty) await editorHandle.current.save();
    await actions.settle();
    const made = await actions.createClass(spec);
    await actions.openFile(made.file);
    closeDialog("newClass");
    refreshWorkspace();
    say(`Created ${made.model}`);
  };

  const {
    duplicate,
    fileSteps,
    followMoved,
    moveEntry,
    newPackage,
    drops,
    openNewClass,
    removeClass,
    removePackage,
    removeMany,
    rename,
    restoredHere,
    trash,
    trashChanged,
    undoWords,
    withinOf,
  } = useFiles({
    actions,
    dispatch,
    docStates,
    docs,
    editorHandle,
    fail,
    headers: () => omc.headers,
    model,
    modelCache,
    openDocument,
    place,
    readOnly,
    refreshWorkspace,
    say,
    setDocs,
    show,
    workspace,
  });
  follows.current = followMoved;

  const openConsole = (tab: ConsoleTab) => dispatch({ type: "console/open", tab });
  const toggleConsole = () => dispatch({ type: "console/toggle" });
  // nothing is made of a file that omc can't read: Export says so, as Check does, and doesn't start
  const openTransfer = (mode: TransferMode, kind?: string) => {
    if (mode !== "export" || !model?.unread) return openDialogFor(mode, kind);
    say(UNREAD, "error");
    openConsole("log");
  };

  const { checkAll, checkMarks, checkable, nested, openMessage, openStop, qualified, runCheck } = useCheck({
    actions,
    api,
    model,
    omc,
    openConsole,
    openDocument,
    openLib,
    pendingLine,
    say,
    setChecking,
    setSourceLine,
    showText,
    withinOf,
    workspace,
  });

  const { commands, helpProvider, parts, searchItems, shot, textKeys } = useStudioCommands({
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
    switchFile,
    openTransfer,
    pickFolder,
    place,
    preview,
    readOnly,
    readPlace,
    recentItems,
    refreshWorkspace,
    runCheck,
    running: simulating,
    saveAs,
    saveCurrent,
    setEditor,
    setSide,
    // Alt V: the right card on its Variables side; the icon tools have no sides
    showVariables: () => {
      setStageView((s) => (s === "icon" ? "diagram" : s));
      setPanelSide("variables");
      fit.set("r", false);
    },
    setStageView,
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
  });
  // what other apps offer and what isn't installed, from Paperboat's list
  const fromPaperboat = usePaperboatRows({
    omc,
    guest: !!guest,
    searching: dialogs.search,
    ahead: isLong(searchItems),
    root: place?.root,
    labels: Object.fromEntries(apps.map((a) => [a.name, a.label])),
    openExample,
    offerExample,
    launcherFailed,
    shared,
    settle,
    show,
    stay,
    went,
  });
  // what the model has beside it, as slim bars at the Board's sides: each goes back with its panel open
  const classCount = workspace?.entries.filter((e) => e.kind === "class").length;
  const boardSides = useMemo<BoardSide[]>(() => {
    const open = (id: BoardSide["id"]) => () => (leaveBoard(), toggle(id, false));
    return [
      { id: "l", name: workspaceName(workspace), count: classCount, onOpen: open("l") },
      ...(model ? [{ id: "r" as const, name: "Simulate", onOpen: open("r") }] : []),
    ];
  }, [workspace?.root, classCount, !!model, leaveBoard, toggle]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = running || status.state === "checking";
  // in a window too narrow for the bar's keys: icons only (the kit's useBarFit; Check's word its .bar-label)
  const bar = useBarFit();

  // every row of Ctrl K
  const found = [...searchItems, ...fromPaperboat.items, ...settingItems(SETTING_PAGES, openSettings), ...GUIDE_ITEMS];
  useIndexAhead(found, parts);

  const page = (
    <StudioContext.Provider value={api}>
      <DocsScope docs={docsAt()}>
        <div className="win studio frame">
          <Morph app="articula" label="Articula" before={settle} />
          {/* its server stopped and another took the port (another session's, another Paperboat home's): it says so */}
          <HelpScope id={HELP["server-gone"]}>
            <ServerGone app="Articula" url={PAGE_SERVER === SERVER ? SERVER : [SERVER, PAGE_SERVER]} />
            {/* a shared hub's server is out of reach, or it lets this page in no more */}
            <NoConnection up={!cut || ended || replaced} onTry={() => omc.tryNow()} />
            {ended && !replaced && <Banner float>{endedWords()}</Banner>}
            {ended && !replaced && takenBy !== undefined && !readEnded && (
              <AccessEnded by={takenBy ?? undefined} help={HELP["access-ended"]} onClose={() => setReadEnded(true)} />
            )}
            {elsewhere && unsaved && (
              <OtherPlace
                app="Articula"
                own={{ kind: place?.kind, name: place?.name ?? "this window's folder" }}
                open={elsewhere}
                files={[fileDirty ? (workingFile ?? "the model") : (boards.shown?.board.name ?? "a Board")]}
                onBack={() => omc.op("open_folder", { path: place?.root })}
                onDiscard={() => {
                  flushSync(() => setLeaving(true)); // given up: the page doesn't ask about it
                  loadOpen();
                }}
                text={() =>
                  (!fileDirty ? null : textDirty ? editorHandle.current?.text() : actions.changedText()) ?? null
                }
              />
            )}
          </HelpScope>
          <TopBar
            {...{
              bar,
              board: place ? { on: boards.on, onToggle: boards.toggle } : undefined,
              checking,
              closePlace,
              commands,
              conKey,
              fileOpening,
              fit,
              home,
              hubs,
              leave,
              live,
              messages,
              model,
              notes,
              opener,
              openInHub,
              pickFolder,
              place,
              recentItems,
              runCheck,
              running: simulating,
              sharedHub,
              showFiles: () => (leaveBoard(), showFiles()),
              status,
              toggle: (id, hide) => (leaveBoard(), toggle(id, hide)),
            }}
          />
          {!booted ? (
            <Opening
              status={status}
              stage={stage}
              error={error}
              ready={actions.ready && place !== undefined}
              onReady={() => setBooted(true)}
              onRetry={() => location.reload()}
              log={() => omc.history()}
              engine={engine}
            />
          ) : !place ? (
            <main className="ws">
              <div className="mid bay start-bay">
                <div className="panel start-card" data-help={HELP.start}>
                  <Start
                    app="Articula"
                    noun="model"
                    nouns="models"
                    hubs={malachite}
                    recent={recent}
                    home={home}
                    opening={opener.opening ?? fileOpening}
                    onOpenFolder={pickFolder}
                    onOpenFile={openFile}
                    onNew={() => commands.find((c) => c.id === "file.new")?.run()}
                    onConnect={hubsWindow()}
                    onRecent={openRecent}
                    onDrop={onDrop}
                    drops="a .mo file"
                  />
                </div>
              </div>
            </main>
          ) : (
            <BoardSwitch
              showBoard={boards.on}
              board={
                (boards.on || boards.list.length > 0 || boards.dragging) &&
                boards.shown && (
                  <BoardPane
                    boards={boards}
                    runs={runLists}
                    read={readCurves}
                    root={place.root ?? ""}
                    hub={place.kind === "hub"}
                    home={home}
                    backTo={model?.name ?? "the model"}
                    sides={boardSides}
                    onPlot={changePlot}
                    open={actions.openRun}
                    onNotice={(title, failed) => void show({ title, state: failed ? "failed" : "done" })}
                  />
                )
              }
            >
              <Workbench
                {...{
                  actions,
                  arrange: commands.find((c) => c.id === "arrange"),
                  added,
                  api,
                  banner: (
                    <>
                      {actions.gone && (
                        <GoneBanner
                          onRestore={
                            actions.gone.entry
                              ? () => void actions.bringBack().then(refreshWorkspace, (e: Error) => fail(e))
                              : undefined
                          }
                          onSaveAs={saveAs}
                          onDownload={downloadCopy}
                        />
                      )}
                      {banner}
                      {held}
                    </>
                  ),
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
                  fit,
                  folder: elsewhere ? "" : place.root,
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
                  onDragOut: startDrag,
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
                  running: simulating,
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
                  show,
                  dismiss: notes.dismiss,
                  shown,
                  shownDocs,
                  panelSide,
                  onPanelSide: setPanelSide,
                  simSlot,
                  simWidth,
                  sourceLine,
                  filesW,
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
                }}
              />
            </BoardSwitch>
          )}
          <OpenDialogs
            {...{
              actions,
              api,
              closeDialog,
              copyExample,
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
            }}
          />

          <WindowDialogs
            {...{
              actions,
              apps,
              checking,
              closeDialog,
              closePlace,
              commands,
              conKey,
              dialogs,
              editor,
              example,
              exampleSays,
              exportWhy,
              fromPaperboat,
              helpProvider,
              hub,
              messages,
              model,
              needsOffer: needs.offer,
              notes,
              offer,
              omc,
              openMessage,
              openStop,
              openTransfer,
              place,
              runCheck,
              say,
              searchItems: found,
              classes,
              selectedMessage,
              set,
              setEditor,
              setLibraries,
              settle,
              shared,
              shot,
              show,
              status,
              stay,
              stopped,
              switchFile,
              went,
            }}
          />
          {fileWindow}
          {/* F1's window: the guide, on the docs the build made (dist/docs) */}
          <DocsWindow docs={docsWindow} shortcuts={() => openSettings("shortcuts")} />
        </div>
      </DocsScope>
    </StudioContext.Provider>
  );
  return <GuestContext.Provider value={guest}>{page}</GuestContext.Provider>;
}
