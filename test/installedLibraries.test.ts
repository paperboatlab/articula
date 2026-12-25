// The Library tab has a row for every installed library from the start, though omc loads one only when a model names it:
// one it hasn't loaded is read when its row is opened, at the version the open model's uses() names, else the newest.
// Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("an installed library has its row at once and is read when opened", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-installed-"));
  const browser = await launch();
  try {
    const url = await buildPage("installedLibraries", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const tree = page.getByRole("tree", { name: "Packages" });
    const row = (name: string) => tree.locator(`.tree-name:text-is("${name}")`);
    for (const name of ["Broken", "Pumps", "Zeta"]) await row(name).waitFor({ timeout: 30_000 });
    assert.deepEqual(await tree.locator(".tree-name").allTextContents(), [
      "Modelica",
      "Broken",
      "Pumps",
      "Valves",
      "Zeta",
    ]);
    assert.deepEqual(await page.evaluate(() => window.read), [], "nothing is read to fill the tab");

    // the list costs a container: another model that opens has none made
    await page.evaluate(() => window.libraryOf({ model: "Tank" }));
    await page.evaluate(() => window.libraryOf({ model: "Rig" }));
    await row("Pumps").waitFor();
    assert.equal(await page.evaluate(() => window.listed), 1, "listed once, whichever model is open");
    await page.evaluate(() => window.libraryOf({ loaded: 1 }));
    await page.waitForFunction(() => window.listed === 2); // one was installed or removed

    await row("Pumps").click();
    await row("Sub").waitFor({ timeout: 30_000 });
    await row("Zeta").click();
    await row("Sub").nth(1).waitFor({ timeout: 30_000 });
    // omc finds nothing for this one: its row closes again
    await row("Broken").click();
    await page.waitForFunction(() => window.read.length === 3);
    await tree.locator('.tree-row[aria-expanded="false"]:has(.tree-name:text-is("Broken"))').waitFor();
    assert.deepEqual(await page.evaluate(() => window.read), ["Pumps 1.0.0", "Zeta newest", "Broken newest"]);
    assert.equal(await row("Sub").count(), 2);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
