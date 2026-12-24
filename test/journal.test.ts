// What is unsaved, and the saves before it (articula#624): what a save and an undo tell the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atRest,
  callsOf,
  type Change,
  type Journal,
  type Saved,
  type Step,
  takenBack,
  withSave,
} from "../src/store/journal.ts";

const step = (expr: string): Step => ({ expr });
const [a, b, c] = ["a", "b", "c"].map(step) as [Step, Step, Step];
const did = (...sent: Step[]): Change => ({ sent, took: [] });
const EMPTY: Journal = { steps: [] };

test("an undo takes its edit out of the journal, and its redo puts it back", () => {
  const undone = takenBack({ steps: [a, b, c] }, [], [did(b)])!;
  assert.deepEqual(undone, { journal: { steps: [a, c], since: undefined, idle: [] }, did: { sent: [], took: [b] } });
  const redone = takenBack({ steps: [a] }, [], [undone.did])!;
  assert.deepEqual(redone.journal.steps, [a, b]);
  assert.deepEqual(redone.did, did(b));
  assert.deepEqual(takenBack({ steps: [a, b, c] }, [], [did(c), did(b)])!.journal.steps, [a], "two at once");
  assert.equal(takenBack({ steps: [a] }, [], [did(b)]), null, "an edit nobody knows");
});

test("an undo of what was saved goes back to the text the file had before it", () => {
  const saves = withSave({ steps: [b] }, withSave({ steps: [a] }, [], "0", "1"), "1", "2");
  assert.deepEqual(saves, [
    { steps: [a], was: "0", now: "1" },
    { steps: [b], was: "1", now: "2" },
  ]);
  const one = takenBack({ steps: [c] }, saves, [did(b)])!;
  assert.deepEqual(callsOf(one.journal, saves), [{ on: "1", file: "2", calls: ["c"] }]);
  assert.deepEqual(one.did, { sent: [], took: [b] });
  const both = takenBack(one.journal, saves, [did(a)])!;
  assert.deepEqual(callsOf(both.journal, saves), [{ on: "0", file: "2", calls: ["c"] }]);
  // made again before a save: what the file has already
  const again = takenBack(both.journal, saves, [both.did])!;
  assert.deepEqual(callsOf(again.journal, saves), [{ on: "0", file: "2", calls: ["c", "a"] }]);
  // and after one: an edit of the text that was saved, and to undo as any other
  const after = withSave(both.journal, saves, "2", "3");
  assert.deepEqual(after, [{ steps: [c], was: "0", now: "3" }]);
  const redone = takenBack(EMPTY, after, [both.did])!;
  assert.deepEqual(callsOf(redone.journal, after), ["a"]);
  assert.deepEqual(callsOf(takenBack(EMPTY, after, [did(c)])!.journal, after), [{ on: "0", file: "3", calls: [] }]);
});

test("edits that came to nothing together are known to an undo", () => {
  const rest = atRest({ steps: [a, b] });
  assert.deepEqual(callsOf(rest, []), []);
  const undone = takenBack(rest, [], [did(b)])!;
  assert.deepEqual(callsOf(undone.journal, []), ["a"]);
  assert.deepEqual(undone.did, { sent: [], took: [b] });
  assert.deepEqual(atRest(rest).idle, [a, b]);
  // saved with another one: an undo goes back to before that save, with them
  const saves = withSave({ ...rest, steps: [c] }, [], "0", "1");
  const back = takenBack(EMPTY, saves, [did(c), did(b)])!;
  assert.deepEqual(callsOf(back.journal, saves), [{ on: "0", file: "1", calls: ["a"] }]);
  // undone past a save and made again: the save has them
  assert.deepEqual(atRest({ steps: [c], since: saves[0] }).idle, []);
});

test("nothing goes back past what somebody else wrote into the file", () => {
  const saves: Saved[] = [{ steps: [a], was: "0", now: "1" }];
  assert.deepEqual(withSave({ steps: [b] }, saves, "theirs", "3"), [{ steps: [b], was: "theirs", now: "3" }]);
  assert.deepEqual(withSave({ steps: [], since: saves[0] }, saves, "theirs", "3"), []);
  assert.equal(takenBack({ steps: [], since: saves[0] }, [], [did(a)]), null);
});

test("the last move of a part says where it stands", () => {
  const [one, two] = [step("updateComponent(p, 1)"), step("updateComponent(p, 2)")];
  assert.deepEqual(callsOf({ steps: [one, a, two] }, []), ["a", "updateComponent(p, 2)"]);
});
