// Focus mode collapses every collapsible panel, the figure too, and the same key opens each again as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { focusCollapse, focusHeld, focusRestore } from "@paperboatlab/ui";
import { focusPanels, fromFocusPanels } from "../src/shell/focusPanels.ts";

test("focus mode: Files, Simulate and the figure collapse; the key brings back each as it was", () => {
  // Files open, Simulate shut, a figure open
  const before = focusPanels({ l: false, r: true }, false);
  const on = fromFocusPanels(focusCollapse(before));
  assert.deepEqual(on, { hidden: { l: true, r: true }, figure: true }, "every panel collapsed");
  assert.ok(focusHeld(before, focusPanels(on.hidden, on.figure)));
  const back = fromFocusPanels(focusRestore(before, focusPanels(on.hidden, on.figure)));
  assert.deepEqual(back, { hidden: { l: false, r: true }, figure: false }, "as before: Files open, Simulate shut");
  // focus mode remembered from before the figure was part of it: the figure stays as it is
  assert.deepEqual(fromFocusPanels(focusRestore({ l: false, r: false }, focusPanels({ l: true, r: true }, true))), {
    hidden: { l: false, r: false },
    figure: true,
  });
});
