// The menu bar (REBRAND "Menu bar"): File, Edit, View, the app's own menu (Model), Help.
import {
  EXAMPLES_TO_INSTALL,
  EXAMPLES_TO_INSTALL_LABEL,
  type Command,
  type CommandMenu,
  type SearchItem,
} from "@paperboatlab/ui";

export const MENUS: CommandMenu[] = [
  { id: "file", label: "File" },
  { id: "edit", label: "Edit" },
  { id: "view", label: "View" },
  { id: "model", label: "Model" },
  { id: "help", label: "Help" },
];

/** Ctrl K's Commands: every command but the quiet ones, the examples' (menu "examples", in no menu) among them; those of
 *  packages you don't have (paperboat#296) under their own heading, each saying what Enter installs. */
export const commandItems = (commands: Command[]): SearchItem[] =>
  commands
    .filter((c) => !c.quiet)
    .map((c) => ({
      id: c.id,
      label: c.label,
      alias: c.alias,
      description: c.description,
      first: c.first,
      menu: MENUS.find((m) => m.id === c.menu)?.label,
      group: c.group === EXAMPLES_TO_INSTALL ? EXAMPLES_TO_INSTALL_LABEL : "Commands",
      scope: "Commands",
      shortcut: c.shortcut,
      disabled: c.enabled === false,
      why: c.why,
      run: c.run,
      ...(c.meta ? { detail: c.meta } : {}),
    }));
