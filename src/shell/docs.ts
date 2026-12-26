// Articula's help ids and its way into the docs (paperboat-ui docs/export.md): every panel, page and dialog has a
// stable id. F1 with the focus in one opens the docs window at its page, on the docs the build made of docs/ and the
// server serves at /docs/ (scripts/build.ts), so it needs no connection; on a part of the diagram, a class in the
// Library or a name in the text, F1 is the class's documentation (shell/f1.ts). A message's Learn more opens the
// window at its entry in Messages. `npm run docs:export` writes INTERFACE and the catalogue (src/messages.ts) to
// docs/export/help-ids.json.
import { appDocs, describe, type GuidePage, guideItems } from "@paperboatlab/ui";
import type { HelpEntry } from "@paperboatlab/ui/export";
import { MESSAGES } from "../messages.ts";
import { classAt } from "./f1.ts";

declare const __DOCS__: string; // scripts/build.ts: a release's version, else "next" (Learn more's address)
declare const __GUIDE__: GuidePage[]; // scripts/build.ts: the pages in docs/

/** The app's name in the docs' URLs. */
export const APP = "articula";

/** Every panel, page and dialog, by its help id, in window order: the Start page, then the window left to right (the
 *  rail's two tabs, the bay's notices, the model, its notch, Simulate, Variables), then the dialogs.
 *  `HELP.<name>` is what the page uses. */
export const INTERFACE = [
  { id: "articula.page.start", kind: "page", title: "Start" },
  { id: "articula.panel.files", kind: "panel", title: "Files" },
  { id: "articula.panel.library", kind: "panel", title: "Library" },
  { id: "articula.panel.example-banner", kind: "panel", title: "Example banner" },
  { id: "articula.panel.model-needs", kind: "panel", title: "The model's libraries" },
  { id: "articula.panel.stage", kind: "panel", title: "The model: diagram, icon, 3D and text" },
  { id: "articula.panel.notch", kind: "panel", title: "Simulate and check (the notch)" },
  { id: "articula.panel.board", kind: "panel", title: "Board" },
  { id: "articula.panel.simulate", kind: "panel", title: "Simulate" },
  { id: "articula.panel.variables", kind: "panel", title: "Variables" },
  { id: "articula.dialog.search", kind: "dialog", title: "Search (Ctrl K)" },
  { id: "articula.dialog.settings", kind: "dialog", title: "Settings" },
  { id: "articula.dialog.about", kind: "dialog", title: "About Articula" },
  { id: "articula.dialog.help", kind: "dialog", title: "Help" },
  { id: "articula.dialog.console", kind: "dialog", title: "Console" },
  { id: "articula.dialog.new-model", kind: "dialog", title: "New model" },
  { id: "articula.dialog.new-class", kind: "dialog", title: "New class" },
  { id: "articula.dialog.new-package", kind: "dialog", title: "New package" },
  { id: "articula.dialog.duplicate", kind: "dialog", title: "Duplicate a class" },
  { id: "articula.dialog.rename", kind: "dialog", title: "Rename a class" },
  { id: "articula.dialog.extend", kind: "dialog", title: "Duplicate or extend a library class" },
  { id: "articula.dialog.component", kind: "dialog", title: "A part's parameters" },
  { id: "articula.dialog.load-library", kind: "dialog", title: "Load a Modelica library" },
  { id: "articula.dialog.libraries", kind: "dialog", title: "Modelica libraries" },
  { id: "articula.dialog.simulation-setup", kind: "dialog", title: "Simulation setup" },
  { id: "articula.dialog.transfer", kind: "dialog", title: "Export and import" },
  { id: "articula.dialog.replace-file", kind: "dialog", title: "Replace a file?" },
  { id: "articula.dialog.trash", kind: "dialog", title: "Trash" },
  { id: "articula.dialog.open-local", kind: "dialog", title: "Open a model" },
  { id: "articula.dialog.open-from-hub", kind: "dialog", title: "Open from the hub" },
  { id: "articula.dialog.save-to-hub", kind: "dialog", title: "Save as, in the hub" },
  { id: "articula.dialog.export-to-hub", kind: "dialog", title: "Where an export goes, in the hub" },
  { id: "articula.dialog.typed-path", kind: "dialog", title: "Type a path" },
  { id: "articula.dialog.copy-example", kind: "dialog", title: "Copy the example to a folder" },
  { id: "articula.dialog.choose-folder", kind: "dialog", title: "Choose a folder" },
  { id: "articula.dialog.make-package", kind: "dialog", title: "Make a package" },
  { id: "articula.dialog.unsaved", kind: "dialog", title: "Save changes?" },
  { id: "articula.dialog.example-offer", kind: "dialog", title: "Open an example of a package you don't have" },
  { id: "articula.dialog.msl-offer", kind: "dialog", title: "Install the Modelica Standard Library" },
  { id: "articula.dialog.app-switcher", kind: "dialog", title: "Switch app" },
  { id: "articula.dialog.server-gone", kind: "dialog", title: "Articula stopped" },
] as const satisfies readonly HelpEntry[];

/** What F1 does, for its entry in Settings › Shortcuts and keys.json. */
export const F1_DOES =
  "On a part of the diagram, a class in the Library or a name in the text: the class's documentation. On a panel or dialog: the docs window at its page. With nothing focused: shows or hides the docs";

/** The ids by name (`HELP.files`), a catalogue message as a toast with Learn more (`toast`; `news` for one said
 *  elsewhere; `failed`, which keeps the server's message when the error names one), the docs window (`docsWindow`,
 *  `openDocs`) and F1 (`f1Key(help)`: the docs window at the page of the panel or dialog with the focus, shown or
 *  hidden with nothing focused; on a class, `help`): the kit's appDocs. */
/** Words with their keys as this machine shows them: "Ctrl S" is "⌘ S" on a Mac (the kit's describe). The catalogue,
 *  the Files tree's empty words and Make's why keep the registry's form, which the docs show and node tests read. */
export const keyWords = (text: string) => text.replace(/\bCtrl\b/g, () => describe("Ctrl"));
const SHOWN = MESSAGES.map((m: { title: string; detail?: string }) => ({
  ...m,
  title: keyWords(m.title),
  ...(m.detail !== undefined ? { detail: keyWords(m.detail) } : {}),
})) as unknown as typeof MESSAGES;

const docs = appDocs({
  app: APP,
  version: typeof __DOCS__ === "string" ? __DOCS__ : undefined,
  ids: INTERFACE,
  messages: SHOWN,
  keep: (el) => classAt(el) !== undefined,
});
export const { HELP, docsAt, docsUrl, toast, news, failed, f1Key, openDocs, docsWindow, guideHelp } = docs;

/** Ctrl K's rows for the guide's pages. */
export const GUIDE_ITEMS = guideItems(typeof __GUIDE__ === "object" ? __GUIDE__ : [], docs.openPage);
