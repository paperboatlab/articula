// What was changed since the file was saved, and what each save before that wrote: a save makes the changes in the file's
// own text, and an undo of something saved goes back to the text the file had before that save (#624).

import type { IconEdit } from "../live/draw.ts";
import type { Xy } from "../model/types.ts";
import type { Back, Edited } from "./diff.ts";

/** A graphic of the model's own Diagram, as the server's set_graphic takes it: a new one at (x, y), in the diagram's
 *  units, or a change of the one at the place `at` whose words are `was`: moved `by`, with other corners or `points`,
 *  another `text`, or the words `now` (null: taken away; with no `was`: put in there). */
export type GraphicEdit =
  | { tool: "text" | "rect" | "line"; x: number; y: number }
  | ({ at: number; was: string | null } & GraphicChange);
export type GraphicChange = { by: Xy } | { points: Xy[] } | { text: string } | { now: string | null };
/** Many changes of the diagram as the server's set_diagram takes them, in one write: the calls that move its parts and
 *  draw its wires, then changes of its graphics. */
export type DiagramEdit = { exprs: string[]; graphics: GraphicEdit[] };

/** A change omc holds and the file doesn't: an edit, one of a graphic of the diagram, an arrangement of the diagram, the
 *  icon as drawn, what an undo put back that the file's own text doesn't know. */
export type Step =
  | { expr: string }
  | { graphic: GraphicEdit }
  | { diagram: DiagramEdit }
  | { icon: IconEdit }
  | { back: Omit<Back, "of" | "changes"> & Pick<Edited, "was" | "after"> };

/** A save: what it wrote of this window's, and the names the server gave the file's texts before and after it. */
export type Saved = { steps: Step[]; was: string; now: string };

/** `since`: an undo went back past that save, and `steps` are made in the text the file had before it. `idle`: steps
 *  before them that came to nothing together, as a value typed and the old one typed again. */
export type Journal = { steps: Step[]; since?: Saved; idle?: Step[] };

/** What an edit added to the journal, and what it took out of it: an undo of it does the reverse. */
export type Change = { sent: Step[]; took: Step[] };

/** `steps` as the server makes them in the file's own text, for an edit or a save after them. The last move of each part
 *  says where it stands: one that was undone changes nothing. */
function calls(steps: Step[]): (string | object)[] {
  const last = new Map<Step | string, string | object>();
  for (const step of steps) {
    const key = ("expr" in step && /^updateComponent\(\w+,/.exec(step.expr)?.[0]) || step;
    last.delete(key);
    last.set(key, "expr" in step ? step.expr : "back" in step ? step.back : step);
  }
  return [...last.values()];
}

/** `journal` as the server makes it in the file's text. `saves`: the ones before it, the last one last. */
export function callsOf({ steps, since }: Journal, saves: Saved[]): (string | object)[] {
  return since ? [{ on: since.was, file: saves.at(-1)!.now, calls: calls(steps) }] : calls(steps);
}

/** The journal once `changes`, the last one first, are taken back, and what that does to it; null when it isn't known. */
export function takenBack(
  { steps, since, idle = [] }: Journal,
  saves: Saved[],
  changes: Change[],
): { journal: Journal; did: Change } | null {
  let at = since ? saves.indexOf(since) : saves.length;
  if (at < 0) return null;
  let had = steps;
  for (const { sent, took } of changes) {
    while (!sent.every((step) => steps.includes(step))) {
      if (!at && !idle.length) return null;
      const before = idle.length ? idle : saves[--at]!.steps;
      idle = [];
      [had, steps] = [
        [...before, ...had],
        [...before, ...steps],
      ];
    }
    steps = [...steps.filter((step) => !sent.includes(step)), ...took];
  }
  const less = (all: Step[], some: Step[]) => all.filter((step) => !some.includes(step));
  return { journal: { steps, since: saves[at], idle }, did: { sent: less(steps, had), took: less(had, steps) } };
}

/** The journal where the model is again what the file says. */
export const atRest = ({ steps, since, idle = [] }: Journal): Journal => ({
  steps: [],
  idle: since ? [] : [...idle, ...steps],
});

/** `saves` with the one that wrote `journal`. What others wrote into the file since the last one ends what is known: a
 *  text from before that would take it out again. */
export function withSave(journal: Journal, saves: Saved[], was: string, now: string): Saved[] {
  const { since, idle = [] } = journal;
  const steps = [...idle, ...journal.steps];
  if (saves.length && saves.at(-1)!.now !== was) return since ? [] : [{ steps, was, now }];
  const before = since ? saves.slice(0, saves.indexOf(since)) : saves;
  return [...before, { steps, was: since?.was ?? was, now }].slice(-50);
}
