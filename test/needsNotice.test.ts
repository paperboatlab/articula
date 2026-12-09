// In a browser (paperboat#259, P7, articula#204): a model's uses() as the kit's NeedsNotice at the top of the bay. A row
// per library with its one install; Install loads the library and the file is checked again, so a met row ticks; a
// refusal says the resolver's words, Details the whole; Install all; × hides it until the file opens again. PB_SHOTS=<dir>
// keeps it in light and dark, against the mockup (needs-notice-p7-3a9f). Needs a Chrome or Chromium (set CHROME).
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

test("a model's needs: the notice, an install that loads, a refusal and its Details, hidden until it opens again", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-needs-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/needs.page.tsx")],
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
    const page = await browser.newPage({ viewport: { width: 1060, height: 560 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const notice = page.locator(".needs-notice");
    const rowOf = (name: string) => page.locator(`.needs-row[data-need="${name}"]`);
    const shots = process.env.PB_SHOTS;
    const shot = async (name: string) => {
      if (!shots) return;
      await page.screenshot({ path: path.join(shots, `articula-${name}.png`) });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shots, `articula-${name}-dark.png`) });
      await page.emulateMedia({ colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
      await page.waitForTimeout(400);
    };

    // opened: its uses() asked of package check, omc's loaded Modelica with it
    await notice.waitFor();
    assert.deepEqual(await calls(), [
      "uses PumpStation",
      "check Modelica 4.0.0 have 4.0.0, Buildings 10.0.0, IBPSA 3.0.0",
    ]);
    assert.equal(await notice.getAttribute("aria-label"), "PumpStation.mo uses 2 libraries you don't have.");
    assert.match(
      (await notice.textContent()) ?? "",
      /Read from its uses\(\) annotation\. The model opens; it checks once they are loaded\./,
    );
    assert.match(
      (await rowOf("Modelica").textContent()) ?? "",
      /Modelica 4\.0\.0.*Modelica library.*loaded \(comes with omc\)/,
    );
    assert.match((await rowOf("Buildings").textContent()) ?? "", /isn't installed: package buildings 10\.0\.0 has it/);
    assert.match((await rowOf("IBPSA").textContent()) ?? "", /you have 2\.1\.0, older: package ibpsa 3\.0\.1 fits/);
    await rowOf("IBPSA").getByRole("button", { name: "Update ibpsa to 3.0.1" }).waitFor();
    await shot("needs");

    // refused: the resolver's words on the row, and Details has all of it
    await rowOf("IBPSA").getByRole("button", { name: "Update ibpsa to 3.0.1" }).click();
    await page.locator('.needs-row[data-need="IBPSA"].failed').waitFor();
    assert.match(
      (await rowOf("IBPSA").textContent()) ?? "",
      /can't be installed · IBPSA 3\.0\.1 needs Modelica 4\.1; you have 4\.0\.0 \(loose\) · nothing was changed/,
    );
    await shot("needs-refused");
    await rowOf("IBPSA").getByRole("button", { name: "Details" }).click();
    assert.deepEqual(await calls(), ["install ibpsa@3.0.1", "details you have 4.0.0 (loose)"]);

    // installed: the library is loaded into the session, the row ticks, then the file is checked again and it goes
    await rowOf("Buildings").getByRole("button", { name: "Install buildings 10.0.0" }).click();
    await page.waitForFunction(() =>
      document.querySelector('.needs-row[data-need="Buildings"]')?.textContent?.includes("installed 10.0.0 · loaded"),
    );
    await shot("needs-installed");
    // checked again: Buildings is met now, and shows only beside the unmet IBPSA, with no key
    await page.waitForFunction(
      () => document.querySelector('.needs-row[data-need="Buildings"]')?.textContent?.includes("you have 10.0.0"),
      undefined,
      { timeout: 5000 },
    );
    assert.equal(await rowOf("Buildings").getByRole("button").count(), 0);
    assert.equal(await notice.getAttribute("aria-label"), "PumpStation.mo uses IBPSA, which you don't have.");
    assert.match(
      (await rowOf("IBPSA").textContent()) ?? "",
      /nothing was changed/,
      "the refusal stays said while the need is unmet",
    );
    assert.deepEqual(await calls(), [
      "install buildings@10.0.0",
      "load Buildings",
      "uses PumpStation",
      "check Modelica 4.0.0 have 4.0.0, Buildings 10.0.0, IBPSA 3.0.0",
    ]);

    // × hides it; the tab closed and the file opened again: checked again, and shown
    await notice.getByRole("button", { name: /Hide/ }).click();
    await notice.waitFor({ state: "detached" });
    await page.evaluate(() => window.closeTab());
    await page.waitForTimeout(200); // closed: rendered before it opens again
    await page.evaluate(() => window.openTab());
    await notice.waitFor();
    assert.deepEqual(
      (await calls()).filter((c) => c.startsWith("uses")),
      ["uses PumpStation"],
    );
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
