// Load a library… takes a package.mo named from the open folder, as its field says, and the Library tab has it. Needs the
// built page, the built server, omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("loadLibrary.test.ts", { omc: true });

const PUMPS = `package Pumps
  model Pump
    Real q = 1;
    annotation(Icon(graphics = {Ellipse(extent = {{-80, -80}, {80, 80}}, lineColor = {0, 0, 255})}));
  end Pump;
end Pumps;
`;
// a model that names nothing of it: one that does has the folder's package loaded for it already
const RIG = `model Rig
  Real x = 1;
end Rig;
`;

test("a package.mo named from the open folder is loaded, and the Library has it", {
  skip,
  timeout: 420_000,
}, async () => {
  const tmp = tempDir("articula-loadlib-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(path.join(work, "libs", "Pumps"), { recursive: true });
  fs.writeFileSync(path.join(work, "libs", "Pumps", "package.mo"), PUMPS);
  fs.writeFileSync(path.join(work, "Rig.mo"), RIG);
  const { page, close } = await startApp(work, tmp);
  try {
    page.setDefaultTimeout(120_000);
    await page.locator('.file-row[data-path$="/Rig.mo"]').click();
    await page.getByRole("tab", { name: "Library" }).click();
    const row = (name: string) => page.getByRole("tree", { name: "Packages" }).locator(`.tree-name:text-is("${name}")`);
    await row("Modelica").waitFor();
    assert.equal(await row("Pumps").count(), 0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Load a library");
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Another library");
    await field.fill("libs/Pumps/package.mo");
    await field.press("Enter");
    await page.locator(".toast", { hasText: "Loaded libs/Pumps/package.mo" }).waitFor();
    await row("Pumps").click();
    await page.locator('.library-card b.card-name:text-is("Pump")').waitFor();
    await shot(page, "library-loaded");
  } finally {
    await close();
  }
});
