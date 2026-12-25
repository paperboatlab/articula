// In a browser: a long note under a menu's items wraps instead of widening the menu; dialog titles are sentences.
// Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a long note under a menu wraps", { skip: skipPage, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-note-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
    await page.goto(await buildPage("menuNote", dir));
    await page.getByRole("button", { name: "More" }).click();
    const width = (await page.getByRole("menu").boundingBox())!.width;
    assert.ok(width < 340, `the menu is ${width} px wide`);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a "New …" dialog is titled as a sentence, as its help page is', () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src/shell/files.ts"), "utf8");
  assert.deepEqual(src.match(/title: "New [A-Z][^"]*"/g), null);
});
