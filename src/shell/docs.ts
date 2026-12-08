// Articula's help ids and its way into the docs (paperboat-ui docs/export.md): every panel, page and dialog has a
// stable id; F1 with the focus in one opens its page in the docs' Interface reference (on the model itself, the
// diagram or the text, F1 stays the class's documentation), and a message's Learn more its entry in Messages, both at
// the docs of the version running (`next` for a build that isn't a release: __DOCS__, scripts/build.ts).
// `npm run docs:export` writes INTERFACE and the catalogue (src/messages.ts) to docs/export/help-ids.json.
import { helpAtFocus, helpUrl, messageToast, type DocsAt, type ToastNews } from "@paperboatlab/ui";
import type { HelpEntry } from "@paperboatlab/ui/export";
import { messageSpec, type MessageId, type Said, type Values } from "../messages.ts";

declare const __DOCS__: string;   // scripts/build.ts: a release's version, else "next"

/** The app's name in the docs' URLs. */
export const APP = "articula";

/** Every panel, page and dialog, by its help id, in window order: the Start page, then the window left to right (the
 *  rail's two tabs, the bay's notices, the model, its notch, Simulate, the Variables sheet), then the dialogs.
 *  `HELP.<name>` is what the page uses. */
export const INTERFACE = [
  { id: "articula.page.start", kind: "page", title: "Start" },
  { id: "articula.panel.files", kind: "panel", title: "Files" },
  { id: "articula.panel.library", kind: "panel", title: "Library" },
  { id: "articula.panel.example-banner", kind: "panel", title: "Example banner" },
  { id: "articula.panel.model-needs", kind: "panel", title: "The model's libraries" },
  { id: "articula.panel.stage", kind: "panel", title: "The model: diagram, icon, 3D and text" },
  { id: "articula.panel.notch", kind: "panel", title: "Simulate and check (the notch)" },
  { id: "articula.panel.simulate", kind: "panel", title: "Source and Simulate" },
  { id: "articula.panel.variables", kind: "panel", title: "Variables (the interface sheet)" },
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
  { id: "articula.dialog.connect-hub", kind: "dialog", title: "Connect to a hub" },
  { id: "articula.dialog.new-hub", kind: "dialog", title: "New hub" },
  { id: "articula.dialog.open-from-hub", kind: "dialog", title: "Open from the hub" },
  { id: "articula.dialog.save-to-hub", kind: "dialog", title: "Save as, in the hub" },
  { id: "articula.dialog.export-to-hub", kind: "dialog", title: "Where an export goes, in the hub" },
  { id: "articula.dialog.typed-path", kind: "dialog", title: "Type a path" },
  { id: "articula.dialog.copy-example", kind: "dialog", title: "Copy the example to a folder" },
  { id: "articula.dialog.choose-folder", kind: "dialog", title: "Choose a folder" },
  { id: "articula.dialog.make-package", kind: "dialog", title: "Make a package" },
  { id: "articula.dialog.unsaved", kind: "dialog", title: "Save changes?" },
  { id: "articula.dialog.example-offer", kind: "dialog", title: "Open an example of a package you don't have" },
  { id: "articula.dialog.app-switcher", kind: "dialog", title: "Switch app" },
  { id: "articula.dialog.server-gone", kind: "dialog", title: "Articula stopped (another took its place)" },
] as const satisfies readonly HelpEntry[];

type Name<T extends string> = T extends `articula.${string}.${infer N}` ? N : never;
/** The ids by their last part: `HELP.files` is "articula.panel.files". */
export const HELP = Object.fromEntries(INTERFACE.map((e) => [e.id.split(".")[2], e.id])) as { [E in (typeof INTERFACE)[number] as Name<E["id"]>]: E["id"] };

/** The version of the docs this Articula opens: a release's own, else "next". */
export const DOCS_VERSION = typeof __DOCS__ === "string" && __DOCS__ ? __DOCS__ : "next";

/** Articula's docs, at this version: what F1 (the kit's helpAtFocus), Learn more and the kit's DocsScope open. */
export const docsAt = (): DocsAt => ({ app: APP, version: DOCS_VERSION });

/** The docs' page for a help id, at this version's docs. */
export const docsUrl = (id: string) => helpUrl(APP, DOCS_VERSION, id);

/** Where F1 stays the class's documentation (Help on the part or the selected text): the model's diagram and text. */
export const keepsF1 = (el: Element) => !!el.closest(".stage");

/** The window's F1 (a keydown listener; Help… in a menu or Ctrl K always opens Help): the docs' page of the panel or
 *  dialog with the focus (its help id, the kit's helpAtFocus); on the model itself, or with nothing focused, `help`:
 *  Help with the class's documentation. */
export const f1Key = (help: () => void) => (e: KeyboardEvent) => {
  if (e.key !== "F1" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  helpAtFocus(docsAt(), help, keepsF1);
};

/** What F1 does, for its entry in Settings › Shortcuts and keys.json. */
export const F1_DOES = "On the model (its diagram or text): Help with the class's documentation. On a panel or dialog: its page in the Interface reference. Elsewhere: Help";

/** A catalogue message as a toast, its words filled in and Learn more on its page. */
export const toast = (id: MessageId, params: Values = {}): ToastNews => messageToast(messageSpec(id)!, params, docsAt());

/** A message said elsewhere (its words filled in: an export's), as a toast with Learn more. */
export const news = (s: Said): ToastNews => ({ ...toast(s.id), title: s.title, ...(s.detail !== undefined ? { detail: s.detail } : {}) });

/** A failure as a toast of a catalogue message (`{error}`: its words); Learn more is the server's message when it
 *  sent one (its id), else this one's. */
export const failed = (id: MessageId, e: unknown, params: Values = {}): ToastNews => {
  const err = e as Error & { help?: string };
  return { ...toast(id, { ...params, error: err?.message ?? String(e) }), ...(err?.help ? { help: err.help } : {}) };
};
