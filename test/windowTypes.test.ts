// The windows are the kit's types (paperboat-ui's Dialog): none of Articula's sets a size or a scroll of its own, and each
// of its own (pages/windowTypes.page.tsx), with more in it than fits, keeps its corners and keys and has nothing cut at a
// text size of 125 % in 960 by 600 and in a narrow window. In a browser; skipped without a Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { windowFaults, windowRules } from "@paperboatlab/ui/window-rules";
import type { Browser, Page } from "playwright-core";
import { buildPage, findChrome, need, root } from "./browser.ts";

const chrome = findChrome();
const options = { skip: !chrome && "no Chrome (set CHROME)", timeout: 120_000 };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "windows-"));
let browser: Browser | undefined, page: Page, url: string;

test("no window of Articula's sets a size or a scroll of its own", () => {
  assert.deepEqual(windowRules(path.join(root, "src")), []);
});

before(async () => {
  if (!chrome) return;
  url = await buildPage("windowTypes", dir);
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  browser = await chromium.launch({ executablePath: chrome });
  page = await browser.newPage();
});
after(async () => {
  await browser?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const [say, width, height, scale] of [
  ["at a text size of 125 % in 960 by 600", 960, 600, 1.25],
  ["in a narrow window", 640, 640, 1],
] as const)
  test(`every window keeps its corners and keys, and nothing is cut, ${say}`, options, async () => {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.waitForFunction("!!window.windows");
    const names = await page.evaluate(() => (window as unknown as { windows: string[] }).windows);
    const found: string[] = [];
    for (const name of names) {
      // a new load each time: the address differs before its #, so that the page is built anew
      await page.goto(`${url}?w=${name}#${name}`);
      await page.waitForFunction("!!window.windows");
      await page.evaluate((s) => (window as unknown as { applyScale: (s: number) => void }).applyScale(s), scale);
      await page.locator(".dialog").waitFor();
      // what it reads is in it, and it has been laid out
      await page.waitForFunction(() => !document.querySelector(".cd-body > .settings-note:only-child"));
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 200)))),
      );
      for (const fault of await page.evaluate(windowFaults)) found.push(`${name}: ${fault}`);
    }
    assert.deepEqual(found, []);
  });
