// End to end in a browser (paperboat-ui#441): Screenshot and annotate's Save asks before it replaces a file that was in
// screenshots/ before the window opened, which only the server can tell it. PB_SHOTS=<dir> keeps the question in light
// and dark. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("shotNames.test.ts", { omc: true });

test("a screenshot saved under a name already in screenshots/ asks first", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-names-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(path.join(work, "screenshots"), { recursive: true });
  fs.writeFileSync(path.join(work, "Tank.mo"), "model Tank\nend Tank;\n");
  const scene = path.join(work, "screenshots", "taken.scene.toml");
  fs.writeFileSync(scene, "version = 1\n");
  const { page, url, close } = await startApp(path.join(work, "Tank.mo"), tmp, { go: false });
  try {
    // the browser's own capture asks its user each time: a grey frame stands in for it
    await page.addInitScript(() => {
      Object.assign(navigator.mediaDevices, { setCaptureHandleConfig: undefined }); // no handle to tell tabs by
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [innerWidth, innerHeight];
        const g = canvas.getContext("2d")!;
        setInterval(() => {
          g.fillStyle = "#8a8f98";
          g.fillRect(0, 0, canvas.width, canvas.height);
        }, 50);
        return canvas.captureStream(20);
      };
    });
    await page.goto(url);
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Screenshot and annotate/ }).click();
    await page.getByRole("button", { name: /Capture/ }).click();
    await page.getByRole("button", { name: /^Save…/ }).click({ timeout: 60_000 });
    await page.locator("#shot-name").fill("taken");
    await page.locator("#shot-name").press("Enter");
    const ask = page.getByRole("dialog", { name: "Replace taken?" });
    await ask.waitFor({ timeout: 30_000 });
    assert.match(await ask.innerText(), /taken\.scene\.toml/);
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-replace-${theme}.png`) });
      }
    await ask.getByRole("button", { name: "Cancel" }).click();
    assert.equal(fs.readFileSync(scene, "utf8"), "version = 1\n");
  } finally {
    await close();
  }
});
