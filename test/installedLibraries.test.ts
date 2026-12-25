// The Library tab holds your installed libraries from the start, though omc loads one only when a model names it: after
// a restart too. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("an installed library that no model names is in the Library", { skip: skipPage, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-installed-"));
  const browser = await launch();
  try {
    const url = await buildPage("installedLibraries", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const tree = page.getByRole("tree", { name: "Packages" });
    for (const name of ["Modelica", "Valves", "Pumps"])
      await tree.locator(`.tree-name:text-is("${name}")`).waitFor({ timeout: 30_000 });
    // only what omc hadn't: the standard library and a loaded one are not read again
    assert.deepEqual(await page.evaluate(() => window.read), ["Pumps"]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
