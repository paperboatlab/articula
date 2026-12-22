// One file's live text in a window, over collab's session: the text with this person's text history, the diagram history
// beside it (drawHistory.ts), and the window's presence for the file. The others' changes move both histories and are in
// neither.
import { history } from "@codemirror/commands";
import { ChangeSet, EditorState, type Text, Transaction } from "@codemirror/state";
import { fileTextHistory } from "@paperboatlab/collab/client";
import { type Break, formatted } from "@paperboatlab/collab/text";
import { DrawHistory } from "./drawHistory.ts";
import type { Link, LiveText } from "./types.ts";

/** `changes` without what each one writes again as it was, so that those line ends are not touched. */
function minimal(changes: ChangeSet, doc: Text) {
  const out: { from: number; to: number; insert: string }[] = [];
  changes.iterChanges((from, to, _a, _b, inserted) => {
    const was = doc.sliceString(from, to),
      now = inserted.toString();
    let head = 0;
    while (head < was.length && head < now.length && was[head] === now[head]) head++;
    let tail = 0;
    while (tail < was.length - head && tail < now.length - head && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
    out.push({ from: from + head, to: to - tail, insert: now.slice(head, now.length - tail) });
  });
  return ChangeSet.of(out, doc.length);
}

/** The line ends a drawing's change brings: a line it writes again keeps its end. New lines get the file's. */
function keptEnds(changes: ChangeSet, doc: Text, endings: string[]): Break[] {
  const breaks: Break[] = [];
  changes.iterChanges((from, to, at, _, inserted) => {
    const first = doc.lineAt(from).number,
      gone = doc.lineAt(to).number - first;
    for (let n = 0; n < Math.min(gone, inserted.lines - 1); n++)
      breaks.push([at + inserted.line(n + 1).to, endings[first - 1 + n]]);
  });
  return breaks;
}

export function liveText(path: string, { session, socket, close }: Link): LiveText & { close(): void } {
  const histories = (doc: Text) => ({
    // fileTextHistory: an undo of typing brings back the line ends the typing removed
    text: EditorState.create({ doc, extensions: [history(), fileTextHistory(session)] }),
    draws: new DrawHistory(doc, (line) => session.state.endings[line - 1]),
  });
  let { text, draws } = histories(session.state.editor.doc);
  const heard = new Set<() => void>();
  const changed = () => {
    for (const fn of heard) fn();
  };
  const joined = () => session.status().joined;
  /** A change that is no step of the text history: a drawing, taking one back, or another's. */
  const apply = (changes: ChangeSet) => {
    text = text.update({ changes, annotations: Transaction.addToHistory.of(false) }).state;
  };
  const send = (changes: ChangeSet, breaks: Break[] = []) => {
    session.edit(formatted(changes, breaks));
    changed();
  };
  const step = (back: ReturnType<DrawHistory["undo"]>) => {
    if (!back) return false;
    apply(back.changes);
    send(back.changes, back.breaks);
    return true;
  };
  const unwatch = session.watch(() => {
    const { editor, delta } = session.state;
    if (editor.doc.eq(text.doc)) return;
    if (delta && delta.length === text.doc.length && delta.apply(text.doc).eq(editor.doc)) {
      apply(delta);
      draws.other(delta);
    } else {
      // read from the file again: nothing says how it got there, so neither history can be kept
      ({ text, draws } = histories(editor.doc));
    }
    changed();
  });
  const unsubscribe = session.subscribe(changed);
  return {
    path,
    state: () => text,
    dispatch(spec) {
      if (!joined()) return;
      const tr = text.update(spec);
      text = tr.state;
      if (!tr.docChanged) return changed();
      draws.other(tr.changes);
      send(tr.changes);
    },
    draw(spec) {
      if (!joined()) return;
      const changes = minimal(text.changes(spec), text.doc);
      if (changes.empty) return;
      const breaks = keptEnds(changes, text.doc, session.state.endings);
      apply(changes);
      draws.draw(changes);
      send(changes, breaks);
    },
    undoDraw: () => joined() && step(draws.undo()),
    redoDraw: () => joined() && step(draws.redo()),
    text: () => session.text,
    status: () => session.status(),
    subscribe(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
    presence: {
      listenPresence: (fn) =>
        socket.listenPresence((frame) => {
          // no frame: the connection is gone, and everyone with it
          if (!frame || frame.path === path) fn(frame);
        }),
      publish: (data) => {
        const base = session.presenceBase;
        return !!base && socket.publish({ ...base, ...data });
      },
    },
    close() {
      unwatch();
      unsubscribe();
      heard.clear();
      close();
    },
  };
}
