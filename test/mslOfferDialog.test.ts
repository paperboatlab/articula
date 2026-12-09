// In a browser (paperboat's QA of P8, B4; the owner's mockup articula-msl-offer-p8-b4e1): the first run's offer of the
// index's Modelica Standard Library, the kit's Dialog. Install, or Replace a Modelica of yours, runs the install every
// install runs (package_install, its toast); Not now and Keep mine are answered once and never asked again. PB_SHOTS=<dir>
// keeps it in light and dark, against the mockup. Needs a Chrome or Chromium (set CHROME).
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

test("the first run's Modelica Standard Library offer: Install, Replace, Not now and Keep mine", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-msl-offer-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/mslOffer.page.tsx")],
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
    const page = await browser.newPage({ viewport: { width: 900, height: 520 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const toasts = () =>
      page.evaluate(() => window.toasts.map((t) => `${t.state}: ${t.title}${t.detail ? ` · ${t.detail}` : ""}`));
    const dialog = page.getByRole("dialog");
    const shots = process.env.PB_SHOTS;
    const shot = async (name: string) => {
      if (!shots) return;
      await page.screenshot({ path: path.join(shots, `articula-${name}.png`) });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `articula-${name}-dark.png`) });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
    };
    const open = async (mode: string) => {
      await page.goto(`${pathToFileURL(path.join(dir, "page.html")).href}?mode=${mode}`);
    };

    // not asked before omc is up; asked once it is
    await open("install");
    await page.waitForTimeout(200);
    assert.deepEqual(await calls(), []);
    await page.evaluate(() => window.up());
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-label"), "Install the Modelica Standard Library?");
    assert.match((await dialog.textContent()) ?? "", /you don't have it yet\. Install it once, for every workspace\?/);
    assert.deepEqual(await page.locator(".msl-offer-adds li").allTextContents(), [
      "Packagemodelica-standard-library 4.0.0",
      "Modelica libraryModelica 4.0.0+maint.om",
    ]);
    assert.match((await dialog.locator(".dialog-foot").textContent()) ?? "", /From paperboatlab's index/);
    await shot("msl-offer");
    await dialog.getByRole("button", { name: "Install" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => window.toasts.some((t) => t.state === "done"));
    assert.deepEqual(await calls(), [
      "msl-offer",
      "package_install modelica-standard-library@4.0.0",
      "package_install_state 1",
    ]);
    assert.deepEqual(await toasts(), [
      "done: modelica-standard-library 4.0.0 installed · the Modelica Standard Library, for every workspace",
    ]);
    await page.evaluate(() => window.up()); // omc back after a restart: never asked twice in a window
    await page.waitForTimeout(200);
    assert.deepEqual(await calls(), []);

    // a Modelica of yours in its way: Replace, which puts the package's in its place
    await open("replace");
    await page.evaluate(() => window.up());
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-label"), "Use the index's Modelica Standard Library?");
    assert.match(
      (await dialog.textContent()) ?? "",
      /You have Modelica 4\.1\.0, added for you by an earlier Articula\. The index's package pins 4\.0\.0, and it can't go in beside yours\. Put it in place of yours\?/,
    );
    assert.deepEqual(await dialog.locator("p b").allTextContents(), ["4.1.0", "4.0.0"]);
    assert.deepEqual(await page.locator(".msl-offer-adds li").allTextContents(), [
      "Yours, removedModelica 4.1.0+maint.om",
      "Packagemodelica-standard-library 4.0.0",
      "Modelica libraryModelica 4.0.0+maint.om",
    ]);
    await shot("msl-offer-replace");
    await dialog.getByRole("button", { name: "Replace" }).click();
    await page.waitForFunction(() => window.toasts.some((t) => t.state !== "working"));
    assert.deepEqual(await calls(), [
      "msl-offer",
      "package_install modelica-standard-library@4.0.0 --replace",
      "package_install_state 1",
    ]);
    // refused: paperboat's words, and yours is still there
    assert.deepEqual(await toasts(), [
      "failed: modelica-standard-library wasn't installed · paperboat: ModelicaServices is in its way · yours is kept",
    ]);

    // Not now (or Esc) and Keep mine: answered once, so the server never asks again
    await open("install");
    await page.evaluate(() => window.up());
    await dialog.getByRole("button", { name: "Not now" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(100);
    assert.deepEqual(await calls(), ["msl-offer", "msl-answer not-now"]);
    await open("replace");
    await page.evaluate(() => window.up());
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(100);
    assert.deepEqual(await calls(), ["msl-offer", "msl-answer keep-mine"]);

    // nothing to offer (installed, answered before, an older paperboat): no dialog
    await open("none");
    await page.evaluate(() => window.up());
    await page.waitForTimeout(300);
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(await calls(), ["msl-offer"]);
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
