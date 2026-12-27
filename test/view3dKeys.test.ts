// In a browser: the 3D view's playback. Right after 3D is chosen in the View switch, Space pauses it and plays it
// again; a run that begins after 0 is played from its own start, and from there again when Space is pressed at its end.
// Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("Space pauses the 3D playback right after 3D is clicked", { skip: skipPage, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-3dkeys-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.goto(await buildPage("view3dKeys", dir));
    await page.getByRole("radio", { name: "3D" }).click();
    const bar = page.getByRole("toolbar", { name: "Playback" });
    await bar.getByRole("button", { name: "Pause" }).waitFor();
    await page.keyboard.press("Space");
    await bar.getByRole("button", { name: "Play" }).waitFor({ timeout: 5000 });
    await page.keyboard.press("Space");
    await bar.getByRole("button", { name: "Pause" }).waitFor({ timeout: 5000 });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run that begins after 0 plays from its own start, also again from its end", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-3dclock-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.goto(await buildPage("view3dKeys", dir));
    await page.getByRole("radio", { name: "3D" }).click();
    const bar = page.getByRole("toolbar", { name: "Playback" });
    const time = bar.getByRole("slider", { name: "Time" });
    await bar.getByRole("button", { name: "Pause" }).click();
    assert.equal(await time.getAttribute("min"), "5");
    assert.ok(Number(await time.inputValue()) >= 5, "it played on from 5 s");
    await bar.getByRole("checkbox", { name: "loop" }).uncheck();
    await time.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Space");
    await bar.getByRole("button", { name: "Pause" }).waitFor({ timeout: 5000 });
    const again = Number(await time.inputValue());
    assert.ok(again >= 5 && again < 50, `from the start again, not ${again} s`);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
