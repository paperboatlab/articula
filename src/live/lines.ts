// Changes of a text as lines: what a drawing changes, and whether another's change may stand beside it.
import { diff } from "@codemirror/merge";
import { ChangeSet, type Text } from "@codemirror/state";

/** What makes `a` into `b`, by whole lines: those between two changes are nobody's change. */
export function between(a: Text, b: Text) {
  // each line as a letter, the same for the same line: a comparison of two texts then compares lines
  const letters = new Map<string, string>();
  const read = (doc: Text) => {
    const lines = doc.toString().match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const at = [0];
    for (const line of lines) {
      at.push(at.at(-1)! + line.length);
      if (!letters.has(line)) letters.set(line, String.fromCharCode(letters.size + 1));
    }
    return { at, word: lines.map((line) => letters.get(line)).join("") };
  };
  const [was, now] = [read(a), read(b)];
  if (letters.size > 0xd000) return ChangeSet.of({ from: 0, to: a.length, insert: b }, a.length); // past the letters
  return ChangeSet.of(
    diff(was.word, now.word).map((c) => ({
      from: was.at[c.fromA]!,
      to: was.at[c.toA]!,
      insert: b.slice(now.at[c.fromB]!, now.at[c.toB]!),
    })),
    a.length,
  );
}

/** The lines of `doc` that `change` writes in, and whether it adds or takes out any. */
function lines(change: ChangeSet, doc: Text) {
  const spans: [number, number][] = [];
  let counts = false;
  change.iterChanges((from, to, _a, _b, insert) => {
    const first = doc.lineAt(from),
      last = doc.lineAt(to);
    // whole lines for whole lines: the one that begins where it ends is left as it is
    const whole = first.from === from && last.from === to && (!insert.length || insert.line(insert.lines).length === 0);
    spans.push([first.number, last.number - (whole ? 1 : 0)]);
    counts ||= insert.lines - 1 !== last.number - first.number;
  });
  return { spans, counts };
}

/** Whether two changes of `doc` can't both stand: they write in a line they share, or both add or take out lines, as two
 *  parts added or taken out do, or a wire to a part that goes. */
export function meet(a: ChangeSet, b: ChangeSet, doc: Text) {
  const [x, y] = [lines(a, doc), lines(b, doc)];
  return (x.counts && y.counts) || x.spans.some(([a, b]) => y.spans.some(([c, d]) => a <= d && c <= b));
}
