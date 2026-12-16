// In a browser: the kit Selects Articula draws in tight rows show their whole value at 75, 100 and 125 %: a pin's
// side ("bottom", the longest) in the Icon tab's panel, and the 3D view's Speed, which a narrow bar squeezed to a chevron.
// Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a pin's side and the 3D Speed show their whole value at 75, 100 and 125 %", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-fit-"));
  const browser = await launch();
  try {
    const url = await buildPage("selectFit", dir);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    for (const scale of [0.75, 1, 1.25]) {
      await page.goto(`${url}?scale=${scale}`);
      for (const [label, value] of [
        ["p side", "bottom"],
        ["Speed", "1×"],
      ]) {
        const well = page.getByRole("button", { name: label });
        await well.waitFor();
        const fit = await well.evaluate((w) => {
          const v = w.querySelector<HTMLElement>(".select-value")!;
          return { text: v.textContent, cut: v.scrollWidth > v.clientWidth };
        });
        assert.deepEqual(fit, { text: value, cut: false }, `${label} at ${scale * 100} %: its value is cut`);
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
