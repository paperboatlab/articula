// In a browser: right after 3D is chosen in the View switch, Space pauses the playback and plays it again.
// Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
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
