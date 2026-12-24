// In a browser (articula#277): a library changed elsewhere is said to be here once omc has loaded it, not before. Needs
// a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a library updated elsewhere: loading while omc loads it, then reloaded, or why not", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-ltoast-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(await buildPage("libraryToast", dir));
    const toasts = page.locator(".toast");
    const update = () =>
      page.evaluate(() =>
        window.change({
          added: [{ name: "AdvancedNoise", version: "1.2.0" }],
          removed: [{ name: "AdvancedNoise", version: "1.1.0" }],
        }),
      );
    await update();
    await toasts.first().waitFor({ timeout: 10_000 });
    const loading = await toasts.allInnerTexts();
    assert.equal(loading.length, 1);
    assert.match(loading[0], /Loading AdvancedNoise/);
    assert.doesNotMatch(loading[0], /updated|reloaded/, "omc has the old version still");
    await page.evaluate(() => window.loaded(true));
    await toasts.filter({ hasText: "AdvancedNoise updated to 1.2.0" }).waitFor({ timeout: 10_000 });
    assert.match(await toasts.innerText(), /reloaded in this session/, "the same toast, once omc has it");

    // omc couldn't load it: said, and never that it was reloaded
    await page.reload();
    await update();
    await toasts.filter({ hasText: "Loading AdvancedNoise" }).waitFor({ timeout: 10_000 });
    await page.evaluate(() => window.loaded(false));
    await toasts.filter({ hasText: "AdvancedNoise couldn't be loaded" }).waitFor({ timeout: 10_000 });
    assert.doesNotMatch(await toasts.innerText(), /reloaded/);

    // a removal loads nothing: said at once
    await page.reload();
    await page.evaluate(() => window.change({ removed: [{ name: "AdvancedNoise", version: "1.2.0" }] }));
    await toasts.filter({ hasText: "AdvancedNoise removed" }).waitFor({ timeout: 10_000 });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
