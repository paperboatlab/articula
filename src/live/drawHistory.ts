// This person's diagram history in a live text: CodeMirror's `history()` in a state of its own, which takes drawings as
// its steps and every other change as a change to move them by. A step is taken back only while the lines it changed are
// as it left them.
import { history, invertedEffects, isolateHistory, redo, undo } from "@codemirror/commands";
import { ChangeSet, EditorState, MapMode, StateEffect, type Text, Transaction } from "@codemirror/state";
import type { Break } from "@paperboatlab/collab/text";

/** Whole lines a step changed, in the text right after it: they hold `now` and held `was`, whose lines ended with
 *  `ends` in the file. */
type Lines = { from: number; to: number; now: string; was: string; ends: string[] };

/** The file's end of a line (from 1) as the text is now. */
type EndOf = (line: number) => string;

const changedLines = StateEffect.define<Lines[]>({
  map: (lines, mapping) =>
    lines.map((l) => {
      // what others write before or after the lines stays outside them; an emptied place stays ahead of it, and is
      // lost with the text around it
      const empty = l.from === l.to;
      const from = mapping.mapPos(l.from, empty ? -1 : 1, empty ? MapMode.TrackDel : MapMode.Simple);
      if (from === null) return { ...l, from: 1, to: 0 };
      return { ...l, from, to: mapping.mapPos(l.to, -1) };
    }),
});

const rows = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const lineEnd = (doc: Text, pos: number) => Math.min(doc.lineAt(pos).to + 1, doc.length);
const startsLine = (doc: Text, at: number) => doc.lineAt(at).from === at;

/** The whole lines `changes` replaced in `before`, at `at`, and as they are in `after`. */
function linesOf(changes: ChangeSet, before: Text, after: Text, endOf?: EndOf) {
  const spans: { a: number; b: number; c: number; d: number }[] = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    // a change of whole lines is taken as it is: with the line after it, lines the same as that one couldn't be told
    // from it, and what another put before a step's lines would be read as put among them (#629)
    const whole =
      startsLine(before, fromA) && startsLine(before, toA) && startsLine(after, fromB) && startsLine(after, toB);
    const a = before.lineAt(fromA).from,
      b = whole ? toA : lineEnd(before, toA),
      d = whole ? toB : lineEnd(after, toB);
    const last = spans.at(-1);
    if (last && a < last.b) {
      last.b = Math.max(last.b, b);
      last.d = Math.max(last.d, d);
    } else spans.push({ a, b, c: after.lineAt(fromB).from, d });
  });
  const lines = spans.map(({ a, b, c, d }) => {
    const was = rows(before.sliceString(a, b)),
      now = rows(after.sliceString(c, d));
    // lines that are the same on both sides are not the step's: others may change them
    let head = 0;
    while (head < was.length && head < now.length && was[head] === now[head]) head++;
    let tail = 0;
    while (tail < was.length - head && tail < now.length - head && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
    // what is the same is the same length on both sides
    const skip = now.slice(0, head).join("").length,
      kept = now.slice(head, now.length - tail).join("");
    return {
      at: a + skip,
      from: c + skip,
      to: c + skip + kept.length,
      now: kept,
      was: was.slice(head, was.length - tail).join(""),
      ends: [] as string[],
    };
  });
  const changed = lines.filter((l) => l.was !== l.now);
  if (endOf)
    for (const l of changed) {
      const first = before.lineAt(l.at).number;
      l.ends = Array.from(l.was.matchAll(/\n/g), (_, n) => endOf(first + n));
    }
  return changed;
}

/** The lines are still the step's: the same text, still whole lines, and what goes back ends where a line may. */
function holds(doc: Text, { from, to, now, was }: Lines) {
  if (from > to || to > doc.length || doc.sliceString(from, to) !== now) return false;
  if (!startsLine(doc, from)) return false;
  return to === doc.length || (startsLine(doc, to) && (!was || was.endsWith("\n")));
}

/** A step of its own that changes nothing. Recording one drops the redo list, which is the only way `history()` has
 *  to forget a step it has just popped. */
const letGo = StateEffect.define<null>();

const steps = (endOf: EndOf) => [
  history(),
  invertedEffects.of((tr) =>
    tr.docChanged
      ? [changedLines.of(linesOf(tr.changes, tr.startState.doc, tr.newDoc, endOf))]
      : tr.effects.filter((e) => e.is(letGo)),
  ),
];

export class DrawHistory {
  private state: EditorState;
  /** `endOf` is asked while a step is made, before its change is sent. */
  constructor(doc: Text, endOf: EndOf) {
    this.state = EditorState.create({ doc, extensions: steps(endOf) });
  }
  /** The text as this history has it. */
  get doc() {
    return this.state.doc;
  }
  /** Comes back to the steps as they are now, for a step that turns out to be none; `other` then moves them to the
   *  text as it is by then. */
  mark() {
    const { state } = this;
    return () => {
      this.state = state;
    };
  }
  /** A drawing: one step. */
  draw(changes: ChangeSet) {
    this.state = this.state.update({ changes, annotations: isolateHistory.of("full") }).state;
  }
  /** Any other change of the text: the steps move with it. They move by whole lines, so that a line someone puts
   *  before a step's lines stays before them however their editor wrote the change. */
  other(changes: ChangeSet) {
    const { doc } = this.state;
    const byLine = linesOf(changes, doc, changes.apply(doc)).map(({ at, now, was }) => ({
      from: at,
      to: at + was.length,
      insert: now,
    }));
    this.state = this.state.update({ changes: byLine, annotations: Transaction.addToHistory.of(false) }).state;
  }
  /** What takes the last drawing back, with the line ends it brings, or null. */
  undo() {
    return this.step(undo);
  }
  redo() {
    return this.step(redo);
  }
  /** Whether there is a drawing for `command` (undo or redo) to go to, past the steps that change nothing. */
  has(command: typeof undo) {
    for (let state = this.state; ; ) {
      let tr: Transaction | undefined;
      command({
        state,
        dispatch: (next) => {
          tr = next;
        },
      });
      if (!tr) return false;
      if (tr.effects.some((e) => e.is(changedLines) && e.value.length)) return true;
      state = tr.state;
    }
  }
  private step(command: typeof undo): { changes: ChangeSet; breaks: Break[] } | null {
    for (;;) {
      let tr: Transaction | undefined;
      command({
        state: this.state,
        dispatch: (next) => {
          tr = next;
        },
      });
      if (!tr) return null;
      const { doc } = this.state;
      const lines = tr.effects.flatMap((e) => (e.is(changedLines) ? e.value : []));
      if (lines.every((l) => holds(doc, l))) {
        const back = ChangeSet.of(
          lines.map((l) => ({ from: l.from, to: l.to, insert: l.was })),
          doc.length,
        );
        if (back.apply(doc).eq(tr.newDoc)) {
          this.state = tr.state;
          // no lines: a drawing that changed nothing, or one already let go. On to the one before.
          if (!lines.length) continue;
          const breaks = lines.flatMap(({ from, was, ends }) => {
            const at = back.mapPos(from, -1);
            return Array.from(was.matchAll(/\n/g), (end, n): Break => [at + end.index, ends[n]]);
          });
          return { changes: tr.changes, breaks };
        }
      }
      // someone changed those lines: this step can never be taken, so it is let go and older ones stay within reach
      const put = tr.state.update({
        changes: tr.changes.invert(doc),
        annotations: Transaction.addToHistory.of(false),
      }).state;
      this.state = put.update({ effects: letGo.of(null), annotations: isolateHistory.of("full") }).state;
      return null;
    }
  }
}
