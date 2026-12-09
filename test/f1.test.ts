// F1 in the page (paperboat-ui docs/export.md), as App has it (f1Key): with the focus in a panel or a dialog it opens
// that one's page in the docs (help/<id>.html, at "next" for a checkout); on the model's stage it stays Help with the
// class's documentation. A refusal from the server (its `msg`) has Learn more on its message's page, and a kit toast
// on the kit message's page in Articula's docs (DocsScope). Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const need = requireFrom(path.join(root, "package.json"));
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));
const DOCS = "https://paperboatlab.org/docs/articula/next/help/";

test("F1: the docs' page of the focused panel or dialog, Help on the model; Learn more on a refusal and on a kit toast", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-f1-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/f1.page.tsx")],
      outfile: path.join(dir, "page.js"),
      bundle: true,
      format: "iife",
      jsx: "automatic",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      logLevel: "error",
    });
    fs.writeFileSync(
      path.join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
    );
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const url = pathToFileURL(path.join(dir, "page.html")).href;
    const opened = () => page.evaluate(() => window.opened.splice(0));
    await page.goto(url);

    // the Files panel
    await page.getByRole("treeitem", { name: /Tank/ }).focus();
    await page.keyboard.press("F1");
    assert.deepEqual(await opened(), [`${DOCS}articula.panel.files.html`]);
    // the model's stage keeps F1 for the class's documentation: Help, and no page opened
    await page.getByRole("button", { name: "Tank's diagram" }).focus();
    await page.keyboard.press("F1");
    assert.deepEqual(await opened(), []);
    assert.equal(await page.evaluate(() => window.helped), 1);

    // a refusal: the server's message (no-folder), not the page's (open-failed), is what Learn more opens
    await page.getByRole("button", { name: "Open /gone" }).click();
    const more = page.locator(".toast", { hasText: "Couldn't open it" }).locator(".toast-more");
    await more.waitFor();
    assert.equal(await more.getAttribute("href"), `${DOCS}articula.msg.no-folder.html`);
    assert.match(await page.locator(".toast", { hasText: "Couldn't open it" }).innerText(), /no folder \/gone/);
    // a kit toast links Learn more to its entry in Articula's docs (DocsScope)
    await page.getByRole("button", { name: "Kit toast" }).click();
    const kitMore = page.locator(".toast", { hasText: "Renamed Tank.mo to Tanks.mo" }).locator(".toast-more");
    await kitMore.waitFor();
    assert.equal(await kitMore.getAttribute("href"), `${DOCS}kit.msg.renamed.html`);

    // a kit dialog (Load a library), an AskDialog (Rename) and Ctrl K's Search, each its own page
    for (const [show, id] of [
      ["library", "articula.dialog.load-library"],
      ["rename", "articula.dialog.rename"],
      ["search", "articula.dialog.search"],
    ]) {
      await page.goto(`${url}?show=${show}`);
      const box = page.getByRole("dialog").first();
      await box.waitFor();
      await box.locator("input, button").first().focus();
      await page.keyboard.press("F1");
      assert.deepEqual(await opened(), [`${DOCS}${id}.html`], show);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
