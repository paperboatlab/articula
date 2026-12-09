// In a browser (articula#146): the Simulate pane shows the model of the tab that's up, its runs, variables and
// failure card, and keeps them while another tab is up. Needs a Chrome or Chromium (set CHROME); skipped without.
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

test("each model's tab shows its own run and failure card (#146)", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-simtabs-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/simulateTabs.page.tsx")],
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
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const status = page.getByRole("status");
    const filter = page.getByLabel("Filter variables");
    const show = (name: string) =>
      page.evaluate((n) => (window as unknown as { show: (n: string) => void }).show(n), name);
    const simulate = () => page.getByRole("button", { name: "Simulate", exact: true }).click();

    await simulate();
    await status.getByText("completed in").waitFor();
    assert.equal(await filter.getAttribute("placeholder"), "Filter 1 variables");

    await show("Tank");
    await page.getByText("Plots appear here after a run.").waitFor();
    assert.equal(await page.getByText("completed in").count(), 0, "Motor's run on Tank's tab");
    assert.equal(await filter.count(), 0, "Motor's variables on Tank's tab");
    // Tank's run ends while Motor's tab is up: its failure stays Tank's, off Motor's notch and Messages
    await simulate();
    await page.getByRole("button", { name: "Stop" }).waitFor();
    await show("Motor");
    await page.getByLabel("Model to simulate").getByText("Motor").waitFor(); // the switch is drawn before the run ends
    await page.evaluate(() => (window as unknown as { release: () => void }).release());
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    assert.equal(await page.getByText("Initialization failed").count(), 0, "Tank's failure card on Motor's tab");
    assert.equal(
      (await page.evaluate(() => (window as unknown as { stops: (string | null)[] }).stops)).at(-1),
      null,
      "Tank's failure sent to Motor's notch",
    );
    const handed = () => page.evaluate(() => (window as unknown as { runs: (string | null)[] }).runs.at(-1));
    assert.equal(await handed(), "Motor", "Tank's run handed to the 3D view and Export under Motor's tab");
    await show("Tank");
    await page.getByText("Initialization failed").first().waitFor();
    assert.equal(await handed(), "Tank", "Tank's tab: its own run");

    await show("Motor");
    await status.getByText("completed in").waitFor();
    assert.equal(await page.getByText("Initialization failed").count(), 0, "Tank's failure card on Motor's tab");
    assert.equal(await filter.getAttribute("placeholder"), "Filter 1 variables", "Motor's run is kept");
    await show("Tank");
    await page.getByText("Initialization failed").first().waitFor();
    // the Messages list follows each switch: Tank's failure, none for Motor, Tank's again
    assert.deepEqual(
      (await page.evaluate(() => (window as unknown as { stops: (string | null)[] }).stops)).filter(
        (s, i, a) => s !== a[i - 1],
      ),
      [null, "Failed to solve the initialization problem.", null, "Failed to solve the initialization problem."],
    );
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
