// In a browser (articula#213, paperboat-ui#205): Files' Delete is Move to trash with no question; Ctrl Z and Ctrl Shift Z
// in the tree undo and redo Files' steps; Files › ⋯ has them and Trash (n)…, the kit's list. PB_SHOTS=<dir> keeps the
// ⋯ menu and the Trash dialog in light and dark. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const need = requireFrom(path.join(root, "package.json"));
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));

test("Files: Move to trash with no question, Ctrl Z and Ctrl Shift Z in the tree, ⋯ › Trash (n)…", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-fundo-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/filesUndo.page.tsx")],
      outfile: path.join(dir, "page.js"),
      bundle: true,
      format: "iife",
      jsx: "automatic",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      logLevel: "error",
    });
    fs.writeFileSync(
      path.join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
    );
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const url = pathToFileURL(path.join(dir, "page.html")).href;
    await page.goto(url);
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const row = (name: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });
    const shot = async (name: string) => {
      if (!process.env.PB_SHOTS) return;
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        await page.waitForTimeout(400);
        await page.screenshot({
          path: path.join(process.env.PB_SHOTS, `articula-${name}${theme === "dark" ? "-dark" : ""}.png`),
        });
      }
      await page.emulateMedia({ colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
    };

    // the row's menu says Move to trash; Del moves it with no question
    await row("Tank").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Move to trash/ }).waitFor();
    await page.keyboard.press("Escape");
    await row("Tank").click();
    await page.keyboard.press("Delete");
    assert.deepEqual(
      (await calls()).filter((c) => c !== "open"),
      ["trash Tank"],
    );
    assert.equal(await page.getByRole("dialog").count(), 0, "no question");
    // Ctrl Z and Ctrl Shift Z in the tree are Files' undo and redo
    await row("Pump").focus();
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+Shift+z");
    assert.deepEqual(await calls(), ["undo", "redo"]);
    // ⋯: the step's Undo, and Trash (n)…
    await page.getByRole("button", { name: "More in Files" }).click();
    await page.getByRole("menuitem", { name: /Undo move to trash of Valve\.mo/ }).waitFor();
    await shot("files-more");
    await page.getByRole("menuitem", { name: /Trash \(2\)/ }).click();
    assert.deepEqual(await calls(), ["trash list"]);

    // the Trash dialog: the kit's list, the folder and how long it keeps beside the title
    await page.goto(`${url}?trash`);
    await page.locator(".trash-row", { hasText: "Valve.mo" }).waitFor();
    await page.getByRole("dialog").getByText("kept 30 days").waitFor();
    const box = await page.getByRole("dialog").boundingBox();
    assert.ok(box && box.width >= 400, "the dialog has the list's width");
    await shot("trash");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
