// A person's diagram history in a shared hub's live text: what others write meanwhile stays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { DrawHistory } from "../src/live/drawHistory.ts";

// two who add the same kind of part at the same moment write lines that begin alike (#629)
test("a drawing is taken back though another put lines that begin like it before it", () => {
  const rig = Text.of(["model Rig", "equation", "end Rig;", ""]);
  const part = (x: number) => `  Amp a annotation(\n    Placement(${x}));\n`;
  const at = rig.line(2).from;
  for (const theirs of [part(1), part(2)]) {
    const history = new DrawHistory(rig, () => "\n");
    history.draw(ChangeSet.of({ from: at, insert: part(1) }, rig.length));
    history.other(ChangeSet.of({ from: at, insert: theirs }, history.doc.length));
    assert.ok(history.undo(), "it is still there to take back");
    assert.equal(history.doc.toString(), `model Rig\n${theirs}equation\nend Rig;\n`);
  }
});
