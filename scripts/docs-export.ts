// npm run docs:export [-- --check]: what the docs build reads (paperboat-ui docs/export.md), from the code Articula
// runs: the help ids (src/shell/docs.ts and the catalogue), the keys and Ctrl K commands (src/shell/commands.ts, with
// nothing open), the settings Articula shows (the kit's schema) and the messages (src/messages.ts, then the kit's),
// written to docs/export/ and committed; and the server's words, server/include/articula/said.hpp, from the
// catalogue's `server` messages, so the C++ says them as the catalogue does. --check (CI): fails when a file differs
// from what the code makes now, is missing or is left over, and writes nothing. The kit bundles the page's modules
// (esbuild), as the browser gets them, and writes or checks the files.
import fs from "node:fs";
import path from "node:path";
import { runDocsExport } from "@paperboatlab/ui/export/files";

const root = path.join(import.meta.dirname, "..");

const entry = `
import { KIT_MESSAGES } from "@paperboatlab/ui";
import { docsExport } from "@paperboatlab/ui/export";
import { DEFAULT_EDITOR_SETTINGS } from "@paperboatlab/ui/editor";
import { MENUS, articulaCommands } from "./src/shell/commands.ts";
import { screenshotCommands } from "@paperboatlab/ui/annotate";
import { APP, INTERFACE } from "./src/shell/docs.ts";
import { MESSAGES } from "./src/messages.ts";
import { exportKinds, importKinds } from "./src/transfer/Transfer.tsx";
const version = JSON.parse(${JSON.stringify(fs.readFileSync(path.join(root, "package.json"), "utf8"))}).version;
const none = () => {};
const on = new Proxy({}, { get: () => none });
// a window with nothing open: what each command is called and needs then; the model's views as a model has them
const commands = articulaCommands({
  place: null, model: false, hubs: true, recent: [], chosen: 0, makeWhy: "", stationWhy: "",
  exportKinds: exportKinds({ run: null }), importKinds: importKinds(),
  undo: { files: false, undo: "Undo", redo: "Redo", canUndo: false, canRedo: false },
  editor: DEFAULT_EDITOR_SETTINGS, setEditor: none, messages: 0, consoleShown: false, messagesShown: false, running: false,
  stages: [{ value: "diagram", label: "Diagram", hint: "" }, { value: "icon", label: "Icon", hint: "" }, { value: "3d", label: "3D", hint: "" }, { value: "text", label: "Text", hint: "" }],
  stage: "diagram", view: "flat", focus: "split", shown: () => true, focusMode: { on: false, onToggle: none }, theme: "system", examples: [],
  tabs: { current: null, preview: null }, on,
}).concat(screenshotCommands({ onAnnotate: none, onCopy: none, onRetake: none })); // the kit's, as App.tsx adds them
export const files = docsExport({ app: APP, version, commands, menus: MENUS, ids: [...INTERFACE],
  messages: [...MESSAGES], kitMessages: KIT_MESSAGES, pages: { articula: "Articula" } });
`;
// the C++ server's words, from the catalogue's `server` messages (the kit's cppMessages): checked with the rest
const cpp = { file: "server/include/articula/said.hpp", namespace: "articula", source: "src/messages.ts" };
process.exit(await runDocsExport({ root, entry, cpp }));
