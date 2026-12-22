// One file's live text in a window, over collab's session: the text with this person's text history, the diagram history
// beside it (drawHistory.ts), and the window's presence for the file. The others' changes move both histories and are in
// neither.
import { history } from "@codemirror/commands";
import { type ChangeSet, EditorState, type Text, Transaction } from "@codemirror/state";
import { DrawHistory } from "./drawHistory.ts";
import type { Link, LiveText } from "./types.ts";

const histories = (doc: Text) => ({
  text: EditorState.create({ doc, extensions: history() }),
  draws: new DrawHistory(doc),
});

export function liveText(path: string, { session, socket, close }: Link): LiveText & { close(): void } {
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
  const send = (changes: ChangeSet) => {
    session.edit(changes);
    changed();
  };
  const step = (changes: ChangeSet | null) => {
    if (!changes) return false;
    apply(changes);
    send(changes);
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
      const changes = text.changes(spec);
      if (changes.empty) return;
      apply(changes);
      draws.draw(changes);
      send(changes);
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
