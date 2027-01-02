// The words Articula's commands and parts are found by (src/shell/searchWords.ts): what people typed for 18 things to
// do, before they had seen Articula's names, and the row each must find among the first three, 85 times of 100. A word
// nobody finds goes in here together with its fix.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Command, indexRows, type SearchItem, searchRows } from "@paperboatlab/ui";
import { DEFAULT_EDITOR_SETTINGS } from "@paperboatlab/ui/editor";
import { PART_WORDS } from "@paperboatlab/ui/modelica";
import { partItems } from "../src/library/partItems.ts";
import { articulaCommands, type CommandsOf } from "../src/shell/commands.ts";
import { commandRows, startWith } from "../src/shell/menus.ts";
import { COMMAND_WORDS } from "../src/shell/searchWords.ts";
import { exportKinds, importKinds } from "../src/transfer/Transfer.tsx";

const none = () => {};
/** The window's commands, with a model open in a folder, or with nothing open. */
const commandsOf = (model: boolean, more: Partial<CommandsOf> = {}): Command[] =>
  articulaCommands({
    ...{ place: model ? { kind: "folder", root: "/lab", name: "lab" } : null, model, hubs: true, recent: [] },
    ...{
      chosen: 0,
      makeWhy: "",
      stationWhy: "",
      arrangeWhy: "",
      exportKinds: exportKinds({ run: null }),
      importKinds: importKinds(),
    },
    undo: { files: false, undo: "Undo", redo: "Redo", canUndo: true, canRedo: false },
    ...{ editor: DEFAULT_EDITOR_SETTINGS, setEditor: none, messages: 0, consoleShown: false, messagesShown: false },
    ...{ running: false, stage: "diagram", text: "cpp", shown: () => true, theme: "system" },
    stages: (["diagram", "icon", "3d", "text"] as const).map((value) => ({
      value,
      label: value === "3d" ? "3D" : value[0].toUpperCase() + value.slice(1),
      hint: "",
    })),
    board: { on: false, onToggle: none },
    ...{ focusMode: { on: false, onToggle: none }, examples: [], tabs: { current: null, preview: null } },
    on: new Proxy({}, { get: () => none }),
    ...more,
  } as CommandsOf);
const classes = [...PART_WORDS.keys()].map((cls) => ({ cls }));
const rowsOf = (commands: Command[]) => [...commandRows(commands), ...partItems(classes, none)];
const rows = rowsOf(commandsOf(true, { running: true }));
const index = indexRows(rows.map((r) => ({ ...r, name: r.label, can: !r.disabled })));
const found = (q: string) => searchRows(index, q).map((f) => f.row.name);

const TYPED: [want: string[], typed: string[]][] = [
  [["Simulate"], ["simulate", "run model", "start simulation", "simualte", "run", "play", "start sim"]],
  [["Cancel simulation"], ["stop simulation", "cancel", "abort run", "stop", "stop sim", "abort"]],
  [["Check"], ["check model", "validate", "verify", "find errors", "check", "errors", "test model"]],
  [
    ["Simulation setup…"],
    ["solver settings", "simulation setup", "tolerance", "experiment setup", "settings", "solver", "options"],
  ],
  [
    ["Export…", "Export as FMU…"],
    ["export fmu", "fmi export", "generate fmu", "cosimulation export", "fmi", "co-simulation", "export"],
  ],
  [
    ["New model", "New class…"],
    ["new model", "new class", "empty model", "create new", "new", "blank model", "empty"],
  ],
  [
    ["Libraries…", "Load a library…"],
    [
      ...["add library", "load library", "more components", "install libs"],
      ...["library", "msl", "modelica library", "packages"],
    ],
  ],
  [
    ["Show the flat model", "Flat model"],
    ["flat model", "flatten", "show equations", "expanded equations", "equations", "expand"],
  ],
  [
    ["Simulate panel"],
    ["plot view", "plots", "results window", "show curves", "plot", "curves", "graphs", "results plot"],
  ],
  [
    ["Resistor"],
    [
      ...["resistor", "add resistor", "electrical resistance", "resistence"],
      ...["resistance", "R", "electric resistor"],
    ],
  ],
  [["Undo"], ["undo", "go back", "revert change", "ctrl z", "revert", "back"]],
  [["Focus mode"], ["full screen", "focus mode", "zen mode", "hide panels", "fullscreen"]],
  [["Settings…"], ["preferences", "config"]],
  [["Keyboard shortcuts"], ["shortcuts", "keyboard shortcuts", "hotkeys", "keybindings"]],
  [["Theme: Dark"], ["dark mode", "theme", "night mode", "colors"]],
];

test("what people typed finds its row among the first three, 85 times of 100", () => {
  const missed = TYPED.flatMap(([want, typed]) => {
    for (const w of want)
      assert.ok(
        rows.some((r) => r.label === w),
        `no row is called ${w}`,
      );
    return typed.filter(
      (q) =>
        !found(q)
          .slice(0, 3)
          .some((name) => want.includes(name)),
    );
  });
  const all = TYPED.reduce((n, [, typed]) => n + typed.length, 0);
  assert.ok(missed.length <= all * 0.15, `${missed.length} of ${all} not found: ${missed.join(", ")}`);
});

test("a name typed whole is the first row", () => {
  for (const r of rows) assert.equal(found(r.label)[0], r.label);
});

test("every command says what it does in one sentence and has other words; so has every part named here", () => {
  const right = (alias: readonly string[]) =>
    alias.length >= 4 && alias.length <= 8 && alias.every((a) => a.length <= 24);
  for (const [id, { description, alias }] of Object.entries(COMMAND_WORDS)) {
    assert.ok(description.length <= 80, `${id}: ${description.length} letters`);
    assert.ok(right(alias), id);
  }
  for (const [cls, alias] of PART_WORDS) assert.ok(right(alias), cls);
  // the kit has the words of File, Focus mode, Editor keys, Show files, Switch app… and Keep open
  const kits = /^(file\.(?!new-|load|export)|editor\.keys\.|hub\.|view\.focus$|tab\.keep$)/;
  assert.deepEqual(
    rows.filter((r) => r.group !== "Parts" && !kits.test(r.id) && !(r.description && r.alias)).map((r) => r.id),
    [],
  );
});

test("a menu inside a menu is a row for each of its entries; none runs nothing", () => {
  const kind: string[] = [];
  const all = commandRows(
    commandsOf(true, {
      exportKinds: exportKinds({ run: null }).map((k) => ({
        ...k,
        why: k.id === "results" ? "simulate first" : undefined,
      })),
      on: new Proxy({} as CommandsOf["on"], {
        get: (_, name) => (name === "transfer" ? (mode: string, id: string) => kind.push(`${mode} ${id}`) : none),
      }),
    }),
  );
  const row = (id: string) => all.find((r) => r.id === id) as SearchItem;
  assert.equal(row("export-fmu").label, "Export as FMU…");
  assert.deepEqual([row("export-results").disabled, row("export-results").why], [true, "simulate first"]);
  row("export-fmu").run();
  assert.deepEqual(kind, ["export fmu"]);
  assert.ok(!row("export-as") && !row("import-as"));
});

test("what Ctrl K starts with, with a model open and with none; a part that can't be added says what comes first", () => {
  assert.deepEqual(startWith([...commandRows(commandsOf(true)), ...partItems(classes, none)]), [
    "Modelica.Electrical.Analog.Basic.Resistor",
    "simulate",
    "libraries",
    "help.docs",
  ]);
  const off = partItems(classes, none, { why: "open a model first", first: "file.new" });
  assert.deepEqual(startWith([...commandRows(commandsOf(false)), ...off]), [
    "file.new",
    "file.open",
    "libraries",
    "help.docs",
  ]);
  const resistor = off.find((r) => r.label === "Resistor")!;
  assert.deepEqual(
    [resistor.disabled, resistor.why, resistor.first, resistor.detail],
    [true, "open a model first", "file.new", "Electrical.Analog.Basic"],
  );
});
