// One file's live text in a window, over collab's session: the text with this person's text history, the diagram history
// beside it (drawHistory.ts), and the window's presence for the file. The others' changes move both histories and are in
// neither.
import { history, historyField, isolateHistory, redo, undo } from "@codemirror/commands";
import {
  ChangeSet,
  EditorState,
  type Extension,
  type Text,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { fileTextHistory, followView } from "@paperboatlab/collab/client";
import { peerLayer } from "@paperboatlab/ui/editor/peers";
import { type Break, formatted } from "@paperboatlab/collab/text";
import { DrawHistory } from "./drawHistory.ts";
import { between } from "./lines.ts";
import type { Link, LiveFile } from "./types.ts";

/** `changes` without what each one writes again as it was, so that those line ends are not touched. */
export function minimal(changes: ChangeSet, doc: Text) {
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

let made = 0;

export function liveText(path: string, link: Link): LiveFile & { close(): void } {
  const { session, socket, close } = link;
  const id = `live-${++made}`; // counted: crypto.randomUUID is for https and this computer only
  /** The file's name now, and before it was moved. */
  let at = path,
    before: string | undefined;
  // fileTextHistory: an undo of typing brings back the line ends the typing removed
  const typing = (doc: Text, extensions: Extension[] = []) =>
    EditorState.create({ doc, extensions: [...extensions, history(), fileTextHistory(session)] });
  const histories = (doc: Text) => ({
    text: typing(doc),
    draws: new DrawHistory(doc, (line) => session.state.endings[line - 1]),
  });
  let { text, draws } = histories(session.state.editor.doc);
  /** The editor view that holds the text and its history while it shows; `text` holds them otherwise. */
  let shown: EditorView | null = null;
  const current = () => shown?.state ?? text;
  const heard = new Set<() => void>();
  const recovery = link.recovery ?? new Set<string>();
  const written = () => !session.pending && session.status().head === "saved" && !recovery.size;
  /** Something typed or drawn here isn't in the file yet: the others' typing alone doesn't count. */
  let mine = false;
  const changed = () => {
    if (written()) mine = false;
    for (const fn of heard) fn();
  };
  const joined = () => session.status().joined;
  /** Whether the last drawing was taken back, as the host had another's change of its lines first. */
  let lost = () => false;
  /** Set while a drawing is taken back: the histories as they were before it. */
  let back: (() => void) | undefined;
  /** A change that is no step of the text history: a drawing, taking one back, or another's. */
  const apply = (changes: ChangeSet) => {
    const spec = { changes, annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] };
    if (shown) shown.dispatch({ ...spec, filter: false });
    else text = text.update(spec).state;
  };
  const send = (changes: ChangeSet, breaks: Break[] = []) => {
    mine = true;
    session.edit(formatted(changes, breaks));
    changed();
  };
  /** A change of the diagram history's, made and sent with `change`: one change of the model (drawnSession.ts). */
  const drawing = (change: () => void) => {
    const steps = draws.mark();
    lost = session.drawing(change, () => (back = steps));
  };
  const step = (which: "undo" | "redo") => {
    let made = false;
    drawing(() => {
      const step = draws[which]();
      if (!step) return changed(); // a step whose lines somebody changed is let go
      made = true;
      apply(step.changes);
      send(step.changes, step.breaks);
    });
    return made;
  };
  const unwatch = session.watch(() => {
    const { editor, delta } = session.state;
    if (back && delta) {
      const restore = back;
      back = undefined;
      if (!shown) apply(delta);
      restore();
      draws.other(between(draws.doc, editor.doc));
      return changed();
    }
    back = undefined;
    if (editor.doc.eq(draws.doc)) return;
    if (delta && delta.length === draws.doc.length && delta.apply(draws.doc).eq(editor.doc)) {
      if (!shown) apply(delta); // a view that shows gets it from followView
      draws.other(delta);
    } else {
      // read from the file again: nothing says how it got there, so neither history can be kept
      shown = null;
      ({ text, draws } = histories(editor.doc));
    }
    changed();
  });
  const unsubscribe = link.subscribe?.(changed) ?? session.subscribe(changed);
  let revoked = false;
  link.onRevoked?.(() => {
    revoked = true;
    session.away();
    changed();
  });
  const presence: LiveFile["presence"] = {
    listenPresence: (fn) =>
      socket.listenPresence((frame) => {
        // no frame: the connection is gone, and everyone with it
        if (!frame || frame.path === at) fn(frame);
      }),
    publish: (data) => {
      const base = session.presenceBase;
      return !!base && socket.publish({ ...base, ...data });
    },
  };
  const editing = (again: () => void): Extension => [
    historyField.init(() => text.field(historyField)),
    fileTextHistory(session),
    ViewPlugin.define((view) => {
      let off = () => {};
      if (view.state.doc.eq(draws.doc)) {
        shown = view;
        off = followView(session, () => view, again);
      } else queueMicrotask(again); // others typed between the view's making and now
      return {
        update(u) {
          // typed, or taken back by Ctrl Z: fileTextHistory sends it
          for (const tr of u.transactions)
            if (tr.docChanged && !tr.annotation(Transaction.remote)) {
              draws.other(tr.changes);
              mine = true;
              queueMicrotask(changed); // sent by then
            }
        },
        destroy() {
          off();
          if (shown !== view) return;
          shown = null;
          text = typing(view.state.doc, [historyField.init(() => view.state.field(historyField))]);
        },
      };
    }),
    // who is in the file is for People, which the page shows itself
    peerLayer(session, presence, () => {}),
  ];
  const typed = (spec: TransactionSpec) => {
    if (shown) return shown.dispatch(spec);
    const tr = text.update(spec);
    text = tr.state;
    if (!tr.docChanged) return changed();
    draws.other(tr.changes);
    send(tr.changes, keptEnds(tr.changes, tr.startState.doc, session.state.endings));
  };
  return {
    id,
    get path() {
      return at;
    },
    is: (path) => path === at || path === before,
    moved(path) {
      [before, at] = [at, path];
      session.moved(path);
      changed();
    },
    state: current,
    editing,
    dispatch: (spec) => joined() && typed(spec),
    draw(spec, how) {
      if (!joined()) return;
      const { doc } = current();
      const changes = minimal(current().changes(spec), doc);
      if (changes.empty) return;
      // typed: the text's history moves over what comes instead, as over anything
      if (how === "typed") lost = session.drawing(() => typed({ changes, annotations: isolateHistory.of("full") }));
      else
        drawing(() => {
          const breaks = keptEnds(changes, doc, session.state.endings);
          apply(changes);
          draws.draw(changes);
          send(changes, breaks);
        });
    },
    overtaken() {
      const was = lost();
      lost = () => false; // told once
      return was;
    },
    flush: async () => {
      if (session.pendingChanges.length) await session.save();
      return !session.pendingChanges.length;
    },
    undoDraw: () => joined() && step("undo"),
    redoDraw: () => joined() && step("redo"),
    canUndoDraw: () => draws.has(undo),
    canRedoDraw: () => draws.has(redo),
    text: () => session.text,
    status: () => session.status(),
    save: () => session.save(),
    revoked: () => revoked,
    resume(actor) {
      if (!revoked || !link.resume) return;
      revoked = false;
      link.resume(actor);
      changed();
    },
    show: () => session.show(),
    part: () => session.part(),
    recovery,
    sent: () => link.sent?.() ?? [],
    written,
    unsaved: () => recovery.size > 0 || (mine && !written()),
    subscribe(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
    presence,
    close() {
      unwatch();
      unsubscribe();
      heard.clear();
      close();
    },
  };
}
