// A window's session on a live text in which a drawing is one change of the model. The host takes changes one at a time;
// the others' that it took first are put under what a window has not sent yet, character by character, which is right
// for typing and writes two drawings into one another. So a drawing is never moved over a change of its lines: it is
// taken back before that one comes in, and whoever drew works it out again on the text as it is then (draw.ts).
import { type ChangeSet, Transaction } from "@codemirror/state";
import { FileTextSession } from "@paperboatlab/collab/client";
import { fileText } from "@paperboatlab/collab/text";
import { meet } from "./lines.ts";

/** The drawing on its way: the first of the changes it is made of, how many, and whether it was taken back. */
type Drawing = { first: object; count: number; lost: boolean; back?: () => void };

const changeOf = (op: ReturnType<typeof fileText.decode>) => (op instanceof Transaction ? op.changes : op);

export class DrawnSession extends FileTextSession {
  private going?: Drawing;

  /** Makes a drawing with `send`, which gives its changes to this session; nothing else is to wait here. `back` is
   *  called when it is taken back, before the text has what came instead. Answers whether that has happened, which is
   *  known once the host has what waited. */
  drawing(send: () => void, back?: () => void): () => boolean {
    const before = this.live.unconfirmed.length;
    send();
    const [first] = this.live.unconfirmed.slice(before);
    if (before || !first) return () => false;
    const going: Drawing = { first: first.change, count: this.live.unconfirmed.length, lost: false, back };
    this.going = going;
    return () => going.lost;
  }

  /** The drawing on its way, when `model` still waits to have it taken. */
  private waiting(model: { unconfirmed: readonly { change: unknown }[] }) {
    return this.going && model.unconfirmed[0]?.change === this.going.first ? this.going : undefined;
  }

  protected receive(steps: unknown[], model = this.live) {
    const going = this.waiting(model);
    if (!going || !steps.length) return super.receive(steps, model);
    const compose = (changes: ChangeSet[]) => changes.reduce((a, b) => a.compose(b));
    const theirs = compose(steps.map((json) => changeOf(fileText.decode(json))));
    const mine = compose(this.pendingChanges.slice(0, going.count));
    if (!meet(mine, theirs, model.base.editor.doc)) {
      const update = super.receive(steps, model);
      if (update) going.first = update.tr.unconfirmed[0]!.change;
      return update;
    }
    going.lost = true;
    this.going = undefined;
    going.back?.();
    const without = this.giveUp(going.count);
    const update = super.receive(steps, without);
    if (update) {
      // one change for the views: the drawing taken back, then theirs
      const [out, on] = [without.current, update.tr.current];
      const delta = out.delta!.compose(on.delta!);
      update.tr = { ...update.tr, current: { ...on, delta, steps: [...out.steps!, ...on.steps!] } };
    }
    return update;
  }

  /** The text is taken from the host anew: a drawing it hasn't goes with what else waited here. */
  protected resync(...args: Parameters<FileTextSession["resync"]>) {
    const going = this.waiting(this.live);
    const got = super.resync(...args);
    if (going && got.lost !== null) going.lost = true;
    return got;
  }
}
