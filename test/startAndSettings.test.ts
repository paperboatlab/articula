// End to end in a browser: the Start page asks only for what it takes, and Settings › Editor has no switch that does
// nothing. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime)
// and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("startAndSettings.test.ts", { omc: true });

test("a folder closed: the Start page says to drop a .mo file, and the editor settings have no dead switch (#686, #687)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-start-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "A.mo"), "model A\nend A;\n");
  const { page, close } = await startApp(path.join(work, "A.mo"), tmp);
  try {
    await page.getByRole("button", { name: /^Folder: work/ }).click({ timeout: 180_000 });
    await page.getByRole("menuitem", { name: "Close folder" }).click();
    await page.getByText("or drop a .mo file here").waitFor({ timeout: 30_000 });
    await shot(page, "start");

    await page.keyboard.press("ControlOrMeta+Comma");
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Editor", { exact: true }).click();
    await dialog.getByRole("switch", { name: "Close brackets" }).waitFor();
    assert.equal(await dialog.getByRole("switch", { name: "Autocomplete" }).count(), 0);
    assert.equal(await dialog.getByRole("switch", { name: "Lint" }).count(), 0);
    await shot(page, "editor-settings");
  } finally {
    await close();
  }
});
