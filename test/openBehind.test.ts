// A window in a tab that isn't looked at opens its model by itself (paperboat-ui#651): the browser draws no frame there,
// and the start screen waited for one until somebody came to look. The built page (npm run build) against tank.ts's
// stand-in for the server. Needs a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

test("a model opens in a tab that isn't looked at", { skip: skipBuilt, timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    // as a hidden tab has it: no frame is drawn. Headless Chrome counts every tab as looked at
    await page.addInitScript(() => {
      Object.defineProperty(document, "hidden", { get: () => true });
      Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
      window.requestAnimationFrame = () => 0;
    });
    await openTank(page, dist, reply, "", undefined, false);
    await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 10_000 });
    assert.equal(await page.locator(".splash").count(), 0);
    assert.equal(await page.title(), "Tank.mo · Articula");
  } finally {
    await browser.close();
  }
});
