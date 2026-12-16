// In a browser (articula#277): the open Libraries panel lists a library installed or switched elsewhere (a terminal's
// `paperboat package add`) when the server announces it, not only after Reload. Needs a Chrome or Chromium (set
// CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("the Libraries panel reads the libraries again when one changes elsewhere", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-plive-"));
  const browser = await launch();
  try {
    const url = await buildPage("packagesLive", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.getByText("1.2.0").first().waitFor({ timeout: 10_000 });
    await page.evaluate(() => window.install("1.1.0"));
    await page.getByText("1.1.0").first().waitFor({ timeout: 10_000 });
    assert.equal(await page.getByText("1.2.0").count(), 0, "the old version is gone from the list");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the Libraries panel's words: its two tabs, no libraries yet, and where one in the index is from", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-pwords-"));
  const browser = await launch();
  try {
    const url = await buildPage("packagesLive", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`${url}#none`);
    await page.getByText("No libraries installed.", { exact: true }).waitFor({ timeout: 10_000 });
    assert.deepEqual(await page.getByRole("tab").allTextContents(), ["Installed", "Add libraries"]);
    await page.getByRole("tab", { name: "Add libraries" }).click();
    await page.locator(".pk-row .nm", { hasText: "Buildings" }).click();
    await page.getByText("from the OpenModelica index", { exact: true }).waitFor({ timeout: 10_000 });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
