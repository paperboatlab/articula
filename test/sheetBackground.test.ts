// The Variables sheet floats over the Simulate card from the window's right edge: open, it is opaque (QA 0.4.0 N4);
// shut, its slim bar lies flat like the others.
// The kit's `.frame .panel.side:not(.bay .panel) { background: none }` (a docked side panel lies flat on the frame)
// hit the floating sheet too, so the model text and the Simulate bar showed through its rows. Checked against the
// built page's CSS (npm run build) in a Chrome or Chromium; skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipBuilt, launch, dist } from "./browser.ts";

test("the Variables sheet, open over the Simulate card, has the panel's background; a docked side panel stays flat", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>${fs.readFileSync(path.join(dist, "main.css"), "utf8")}</style>
      <div class="frame"><div class="panel side" id="docked"><div class="panel-inner"></div></div>
      <div class="sheet-slot"><div class="panel side studio-sheet" id="sheet"><div class="panel-inner"></div></div></div>
      <div class="sheet-slot"><div class="panel side studio-sheet hidden" id="shut"><div class="panel-inner"></div></div></div></div>`);
    const bg = (id: string) => page.locator(`#${id}`).evaluate((e) => getComputedStyle(e).backgroundColor);
    const panel = await page.evaluate(() => {
      const p = document.createElement("div");
      p.className = "panel";
      document.body.append(p);
      return getComputedStyle(p).backgroundColor;
    });
    assert.notEqual(panel, "rgba(0, 0, 0, 0)", "a panel has a background");
    assert.equal(await bg("sheet"), panel, "the open sheet: the panel's background");
    assert.equal(await bg("docked"), "rgba(0, 0, 0, 0)", "a docked side panel stays flat on the frame");
    assert.equal(await bg("shut"), "rgba(0, 0, 0, 0)", "the shut sheet's slim bar stays flat too");
  } finally {
    await browser.close();
  }
});
