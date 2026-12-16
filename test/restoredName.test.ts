// End to end in a browser (articula#415): a package restored from the trash beside a new one of its name is
// "Rig (restored)", which is no Modelica name; the page shows it in Files and asks omc nothing about it. Needs the built
// page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("restoredName.test.ts", { omc: true });

test("a restored package with a name Modelica has no words for raises no error (#415)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-restored-");
  const work = path.join(tmp, "work");
  const rig = path.join(work, "Rig (restored)");
  fs.mkdirSync(rig, { recursive: true });
  fs.writeFileSync(path.join(rig, "package.mo"), "package Rig\nend Rig;\n");
  fs.writeFileSync(path.join(work, "Set (restored).mo"), "package Set\n  model A\n  end A;\nend Set;\n");
  fs.writeFileSync(path.join(work, "Tank.mo"), "model Tank\nend Tank;\n");
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Rig (restored)").waitFor();
    await page.reload(); // heard from the page's start
    await page.locator(".side-files").getByText("Rig (restored)").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(3000); // omc is asked about each package once the tree is in
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
