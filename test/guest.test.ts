// The page's list of what a guest can't use (src/shell/guest.ts) against the server's own table
// (server/src/shared.cpp), and what the menus, Ctrl K and the keys make of it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { DEFAULT_EDITOR_SETTINGS } from "@paperboatlab/ui/editor";
import { articulaCommands } from "../src/shell/commands.ts";
import {
  CONTROLS,
  freePath,
  guestCommands,
  guestRecent,
  guestWhy,
  treeFiles,
  UNOFFERED,
  unreplaceable,
} from "../src/shell/guest.ts";
import type { StudioModel } from "../src/model/types.ts";
import { exportKinds } from "../src/transfer/Transfer.tsx";

/** A file of the repository: the tests run at its root (scripts/test.ts). */
const source = (file: string) => fs.readFileSync(file, "utf8");

/** The server's ops that are the host's and those that need --run-code, as its table says. */
function table() {
  const cpp = source("server/src/shared.cpp");
  const host = new Set<string>();
  const run = new Set<string>();
  const add = (rule: string, op: string) => {
    if (rule === "host" || rule === "allows" || rule === "use_draw") host.add(op);
    if (rule === "runs") run.add(op);
  };
  for (const [, list, rule] of cpp.matchAll(/for \(const char\* op : \{([^}]*)\}\)\s*rows\.emplace\(op, (\w+)\);/g))
    for (const [, op] of list.matchAll(/"(\w+)"/g)) add(rule, op);
  for (const [, op, rule] of cpp.matchAll(/rows\.emplace\("(\w+)", (\w+)\)/g)) add(rule, op);
  // the rows that are functions: what their rule asks for
  for (const [, op, name] of cpp.matchAll(/\{"(\w+)", (\w+_rule)\}/g)) {
    const body = new RegExp(`bool ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`).exec(cpp)![0];
    for (const [, rule] of body.matchAll(/\b(host|runs|use_draw)\(shared, in\)/g)) add(rule, op);
  }
  return { host, run };
}

test("every op a guest is refused has its control greyed on the page, or is offered by none", () => {
  const { host, run } = table();
  assert.deepEqual([...run].sort(), ["export", "generate", "run_pin", "runs_remove", "simulate", "transfer"]);
  assert.ok(host.size > 20, "the table's host rows were read");
  const listed = new Set([...Object.values(CONTROLS).flatMap(([, ...ops]) => ops), ...UNOFFERED]);
  assert.deepEqual(
    [...host, ...run].filter((op) => !listed.has(op)),
    [],
    "add these to src/shell/guest.ts",
  );
  assert.deepEqual(
    [...listed].filter((op) => !host.has(op) && !run.has(op)),
    [],
    "the server refuses none of these",
  );
  // a control that --run-code opens sends nothing that is the host's
  for (const [id, [why, ...ops]] of Object.entries(CONTROLS))
    assert.ok(why === "run" ? ops.every((op) => run.has(op)) : ops.some((op) => host.has(op)), id);
});

let ran = 0;
const count = () => void ran++;
const kind = { id: "fmu", name: "FMU", types: ["fmu"], line: "", group: "" };
const commands = () =>
  articulaCommands({
    place: { kind: "hub", root: "/hubs/furuta", name: "Furuta Lab" },
    model: true,
    hubs: true,
    recent: [
      { id: "file:/hubs/furuta/Rig.mo", label: "Rig.mo", run: count },
      { id: "recent.clear", label: "Clear recent", run: count },
    ],
    board: { on: false, onToggle: count },
    chosen: 1,
    makeWhy: "",
    stationWhy: "",
    arrangeWhy: "",
    exportKinds: [kind],
    importKinds: [kind],
    undo: { files: false, undo: "Undo", redo: "Redo", canUndo: true, canRedo: true },
    editor: DEFAULT_EDITOR_SETTINGS,
    setEditor: () => {},
    messages: 0,
    consoleShown: false,
    messagesShown: false,
    running: false,
    stages: [],
    stage: "diagram",
    text: "model",
    shown: () => true,
    focusMode: { on: false, onToggle: () => {} },
    theme: "system",
    examples: [
      { id: "pendulum", app: "articula", kind: "model", name: "Pendulum", description: "", path: "/x.mo" },
      {
        id: "opt/beam",
        app: "articula",
        kind: "model",
        name: "Beam",
        description: "",
        path: null,
        source: "index",
        package: "optimization",
      },
    ],
    tabs: { current: null, preview: null },
    on: new Proxy({}, { get: () => count }) as Parameters<typeof articulaCommands>[0]["on"],
  });

test("a guest's menus and keys: greyed with the reason, and nothing runs", () => {
  const own = commands();
  assert.equal(guestCommands(own, undefined), own, "the desktop's are untouched");
  const guest = guestCommands(own, { run: false });
  const at = (list: typeof own, id: string) => list.find((c) => c.id === id)!;
  const words = {
    "file.openFolder": "Available in desktop Articula.",
    "file.closeWorkspace": "Available in desktop Articula.",
    runtimes: "Only on the computer that shares this hub.",
    "package.make": "Only on the computer that shares this hub.",
    simulate: "The host hasn't let you run code in this hub. Ask the host to allow it.",
    cpp: "The host hasn't let you run code in this hub. Ask the host to allow it.",
  };
  ran = 0;
  for (const [id, why] of Object.entries(words)) {
    const command = at(guest, id);
    assert.deepEqual([command.enabled, command.why], [false, why], id);
    command.run();
    for (const entry of command.sub ?? []) {
      assert.ok(typeof entry === "object" && "id" in entry && entry.disabled && entry.why === why, id);
      entry.run();
    }
  }
  assert.equal(ran, 0);
  const recent = at(guest, "file.recent").sub!.filter((e) => typeof e === "object" && "id" in e);
  assert.deepEqual(
    recent.map((e) => [e.id, !!e.disabled]),
    [
      ["file:/hubs/furuta/Rig.mo", false],
      ["recent.clear", true],
    ],
  );
  // what a guest may do stays as it was
  for (const id of [
    "file.export", // the window opens: Station's settings and block are edits of the model
    "file.new",
    "file.open",
    "file.save",
    "file.saveAs",
    "file.new-class",
    "model.check",
    "undo",
    "libraries",
    "file.settings",
  ])
    assert.equal(at(guest, id), at(own, id), id);
  assert.deepEqual(at(guest, "import-as"), at(own, "import-as"));
  // examples are copies in the hub; a package's one says what it needs
  assert.deepEqual(
    ["example:pendulum", "example:opt/beam"].map((id) => [at(guest, id).label, at(guest, id).meta]),
    [
      ["Copy example: Pendulum", undefined],
      ["Copy example: Beam", "needs optimization"],
    ],
  );
  ran = 0;
  at(guest, "example:pendulum").run();
  at(guest, "example:opt/beam").run();
  assert.equal(ran, 2);

  // with --run-code, running is theirs; the host's things still aren't
  const runs = guestCommands(own, { run: true });
  for (const id of ["simulate", "cpp"]) assert.deepEqual(at(runs, id), at(own, id), id);
  assert.equal(at(runs, "runtimes").enabled, false);
});

test("a guest who may not run code: Station opens with its key off, and every other kind is off", () => {
  const why = guestWhy({ run: false }, "export")!;
  const model = { name: "Rig" } as StudioModel;
  const kinds = exportKinds({ model, canExport: true, run: null, noRun: why });
  assert.deepEqual(
    kinds.map((k) => [k.id, k.why, k.keyWhy]),
    kinds.map((k) => (k.id === "station" ? [k.id, undefined, why] : [k.id, why, undefined])),
  );
  assert.ok(kinds.length > 3);
  // and as anybody else has them, where code may run
  assert.equal(guestWhy({ run: true }, "export"), undefined);
  assert.ok(exportKinds({ model, canExport: true, run: null }).every((k) => !k.keyWhy && k.why !== why));
});

test("every control of the list is one the window has", () => {
  const ids = new Set(commands().flatMap((c) => [c.id.replace(/^example:.*/, "example")]));
  ids.add("recent.clear"); // an entry of Open recent
  const pages = fs
    .readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => source(`src/${file}`))
    .join("\n");
  for (const id of Object.keys(CONTROLS))
    assert.ok(ids.has(id) || new RegExp(`(useGuestWhy\\(|guestWhy\\(guest, )"${id}"`).test(pages), id);
});

test("a guest's recent list has files only", () => {
  const recent = [
    { kind: "file" as const, path: "/Furuta Lab/Pendulum.mo", at: 1 },
    { kind: "folder" as const, path: "/Furuta Lab/Control", at: 1 },
    { kind: "hub" as const, path: "/Furuta Lab", at: 1 },
  ];
  assert.deepEqual(guestRecent(recent, { run: false }), [recent[0]]);
  assert.equal(guestRecent(recent, undefined), recent);
});

test("a guest's picker lists the hub from the tree, and its Save as replaces no file", () => {
  const tree = {
    root: "/Furuta Lab",
    entries: [
      { name: "Parts", path: "/Furuta Lab/Parts", kind: "package" as const, depth: 0 },
      { name: "Arm", path: "/Furuta Lab/Parts/Arm.mo", kind: "class" as const, depth: 1 },
      { name: "Pendulum", path: "/Furuta Lab/Pendulum.mo", kind: "class" as const, depth: 0 },
    ],
    others: [
      { name: "Control", path: "/Furuta Lab/Control", kind: "folder" as const, depth: 0 },
      { name: "Balance.mo", path: "/Furuta Lab/Control/Balance.mo", kind: "file" as const, depth: 1 },
    ],
  };
  const files = treeFiles(tree);
  assert.deepEqual(
    files.map((f) => [f.kind, f.path, f.depth]),
    [
      ["folder", "Parts", 0],
      ["file", "Parts/package.mo", 1],
      ["file", "Parts/Arm.mo", 1],
      ["file", "Pendulum.mo", 0],
      ["folder", "Control", 0],
      ["file", "Control/Balance.mo", 1],
    ],
  );
  // the picker offers Replace where a listed path is the one typed: no file's is, the folders' stay
  const typed = new Set(files.map((f) => f.path));
  assert.deepEqual(
    unreplaceable(files)
      .filter((f) => typed.has(f.path))
      .map((f) => f.path),
    ["Parts", "Control"],
  );
  const taken = new Set(["Pendulum.mo", "Pendulum-2.mo", "Control/Balance.mo", "v1.2/notes"]);
  for (const [asked, free] of [
    ["Swing.mo", "Swing.mo"],
    ["Pendulum.mo", "Pendulum-3.mo"],
    ["Control/Balance.mo", "Control/Balance-2.mo"],
    ["v1.2/notes", "v1.2/notes-2"],
  ])
    assert.equal(freePath(asked, taken), free, asked);
});
