// Articula: an OpenModelica editor (agent-docs/rebrand; the window of Julix and Malachite): the bar (mark,
// menus, the workspace well, Check, the Console key, the runtimes key, the Panels key, the window keys); Files and Library at the left; the model's views in the middle (diagram, icon, 3D, text) with
// the run notch in their foot (Simulate, the check, the station: articula#100); the source and Simulate's plots at the right; the Console a window (Ctrl `). Without a workspace, the Start page in the bay (the one
// file workflow: plans/2026-11-26_11-05_one_file_workflow.md). Provides StudioContext; the popover opens on
// a component click, the interface sheet on Alt V.

import { ReactFlowProvider } from "@xyflow/react";
import {
  About,
  AppMark,
  AskDialog,
  DocsScope,
  useBarFit,
  HelpScope,
  Icon,
  Key,
  MenuBar,
  Notifications,
  Panel,
  PanelsKey,
  RuntimesKey,
  Search,
  GeneralSettings,
  Segmented,
  SettingRow,
  Settings,
  SettingsSection,
  ShortcutList,
  Spinner,
  Split as Gutter,
  Toasts,
  WindowKeys,
  readStored,
  useFocusMode,
  usePanelFit,
  useScale,
  useToasts,
  writeStored,
  type Ask,
  type PaneRect,
  type SearchItem,
  type Theme,
} from "@paperboatlab/ui";
import { HelpWindow } from "@paperboatlab/ui";
import {
  DocStates,
  EditorSettingsPane,
  EditorTabs,
  openTab,
  orderTabs,
  tabMenu,
  tabsToClose,
  type TabClose,
} from "@paperboatlab/ui/editor";
import {
  ExampleBanner,
  ExampleOffer,
  EXAMPLES_TO_INSTALL_LABEL,
  exampleLine,
  examplePackage,
  installOffer,
  offeredAddons,
  type OfferedAddon,
  chordMatches,
  exampleFromUrl,
  isEnabled,
  useShortcuts,
  type Command,
  type Example,
  type TransferMode,
} from "@paperboatlab/ui";
import { ArticulaTransfer, exportKinds, importKinds, type Run as TransferRun } from "./transfer/Transfer.tsx";
import { omHelp } from "./shell/help.ts";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { KeyBinding } from "@codemirror/view";
import { ConnectHub, OpenFile, SaveFile, type Hub } from "@paperboatlab/ui/hub";
import { useScreenshot } from "@paperboatlab/ui/annotate";
import {
  AppSwitcher,
  AskOpen,
  Morph,
  ServerGone,
  serverFetch,
  baseName,
  focusFiles,
  openAnywhere,
  openInApp,
  switchItems,
  type AppEntry,
  type AppSession,
  type SwitchItem,
  loadSettings,
  parseRecent,
  useSettings,
  type LoadedSettings,
  type SettingsIO,
  recentFor,
  recentMenu,
  shell,
  Start,
  tilde,
  TypedPath,
  Unsaved,
  useOpening,
  when,
  WorkspaceWell,
  type Opening as OpeningState,
  type RecentEntry,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import {
  TrashDialog,
  editUndoLabels,
  fileStepMenu,
  trashMenuItem,
  undoFocus,
  useFileHistory,
  type FileEntry,
  type FileOps,
  type FileStep,
  type TrashItem,
} from "@paperboatlab/ui/files";
import { editorFromToml, editorOf, editorPatch, type EditorSettings } from "@paperboatlab/ui/editor";
import { Canvas } from "./canvas/Canvas.tsx";
import { RunNotch } from "./notch/index.tsx";
import { checkedBalance, overdetermined } from "./notch/notch.ts";
import { Library, useClassIndex } from "./library/Library.tsx";
import { libraryNews } from "./library/news.ts";
import { MslOffer } from "./library/MslOffer.tsx";
import { omcNeeds, useModelNeeds } from "./library/Needs.tsx";
import { MAKE_LEAD, MAKE_WHY, madeLibraries, makeLicenceHint, omcMake, waitJob } from "./library/make.ts";
import { MakePackage } from "@paperboatlab/ui/packages";
import { ExtendDialog, LibraryClass, classOfLibraryFile } from "./library/LibraryClass.tsx";
import { PackageWindow } from "@paperboatlab/ui/packages";
import { Packages } from "./library/Packages.tsx";
import { StudioContext, type StudioModel } from "./model/types.ts";
import { OmcClient, type OmcStatus } from "./omc/omc.ts";
import {
  Console,
  ConsoleWindow,
  MessageList,
  logText,
  messageCounts,
  type Credit,
  type Log,
  type Message,
  type NotchHandle,
} from "@paperboatlab/ui";
import { ComponentPopover } from "./component/index.tsx";
import { ComponentDialog } from "./component/ComponentDialog.tsx";
import { checkTargets, classesIn, passes, resultMessages, summary, type CheckResult } from "./check/checkAll.ts";
import { atom, parseValue } from "./omc/parse.ts";
import type { Nested } from "./shell/Rail.tsx";
import { InterfaceSheet, SHEET_GAP, SHEET_OVER, SHEET_W, SLIM } from "./variables/index.tsx";
import { focusPanels, fromFocusPanels } from "./shell/focusPanels.ts";
import { IconView } from "./icon/IconView.tsx";
import { LibraryModal } from "./shell/Dialogs.tsx";
import { commandItems, MENUS } from "./shell/menus.ts";
import { articulaCommands, type Focus, type Side, type Stage } from "./shell/commands.ts";
import { HELP, docsAt, f1Key, failed, news, toast } from "./shell/docs.ts";
import type { MessageId, Values } from "./messages.ts";
import { STUDIO_VERSION } from "./version.ts";
import { useTheme } from "@paperboatlab/ui";
import { Opening, openingWords } from "./shell/Opening.tsx";
import { Simulate, stopWhere, stopWords } from "./simulate/Simulate.tsx";
import { Viewport3D, type ShapeRun } from "./viewport3d/Viewport3D.tsx";
import { Split, type View } from "./source/Split.tsx";
import { Rail, type RailTab } from "./shell/Rail.tsx";
import { TextStage, type TextEditorHandle } from "./text/TextStage.tsx";
import { NewClassSheet } from "./shell/NewClassSheet.tsx";
import type { NewClassSpec } from "./shell/newClass.ts";
import {
  inside,
  neighbour,
  openClassKind,
  openDoc,
  type Doc,
  type GitState,
  type Workspace,
  type WorkspaceEntry,
} from "./shell/workspace.ts";
import { afterTabsClose, classOf, isLib, lastModel, libId, reconcile } from "./shell/strip.ts";
import { packageName } from "./shell/newClass.ts";
import { freeSpot } from "./store/plans.ts";
import { exampleWords, useStudioStore, type OpenStep, type RunFailure } from "./store/index.tsx";
import type { Dialog } from "./state/dialogs.ts";
import { PageProvider, usePage } from "./state/page.tsx";

function serverUrl(): string {
  const given = new URLSearchParams(location.search).get("server");
  if (given) return given;
  return !location.host ? "ws://localhost:30472" : `ws://${location.host}`;
}
/** The server the page works with (its socket), and the one that served the page (its HTTP: the flush), by the name
 *  the kit knows each by: one server, unless ?server= names another. Another in the place of either, and the window
 *  says so (ServerGone); nothing of the page's reaches it. */
const SERVER = serverUrl();
const PAGE_SERVER = SERVER === `ws://${location.host}` ? SERVER : "/";

/** The example this window opened in place, from `paperboat example open`'s URL (paperboat#75): read once, as
 *  the page loads. Its banner tops the stage. */
const opened = exampleFromUrl(location.search);

/** How long a settled page waits to be gone before it warns on leaving again: past the kit Morph's own wait for a
 *  navigation that never comes (4 s), for a Back whose page is down (the kit says nothing back). */
const LEAVE_MS = 6000;

/** The Console window's tabs (articula#100): the log and the last check's messages. */
type ConsoleTab = "log" | "messages";
const PANELS: { side: Side; name: string; keys: string }[] = [
  { side: "l", name: "Files and library", keys: "Ctrl B" },
  { side: "r", name: "Source and Simulate", keys: "Ctrl Alt B" },
];
/** The window as the Panels key sketches it: files, the model, source and simulate. */
const LAYOUT: Record<string, PaneRect> = { l: [4, 4, 12, 36], m: [18, 4, 26, 36], r: [46, 4, 14, 36] };
const isHidden = (v: unknown): v is Record<Side, boolean> =>
  !!v && typeof v === "object" && PANELS.every((p) => typeof (v as Record<string, unknown>)[p.side] === "boolean");

/** settings.json (every app's settings, the kit's schema) through the server: `paperboat settings set` writes it,
 *  and the server pushes it ({op: "settings"}) as it changes anywhere. */
const settingsIO = (omc: OmcClient): SettingsIO => ({
  get: () => omc.op("settings"),
  put: (patch) => omc.op("settings_write", { patch }),
  // the page going (a morph, a close): what is picked and not yet written, in a request that outlives the page (the
  // socket's ops wait in turn and go with it)
  flush: (patch) =>
    void serverFetch(
      "/api/settings",
      { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(patch) },
      PAGE_SERVER,
    ).catch(() => {}),
  watch: (on) => omc.onSettings(on),
  // articula.toml's [editor] and [themes.*], what the user set there: moved into settings.json once
  legacy: () => omc.op<{ text: string | null }>("config").then((c) => editorFromToml(c.text)),
  legacyName: "articula.toml", // moved once, then never read again
});

// The stage's minimum width: in a narrower window Files, Simulate and the Variables sheet fold to their slim bars (the
// kit's usePanelFit), Simulate kept longest; what else the row takes: the bay's edges and padding (2 + 2 × 14) and the
// gutter before Simulate (14). The sheet lies over Simulate while Simulate is docked, taking no room of its own
// (`floats`) but Simulate's width at least (SHEET_OVER); once Simulate folds or is hidden it takes its own (QA A1).
const STAGE_MIN = 420,
  FILES_W = 272,
  ROW_FIXED = 2 + 2 * 14 + 14;

export function App() {
  const [status, setStatus] = useState<OmcStatus>({ state: "checking", version: "" });
  const [omc, setOmc] = useState<{ client: OmcClient; settings: LoadedSettings } | null>(null);
  useEffect(() => {
    const client = new OmcClient(SERVER, setStatus);
    let live = true;
    // the settings first (theme, size: the first frame has them), then the studio; the editor's old copy here goes
    writeStored("articula.editor", null);
    void loadSettings(settingsIO(client)).then((settings) => {
      if (live) setOmc({ client, settings });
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

/** What the server says of a workspace that is an example: its id and name, where its exports go, GitHub's copy. */
type PlaceExample = { id: string; name: string; exports?: string; cache?: boolean };

/** A hub as the server lists it (`paperboat hub list --json`): the kit's Hub and its folder on this computer. */
type AppHub = Hub & { root: string };

// About's "Built on": Articula's own; the kit's (React, @xyflow/react, CodeMirror, uPlot, ...) follow.
const CREDITS: Credit[] = [
  ["OpenModelica (omc)", "compiles and simulates models", "OSMC-PL / GPL-3.0", "https://openmodelica.org"],
  [
    "Modelica Standard Library",
    "component models",
    "BSD-3-Clause",
    "https://github.com/modelica/ModelicaStandardLibrary",
  ],
  ["three.js", "the 3D view", "MIT", "https://threejs.org"],
];

function Studio({ omc, status, loaded }: { omc: OmcClient; status: OmcStatus; loaded: LoadedSettings }) {
  // every app's settings ($PAPERBOAT_HOME/settings.json through the kit's schema), live: a change anywhere shows here
  const io = useMemo(() => settingsIO(omc), [omc]);
  const [shared, set] = useSettings(io, loaded);
  const theme = shared.theme;
  const setTheme = useCallback((t: Theme) => set("theme", t), [set]);
  useScale(shared.scale);
  // the editor settings (theme, font, keys: Standard, Vim or Helix): settings.json's, every app's and window's
  const editor = useMemo(() => editorOf(shared), [shared]);
  const setEditor = useCallback(
    (next: EditorSettings) => {
      for (const [k, v] of Object.entries(editorPatch(next, editor))) set(k, v);
    },
    [editor, set],
  );
  // An example opened in place (paperboat#75) is read-only: the server's word on the workspace (`example`), the
  // URL's until the workspace is read. The store refuses every edit with these words; the views lock.
  const [example, setExample] = useState<PlaceExample | null>(
    opened ? { id: opened.id, name: opened.name, cache: opened.cache } : null,
  );
  const readOnly = example ? exampleWords(example.name) : undefined;
  const { api, actions, error, stage } = useStudioStore(omc, status, readOnly);
  const [popover, setPopover] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // the component dialog's part
  // library classes opened read-only (gap 08), each a lock tab (`lib:<class>`, shell/strip.ts), and the one shown (null:
  // the model shows); one looked at is the strip's preview, kept they stand side by side; Extend…'s class
  const [libs, setLibs] = useState<{ cls: string; file?: string; line?: number }[]>([]);
  const [shownLib, setShownLib] = useState<string | null>(null);
  const libClass = shownLib ? (libs.find((l) => l.cls === shownLib) ?? null) : null;
  const [extending, setExtending] = useState<{ cls: string; as: "copy" | "extend" } | null>(null);
  const [sheet, setSheet] = useState(false);
  // which cards are hidden (the Panels key, Ctrl B / Ctrl Alt B), kept between visits
  const [hidden, setHidden] = useState<Record<Side, boolean>>(
    () => readStored("articula.panels", isHidden) ?? { l: false, r: false },
  );
  useEffect(() => writeStored("articula.panels", hidden), [hidden]);
  // The right card's width, dragged on the gutter beside it (double-click: back to 420).
  const [simWidth, setSimWidth] = useState(
    () => readStored("articula.simWidth", (v): v is number => typeof v === "number") ?? 420,
  );
  useEffect(() => writeStored("articula.simWidth", simWidth), [simWidth]);
  // the cards as laid out: those the window has no room for folded, one opened again lying over the stage
  const cards = useMemo(() => ({ ...hidden, v: !sheet }), [hidden, sheet]);
  const fit = usePanelFit({
    hidden: cards,
    onHidden: (h) => {
      setHidden({ l: !!h.l, r: !!h.r });
      setSheet(!h.v);
    },
    main: STAGE_MIN,
    fixed: ROW_FIXED,
    panels: { l: FILES_W, r: sheet ? Math.max(simWidth, SHEET_OVER) : simWidth, v: SHEET_W },
    floats: { v: "r" },
  });
  const laid = fit.hidden as Record<Side | "v", boolean>;
  const toggle = fit.toggle; // a side panel shown or hidden (`hide`), or the other way round
  // Focus mode (Ctrl Shift F, View › Focus mode; paperboat-ui#67): Files and library, Source, Simulate and the Variables sheet collapse, the
  // model stays; the same key opens them again as they were (Simulate's width is kept while collapsed)
  const focusMode = useFocusMode({
    hidden: focusPanels(hidden, sheet),
    remember: "articula.focus",
    onHidden: (h) => {
      const p = fromFocusPanels(h);
      setHidden(p.hidden);
      setSheet(p.sheet);
    },
  });
  const side = fit.shown("r");
  const setSide = (f: (shown: boolean) => boolean) => toggle("r", !f(side));
  const [running, setRunning] = useState(false);
  const [view, setView] = useState<View>("flat");
  const [focus, setFocus] = useState<Focus>("split");
  // the stage's view of the model (#62): the diagram, the last MultiBody run in 3D, or the .mo
  const [stageView, setStageView] = useState<Stage>("diagram");
  // the workspace and its open documents (#43): the rail lists the folder, the tabs switch files
  const [docs, setDocs] = useState<Doc[]>([]);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  // the strip's order and its preview (the kit's openTab, the hub's Preview tabs note): models and lock tabs alike
  const [order, setOrder] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  // The rail opens on the files of the Studio's folder, as MX does; the library is a click away.
  const [rail, setRail] = useState<RailTab>("files");
  const railHidden = laid.l;
  const [workspaceTick, setWorkspaceTick] = useState(0);
  // Documents and their folder listings read once: switching back is a state restore, not omc again.
  const modelCache = useRef(new Map<string, StudioModel>());
  // the window's kept editor states (paperboat-ui#205): each file's text keeps its undo, cursor and scroll while
  // another shows; another folder or hub keeps none of this one's
  const [docStates] = useState(() => new DocStates());
  const shownRoot = workspace?.root;
  useEffect(() => () => docStates.clear(), [shownRoot, docStates]);
  const [shapeRun, setShapeRun] = useState<ShapeRun | null>(null);
  // Export as ▸ / Import ▸ (the kit's TransferDialog): open on a kind, else the one used last (Ctrl E)
  const [transfer, setTransfer] = useState<{ mode: TransferMode; kind?: string } | null>(null);
  const [lastRun, setLastRun] = useState<TransferRun | null>(null);
  const lastKind = useRef(
    readStored("articula.transfer", (v): v is Record<string, string> => typeof v === "object" && v !== null) ?? {},
  );
  const openTransfer = (mode: TransferMode, kind?: string) =>
    setTransfer({ mode, kind: kind ?? lastKind.current[mode] });
  // Change… in the export dialog: our picker over a hub (which keeps its exports), else the system's dialog
  const [exportPick, setExportPick] = useState<{
    name: string;
    types: string[];
    done: (path: string | null) => void;
  } | null>(null);
  const pickExport = (name: string, types: string[]): Promise<string | null> => {
    if (place?.kind === "hub") return new Promise((done) => setExportPick({ name, types, done }));
    const sh = shell();
    if (!sh || !place) return Promise.resolve(null);
    return sh
      .pickSave(name, types, "Export as")
      .then((p) => (p && p.startsWith(`${place.root}/`) ? p.slice(place.root.length + 1) : p));
  };
  const shown = useTheme(theme);
  const [question, setQuestion] = useState<Ask | null>(null); // a name to type, or a yes (the kit's AskDialog)
  const { state, dispatch } = usePage();
  const { dialogs } = state;
  const openDialog = (dialog: Dialog) => dispatch({ type: "dialogs/open", dialog });
  const closeDialog = (dialog: Dialog | "settings" | "help" | "newClass") =>
    dispatch({ type: "dialogs/close", dialog });
  const openSettings = (page: string) => dispatch({ type: "dialogs/settings", page });
  const openHelp = (query: string) => dispatch({ type: "dialogs/help", query });
  // About's Paperboat: undefined while the server is asked, null when it isn't installed.
  const [paperboat, setPaperboat] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!dialogs.about) return;
    let live = true;
    omc.op<{ paperboat?: string | null }>("about").then(
      (r) => live && setPaperboat(r.paperboat ?? null),
      () => live && setPaperboat(null),
    );
    return () => {
      live = false;
    };
  }, [omc, dialogs.about]);
  const [logs, setLogs] = useState<Log[]>([]);
  // the Console: a window from the bar's key (Ctrl `), as Simplicial's, never a docked panel
  const [consoleShown, setConsoleShown] = useState(false);
  const conKey = useRef<HTMLButtonElement>(null);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("log");
  const notch = useRef<NotchHandle>(null);
  const [simSlot, setSimSlot] = useState<HTMLElement | null>(null);
  // parameters changed since the last run (articula#109): the notch's key says Re-simulate
  const [changed, setChanged] = useState(0);
  // a run started from the notch shows its plots: the Simulate panel comes out
  const onRunning = useCallback((r: boolean) => {
    setRunning(r);
    if (r) setHidden((h) => (h.r ? { ...h, r: false } : h));
    if (r) setRanSaid([]); // a run that throws leaves no last run's warnings behind
  }, []);
  const [checked, setMessages] = useState<Message[]>([]);
  // what omc said as it translated the last run (articula#153): an initialization it completed, a start value it assumed
  const [ranSaid, setRanSaid] = useState<Message[]>([]);
  // the last Check's reply and messages (articula#145): the notch's balance and the Text view's marks
  const [lastCheck, setLastCheck] = useState<{ reply: string; messages: Message[] } | null>(null);
  // what omc says of the Text view's text as it stands (gap 09), ahead of Check's
  const [parsed, setParsed] = useState<Message[]>([]);
  // a run that stopped (articula#124): its card goes in the Messages list too, first, and the notch says it
  const [stopped, setStopped] = useState<RunFailure | null>(null);
  const messages = useMemo<Message[]>(
    () => [
      ...(stopped
        ? [
            {
              level: "error" as const,
              text: `${stopWords(stopped).head}: ${stopped.text}`,
              ...(stopped.file ? { file: stopWhere(stopped), line: stopped.line, column: stopped.column } : {}),
            },
          ]
        : []),
      ...parsed,
      ...checked,
      ...ranSaid,
    ],
    [stopped, parsed, checked, ranSaid],
  );
  // the Text view's text doesn't parse: Simulate waits for it, and the run key says why (gap 09)
  const textWaits = parsed.some((m) => m.level === "error")
    ? "The text doesn't parse: Simulate waits for it (see the mark in Text)"
    : undefined;
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [checking, setChecking] = useState(false);
  const [sourceLine, setSourceLine] = useState(0);
  const [textDirty, setTextDirty] = useState(false);
  const editorHandle = useRef<TextEditorHandle | null>(null);
  /** The window is on its way to another app, its unsaved work settled: the page doesn't ask again on leaving. */
  const leaving = useRef(false);
  const leftAt = useRef(0);
  const say = (text: string, level: Log["level"] = "info") => setLogs((l) => [...l, { level, text }]);
  // omc's own messages stream into the Console while it works; the server pushes them.
  useEffect(() => {
    omc.onLog((message) => {
      const at = message.file ? ` (${message.file}${message.line ? `:${message.line}` : ""})` : "";
      setLogs((l) => [
        ...l,
        { level: message.level === "warning" ? "warn" : message.level, text: `${message.text}${at}` },
      ]);
    });
  }, [omc]);
  // Toasts (kit §10): background work and its end; the Console keeps the log lines. A failure also
  // toasts, as the Console is often hidden.
  const notes = useToasts();
  const { show } = notes;
  // a double-click's "added" toast (gap 08): its Remove is for the model it was made in, and it goes with that model
  const added = useRef<{ id: number; model: string; file?: string } | null>(null);
  // a failure: the Console has its words; the toast is a catalogue message (`{error}` its words), else the kit's
  const fail = (e: Error, id?: MessageId, params?: Values) => {
    say(e.message, "error");
    if (id) show(failed(id, e, params));
    else notes.fail(e);
  };
  // a Modelica library installed or removed anywhere (paperboat#258): an added one is loaded at once and the Library
  // reads it again, with no restart; the toast says what and from where
  const [libraries, setLibraries] = useState(0); // bumped by each library loaded: the Library reads omc again
  const recheckNeeds = useRef(() => {});
  const loadLibrary = useRef(actions.loadLibrary);
  loadLibrary.current = actions.loadLibrary;
  useEffect(
    () =>
      omc.onPackages((change) => {
        const news = libraryNews(change);
        const id = show({
          ...toast(news.said.id),
          title: news.said.title,
          detail: news.said.detail,
          state: news.load.length ? "working" : "done",
        });
        void Promise.allSettled(news.load.map((lib) => loadLibrary.current(lib))).then((done) => {
          setLibraries((n) => n + 1);
          if (!news.load.length) return;
          const failed = done.flatMap((d, i) => (d.status === "rejected" ? [news.load[i]] : []));
          show({
            id,
            ...(failed.length
              ? toast("articula.msg.libraries-not-loaded", { title: news.said.title, names: failed.join(", ") })
              : { ...toast(news.said.id), title: news.said.title, detail: news.said.detail }),
          });
          recheckNeeds.current(); // a model's needs notice: a library it lacked may be here now
        });
      }),
    [omc, show],
  );
  // omc's session: a loss after it was up stays until dismissed; its return turns the same toast done.
  const session = useRef<{ up: boolean; id?: number }>({ up: false });
  useEffect(() => {
    const s = session.current;
    if (status.state === "ready" && s.id !== undefined) {
      show({ id: s.id, ...toast("articula.msg.omc-back") });
      s.id = undefined;
    } else if (status.state === "failed" && s.up && s.id === undefined) {
      s.id = show(toast("articula.msg.omc-stopped"));
    }
    if (status.state === "ready") s.up = true;
  }, [status.state, show]);
  // The hubs (paperboat#16), read on start and whenever they are offered; null without Malachite (no
  // Malachite, no hub words).
  const [hubs, setHubs] = useState<AppHub[] | null>(null);
  const opener = useOpening(); // a folder or hub on its way: Start, the well and Connect to a hub say so
  // a file on its way (openDocument, #97): the well says what omc is doing (the kit's Opening), an empty stage
  // says so too, and past a moment (the kit's 300 ms) its Files row spins (an open tab shows from memory, at once)
  const [fileOpen, setFileOpen] = useState<{ file: string; step?: OpenStep } | null>(null);
  const [spun, setSpun] = useState(false);
  useEffect(() => {
    setSpun(false);
    if (!fileOpen) return;
    const t = setTimeout(() => setSpun(true), 300);
    return () => clearTimeout(t);
  }, [fileOpen?.file]); // eslint-disable-line react-hooks/exhaustive-deps
  const spinning = spun ? fileOpen?.file : undefined;
  const fileWords = fileOpen ? openingWords(status, fileOpen.step ?? { step: "file" }, "") : null;
  const fileOpening: OpeningState | null = fileOpen &&
    fileWords && {
      name: baseName(fileOpen.file),
      path: fileOpen.file,
      detail: `${fileWords.say} · ${fileWords.detail}`,
    };
  const malachite = hubs !== null;
  const readHubs = useCallback(
    () =>
      omc.op<AppHub[] | null>("hubs").then(
        (h) => setHubs(Array.isArray(h) ? h : null),
        () => setHubs(null),
      ),
    [omc],
  );
  useEffect(() => void readHubs(), [readHubs]);
  // Ctrl K's Open example: <name> (paperboat#72): paperboat-examples' Modelica ones, read once; [] without Paperboat
  const [examples, setExamples] = useState<Example[]>([]);
  const readExamples = useCallback(
    () =>
      omc.op<Example[]>("examples").then(
        (l) => setExamples(Array.isArray(l) ? l : []),
        () => {},
      ),
    [omc],
  );
  useEffect(() => void readExamples(), [readExamples]);
  // the offer to install the package of an example you don't have (paperboat#296): which, and what the package adds
  const [offer, setOffer] = useState<{
    id: string;
    name: string;
    pkg: string;
    version?: string;
    index?: string;
    adds?: OfferedAddon[];
  } | null>(null);
  const classes = useClassIndex(omc);

  const model = api?.model;
  const modelFile = model?.file ?? "";

  // What the model shown needs (paperboat#259, articula#204): its uses() checked with `paperboat package check` as its
  // file opens, what isn't met in the kit's NeedsNotice at the top of the bay; an install loads the library at once
  const needsIO = useMemo(
    () => omcNeeds(omc, (lib) => loadLibrary.current(lib).then(() => setLibraries((n) => n + 1))),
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
      onError: (e) => fail(e, "articula.msg.launcher-not-opened"),
    },
  );
  recheckNeeds.current = needs.recheck;
  // Make a package from these… (paperboat#259, articula#204): the models chosen in Files (Shift or Ctrl click), in the kit's flow
  const [chosenFiles, setChosenFiles] = useState<string[]>([]);
  const [making, setMaking] = useState<string[] | null>(null);
  const [askMakeFolder, setAskMakeFolder] = useState<{ title: string; done: (p: string | null) => void } | null>(null);
  const pickMakeFolder = (title: string): Promise<string | null> => {
    const sh = shell();
    return sh ? sh.pickFolder(title) : new Promise((done) => setAskMakeFolder({ title, done }));
  };

  // ── The strip (shell/strip.ts): the models and the lock tabs in their order, the one shown, the preview ──
  const strip = orderTabs(reconcile(order, [...docs.map((d) => d.file), ...libs.map((l) => libId(l.cls))]), pinned);
  const current = shownLib ? libId(shownLib) : (model?.file ?? null);
  /** Puts `id` in the strip by the kit's openTab: a look (`look`) in the preview tab, else kept (Settings › Editor ›
   *  Preview tabs off: always kept). The preview it replaces closes; it is never unsaved (the first edit keeps it). */
  const placeTab = (id: string, look: boolean) => {
    // the model loaded under a lock tab keeps its tab: a library class looked at never takes the loaded model's place
    // (that preview is kept instead)
    const replaces = preview && strip.includes(preview) && !(isLib(id) && preview === model?.file) ? preview : null;
    const next = openTab({ tabs: strip, current, preview: replaces }, id, {
      keep: !look || !editor.previewTabs,
      pinned,
      dirty: (f) => f === model?.file && (actions.dirty || textDirty),
    }); // an edited preview the effect hasn't kept yet stays
    setOrder(next.tabs);
    setPreview(next.preview);
    if (!next.closed.length) return;
    setDocs((list) => list.filter((d) => !next.closed.includes(d.file)));
    setLibs((list) => list.filter((l) => !next.closed.includes(libId(l.cls))));
  };
  /** The preview becomes a normal tab, where it is: an edit, a run, a double click, Pin, Keep open. */
  const keep = useCallback((id: string | null) => setPreview((p) => (id !== null && p === id ? null : p)), []);
  /** A library class read-only, in a lock tab (the Library's Open (read-only), a stop in a library's file): a look. */
  const openLib = (lib: { cls: string; file?: string; line?: number }) => {
    const id = libId(lib.cls),
      open = libs.some((l) => l.cls === lib.cls);
    setLibs((list) => (open ? list.map((l) => (l.cls === lib.cls ? { ...l, ...lib } : l)) : [...list, lib]));
    placeTab(id, true);
    setShownLib(lib.cls);
  };
  // editing the model (its diagram or its text) or running it keeps it
  useEffect(() => {
    if (model?.file && (actions.dirty || textDirty || running)) keep(model.file);
  }, [model?.file, actions.dirty, textDirty, running, keep]);

  // ── The workspace (the one file workflow): a folder, a hub, or none (the Start page); the server
  // switches it, and keeps the recent list every app shares. undefined: not read yet.
  const [place, setPlace] = useState<Place | null | undefined>(undefined);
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
  // the dialogs of the workflow: Open asks, Connect, our picker over the hub, a typed path in a browser
  const [ask, setAsk] = useState<"open" | "connect" | "pickOpen" | "pickSave" | "folder" | "file" | "copyTo" | null>(
    null,
  );
  const [unsaved, setUnsaved] = useState<{
    closing?: string;
    then: (autosave: boolean) => Promise<void> | void;
  } | null>(null);
  const currentEntry = workspace?.entries.find((entry) => entry.path === model?.file);
  // the open class's own kind, from omc: a model the Files tree doesn't list (a hub's pedal/ToneFilter.mo) exports too
  const [ownKind, setOwnKind] = useState("");
  useEffect(() => {
    let live = true;
    setOwnKind("");
    if (model?.name)
      void omc.call(`getClassRestriction(${model.name})`).then(
        (a) => live && setOwnKind(atom(parseValue(a))),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [omc, model?.name]);
  const classKind = openClassKind(ownKind, currentEntry);
  const canExport = classKind === "model" || classKind === "block";
  // A station needs an interface: an input/output pin or a public parameter becomes the block's
  // port / Station property. Without one the export makes nothing Paperboat can connect.
  const publicParams = model?.params.filter((p) => !p.private).length ?? 0;
  const hasInterface = (model?.entries.length ?? 0) > 0 || publicParams > 0;
  const exportReady = canExport && hasInterface;
  const exportWhy = !canExport
    ? "only a model or a block can be exported to Paperboat"
    : !hasInterface
      ? "add a public parameter or an input/output first"
      : "";
  // A class only offers the views it can use: no diagram for a connector/record/function, no icon for a
  // record/function, no 3D unless the model has MultiBody parts or a run.
  const hasMultiBody =
    Boolean(shapeRun?.shapes?.length) || Boolean(model?.components.some((c) => /MultiBody/i.test(c.class)));
  const stageOptions = useMemo(() => {
    const kind = classKind ?? "model";
    const out: { value: Stage; label: string; hint: string }[] = [];
    if (kind === "model" || kind === "block")
      out.push({ value: "diagram", label: "Diagram", hint: "The model's parts and wires" });
    if (kind === "model" || kind === "block" || kind === "connector")
      out.push({ value: "icon", label: "Icon", hint: "Draw the icon and place connectors" });
    if ((kind === "model" || kind === "block") && hasMultiBody)
      out.push({ value: "3d", label: "3D", hint: "The last MultiBody run in 3D" });
    out.push({ value: "text", label: "Text", hint: "The model's .mo" });
    return out;
  }, [classKind, hasMultiBody]);

  useEffect(() => {
    if (!stageOptions.some((o) => o.value === stageView)) setStageView(stageOptions[0]?.value ?? "text");
  }, [stageOptions, stageView]);
  useEffect(() => {
    if (popover && model && !model.components.some((c) => c.name === popover)) setPopover(null);
    if (editing && model && !model.components.some((c) => c.name === editing)) setEditing(null);
  }, [popover, editing, model]);

  // the "added" toast goes with its model
  useEffect(() => {
    const t = added.current;
    if (t && (model?.name !== t.model || model?.file !== t.file)) notes.dismiss(t.id), (added.current = null);
  }, [model?.name, model?.file, notes.dismiss]);

  // A new document starts with no messages and no highlighted line, unless a stopped run's line opened it (pendingLine).
  const pendingLine = useRef(0);
  useEffect(() => {
    setMessages([]);
    setParsed([]);
    setStopped(null);
    setRanSaid([]);
    setLastCheck(null);
    setSelectedMessage(null);
    setSourceLine(pendingLine.current);
    pendingLine.current = 0;
  }, [model?.name]);

  // Every open model joins the tab strip; the model the server opened first is the first tab.
  useEffect(() => {
    const file = model?.file;
    if (!file) return;
    setDocs((list) => openDoc(list, { file, name: model.name }));
    modelCache.current.set(file, model);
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

  // Git, for the Text view's gutter and the rail's M/U: read again when the folder or what is saved
  // changes, and when the window regains focus (a commit in a terminal, say).
  const [git, setGit] = useState<GitState | null>(null);
  const [gitTick, setGitTick] = useState(0);
  useEffect(() => {
    const bump = () => setGitTick((n) => n + 1);
    window.addEventListener("focus", bump);
    return () => window.removeEventListener("focus", bump);
  }, []);
  const gitRoot = place?.kind === "folder" ? place.root : undefined; // inside a hub no app shows Git
  const savedState = `${actions.dirty}|${textDirty}`;
  const workingFile = model?.file ? model.file.slice(model.file.lastIndexOf("/") + 1) : model?.name;
  const fileDirty = actions.dirty || textDirty;
  // leaving the page (a reload, a morph, the window closing) asks while something typed isn't saved
  useEffect(() => {
    if (!fileDirty) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (!leaving.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [fileDirty]);
  useEffect(() => {
    document.title = workingFile ? `${fileDirty ? "● " : ""}${workingFile} · Articula` : "Articula";
  }, [workingFile, fileDirty]);
  useEffect(() => {
    if (!gitRoot) {
      setGit(null);
      return;
    }
    let live = true;
    omc.op<GitState | null>("git", { root: gitRoot }).then(
      (next) => live && setGit(next || null),
      () => live && setGit(null),
    );
    return () => {
      live = false;
    };
  }, [omc, gitRoot, workspaceTick, gitTick, savedState]);

  /** A create/delete/duplicate changed the folder: read its tree again. */
  const refreshWorkspace = () => setWorkspaceTick((t) => t + 1);

  useEffect(() => {
    if (actions.notice.text) say(actions.notice.text, actions.notice.failed ? "error" : "info");
  }, [actions.notice]);

  const saveCurrent = async () => {
    const editor = editorHandle.current;
    if (editor?.dirty) return editor.save();
    return actions.save();
  };

  /** What the workspace is now (the server's word): the tabs and models outside it go. */
  const applyPlace = (next: Place | null) => {
    const root = next?.root ?? null;
    setPlace(next);
    setExample((next as (Place & { example?: PlaceExample }) | null)?.example ?? null);
    void readRecent();
    if (root === placeRoot.current) return;
    placeRoot.current = root;
    const keep = (f: string) => root !== null && inside(f, root);
    setDocs((list) => list.filter((d) => keep(d.file)));
    setPinned((now) => new Set([...now].filter(keep)));
    for (const f of [...modelCache.current.keys()]) if (!keep(f)) modelCache.current.delete(f);
    if (next?.kind === "hub") void readHubs();
  };
  const readPlace = () =>
    omc.op<Place | { kind: null }>("workspace").then((w) => applyPlace(w.kind ? (w as Place) : null));
  useEffect(() => void readPlace().catch((e: Error) => fail(e, "articula.msg.workspace-unreadable")), [omc]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Switch documents: save the current one first (unless it is being let go), so a tab is never a stale
   *  buffer. A file from outside the workspace switches it: the server says where to. */
  const openDocument = async (file: string, content?: string, autosave = true, look = false) => {
    setShownLib(null); // a model picked comes in front of a lock tab (articula#154)
    if (docs.some((d) => d.file === file)) placeTab(file, look);
    if (file === model?.file) return;
    const cached = content === undefined ? modelCache.current.get(file) : undefined;
    if (!cached) setFileOpen({ file }); // before the autosave: it waits on omc too
    try {
      const editor = editorHandle.current;
      if (autosave && editor?.dirty) await editor.save();
      else if (autosave && actions.dirty) await actions.save();
      if (cached) actions.restore(cached);
      else {
        await actions.openFile(file, content, (step) => setFileOpen((o) => (o?.file === file ? { file, step } : o)));
        await readPlace();
      }
      if (!docs.some((d) => d.file === file)) placeTab(file, look);
    } catch (err) {
      fail(err as Error, "articula.msg.model-not-opened");
    } finally {
      setFileOpen((o) => (o?.file === file ? null : o));
    }
  };

  /** Close tabs (the kit's rules: the right neighbour shows, else the left; none left: no model). The
   *  shown one is saved by openDocument before it goes, unless `autosave` is off (Don't save). */
  const closeDocuments = async (asked: string[], autosave = true) => {
    const loaded = model?.file ?? null;
    // the last model stays open (one model at a time in OMC): with one model open, a close that would take it leaves it
    const paths = docs.length < 2 && lastModel(strip, asked) && loaded ? asked.filter((p) => p !== loaded) : asked;
    const after = afterTabsClose(strip, current, loaded, paths);
    setDocs((list) => list.filter((d) => !paths.includes(d.file)));
    setLibs((list) => list.filter((l) => !paths.includes(libId(l.cls))));
    setPinned((now) => new Set([...now].filter((f) => !paths.includes(f))));
    for (const f of paths) if (!autosave) modelCache.current.delete(f);
    if (after.load && after.load !== loaded) await openDocument(after.load, undefined, autosave, true);
    else if (!after.load) actions.close();
    setShownLib(after.current && isLib(after.current) ? classOf(after.current) : null);
  };

  /** Before the window goes to another app (Switch app…, another app's file, Back through a morph): Unsaved asks
   *  first; Save saves (a save that fails stays here, its toast says why), Don't save leaves without the page asking
   *  again (paperboat-ui#129). Cancel stays. */
  const settle = () =>
    new Promise<boolean>((ok) =>
      guard(undefined, async (autosave) => {
        try {
          const editor = editorHandle.current;
          if (autosave && editor?.dirty) await editor.save();
          else if (autosave && actions.dirty) await actions.save();
          // until the page goes; a morph that doesn't (its page down, Back's too, or a New window) gives the warning back
          leaving.current = true;
          clearTimeout(leftAt.current);
          leftAt.current = window.setTimeout(() => {
            leaving.current = false;
          }, LEAVE_MS);
          ok(true);
        } catch (err) {
          fail(err as Error, "articula.msg.not-saved");
          ok(false);
        }
      }),
    );
  /** The window stays here (a New window opened, or the other app's page didn't answer): the page asks again on leaving. */
  const stayed = () => {
    clearTimeout(leftAt.current);
    leaving.current = false;
  };
  const stay = (err: unknown, id: MessageId, params?: Values) => {
    stayed();
    fail(err as Error, id, params);
  };
  /** After a morph that goes: here only when it went elsewhere (New window) or not at all. */
  const went = () => {
    if (shared.open === "window") stayed();
  };
  /** Unsaved changes ask first (Save, Don't save, Cancel) before `then` lets the shown model go. */
  const guard = (closing: string | undefined, then: (autosave: boolean) => Promise<void> | void) =>
    model && fileDirty ? setUnsaved({ closing, then }) : void then(true);
  const closing = place?.kind === "hub" ? "the hub" : "the folder";
  /** Open folder, Connect, Close: the server switches; the model in the old workspace goes (asked first). */
  // `what`: the folder or hub on its way: Start, the well and Connect to a hub say so until it is open
  const switchPlace = (
    what: Omit<OpeningState, "error" | "detail"> | null,
    go: () => Promise<Place | { kind: null }>,
  ) =>
    guard(closing, async () => {
      const work = async () => {
        const w = await go();
        const next = w.kind ? (w as Place) : null;
        applyPlace(next);
        if (model?.file && !(next && inside(model.file, next.root))) actions.close();
      };
      try {
        await (what ? opener.open(what, work) : work());
      } catch (e) {
        fail(e as Error, "articula.msg.open-failed");
        void readRecent();
      }
    });
  const openFolder = (path: string) =>
    switchPlace({ name: baseName(path), path }, () => omc.op("open_folder", { path }));
  const connect = (id: string) =>
    switchPlace({ name: hubs?.find((h) => h.id === id)?.name ?? "the hub", hub: id }, () =>
      omc.op("connect", { hub: id }),
    );
  const closePlace = () => switchPlace(null, () => omc.op("close_workspace"));
  const pickFolder = () => {
    const sh = shell();
    if (!sh) return setAsk("folder");
    void sh.pickFolder("Open folder").then((p) => p && openFolder(p));
  };
  /** The banner's Copy: into the folder the example was opened from, else one picked like Open folder's;
   *  the CLI opens the copy in a new window. */
  const copyExample = (to?: string) => {
    if (!example) return;
    if (!to) {
      const sh = shell();
      if (!sh) return setAsk("copyTo");
      return void sh.pickFolder("Copy the example to").then((p) => p && copyExample(p));
    }
    void omc.op<{ path: string }>("example_copy", { example: example.id, to }).then(
      (r) => show(toast("articula.msg.example-copied", { name: example.name, path: tilde(r.path, home) })),
      (e) => fail(e, "articula.msg.example-not-copied"),
    );
  };
  // its Copy goes to the folder it was opened from (the URL's `to`), else one the user picks
  const exampleTo = opened?.id === example?.id ? opened?.to : undefined;
  const banner = example && (
    <div data-help={HELP["example-banner"]} style={{ display: "contents" }}>
      <ExampleBanner
        name={example.name}
        pkg={examplePackage(
          examples.find((x) => x.id === example.id && x.source !== "index") ?? { package: null, version: null },
        )}
        folder={exampleTo && tilde(exampleTo, home)}
        cache={example.cache}
        onCopy={() => copyExample(exampleTo)}
      />
    </div>
  );
  /** A local .mo: the system's dialog in a Paperboat window, a typed path in a browser. */
  const pickLocal = () => {
    const sh = shell();
    if (!sh) return setAsk("file");
    void sh.pickFile(["mo"], "Open a model").then((p) => p && void openDocument(p));
  };
  /** File › Open file…: our picker in a hub; outside one, ask (a local file or a hub) when Malachite is here. */
  const openFile = () =>
    place?.kind === "hub" ? setAsk("pickOpen") : malachite ? (setAsk("open"), void readHubs()) : pickLocal();
  const openConnect = () => (setAsk("connect"), void readHubs());
  /** Save as: our picker in a hub; the system's dialog in a Paperboat window; a download in a browser. Then
   *  the new file is the one open (its workspace, when it lies outside). */
  const saveAsTo = async (path: string) => {
    const old = model?.file;
    try {
      await actions.saveAs(path);
      if (old && old !== path) {
        modelCache.current.delete(old);
        setDocs((list) => list.filter((d) => d.file !== old));
      }
      await actions.openFile(path);
      await readPlace();
    } catch (e) {
      fail(e as Error, "articula.msg.not-saved");
    }
  };
  const saveAs = () => {
    if (!model) return;
    const name = model.file ? baseName(model.file) : `${model.name}.mo`;
    if (place?.kind === "hub") return setAsk("pickSave");
    const sh = shell();
    if (sh)
      return void sh.pickSave(name, ["mo"], "Save the model as").then((p) => {
        if (p) void saveAsTo(p);
      });
    void actions.source().then(
      (text) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
        a.download = name;
        a.click();
        URL.revokeObjectURL(a.href);
      },
      (e: Error) => fail(e, "articula.msg.not-saved"),
    );
  };
  const newHub = () =>
    setQuestion({
      help: HELP["new-hub"],
      title: "New hub",
      label: "Name",
      placeholder: "e.g. tank-lab",
      ok: "Make",
      run: (name) =>
        omc.op<AppHub[] | null>("hub_new", { name }).then(
          (list) => {
            setHubs(Array.isArray(list) ? list : null);
            const made = Array.isArray(list) ? list.find((h) => h.name === name) : undefined;
            if (made) connect(made.id);
          },
          (e) => fail(e, "articula.msg.hub-not-made"),
        ),
    });
  // a deep link opens a file (another app's Open in Articula, a morph): ?open=<path in the workspace>, or a whole path
  const deepOpen = useRef(new URLSearchParams(location.search).get("open"));
  useEffect(() => {
    const p = deepOpen.current;
    if (!p || place === undefined) return;
    deepOpen.current = null;
    void openDocument(/^(\/|~|[A-Za-z]:[\\/])/.test(p) || !place ? p : `${place.root}/${p}`);
  }, [place]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the workspace is known
  // Open in Malachite (the well, Settings › Hub): this window morphs into Malachite on the workspace, or a new one opens,
  // as the setting says; never a second window of the CLI's (articula#175)
  const openInMalachite = () =>
    place &&
    void openInApp(
      { app: "malachite", label: "Malachite" },
      () => omc.op<{ url: string }>("hub_open_malachite", { root: place.root }),
      { mode: shared.open, before: settle, path: "" },
    ).then(went, (e) => stay(e, "articula.msg.malachite-not-opened"));
  // the well's Files key (Show files): the rail on Files, shown, its tree focused; Switch app… (Alt A): this
  // workspace's running apps and recent files, a file opening here or in its app (paperboat-ui#129)
  const showFiles = () => {
    setRail("files");
    toggle("l", false);
    focusFiles();
  };
  const [switcher, setSwitcher] = useState<SwitchItem[] | null>(null);
  const [apps, setApps] = useState<AppEntry[]>([]);
  const openSwitcher = () => {
    if (!place) return;
    void Promise.all([
      omc.op<AppSession[]>("sessions").catch(() => []),
      omc.op<(AppEntry & { installed?: unknown })[]>("apps").catch(() => []),
    ]).then(([s, a]) => {
      setApps(a.filter((x) => x.installed));
      setSwitcher(switchItems(s, recent, place.root, "articula"));
    });
  };
  const switchFile = (p: string) =>
    place &&
    void openAnywhere(p, {
      apps,
      self: "articula",
      mode: shared.open,
      here: (x) => void openDocument(`${place.root}/${x}`),
      before: settle,
      openIn: (app, path) => omc.op<{ url: string }>("app_open", { app, root: place.root, path }),
    }).then(went, (e) => stay(e, "articula.msg.open-elsewhere-failed", { name: baseName(p) }));
  /** A recent entry: a folder opens, a hub connects, a file opens (in its folder or hub). A folder that is
   *  gone leaves the list. */
  const openRecent = (e: RecentEntry) => {
    if (e.kind === "file") return void openDocument(e.path);
    const go =
      e.kind === "hub" && e.hub
        ? () => omc.op<Place>("connect", { hub: e.hub })
        : () => omc.op<Place>("open_folder", { path: e.path });
    switchPlace(
      e.kind === "hub" && e.hub ? { name: baseName(e.path), hub: e.hub } : { name: baseName(e.path), path: e.path },
      () =>
        go().catch(async (err: Error) => {
          if (!/^no hub/.test(err.message))
            await omc.op("recent_forget", { kind: e.kind, path: e.path }).catch(() => undefined);
          throw err;
        }),
    );
  };
  const clearRecent = () =>
    void omc.op("recent_forget").then(
      () => setRecent([]),
      (e: Error) => fail(e),
    );
  const recentItems = recentMenu(
    recentFor({ version: 1, recent }, "articula", { hubs: malachite }),
    openRecent,
    clearRecent,
  );
  /** Our picker's preview of a hub file: when it changed, its size (the server's `at`, `size`). */
  const describeFile = (e: FileEntry) => {
    const { at, size } = e as FileEntry & { at?: number; size?: number };
    return (
      <dl className="facts">
        {at !== undefined && (
          <>
            <dt>changed</dt>
            <dd>{when(at, Date.now() / 1000)}</dd>
          </>
        )}
        {size !== undefined && (
          <>
            <dt>size</dt>
            <dd>{size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`}</dd>
          </>
        )}
      </dl>
    );
  };
  /** A .mo dropped on the Start page: its text lands in Articula's own folder (a page gets no real path). */
  const onDrop = (e: DragEvent) => {
    const f = [...e.dataTransfer.files].find((one) => one.name.endsWith(".mo"));
    if (!f) return void show(toast("articula.msg.drop-mo"));
    void f.text().then((text) => openDocument(f.name, text));
  };
  const shownDocs = orderTabs(
    docs.map((d) => d.file),
    pinned,
  ).map((f) => docs.find((d) => d.file === f)!);
  const tabSet = {
    tabs: strip,
    pinned,
    preview,
    dirty: (f: string) => f === model?.file && (actions.dirty || textDirty),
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
      reveal: isLib(file) ? undefined : () => (setRail("files"), toggle("l", false)),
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
    else if (actions.dirty) await actions.save();
    const made = await actions.createClass(spec);
    await actions.openFile(made.file);
    closeDialog("newClass");
    refreshWorkspace();
    say(`Created ${made.model}`);
  };

  /** The qualified package of an entry (a package itself, or a class's parent), or "". */
  const withinOf = (entry?: WorkspaceEntry): string => {
    if (!workspace || !entry) return "";
    const dir = entry.kind === "package" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"));
    return packageName(workspace.root, dir);
  };
  const parentOf = (entry?: WorkspaceEntry): string | undefined => {
    if (!workspace) return undefined;
    if (!entry) return workspace.root;
    return entry.kind === "package" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"));
  };

  const openNewClass = (entry?: WorkspaceEntry) => {
    dispatch({ type: "dialogs/newClass", within: entry ? withinOf(entry) : undefined });
  };

  const newPackage = (entry?: WorkspaceEntry) => {
    const parent = parentOf(entry);
    if (!parent) return;
    setQuestion({
      help: HELP["new-package"],
      title: "New Package",
      label: "Package name",
      value: "NewPackage",
      ok: "Create",
      run: async (name) => {
        try {
          await actions.newPackage(parent, name, withinOf(entry));
          refreshWorkspace();
          say(`Created package ${name}`);
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  const moveEntry = async (source: WorkspaceEntry, target?: WorkspaceEntry) => {
    if (source.kind !== "class") return;
    const targetDir = parentOf(target);
    if (!targetDir) return;
    const within = target ? withinOf(target) : "";
    const fromDir = source.path.slice(0, source.path.lastIndexOf("/")),
      fromWithin = withinOf(source);
    try {
      const made = await moveTo(source.path, targetDir, within);
      say(`Moved ${source.name} to ${within || "the workspace root"}`);
      let at = made.file;
      step({
        kind: "custom",
        label: `move of ${source.name}`,
        undo: async () => {
          at = (await moveTo(at, fromDir, fromWithin)).file;
        },
        redo: async () => {
          at = (await moveTo(at, targetDir, within)).file;
        },
      });
    } catch (err) {
      fail(err as Error);
    }
  };

  const duplicate = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") return;
    setQuestion({
      help: HELP.duplicate,
      title: `Duplicate ${entry.name}`,
      label: "New class name",
      value: `${entry.name}Copy`,
      ok: "Duplicate",
      run: async (name) => {
        try {
          const made = await actions.duplicateClass({
            file: entry.path,
            name: entry.name,
            newName: name,
            within: withinOf(entry),
          });
          modelCache.current.delete(made.file);
          await openDocument(made.file);
          refreshWorkspace();
          say(`Duplicated ${entry.name} as ${made.model}`);
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  // undo in Files (articula#213, paperboat-ui#205): Move to trash, a class rename and a move are the window's steps;
  // Ctrl Z in the tree, the toast's Undo and Edit › Undo (while Files has the focus) take them back. The trash is the
  // server's (the format every app writes), so a step names its path in the folder or hub.
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const shownFile = useRef(model?.file);
  shownFile.current = model?.file;
  const abs = (p: string) => `${workspace?.root ?? ""}/${p}`;
  const within_ = (f: string, p: string) => f === p || f.startsWith(`${p}/`);
  const wasOpen = useRef(new Set<string>());
  const [trashVersion, setTrashVersion] = useState(0);
  /** Before a step: the shown model's unsaved text or edits are saved, so a trash, rename or move never leaves them
   *  behind for a later save to write back at the old path. A save that fails stops the step: nothing changes. */
  const saveFirst = async () => {
    if (editorHandle.current?.dirty) await editorHandle.current.save();
    else if (actions.dirty) await actions.save();
  };
  /** What follows the trash: its documents close (remembered, to open again if it comes back), their kept states go. */
  const trashedHere = async (rel: string) => {
    const p = abs(rel);
    const gone = docsRef.current.filter((d) => within_(d.file, p));
    for (const d of gone) {
      wasOpen.current.add(d.file);
      modelCache.current.delete(d.file);
    }
    docStates.drop(p);
    const survivors = docsRef.current.filter((d) => !within_(d.file, p));
    setDocs(survivors);
    // the shown model went: the next open one shows, else another class of the folder
    const next =
      survivors[0]?.file ?? workspace?.entries.find((one) => one.kind === "class" && !within_(one.path, p))?.path;
    if (shownFile.current && within_(shownFile.current, p) && next) await openDocument(next);
    setTrashVersion((n) => n + 1);
    refreshWorkspace();
  };
  const restoredHere = (rel: string) => {
    setTrashVersion((n) => n + 1);
    refreshWorkspace();
    const p = abs(rel);
    for (const f of [...wasOpen.current])
      if (within_(f, p)) {
        wasOpen.current.delete(f);
        void openDocument(f);
      }
  };
  /** A class renamed: its documents, cache and kept text states follow. */
  const renameTo = async (file: string, name: string, newName: string, within: string) => {
    await saveFirst();
    const made = await actions.renameClass({ file, name, newName, within });
    modelCache.current.delete(file);
    modelCache.current.delete(made.file);
    docStates.rename(file, made.file); // its text keeps its undo under the new name
    setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
    if (file === shownFile.current) await openDocument(made.file);
    refreshWorkspace();
    return made;
  };
  /** A class moved into another package: the same. */
  const moveTo = async (file: string, targetDir: string, within: string) => {
    await saveFirst();
    const made = await actions.moveClass({ file, targetDir, within });
    modelCache.current.delete(file);
    modelCache.current.delete(made.file);
    docStates.rename(file, made.file);
    setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
    await openDocument(made.file);
    refreshWorkspace();
    return made;
  };
  const fileOps: FileOps = {
    move: () => Promise.reject(new Error("Articula moves a class as a step of its own")),
    // a redo of Move to trash: a class file or a package folder, by its path in the folder or hub
    trash: async (rel) => {
      const p = abs(rel);
      const r = p.endsWith(".mo")
        ? await actions.deleteClass({ file: p, name: baseName(p).replace(/\.mo$/, "") })
        : await actions.deletePackage({ dir: p, root: workspace?.root ?? "" });
      return { id: r.id, path: r.path };
    },
    restore: async (id) => {
      const r = await actions.trashRestore(id);
      return { path: r.path };
    },
  };
  const fileSteps = useFileHistory(fileOps, {
    show,
    before: saveFirst,
    follow: { trashed: (rel) => void trashedHere(rel), restored: restoredHere, done: refreshWorkspace },
  });
  const step = (st: FileStep) => {
    fileSteps.record(st);
    show(fileSteps.toast(st));
  };
  useEffect(() => {
    fileSteps.clear();
    wasOpen.current.clear();
  }, [workspace?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  // Edit › Undo follows the focus: Files' step while the tree had it last, else the model's
  const [, setFocusIn] = useState(undoFocus());
  useEffect(() => {
    const f = () => queueMicrotask(() => setFocusIn(undoFocus()));
    addEventListener("focusin", f);
    return () => removeEventListener("focusin", f);
  }, []);
  const undoWords = editUndoLabels(fileSteps);
  // the trash, for Files › ⋯ › Trash (n)…: read as the folder opens and after every step
  const [trashList, setTrashList] = useState<{ list: TrashItem[]; keep: number | null } | null>(null);
  useEffect(() => {
    if (workspace && !readOnly) actions.trashList().then(setTrashList, () => setTrashList(null));
  }, [workspace, readOnly, trashVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const rename = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") {
      say("Studio renames classes; rename a package folder outside it for now", "error");
      return;
    }
    setQuestion({
      help: HELP.rename,
      title: `Rename ${entry.name}`,
      label: "New class name",
      value: entry.name,
      ok: "Rename",
      run: async (name) => {
        if (name === entry.name) return;
        const within = withinOf(entry);
        try {
          const made = await renameTo(entry.path, entry.name, name, within);
          say(`Renamed ${entry.name} to ${made.model}; classes that use it are not changed`);
          // a step of Files': undone by renaming it back (a class rename, not a file move)
          let at = made.file;
          step({
            kind: "custom",
            label: `rename of ${entry.name}`,
            undo: async () => {
              at = (await renameTo(at, name, entry.name, within)).file;
            },
            redo: async () => {
              at = (await renameTo(at, entry.name, name, within)).file;
            },
          });
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  const removeClass = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") return;
    const next =
      neighbour(docs, entry.path)?.file ??
      workspace?.entries.find((one) => one.kind === "class" && one.path !== entry.path)?.path;
    if (entry.path === model?.file && !next) {
      say("create another class first; the last document stays open", "error");
      return;
    }
    // Move to trash: no question, it comes back (Ctrl Z in Files, the toast's Undo, Files › ⋯ › Trash)
    void (async () => {
      try {
        await saveFirst();
        const r = await actions.deleteClass({ file: entry.path, name: entry.name });
        await trashedHere(r.path);
        step({ kind: "trash", items: [{ path: r.path, id: r.id }] });
      } catch (err) {
        fail(err as Error);
      }
    })();
  };

  const removePackage = (entry: WorkspaceEntry) => {
    if (entry.kind !== "package" || !workspace) return;
    const inside = (file: string) => file === entry.path || file.startsWith(`${entry.path}/`);
    const survivors = docs.filter((doc) => !inside(doc.file));
    const outside =
      survivors[0]?.file ?? workspace.entries.find((one) => one.kind === "class" && !inside(one.path))?.path;
    if (docs.length > 0 && !outside) {
      say("create a class outside this package first; the last document stays open", "error");
      return;
    }
    void (async () => {
      try {
        await saveFirst();
        const r = await actions.deletePackage({ dir: entry.path, root: workspace.root });
        await trashedHere(r.path);
        step({ kind: "trash", items: [{ path: r.path, id: r.id }] });
      } catch (err) {
        fail(err as Error);
      }
    })();
  };

  const logErrors = logs.filter((l) => l.level === "error").length;
  const msgCounts = messageCounts(messages);
  const openConsole = (tab: ConsoleTab) => {
    setConsoleTab(tab);
    setConsoleShown(true);
  };

  const toggleConsole = () => setConsoleShown((o) => !o);

  // a one-file package's classes (gap 10), by its file, once omc has it loaded; Check all's marks, by class
  const [nested, setNested] = useState<Record<string, Nested>>({});
  const [checkMarks, setCheckMarks] = useState<Record<string, boolean>>({});
  // a package folder's within is its own name; a class file's is its package's
  const qualified = (entry: WorkspaceEntry) =>
    entry.kind === "package" ? withinOf(entry) : [withinOf(entry), entry.name].filter(Boolean).join(".");
  // how many classes Check all would check in each package omc has loaded, by its path
  const [checkable, setCheckable] = useState<Record<string, number>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: Record<string, Nested> = {},
        counts: Record<string, number> = {};
      for (const e of workspace?.entries ?? []) {
        // a package omc hasn't loaded has no count: Check all loads it (getClassNames would say 0)
        const loaded = async () =>
          !!atom(parseValue(await omc.call(`getClassRestriction(${qualified(e)})`).catch(() => '""')));
        if (e.kind === "package" && (await loaded())) {
          const t = await checkTargets(omc, qualified(e)).catch(() => null);
          if (t) counts[e.path] = t.check.length;
        }
        if (e.kind !== "class" || e.classKind !== "package") continue;
        const names = await classesIn(omc, qualified(e)).catch(() => [] as string[]);
        const word = (expr: string) =>
          omc.call(expr).then(
            (a) => atom(parseValue(a)),
            () => "",
          );
        const kinds = await Promise.all(names.map((n) => word(`getClassRestriction(${n})`)));
        const partial = await Promise.all(names.map((n) => word(`isPartial(${n})`)));
        if (names.length)
          out[e.path] = names.map((name, i) => ({
            name,
            kind: kinds[i] || "class",
            ...(partial[i] === "true" ? { partial: true } : {}),
          }));
      }
      if (live) setNested(out), setCheckable(counts);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [omc, workspace, model?.name]);

  /** Check all in a package: each of its classes, but packages and partial ones, one after another into Messages. */
  const checkAll = async (pkg: string, load?: string) => {
    setChecking(true);
    openConsole("messages");
    const t0 = Date.now(),
      results: CheckResult[] = [];
    try {
      // a package omc hasn't loaded (none of its classes opened): its package.mo first
      if (load && !atom(parseValue(await omc.call(`getClassRestriction(${pkg})`).catch(() => '""'))))
        await omc.call(`loadFile("${load}")`);
      const { check: names, skipped } = await checkTargets(omc, pkg);
      const show = (head: string) =>
        setMessages([{ level: "info", text: `Check all in ${pkg}: ${head}` }, ...results.flatMap(resultMessages)]);
      for (const [i, name] of names.entries()) {
        show(`checking ${i + 1} of ${names.length}…`);
        const r = await actions.checkClass(name).catch((e: Error) => ({
          reply: "",
          equations: 0,
          unknowns: 0,
          messages: [{ level: "error" as const, text: e.message }],
        }));
        const ok = passes(r, r.equations < r.unknowns && (await overdetermined(omc, name)));
        results.push({ name, ok, ...r });
        setCheckMarks((m) => ({ ...m, [name]: ok }));
      }
      show(summary(results, Date.now() - t0, skipped.length));
      say(`Check all in ${pkg}: ${summary(results, Date.now() - t0, skipped.length)}`);
    } catch (err) {
      say((err as Error).message, "error");
    } finally {
      setChecking(false);
    }
  };

  /** Model › Check; `quiet` after a save of the text: the notch and the marks follow, the Console stays as it is. */
  const runCheck = async (quiet = false) => {
    if (!api) return;
    // a package is no model: Check checks its classes
    if (atom(parseValue(await omc.call(`getClassRestriction(${api.model.name})`).catch(() => '""'))) === "package")
      return quiet || checkAll(api.model.name);
    setChecking(true);
    try {
      const result = await actions.checkModel();
      setMessages(result.messages);
      setLastCheck(result);
      setSelectedMessage(null);
      if (!quiet) openConsole("messages");
      say(
        result.messages.length
          ? `check: ${result.messages.length} ${result.messages.length === 1 ? "message" : "messages"}`
          : `check: ${result.equations} / ${result.unknowns} equations / unknowns`,
      );
    } catch (err) {
      say((err as Error).message, "error");
      openConsole("log");
    } finally {
      setChecking(false);
    }
  };

  /** A stopped run's line (articula#124): in the model, or in another file of the workspace (opened first, at its line);
   *  a library's file opens read-only, in the lock tab, at its line. */
  const openStop = (f: RunFailure) => {
    if (!f.line) return;
    if (f.readonly && f.file) return openLib({ cls: classOfLibraryFile(f.file), file: f.file, line: f.line });
    if (f.file && model?.file && f.file !== model.file) {
      pendingLine.current = f.line;
      setStageView("text");
      return void openDocument(f.file, undefined, true, true);
    }
    openMessage({ level: "error", text: f.text, line: f.line, column: f.column });
  };
  const openMessage = (message: Message) => {
    setSelectedMessage(message);
    setSourceLine(message.line ?? 0);
    setStageView("text");
    const part = model?.components.find((component) => message.text.includes(component.name))?.name;
    if (part) api?.select([part]);
  };

  // F1: the selected text, else the class of the selected part, read when the key is pressed.
  const latestApi = useRef(api);
  latestApi.current = api;
  const helpContext = () => {
    const text = window.getSelection()?.toString().trim();
    if (text) return text.split("\n")[0].slice(0, 120);
    const now = latestApi.current;
    const part = now?.model?.components.find((c) => now.selection.includes(c.name));
    return part?.class ?? "";
  };
  // F1 (the window's, so Help… in a menu or Ctrl K always opens Help): the docs' page of the panel or dialog with the
  // focus (its help id, the kit's helpAtFocus); on the model itself, its diagram or text, or with nothing focused,
  // Help with the class's documentation, as before
  useEffect(() => {
    const on = f1Key(() => openHelp(helpContext()));
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // every render: the File menu's handlers close over the workspace and the open model
  // where an example's Copy goes: the open folder; in an example's own window, the folder it came from
  const copyTo = example ? exampleTo : place?.root;
  // Open example: where it is, in a new window (paperboat example open). One of a package you don't have, from the
  // indexes or a link, is offered first (paperboat#296, the kit's ExampleOffer: what the package adds, from its
  // install's dry run); Install and open installs it as every install does (package_install), then opens it.
  type Offer = NonNullable<typeof offer>;
  const offerExample = (o: Offer) => {
    setOffer(o);
    const said = (adds: OfferedAddon[]) => setOffer((x) => (x && x.id === o.id ? { ...x, adds } : x));
    omc.op("package_plan", { package: o.pkg }).then(
      (plan) => said(offeredAddons(plan)),
      () => said([]),
    );
  };
  const openExample = (id: string) =>
    omc.op("example_open", copyTo ? { example: id, to: copyTo } : { example: id }).then(
      (r) => {
        const i = installOffer(r);
        if (i)
          offerExample({
            id,
            name: examples.find((x) => x.id === id)?.name ?? id.split("/").pop()!,
            pkg: i.package,
            version: i.version || undefined,
          });
      },
      (e) => fail(e, "articula.msg.example-not-opened"),
    );
  const installAndOpen = (o: Offer) => {
    const version = o.version ?? examples.find((x) => x.id === o.id)?.version ?? "";
    const t = show({
      ...toast("articula.msg.library-installing", { package: o.pkg, line: `for the example ${o.name}` }),
      state: "working",
    });
    omc
      .op<{ job: number }>("package_install", { package: o.pkg, version })
      .then(({ job }) =>
        waitJob(
          omc,
          job,
          (line) =>
            show({ id: t, ...toast("articula.msg.library-installing", { package: o.pkg, line }), state: "working" }),
          o.pkg,
        ),
      )
      .then(
        async () => {
          await readExamples();
          show({
            id: t,
            ...toast("articula.msg.library-installed", {
              package: o.pkg,
              version: version ? ` ${version}` : "",
              example: o.name,
            }),
          });
          await openExample(o.id);
        },
        (e) => show({ id: t, ...failed("articula.msg.library-not-installed", e, { package: o.pkg }) }),
      );
  };
  // Screenshot and annotate (Alt S, the kit's): Save writes into the folder's or hub's screenshots/ (the server's
  // POST /api/screenshot); none in an example
  const shot = useScreenshot({
    app: "articula",
    folder: place?.name,
    save:
      place && !readOnly
        ? async (files) => {
            for (const f of files) {
              const r = await fetch(`/api/screenshot?name=${f.path.replace(/^screenshots\//, "")}`, {
                method: "POST",
                body: f.data,
              });
              if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? r.statusText);
            }
          }
        : null,
    notify: notes.show,
  });
  const commands: Command[] = articulaCommands({
    place: place ?? null,
    model: !!model,
    hubs: malachite,
    recent: recentItems,
    readOnly,
    chosen: chosenFiles.length,
    makeWhy: MAKE_WHY,
    stationWhy: exportWhy,
    exportKinds: exportKinds({ model, stationWhy: exportWhy || undefined, run: lastRun }),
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
    consoleShown,
    messagesShown: consoleShown && consoleTab === "messages",
    running,
    stages: stageOptions,
    stage: stageView,
    view,
    focus,
    shown: (s) => (s === "l" ? fit.shown("l") : side),
    focusMode: { on: focusMode.on, onToggle: focusMode.toggle },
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
            if (editorHandle.current?.dirty) await editorHandle.current.save();
            else if (actions.dirty) await actions.save();
            await actions
              .newModel(name.endsWith(".mo") ? name : `${name}.mo`)
              .catch((e) => fail(e, "articula.msg.model-not-made"));
            await readPlace();
            refreshWorkspace();
          },
        }),
      openFile,
      openFolder: pickFolder,
      connect: openConnect,
      save: () => void saveCurrent().catch((e) => fail(e, "articula.msg.not-saved")),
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
      check: () => void runCheck(),
      flat: () => (setView("flat"), setSide(() => true)),
      messages: () => openConsole("messages"),
      simulate: () => (
        setSide(() => true), requestAnimationFrame(() => window.dispatchEvent(new Event("articula:simulate")))
      ),
      cancel: () => window.dispatchEvent(new Event("articula:cancel")),
      solver: () => window.dispatchEvent(new Event("articula:solver")),
      libraries: () => openDialog("packages"),
      runtimes: () => void omc.op("manage_runtimes", {}).catch((e) => fail(e, "articula.msg.launcher-not-opened")),
      search: () => openDialog("search"),
      toggle: (s) => fit.toggle(s),
      console: toggleConsole,
      notch: () => notch.current?.toggle(),
      stage: setStageView,
      view: (v) => (setView(v), setSide(() => true)),
      focus: (f) => (setFocus(f), setSide(() => true)),
      setTheme,
      help: () => openHelp(helpContext()),
      shortcuts: () => openSettings("shortcuts"),
      about: () => openDialog("about"),
      keep,
      openExample: (id) => void openExample(id),
      offerExample: (e) =>
        offerExample({
          id: e.id,
          name: e.name,
          pkg: e.package!,
          version: e.version ?? undefined,
          index: e.index ?? undefined,
        }),
      files: showFiles,
      switchApp: openSwitcher,
      make: () => setMaking(chosenFiles),
    },
  });
  commands.push(...shot.commands);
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

  const searchItems = useMemo<SearchItem[]>(
    () => [
      ...commandItems(commands),
      ...(workspace?.entries ?? [])
        .filter((e) => e.kind === "class")
        .map(
          (e): SearchItem => ({
            id: `file:${e.path}`,
            label: e.name,
            group: "Files",
            detail: e.path.slice((workspace?.root.length ?? 0) + 1),
            run: () => void openDocument(e.path, undefined, true, true),
          }),
        ),
    ],
    [commands, workspace],
  );
  // Ctrl K's line over the keys for an example of a package you don't have: what Enter does
  const exampleFooter = (sel: SearchItem | undefined) => {
    const e =
      sel?.group === EXAMPLES_TO_INSTALL_LABEL
        ? examples.find((x) => `example:${x.id}` === sel.id && x.source === "index")
        : undefined;
    return e ? exampleLine(e) : undefined;
  };
  const live = running || status.state === "checking";
  const omcVersion = /\d+\.\d+\.\d+/.exec(status.version)?.[0];
  // in a window too narrow for the bar's keys: icons only (the kit's useBarFit; Check's word its .bar-label)
  const bar = useBarFit();

  return (
    <StudioContext.Provider value={api}>
      <DocsScope docs={docsAt()}>
        <div className="win studio frame">
          <Morph app="articula" label="Articula" before={settle} />
          {/* its server stopped and another took the port (another session's, another Paperboat home's): it says so */}
          <HelpScope id={HELP["server-gone"]}>
            <ServerGone app="Articula" url={PAGE_SERVER === SERVER ? SERVER : [SERVER, PAGE_SERVER]} />
          </HelpScope>
          <header ref={bar} className="bar">
            <span className="lk">
              <AppMark app="articula" size={26} idle={!live} label="Articula" />
              <span className="wm">Articula</span>
            </span>
            <MenuBar commands={commands} menus={MENUS} />
            {place && (
              <WorkspaceWell
                workspace={place}
                home={home}
                recent={recentItems}
                hubs={hubs ?? []}
                opening={opener.opening ?? fileOpening}
                onOpenFolder={pickFolder}
                onConnect={openConnect}
                onClose={closePlace}
                onSwitchHub={connect}
                onNewHub={newHub}
                onOpenInMalachite={openInMalachite}
                onUseFolder={pickFolder}
                onFiles={showFiles}
              />
            )}
            <span className="bend">
              {model && (
                <Key
                  size="sm"
                  kind="quiet"
                  icon="check"
                  disabled={checking}
                  onClick={() => void runCheck()}
                  title="Check the model (Ctrl Shift C)"
                >
                  <span className="bar-label">{checking ? "Checking…" : "Check"}</span>
                </Key>
              )}
              <button
                ref={conKey}
                type="button"
                className="key round"
                aria-label="Console (Ctrl `)"
                title="Console (Ctrl `)"
                aria-pressed={consoleShown}
                onClick={toggleConsole}
              >
                <Icon name="a-console" />
                {logErrors + msgCounts.error > 0 && <b className="badge bad">{logErrors + msgCounts.error}</b>}
              </button>
              <RuntimesKey
                scope="this workspace"
                runtimes={[
                  {
                    id: "omc",
                    name: `OpenModelica${omcVersion ? ` ${omcVersion}` : ""}`,
                    lang: "omc",
                    via: status.mode,
                    state: running
                      ? "busy"
                      : status.state === "checking"
                        ? "starting"
                        : status.state === "failed"
                          ? "failed"
                          : "idle",
                    now: running ? "simulating" : "working",
                    note: status.state === "failed" ? "the next call starts a new session" : undefined,
                  },
                ]}
                footer={(close) => (
                  <>
                    <span>Your libraries are in every workspace.</span>
                    <Key
                      size="sm"
                      kind="quiet"
                      icon="package"
                      onClick={() => {
                        close();
                        openDialog("packages");
                      }}
                    >
                      Libraries…
                    </Key>
                  </>
                )}
              />
              <Notifications {...notes} />
              <PanelsKey
                panels={PANELS.map((p) => ({ id: p.side, label: p.name, keys: p.keys, shown: fit.shown(p.side) }))}
                layout={LAYOUT}
                onToggle={toggle}
              />
              <WindowKeys />
            </span>
          </header>
          {!booted ? (
            <Opening
              status={status}
              stage={stage}
              error={error}
              ready={actions.ready && place !== undefined}
              onReady={() => setBooted(true)}
              onRetry={() => location.reload()}
              log={() => omc.history()}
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
                    onConnect={openConnect}
                    onRecent={openRecent}
                    onDrop={onDrop}
                  />
                </div>
              </div>
            </main>
          ) : (
            <main className="ws">
              <Rail
                tab={rail}
                onTab={setRail}
                collapsed={railHidden}
                overlay={fit.overlay === "l"}
                onFold={() => fit.fold("l")}
                onToggle={(h) => toggle("l", h)}
                workspace={workspace}
                readOnly={!!readOnly}
                git={git}
                active={model?.file}
                opening={spinning}
                onOpen={(file, kept) => void openDocument(file, undefined, true, !kept)}
                onNewClass={openNewClass}
                onNewPackage={newPackage}
                onDuplicate={duplicate}
                onRename={rename}
                onDelete={(entry) => (entry.kind === "package" ? removePackage(entry) : removeClass(entry))}
                onMove={(source, target) => void moveEntry(source, target)}
                onUndo={() => void fileSteps.undo()}
                onRedo={() => void fileSteps.redo()}
                onChoose={setChosenFiles}
                onMake={setMaking}
                filesMenu={
                  readOnly
                    ? undefined
                    : [
                        ...fileStepMenu(fileSteps),
                        "-",
                        trashMenuItem(trashList?.list.length ?? 0, () => openDialog("trash")),
                      ]
                }
                nested={nested}
                marks={checkMarks}
                checkCount={(entry) =>
                  entry.kind === "class"
                    ? nested[entry.path]?.filter((c) => c.kind !== "package" && !c.partial).length
                    : checkable[entry.path]
                }
                onCheckAll={(entry) =>
                  void checkAll(qualified(entry), entry.kind === "package" ? `${entry.path}/package.mo` : undefined)
                }
                onCopyPath={(entry) => {
                  void navigator.clipboard?.writeText(entry.path);
                  say(`Copied ${entry.path}`);
                }}
              >
                <Library
                  omc={omc}
                  model={model?.name ?? ""}
                  loaded={libraries}
                  onPlace={(cls) =>
                    model &&
                    api &&
                    void actions.place(cls, freeSpot(model)).then((name) => {
                      // a double-click adds: it says so, and Remove takes that part back (not whatever was done last: Undo would),
                      // in the model it was added to: the toast goes when that model does, and after a while
                      api.select([name]);
                      const where = { model: model.name, file: model.file };
                      const id = show({
                        ...toast("articula.msg.part-added", { name, model: model.name, class: cls }),
                        actions: [
                          {
                            label: "Remove",
                            run: () => {
                              notes.dismiss(id);
                              if (added.current?.id === id && api.model.name === where.model)
                                void actions.remove([name], []);
                            },
                          },
                        ],
                      });
                      added.current = { id, ...where };
                      setTimeout(() => notes.dismiss(id), 10_000);
                    })
                  }
                  onOpenClass={(cls) => openLib({ cls })}
                  onExtend={(cls, as = "extend") => setExtending({ cls, as })}
                  onHelp={(cls) => openHelp(cls)}
                />
              </Rail>
              {!api || !model ? (
                <div className="mid bay empty-bay">
                  {banner}
                  <main className="panel stage" aria-label="No model open" data-focus data-help={HELP.stage}>
                    <p className="stage-empty" role="status">
                      {fileWords ? (
                        <span className="stage-opening">
                          <Spinner size={16} />
                          {fileWords.say}
                          <span className="mono">{fileWords.detail}</span>
                        </span>
                      ) : (
                        <span>No model open: pick one in Files, or New model (Ctrl N).</span>
                      )}
                    </p>
                  </main>
                </div>
              ) : (
                <>
                  <Gutter
                    label="Simulate width"
                    size={laid.r ? 38 : simWidth}
                    defaultSize={420}
                    min={320}
                    otherMin={STAGE_MIN}
                    onSize={(w) => (setSimWidth(w), laid.r && toggle("r", false))}
                    onHidden={() => toggle("r", true)}
                  >
                    <div className="mid bay">
                      {banner}
                      {needs.notice && (
                        <div data-help={HELP["model-needs"]} style={{ display: "contents" }}>
                          {needs.notice}
                        </div>
                      )}
                      <main className="panel stage" aria-label={model.name} data-focus data-help={HELP.stage}>
                        <EditorTabs
                          label="Open models"
                          current={current}
                          menu={docMenu}
                          onKeep={keep}
                          tabs={strip.map((id) => {
                            const d = docs.find((x) => x.file === id),
                              cls = classOf(id);
                            return d
                              ? {
                                  id,
                                  label: d.name,
                                  icon: <span className="ck ck-model">M</span>,
                                  dirty: id === model.file && (actions.dirty || textDirty),
                                  pinned: pinned.has(id),
                                  closable: shownDocs.length > 1,
                                  preview: id === preview,
                                }
                              : {
                                  id,
                                  label: cls.slice(cls.lastIndexOf(".") + 1),
                                  icon: <Icon name="lock" />,
                                  pinned: pinned.has(id),
                                  closable: true,
                                  preview: id === preview,
                                };
                          })}
                          onShow={(f) =>
                            isLib(f) ? setShownLib(classOf(f)) : void openDocument(f, undefined, true, true)
                          }
                          onClose={(f) => void closeDocuments([f])}
                        >
                          <Key size="sm" kind="quiet" round icon="add" label="Open a .mo file" onClick={openFile} />
                          {/* a lock tab has its own Diagram/Text (articula#154) */}
                          {!libClass && (
                            <Segmented<Stage>
                              label="View"
                              size="sm"
                              value={stageView}
                              onChange={setStageView}
                              options={stageOptions}
                            />
                          )}
                        </EditorTabs>
                        {libClass && (
                          <LibraryClass
                            key={libClass.cls}
                            omc={omc}
                            cls={libClass.cls}
                            file={libClass.file}
                            line={libClass.line}
                            settings={editor}
                            appTheme={shown}
                            onDuplicate={() => setExtending({ cls: libClass.cls, as: "copy" })}
                            onExtend={() => setExtending({ cls: libClass.cls, as: "extend" })}
                            onClose={() => void closeDocuments([libId(libClass.cls)])}
                          />
                        )}
                        <div className="stage-view" hidden={!!libClass}>
                          <div className="stage-pane" hidden={stageView !== "diagram"}>
                            <Canvas
                              api={api}
                              actions={actions}
                              classes={classes}
                              onOpen={setPopover}
                              onEdit={(n) => (setPopover(null), setEditing(n))}
                            />
                          </div>
                          {stageView === "3d" &&
                            (shapeRun?.shapes?.length ? (
                              <Viewport3D run={shapeRun} theme={shown} />
                            ) : (
                              <p className="stage-empty">
                                <span>
                                  Simulate a <span className="mono">Modelica.Mechanics.MultiBody</span> model to see it
                                  here.
                                </span>
                              </p>
                            ))}
                          <div className="stage-pane" hidden={stageView !== "text"}>
                            <TextStage
                              model={model}
                              states={docStates}
                              readOnly={readOnly}
                              keys={textKeys}
                              onRefused={(why) => show(toast("articula.msg.example-not-saved", { why }))}
                              actions={actions}
                              line={sourceLine}
                              theme={shown}
                              settings={editor}
                              base={model.file ? (git?.head[model.file] ?? null) : null}
                              onMessages={(m) =>
                                setParsed((was) => (JSON.stringify(was) === JSON.stringify(m) ? was : m))
                              }
                              checked={lastCheck?.messages}
                              onSaved={() => void runCheck(true)}
                              onEditor={(handle) => {
                                editorHandle.current = handle;
                                setTextDirty(handle?.dirty ?? false);
                              }}
                            />
                          </div>
                          {stageView === "icon" && <IconView />}
                        </div>
                      </main>
                      <RunNotch
                        openMode={shared.open}
                        canExport={exportReady}
                        why={exportWhy}
                        beforeExport={saveCurrent}
                        onExport={place ? () => openTransfer("export", "station") : undefined}
                        onLog={say}
                        running={running}
                        checking={checking}
                        onCheck={() => void runCheck()}
                        onSlot={setSimSlot}
                        handle={notch}
                        changed={changed}
                        stopped={stopped ? stopWords(stopped).key : undefined}
                        waits={textWaits}
                        checked={lastCheck}
                        unchecked={textDirty}
                      />
                    </div>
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
                      <Split
                        model={model}
                        actions={actions}
                        view={view}
                        onView={setView}
                        settings={editor}
                        appTheme={shown}
                      />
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
                        onStop={setStopped}
                        balanced={!!lastCheck && !textDirty && checkedBalance(lastCheck).kind === "balanced"}
                        onOpenLine={openStop}
                        onKeep={(name, value) => api!.setParam(name, String(value))}
                        onRun={(r) => (
                          setShapeRun(r?.shapes?.length ? r : null), setLastRun(r), setRanSaid(r?.messages ?? [])
                        )}
                      />
                    </Panel>
                  </Gutter>
                  {popover && <ComponentPopover component={popover} onClose={() => setPopover(null)} />}
                  {editing && (
                    <ComponentDialog
                      component={editing}
                      onApply={(e, each, items) => actions.modify(editing, e, each, items)}
                      onClose={() => setEditing(null)}
                    />
                  )}
                  <InterfaceSheet
                    open={sheet}
                    hidden={laid.v}
                    overlay={fit.overlay === "v"}
                    onFold={() => fit.fold("v")}
                    onOpen={() => fit.set("v", false)}
                    onClose={() => fit.set("v", true)}
                    canExport={canExport}
                    slot={laid.v ? SLIM : laid.r ? SHEET_W : Math.max(SLIM, SHEET_W - SHEET_GAP - simWidth)}
                  />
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
          )}

          {question && <AskDialog ask={question} onClose={() => setQuestion(null)} />}
          {dialogs.trash && workspace && (
            <HelpScope id={HELP.trash}>
              <TrashDialog
                where={tilde(workspace.root, home)}
                keep={trashList?.keep}
                list={trashList?.list ?? null}
                onClose={() => closeDialog("trash")}
                onRestore={(t) =>
                  actions.trashRestore(t.id).then(
                    (r) => restoredHere(r.path),
                    (e: Error) => fail(e),
                  )
                }
                onDelete={(t) =>
                  actions.trashDelete(t.id).then(
                    () => setTrashVersion((n) => n + 1),
                    (e: Error) => fail(e),
                  )
                }
                onEmpty={() =>
                  actions.trashEmpty().then(
                    () => setTrashVersion((n) => n + 1),
                    (e: Error) => fail(e),
                  )
                }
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
              onFail={(e, mode) =>
                fail(e, mode === "export" ? "articula.msg.export-failed" : "articula.msg.import-failed")
              }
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

          {dialogs.library && (
            <LibraryModal
              onLoad={(lib) => {
                const id = show({ ...toast("articula.msg.library-loading", { library: lib }), state: "working" });
                return actions.loadLibrary(lib).then(
                  () => (
                    setLibraries((n) => n + 1),
                    void show({ id, ...toast("articula.msg.library-loaded", { library: lib }) })
                  ),
                  (e: Error) => (
                    say(e.message, "error"),
                    void show({ id, ...failed("articula.msg.library-not-loaded", e, { library: lib }) })
                  ),
                );
              }}
              onClose={() => closeDialog("library")}
            />
          )}

          {dialogs.packages && (
            <HelpScope id={HELP.libraries}>
              <PackageWindow
                title="Modelica libraries"
                tags={[status.version || "omc", "yours, in every workspace"]}
                onClose={() => closeDialog("packages")}
              >
                <Packages omc={omc} />
              </PackageWindow>
            </HelpScope>
          )}

          {dialogs.about && (
            <HelpScope id={HELP.about}>
              <About
                app="articula"
                role="Acausal physical modelling on OpenModelica"
                version={STUDIO_VERSION}
                paperboat={paperboat}
                info={`omc ${/\d+\.\d+\.\d+/.exec(status.version)?.[0] ?? "…"} · protocol articula/0`}
                repo="paperboatlab/articula"
                credits={CREDITS}
                onClose={() => closeDialog("about")}
              />
            </HelpScope>
          )}
          {dialogs.settings && (
            <HelpScope id={HELP.settings}>
              <Settings
                app="Articula"
                page={dialogs.settings}
                onClose={() => closeDialog("settings")}
                pages={[
                  {
                    id: "general",
                    label: "General",
                    icon: "a-settings",
                    body: <GeneralSettings settings={shared} set={set} />,
                  },
                  {
                    id: "articula",
                    label: "Articula",
                    icon: "mark-articula",
                    body: (
                      <>
                        <SettingsSection title="OpenModelica">
                          <SettingRow
                            label="omc"
                            hint={`${status.state === "ready" ? "Running" : status.state === "failed" ? "Stopped: the next call starts a new session" : "Starting"}${status.mode ? `, ${status.mode === "native" ? "on this computer" : `in ${status.mode}`}` : ""}; one session per workspace`}
                          >
                            <span className="well">{omcVersion ?? "…"}</span>
                          </SettingRow>
                          <SettingRow label="Libraries" hint="Modelica libraries are yours, in every workspace">
                            <Key
                              size="sm"
                              icon="package"
                              onClick={() => (closeDialog("settings"), openDialog("packages"))}
                            >
                              Libraries…
                            </Key>
                          </SettingRow>
                        </SettingsSection>
                        <SettingsSection title="Simulation">
                          <SettingRow label="Solver" hint="omc's integrator, kept per model">
                            <Key
                              size="sm"
                              disabled={!model}
                              title={model ? undefined : "open a model first"}
                              onClick={() => (closeDialog("settings"), commands.find((c) => c.id === "solver")?.run())}
                            >
                              Simulation setup…
                            </Key>
                          </SettingRow>
                        </SettingsSection>
                        <SettingsSection title="Export">
                          <SettingRow
                            label="Station"
                            hint="A model or block becomes a Paperboat station (.pst) for Simplicial"
                          >
                            <Key
                              size="sm"
                              disabled={!exportReady}
                              title={exportWhy || undefined}
                              onClick={() => (closeDialog("settings"), openTransfer("export", "station"))}
                            >
                              Export station…
                            </Key>
                          </SettingRow>
                        </SettingsSection>
                      </>
                    ),
                  },
                  {
                    id: "editor",
                    label: "Editor",
                    icon: "file-code",
                    body: <EditorSettingsPane settings={editor} onSettings={setEditor} />,
                  },
                  ...(place?.kind === "hub"
                    ? [
                        {
                          id: "hub",
                          label: "Hub",
                          icon: "mark-malachite" as const,
                          body: (
                            <div className="hub-settings">
                              <SettingsSection title="The hub">
                                <SettingRow label="Name">
                                  <span className="well">{place.name}</span>
                                </SettingRow>
                                <SettingRow label="Folder">
                                  <span className="well wide" title={place.root}>
                                    <Icon name="folder" size={14} />
                                    <span>{`\u200e${hub?.path ?? place.root}`}</span>
                                  </span>
                                </SettingRow>
                                <SettingRow label="Switch hub" hint="The open models close; unsaved changes ask first">
                                  <Key size="sm" onClick={() => (closeDialog("settings"), openConnect())}>
                                    Switch hub…
                                  </Key>
                                </SettingRow>
                                <SettingRow label="Close hub" hint="Back to the Start page">
                                  <Key size="sm" onClick={() => (closeDialog("settings"), closePlace())}>
                                    Close hub
                                  </Key>
                                </SettingRow>
                                <SettingRow
                                  label="The hub's own settings"
                                  hint="Its author, history and what it leaves out are set in Malachite"
                                >
                                  <Key
                                    size="sm"
                                    icon="mark-malachite"
                                    onClick={() => (closeDialog("settings"), openInMalachite())}
                                  >
                                    Open in Malachite
                                  </Key>
                                </SettingRow>
                              </SettingsSection>
                            </div>
                          ),
                        },
                      ]
                    : []),
                  {
                    id: "shortcuts",
                    label: "Shortcuts",
                    icon: "keys",
                    body: <ShortcutList commands={commands} menus={MENUS} />,
                  },
                ]}
              />
            </HelpScope>
          )}
          {consoleShown && (
            <HelpScope id={HELP.console}>
              <ConsoleWindow
                onClose={() => setConsoleShown(false)}
                triggerRef={conKey}
                tab={consoleTab}
                onTab={(t) => setConsoleTab(t as ConsoleTab)}
                tabs={[
                  {
                    value: "log",
                    label: "Log",
                    count: logErrors,
                    content: <Console logs={logs} />,
                    meta: `${logs.length} ${logs.length === 1 ? "line" : "lines"}`,
                    text: logs.length ? () => logs.map(logText).join("\n") : undefined,
                  },
                  {
                    value: "messages",
                    label: "Messages",
                    count: messages.length,
                    meta: `${msgCounts.error} ${msgCounts.error === 1 ? "error" : "errors"} · ${msgCounts.warning} ${msgCounts.warning === 1 ? "warning" : "warnings"}`,
                    content: (
                      <MessageList
                        messages={messages}
                        selected={selectedMessage}
                        onSelect={setSelectedMessage}
                        onOpen={(m) => (stopped && m === messages[0] ? openStop(stopped) : openMessage(m))}
                        empty="No messages. Model › Check (Ctrl Shift C)."
                      />
                    ),
                    tools: (
                      <Key
                        size="sm"
                        kind="quiet"
                        icon="check"
                        disabled={checking || !model}
                        onClick={() => void runCheck()}
                      >
                        {checking ? "Checking…" : "Check model"}
                      </Key>
                    ),
                  },
                ]}
              />
            </HelpScope>
          )}
          {dialogs.help !== null && (
            <HelpScope id={HELP.help}>
              <HelpWindow
                app="Articula"
                provider={helpProvider}
                commands={commands}
                query={dialogs.help}
                onClose={() => closeDialog("help")}
              />
            </HelpScope>
          )}

          {shot.element}
          <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
          {switcher && (
            <HelpScope id={HELP["app-switcher"]}>
              <AppSwitcher
                items={switcher}
                example={!!example}
                labels={Object.fromEntries(apps.map((a) => [a.name, a.label]))}
                onClose={() => setSwitcher(null)}
                onFile={(p) => {
                  setSwitcher(null);
                  switchFile(p);
                }}
                onApp={(it) => {
                  setSwitcher(null);
                  void openInApp(
                    { app: it.app, label: apps.find((a) => a.name === it.app)?.label ?? it.app, file: it.file },
                    async () => ({ url: it.url }),
                    { mode: shared.open, before: settle, path: "" },
                  ).then(went, (e) => stay(e, "articula.msg.switch-failed"));
                }}
              />
            </HelpScope>
          )}
          {dialogs.search && (
            <HelpScope id={HELP.search}>
              <Search
                items={searchItems}
                footer={exampleFooter}
                scopes={["All", "Commands", "Files"]}
                placeholder={`Search ${place ? place.name : "the commands"}, or run a command`}
                onClose={() => closeDialog("search")}
              />
            </HelpScope>
          )}
          {offer && (
            <HelpScope id={HELP["example-offer"]}>
              <ExampleOffer
                name={offer.name}
                pkg={offer.pkg}
                version={offer.version}
                index={offer.index}
                adds={offer.adds}
                onInstall={() => installAndOpen(offer)}
                onClose={() => setOffer(null)}
              />
            </HelpScope>
          )}
          {/* the first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4), once omc is up */}
          <MslOffer omc={omc} ready={status.state === "ready"} show={show} />
        </div>
      </DocsScope>
    </StudioContext.Provider>
  );
}
