// Load a library… takes a package.mo named from the open folder, as its field says, and the model that uses it is read
// and checked again with it: its part gets its picture, and the notch loses its error. Needs the built page, the built
// server, omc (paperboat's omc runtime) with the library, and a Chrome or Chromium; skipped without.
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
const RIG = `model Rig
  Pumps.Pump p annotation(Placement(transformation(origin = {0, 0}, extent = {{-10, -10}, {10, 10}})));
end Rig;
`;

test("a package.mo named from the open folder is loaded, and the part of it gets its picture", {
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
    // the class isn't known yet: a part without a picture, and a check that fails
    await page.locator('.react-flow__node[data-id="p"]').waitFor();
    const picture = page.locator('.react-flow__node[data-id="p"] ellipse');
    assert.equal(await picture.count(), 0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Load a library");
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Another library");
    await field.fill("libs/Pumps/package.mo");
    await field.press("Enter");
    await page.locator(".toast", { hasText: "Loaded libs/Pumps/package.mo" }).waitFor();
    await picture.waitFor();
    await page.getByText("balanced", { exact: true }).waitFor();
    await shot(page, "library-loaded");
  } finally {
    await close();
  }
});
