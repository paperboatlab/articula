// What comes from outside into the Text view, a guest's save say, is no step of Ctrl Z. A step, or a redo, that would
// change a line which came in changed, or take what lies around lines which came in whole, would cut into those words:
// it goes, and all before it with it.
import { historyField, redo, undo } from "@codemirror/commands";
import { merge3 } from "@paperboatlab/collab/merge";
import { mergeSpec, mergeView } from "@paperboatlab/collab/merge/view";
import type { ChangeSpec, StateCommand, Text, Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { fileText } from "@paperboatlab/ui/editor";

/** Lines of a text, from the start of the first to the end of the last. */
type Lines = [number, number];

/** The lines of `doc` that putting `insert` in the place of [from, to) changes or takes; none where whole lines only
 *  come in between others. */
function touched(doc: Text, from: number, to: number, insert: string): Lines | undefined {
  const a = doc.lineAt(from),
    b = doc.lineAt(to);
  // whole lines, each with the break after it
  if (from === a.from && to === b.from && (!insert || insert.endsWith("\n")))
    return from === to ? undefined : [from, to - 1];
  // or with the break before it, as up to the last line, which has none
  if (from === a.to && to === b.to && (!insert || insert.startsWith("\n")))
    return from === to ? undefined : [from + 1, to];
  return [a.from, b.to];
}

/** The text of a file before and after something was written into it. */
export type Wrote = { was: string; now: string };

/** The view's text comes to what its file holds by now, words typed here and not saved staying in it: `saved` is what
 *  the file held when last read, `disk` what it holds, and `wrote` what this window wrote into it from another view
 *  since. That is a step of Ctrl Z, as what is typed here is; what anybody else wrote is none. */
export function bring(view: EditorView, saved: string, disk: string, wrote: Wrote[]) {
  const texts: [string, boolean][] = [];
  for (const { was, now } of wrote) texts.push([was, false], [now, true]);
  texts.push([disk, false]);
  let base = saved;
  for (const [next, own] of texts) {
    const { text } = merge3(base, fileText(view.state), next);
    if (own) mergeView(view, text, true);
    else takeIn(view, text);
    base = next;
  }
}

/** `text`, which came from outside, in the place of the view's: only the lines that differ, and no step of Ctrl Z. */
export function takeIn(view: EditorView, text: string) {
  const spec = mergeSpec(view.state, text, false);
  if (!spec) return;
  forgetSteps(view, spec.changes);
  view.dispatch(spec);
}

/** Takes out of `view`'s history the steps that would cut into what `changes` puts in, and those before them. */
function forgetSteps(view: EditorView, changes: ChangeSpec) {
  const history = view.state.field(historyField, false) as { done: unknown[]; undone: unknown[] } | undefined;
  if (!history) return;
  const theirs: Lines[] = [];
  const came: number[] = []; // where whole lines came in between others
  view.state.changes(changes).iterChanges((from, to, _from, _to, insert) => {
    const lines = touched(view.state.doc, from, to, insert.toString());
    if (lines) theirs.push(lines);
    else came.push(from);
  });
  if (!theirs.length && !came.length) return;
  const sides: [StateCommand, "done" | "undone"][] = [
    [undo, "done"],
    [redo, "undone"],
  ];
  // each step, the newest first, is taken back on a copy of the text, to see which lines it would change
  for (const [back, side] of sides) {
    let state = view.state,
      lines = theirs,
      places = came;
    for (;;) {
      const left = (state.field(historyField) as typeof history)[side].length;
      let step: Transaction | undefined;
      back({ state, dispatch: (tr) => (step = tr) });
      if (!step) break;
      let cuts = false;
      step.changes.iterChanges((from, to, _from, _to, insert) => {
        const mine = touched(state.doc, from, to, insert.toString());
        if (mine && lines.some(([a, b]) => mine[0] <= b && a <= mine[1])) cuts = true;
        // taking what lies on both sides of their lines would join what is left, their words with it
        if (places.some((at) => from < at && at < to)) cuts = true;
      });
      // CodeMirror has no call that drops old steps: they are cut off its list
      if (cuts) {
        history[side].splice(0, left);
        break;
      }
      const { changes } = step;
      lines = lines.map(([a, b]) => {
        const from = changes.mapPos(a, 1);
        return [from, Math.max(from, changes.mapPos(b, -1))];
      });
      places = places.map((at) => changes.mapPos(at, -1)); // theirs stays before what a step puts back there
      state = step.state;
    }
  }
}

/** Every step goes: the person chose what came from outside over their own. */
export function forgetAllSteps(view: EditorView) {
  const history = view.state.field(historyField, false) as { done: unknown[]; undone: unknown[] } | undefined;
  history?.done.splice(0);
  history?.undone.splice(0);
}
