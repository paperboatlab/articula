// End to end in a browser: behind a dialog the keys are the dialog's. Delete and Ctrl D don't change the icon under it,
// and Ctrl C doesn't cancel the simulation under it. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("behindDialog.test.ts", { omc: true });

test("behind a dialog, Delete and Ctrl D leave the icon and Ctrl C leaves the run", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-behind-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  // long enough to be running still while the dialog is up
  fs.writeFileSync(
    path.join(work, "Slow.mo"),
    "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\nequation\n  der(x) = y;\n" +
      "  der(y) = -x;\n  annotation(experiment(StopTime = 1000000000, Interval = 1000, Tolerance = 1e-10));\nend Slow;\n",
  );
  const { page, close } = await startApp(path.join(work, "Slow.mo"), tmp);
  try {
    const dialog = page.getByRole("dialog");
    const behind = async (keys: () => Promise<void>) => {
      await page.keyboard.press("Control+,");
      await dialog.waitFor();
      await keys();
      await page.waitForTimeout(500);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    };

    await page.getByRole("radio", { name: "Icon" }).click({ timeout: 120_000 });
    const shapes = page.locator(".icon-count");
    await page
      .getByRole("button", { name: "rect" })
      .or(page.getByRole("radio", { name: "rect" }))
      .click();
    const stage = (await page.locator(".icon-stage").boundingBox())!;
    await page.mouse.move(stage.x + stage.width * 0.3, stage.y + stage.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.6, stage.y + stage.height * 0.6, { steps: 4 });
    await page.mouse.up();
    const drawn = await shapes.innerText();

    await behind(() => page.keyboard.press("Delete"));
    assert.equal(await shapes.innerText(), drawn, "Delete behind a dialog took the shape");
    await behind(() => page.keyboard.press("Control+d"));
    assert.equal(await shapes.innerText(), drawn, "Ctrl D behind a dialog copied the shape");
    // with none open they still do
    await page.keyboard.press("Control+d");
    await page.waitForFunction((was) => document.querySelector(".icon-count")!.textContent !== was, drawn);

    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.keyboard.press("Control+r");
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    await stop.first().waitFor({ state: "attached", timeout: 120_000 });
    await behind(() => page.keyboard.press("Control+c"));
    assert.ok((await stop.count()) > 0, "Ctrl C behind a dialog cancelled the run");
    await page.keyboard.press("Control+c");
    await stop.first().waitFor({ state: "detached", timeout: 60_000 });
  } finally {
    await close();
  }
});
