// Focus mode collapses every collapsible panel, the Variables sheet too (QA 0.4.0 N3: Files and Simulate collapsed,
// the sheet stayed open over the model), and the same key opens each again as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { focusCollapse, focusHeld, focusRestore } from "@paperboatlab/ui";
import { focusPanels, fromFocusPanels } from "../src/shell/focusPanels.ts";

test("focus mode: Files, Simulate, the figure and the Variables sheet collapse; the key brings back each as it was", () => {
  // Files open, Simulate shut, the sheet open
  const before = focusPanels({ l: false, r: true }, true, false);
  const on = fromFocusPanels(focusCollapse(before));
  assert.deepEqual(
    on,
    { hidden: { l: true, r: true }, sheet: false, figure: true },
    "every panel collapsed, the sheet shut",
  );
  assert.ok(focusHeld(before, focusPanels(on.hidden, on.sheet, on.figure)));
  // the sheet opened again by hand: focus mode still holds for Files
  assert.ok(focusHeld(before, focusPanels(on.hidden, true, true)));
  const back = fromFocusPanels(focusRestore(before, focusPanels(on.hidden, on.sheet, on.figure)));
  assert.deepEqual(
    back,
    { hidden: { l: false, r: true }, sheet: true, figure: false },
    "as before: Files open, Simulate shut, the sheet open",
  );
  // focus mode remembered from before the sheet was part of it: the sheet stays as it is
  assert.deepEqual(
    fromFocusPanels(focusRestore({ l: false, r: false }, focusPanels({ l: true, r: true }, false, true))),
    {
      hidden: { l: false, r: false },
      sheet: false,
      figure: true,
    },
  );
});
