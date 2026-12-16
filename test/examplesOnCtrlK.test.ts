// In a browser (articula#276): a window opened before the examples' cache exists has no examples in Ctrl K; opening
// Ctrl K asks the server again, and the examples are there. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("Ctrl K opening reads the examples again, so one cached since the window opened is listed", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-exk-"));
  const browser = await launch();
  try {
    const url = await buildPage("examplesOnCtrlK", dir);
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const list = page.locator("#examples li");
    await page.waitForFunction(() => window.reads >= 1);
    assert.equal(await list.count(), 0, "none at the start: the cache is not there yet");

    await page.evaluate(() => window.cache());
    await page.evaluate(() => window.search(true));
    await list.first().waitFor({ timeout: 5000 });
    assert.equal(await list.first().innerText(), "01 First-order decay");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
