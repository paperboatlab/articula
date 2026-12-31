// Articula's command registry: the menu bar, Ctrl K, the shortcuts and Settings › Shortcuts read it (REBRAND "Menu
// bar"), and `npm run docs:export` writes it to docs/export/ (keys.json, commands.json) from the same list. Pure: the
// page gives what is open and what each command does (`CommandsOf`); the export gives a window with nothing open.
import {
  THEMES,
  exampleCommands,
  focusCommand,
  helpCommand,
  oneRowPerId,
  transferMenu,
  searchCommand,
  type Command,
  type Example,
  type MenuEntry,
  type Theme,
  type TransferKind,
  type TransferMode,
} from "@paperboatlab/ui";
import { editorKeyCommands, keepCommand, type EditorSettings } from "@paperboatlab/ui/editor";
import { fileMenu, hubCommands, type Workspace } from "@paperboatlab/ui/workspace";
import { MAKE_LABEL } from "@paperboatlab/ui/packages";
import { F1_DOES } from "./docs.ts";
import { COMMAND_WORDS } from "./searchWords.ts";

export { MENUS } from "./menus.ts";

export type Stage = "diagram" | "icon" | "3d" | "text";
/** What the Text view shows: the model's own text, or what is made of it. */
export type TextView = "model" | "flat" | "cpp";
export type Side = "l" | "r";
/** The views of the model a class offers (the stage's Segmented and View's items). */
export type StageOption = { value: Stage; label: string; hint: string };

/** What writes into the workspace: off in an example's window (paperboat#75). */
const WRITES = new Set(["file.new", "file.save", "file.new-class", "file.new-package"]);
/** What the commands need, in the docs' words. */
const MODEL = "a model is open",
  PLACE = "a folder or hub is open";

/** What the page has open, and what each command does. */
/** The Board key's shortcut: the Board used last, and pressed again, back to the model. */
export const BOARD_KEYS = "Alt B";

export type CommandsOf = {
  place: Workspace | null;
  model: boolean;
  hubs: boolean;
  recent: MenuEntry[];
  /** Why what would write into the workspace is off (an example), else undefined. */
  readOnly?: string;
  /** Why Arrange is off, "" when it isn't. */
  arrangeWhy: string;
  /** Files chosen in Files, for Make a package; why the station export is off, "" when it isn't. */
  chosen: number;
  makeWhy: string;
  stationWhy: string;
  exportKinds: TransferKind[];
  importKinds: TransferKind[];
  /** Files' undo while the tree had the focus last ("Undo rename of Tank"), else the model's. */
  undo: {
    files: boolean;
    undo: string;
    redo: string;
    canUndo: boolean | (() => boolean);
    canRedo: boolean | (() => boolean);
  };
  editor: EditorSettings;
  setEditor: (e: EditorSettings) => void;
  messages: number;
  consoleShown: boolean;
  messagesShown: boolean;
  running: boolean;
  stages: StageOption[];
  stage: Stage;
  text: TextView;
  shown: (side: Side) => boolean;
  focusMode: { on: boolean; onToggle: () => void };
  /** The Board shows in place of the model (the Board key). */
  board: { on: boolean; onToggle: () => void };
  theme: Theme;
  examples: Example[];
  tabs: { current: string | null; preview: string | null };
  on: {
    newModel: () => void;
    openFile: () => void;
    openFolder: () => void;
    /** The Hubs window; undefined where no Launcher can draw it. */
    connect?: () => void;
    save: () => void;
    saveAs: () => void;
    closeFile: () => void;
    closePlace: () => void;
    settings: (page: string) => void;
    newClass: () => void;
    newPackage: () => void;
    loadLibrary: () => void;
    transfer: (mode: TransferMode, kind?: string) => void;
    undoFiles: () => void;
    redoFiles: () => void;
    undo: () => void;
    redo: () => void;
    arrange: () => void;
    check: () => void;
    flat: () => void;
    messages: () => void;
    simulate: () => void;
    cancel: () => void;
    solver: () => void;
    libraries: () => void;
    runtimes: () => void;
    search: () => void;
    toggle: (side: Side) => void;
    /** The right card, on its Variables side. */
    variables: () => void;
    console: () => void;
    notch: () => void;
    stage: (s: Stage) => void;
    text: (v: TextView) => void;
    setTheme: (t: Theme) => void;
    /** The docs window, shown where it was (the first time at its start page). */
    docs: () => void;
    help: () => void;
    shortcuts: () => void;
    about: () => void;
    keep: (path: string) => void;
    openExample: (id: string) => void;
    offerExample: (e: Example) => void;
    files: () => void;
    switchApp: () => void;
    make: () => void;
  };
};

/** Every command of the window, as the menu bar, Ctrl K and the docs list them. */
export function articulaCommands(c: CommandsOf): Command[] {
  const needModel: Partial<Command> = { enabled: c.model, why: "open a model first", first: "file.open", when: MODEL };
  // an export goes into the folder or the hub
  const needPlace: Partial<Command> = c.place
    ? needModel
    : { enabled: false, why: "open a folder or a hub first: an export goes into it", first: "file.openFolder" };
  const commands: Command[] = [
    // File: the same items in the same order in every app (the kit's fileMenu); the model's own below
    ...fileMenu({
      noun: "model",
      workspace: c.place,
      file: c.model,
      hubs: c.hubs,
      recent: c.recent,
      onNew: c.on.newModel,
      onOpenFile: c.on.openFile,
      onOpenFolder: c.on.openFolder,
      onConnect: c.on.connect,
      onSave: c.on.save,
      onSaveAs: c.on.saveAs,
      onCloseFile: c.on.closeFile,
      onCloseWorkspace: c.on.closePlace,
      onSettings: () => c.on.settings("general"),
    }),
    {
      id: "file.new-class",
      label: "New class…",
      menu: "model",
      group: "new",
      shortcut: "Ctrl Shift N",
      chord: { key: "n", ctrl: true, shift: true },
      enabled: !!c.place,
      why: "open a folder first",
      first: "file.openFolder",
      when: PLACE,
      run: c.on.newClass,
    },
    {
      id: "file.new-package",
      label: "New package…",
      menu: "model",
      group: "new",
      enabled: !!c.place,
      why: "open a folder first",
      first: "file.openFolder",
      when: PLACE,
      run: c.on.newPackage,
    },
    { id: "file.load-library", label: "Load a library…", menu: "model", group: "library", run: c.on.loadLibrary },
    {
      id: "file.export",
      label: "Export…",
      menu: "model",
      group: "export",
      shortcut: "Ctrl E",
      chord: { key: "e", ctrl: true },
      ...needPlace,
      when: MODEL,
      run: () => c.on.transfer("export"),
    },
    {
      ...transferMenu("export", c.exportKinds, c.on.transfer),
      menu: "model",
      group: "export",
      ...needPlace,
      when: MODEL,
    },
    {
      ...transferMenu("import", c.importKinds, c.on.transfer),
      menu: "model",
      group: "export",
      ...(c.place ? needModel : { ...needPlace, why: "open a folder or a hub first" }),
      when: MODEL,
    },

    // Edit: Files' step while the tree had the focus last ("Undo rename of Tank"), else the model's
    c.undo.files
      ? {
          id: "undo",
          label: c.undo.undo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Z",
          enabled: c.undo.canUndo,
          why: "nothing to undo in Files",
          run: c.on.undoFiles,
        }
      : {
          id: "undo",
          label: "Undo",
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Z",
          enabled: c.undo.canUndo,
          why: "nothing to undo",
          run: c.on.undo,
        },
    c.undo.files
      ? {
          id: "redo",
          label: c.undo.redo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Shift Z",
          enabled: c.undo.canRedo,
          why: "nothing to redo in Files",
          run: c.on.redoFiles,
        }
      : {
          id: "redo",
          label: "Redo",
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Shift Z",
          enabled: c.undo.canRedo,
          why: "nothing to redo",
          run: c.on.redo,
        },
    // room made where parts stand on one another; no key, as in the other apps
    {
      id: "arrange",
      label: "Arrange parts",
      menu: "edit",
      group: "arrange",
      enabled: !c.arrangeWhy,
      why: c.arrangeWhy,
      when: MODEL,
      run: c.on.arrange,
    },
    ...editorKeyCommands(c.editor, c.setEditor), // Editor keys: Standard, Vim, Helix (Settings › Editor › Keys)

    // Model (#68): Check, the flat model, Messages; Simulate and its settings
    {
      id: "model.check",
      label: "Check",
      menu: "model",
      group: "check",
      shortcut: "Ctrl Shift C",
      chord: { key: "c", ctrl: true, shift: true },
      ...needModel,
      run: c.on.check,
    },
    // no key: Ctrl Shift F is focus mode's in every app (the owner's choice 2026-12-07); the Model menu and Ctrl K have it
    { id: "model.flat", label: "Show the flat model", menu: "model", group: "check", ...needModel, run: c.on.flat },
    {
      id: "model.messages",
      label: "Messages",
      menu: "model",
      group: "show",
      meta: c.messages ? String(c.messages) : undefined,
      checked: c.messagesShown,
      ...needModel,
      run: c.on.messages,
    },
    {
      id: "simulate",
      label: "Simulate",
      menu: "model",
      group: "simulate",
      shortcut: "Ctrl R",
      chord: { key: "r", ctrl: true },
      enabled: c.model && !c.running,
      why: c.running ? "a simulation is running" : "open a model first",
      first: c.running ? "cancel-simulate" : "file.open",
      when: MODEL,
      run: c.on.simulate,
    },
    {
      id: "cancel-simulate",
      label: "Cancel simulation",
      menu: "model",
      group: "simulate",
      enabled: c.running,
      why: "no simulation is running",
      when: "a simulation is running",
      run: c.on.cancel,
    },
    { id: "solver", label: "Simulation setup…", menu: "model", group: "solver", run: c.on.solver },
    { id: "libraries", label: "Libraries…", menu: "model", group: "libraries", run: c.on.libraries },
    {
      id: "runtimes",
      label: "Manage runtimes…",
      menu: "model",
      group: "libraries",
      icon: "a-runtimes",
      run: c.on.runtimes,
    },

    // View
    {
      id: "rail",
      label: "Files and library",
      menu: "view",
      group: "panes",
      shortcut: "Ctrl B",
      chord: { key: "b", ctrl: true },
      checked: c.shown("l"),
      run: () => c.on.toggle("l"),
    },
    {
      id: "side",
      label: "Simulate panel",
      menu: "view",
      group: "panes",
      shortcut: "Ctrl Alt B",
      chord: { key: "b", ctrl: true, alt: true },
      checked: c.shown("r"),
      run: () => c.on.toggle("r"),
    },
    {
      id: "console",
      label: "Console",
      menu: "view",
      group: "panes",
      shortcut: "Ctrl `",
      chord: { key: "`", ctrl: true },
      checked: c.consoleShown,
      run: c.on.console,
    },
    focusCommand(c.focusMode),
    {
      id: "notch",
      label: "Simulate and check",
      menu: "view",
      group: "panes",
      shortcut: "Ctrl .",
      chord: { key: ".", ctrl: true },
      ...needModel,
      run: c.on.notch,
    },
    {
      id: "board",
      label: "Board",
      menu: "view",
      group: "board",
      shortcut: BOARD_KEYS,
      chord: { key: "b", alt: true },
      icon: "a-board",
      checked: c.board.on,
      enabled: !!c.place,
      why: "no folder open",
      first: "file.openFolder",
      when: PLACE,
      run: c.board.onToggle,
    },
    ...c.stages.map(
      (o): Command => ({
        id: `stage-${o.value}`,
        label: o.label,
        menu: "view",
        group: "stage",
        checked: c.stage === o.value,
        when: MODEL,
        run: () => c.on.stage(o.value),
      }),
    ),
    {
      id: "flat",
      label: "Flat model",
      menu: "view",
      group: "source",
      checked: c.stage === "text" && c.text === "flat",
      ...needModel,
      run: () => c.on.text("flat"),
    },
    {
      id: "cpp",
      label: "C++",
      menu: "view",
      group: "source",
      checked: c.stage === "text" && c.text === "cpp",
      ...needModel,
      run: () => c.on.text("cpp"),
    },
    {
      id: "variables",
      label: "Variables",
      menu: "view",
      group: "variables",
      shortcut: "Alt V",
      chord: { key: "v", alt: true },
      ...needModel,
      run: c.on.variables,
    },
    ...THEMES.map(
      (t): Command => ({
        id: `theme-${t}`,
        label: t[0].toUpperCase() + t.slice(1),
        menu: "view",
        group: "theme",
        checked: c.theme === t,
        run: () => c.on.setTheme(t),
      }),
    ),
    searchCommand(c.on.search), // Search…, the first entry of Help
    // F1 is the window's own key (studioCommands: the docs window at the page of what has the focus, or a class's
    // documentation), so the entry says the key and its words but has no chord of its own
    {
      id: "help.docs",
      label: "Articula docs",
      menu: "help",
      group: "help",
      icon: "book",
      shortcut: "F1",
      keyDoes: F1_DOES,
      run: c.on.docs,
    },
    // Help…: the guides' pages, the canvas's words and every class's documentation
    { ...helpCommand(c.on.help), chord: undefined, shortcut: undefined, keyDoes: undefined, menu: "help" },
    // Ctrl / in the text editor is its toggle comment: the key opens Settings only from outside it
    {
      id: "help.shortcuts",
      label: "Keyboard shortcuts",
      menu: "help",
      group: "help",
      shortcut: "Ctrl /",
      chord: { key: "/", ctrl: true },
      enabled: () => typeof document === "undefined" || !document.activeElement?.closest(".cm-editor"),
      run: c.on.shortcuts,
    },
    { id: "about", label: "About Articula", menu: "help", group: "about", run: c.on.about },
    keepCommand(c.tabs, c.on.keep), // Keep open: Ctrl K only, as the examples
    ...exampleCommands(c.examples, c.on.openExample, c.on.offerExample),
    ...hubCommands({ onFiles: c.on.files, onSwitch: c.on.switchApp }).map((x) => ({
      ...x,
      enabled: !!c.place,
      why: "no folder open",
      first: "file.openFolder",
      when: PLACE,
    })),
    // the command search's, not a menu's: the models are chosen in Files
    {
      id: "package.make",
      label: MAKE_LABEL,
      menu: "files",
      group: "files",
      enabled: !!c.place && !c.readOnly && c.chosen > 0,
      why: !c.place ? "no folder open" : c.readOnly ? "an example is read-only" : c.makeWhy,
      when: "files are chosen in Files",
      meta: c.chosen ? `${c.chosen} file${c.chosen === 1 ? "" : "s"}` : undefined,
      run: c.on.make,
    },
  ];
  // an example's window: nothing that would write into it runs (Save as still goes elsewhere: a copy the user keeps)
  if (c.readOnly) for (const x of commands) if (WRITES.has(x.id)) Object.assign(x, { enabled: false, why: c.readOnly });
  return oneRowPerId(commands, COMMAND_WORDS);
}
