// The menu bar (REBRAND "Menu bar"): File, Edit, View, the app's own menu (Model), Help.
import {
  EXAMPLES_TO_INSTALL,
  EXAMPLES_TO_INSTALL_LABEL,
  type Command,
  type CommandMenu,
  isEnabled,
  type SearchItem,
} from "@paperboatlab/ui";
import { COMMAND_WORDS } from "./searchWords.ts";

export const MENUS: CommandMenu[] = [
  { id: "file", label: "File" },
  { id: "edit", label: "Edit" },
  { id: "view", label: "View" },
  { id: "model", label: "Model" },
  { id: "help", label: "Help" },
];

/** What Ctrl K starts with, of what can run now: with a model open, a part, Simulate, the libraries and the guide. */
export const firstSteps = (items: SearchItem[]): string[] => {
  const can = (ids: string[]) => ids.filter((id) => items.some((it) => it.id === id && !it.disabled));
  const model = can(["Modelica.Electrical.Analog.Basic.Resistor", "simulate"]);
  return [...(model.length ? model : can(["file.new", "file.open"])), ...can(["libraries", "help"])];
};

// "Dark" says little on its own, away from its menu's heading
const inWords = (c: Command) => (c.id.startsWith("theme-") ? `Theme: ${c.label}` : c.label);

/** Ctrl K's commands: every command but the quiet ones, the examples' (menu "examples", in no menu) among them; those of
 *  packages you don't have (paperboat#296) under their own heading, each saying what Enter installs. A menu inside a
 *  menu (Export as, Import) is a row for each of its entries. */
export const commandItems = (commands: Command[]): SearchItem[] =>
  commands
    .filter((c) => !c.quiet)
    .flatMap((c): SearchItem[] => {
      const row: SearchItem = {
        id: c.id,
        label: inWords(c),
        alias: c.alias,
        description: c.description,
        group: c.group === EXAMPLES_TO_INSTALL ? EXAMPLES_TO_INSTALL_LABEL : c.menu === "help" ? "Help" : "Commands",
        icon: c.icon ?? "command",
        menu: MENUS.find((m) => m.id === c.menu)?.label,
        shortcut: c.shortcut,
        disabled: !isEnabled(c),
        why: c.why,
        first: c.first,
        run: c.run,
        ...(c.meta ? { detail: c.meta } : {}),
      };
      if (!c.sub) return [row];
      return c.sub.flatMap((e) =>
        typeof e === "object" && "run" in e
          ? [
              {
                ...row,
                ...COMMAND_WORDS[e.id],
                id: e.id,
                label: `${c.label} ${e.label}`,
                disabled: row.disabled || !!e.disabled,
                why: row.disabled ? c.why : e.why,
                run: e.run,
              },
            ]
          : [],
      );
    });
