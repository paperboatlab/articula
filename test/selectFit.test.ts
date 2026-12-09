// In a browser: the kit Selects Articula draws in tight rows show their whole value at 75, 100 and 125 %: a pin's
// side ("bottom", the longest) in the Icon view, and the 3D view's Speed, which a narrow bar squeezed to a chevron.
// Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const need = requireFrom(path.join(root, "package.json")); // not bundled: esbuild and playwright-core at run time
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));

test("a pin's side and the 3D Speed show their whole value at 75, 100 and 125 %", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-fit-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/selectFit.page.tsx")],
      outfile: path.join(dir, "page.js"),
      bundle: true,
      format: "iife", // a classic script: file:// loads no module
      jsx: "automatic",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      logLevel: "error",
    });
    fs.writeFileSync(
      path.join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    for (const scale of [0.75, 1, 1.25]) {
      await page.goto(`${pathToFileURL(path.join(dir, "page.html")).href}?scale=${scale}`);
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
