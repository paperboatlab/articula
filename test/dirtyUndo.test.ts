// End to end in a browser (articula#252): a parameter changed on the canvas marks the model unsaved; Ctrl Z back to the
// saved state takes the mark off again (the window title's ●), where it stayed because the flag was set by every edit.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("dirtyUndo.test.ts", { omc: true });

test("undo on the canvas back to the saved state clears the unsaved mark; another edit sets it again", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-dirty-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const at = (x: number) =>
    `annotation(Placement(transformation(origin = {${x}, 0}, extent = {{-10, -10}, {10, 10}})))`;
  fs.writeFileSync(
    path.join(work, "Two.mo"),
    `model Two\n  Modelica.Electrical.Analog.Basic.Resistor R(R = 10) ${at(-40)};\n  Modelica.Electrical.Analog.Basic.Ground G ${at(40)};\nequation\n  connect(R.n, G.p);\nend Two;\n`,
  );
  const { page, close } = await startApp(path.join(work, "Two.mo"), tmp);
  try {
    const part = page.locator('.react-flow__node[data-id="R"]');
    await part.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    assert.equal(await page.title(), "Two.mo · Articula", "saved at the start");
    // a part dragged and put back: its Placement has no `visible`, and undo writes none in (#415)
    const box = (await part.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 10); // no connector there
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 110, { steps: 5 });
    await page.mouse.up();
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "moved: unsaved");
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "moved back: no mark");
    await part.click();
    const pop = page.getByRole("dialog", { name: "R parameters" });
    await pop.locator("input").first().fill("20");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "changed: unsaved");
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "undone back to the saved state: no mark");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "redone: unsaved again");
  } finally {
    await close();
  }
});
