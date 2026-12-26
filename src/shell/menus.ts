// The menu bar (REBRAND "Menu bar"): File, Edit, View, the app's own menu (Model), Help.
import { type Command, type CommandMenu, commandItems, firstSteps, type SearchItem } from "@paperboatlab/ui";

export const MENUS: CommandMenu[] = [
  { id: "file", label: "File" },
  { id: "edit", label: "Edit" },
  { id: "view", label: "View" },
  { id: "model", label: "Model" },
  { id: "help", label: "Help" },
];

/** What Ctrl K starts with, of what can run now: with a model open, a part and Simulate, else the ways to one; then the
 *  libraries and the guide. */
export const startWith = (items: SearchItem[]): string[] => {
  const model = firstSteps(["Modelica.Electrical.Analog.Basic.Resistor", "simulate"], items);
  return [
    ...(model.length ? model : firstSteps(["file.new", "file.open"], items)),
    ...firstSteps(["libraries", "help.docs"], items),
  ];
};

/** Ctrl K's rows of the commands. */
export const commandRows = (commands: Command[]): SearchItem[] =>
  commandItems(commands, MENUS, {
    // "Dark" says little on its own, away from its menu's heading
    label: (c) => (c.id.startsWith("theme-") ? `Theme: ${c.label}` : undefined),
  });
