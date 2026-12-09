// In a browser, a model open (Tank, against the stand-in server of tank.ts): the bar in a narrow window (the owner's
// choice 2026-12-08, option B, icons only; the kit's useBarFit). At 720, 560 and 480 px, in a Paperboat window (its
// window keys), every key of the bar is inside it and the bar never takes the page past the window; the menus are one
// Menu key that Alt opens, Check shows its icon only, and an icon-only key names itself in the kit's tooltip. At 1280 px
// the full bar. Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without it or dist/.
// PB_SHOTS=<dir> saves the screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { openTank } from "./tank.ts";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const need = requireFrom(path.join(root, "package.json")); // not bundled: playwright-core at run time
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));
const dist = path.join(root, "dist");
const skip = !fs.existsSync(path.join(dist, "index.html"))
  ? "no dist/ (npm run build)"
  : !chrome && "no Chrome (set CHROME)";
const WINDOW = `window.paperboatWindow = { platform: "linux", minimize() {}, toggleMaximize() {}, close() {}, setZoom() {}, onMaximized(fn) { fn(false); return () => {}; } };`;

/** The bar's keys in view past its inner edge or the window's (the window keys over their room); how far the bar takes the page past the window. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".win > .bar")!,
      r = bar.getBoundingClientRect(),
      s = getComputedStyle(bar);
    const edge = Math.min(r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight), innerWidth) + 0.5;
    const keys = [
      ...bar.querySelectorAll<HTMLElement>("button, .window-keys-room"),
      ...document.querySelectorAll<HTMLElement>(".window-keys button"),
    ].filter((k) => k.checkVisibility());
    const past = keys
      .filter((k) => k.getBoundingClientRect().right > edge)
      .map((k) => k.getAttribute("aria-label") || k.textContent!.trim() || k.className);
    const parts = [...bar.querySelectorAll<HTMLElement>(":scope > *, :scope > .bend > *")].map(
      (e) => e.getBoundingClientRect().right,
    );
    return {
      past,
      over: Math.max(
        0,
        bar.scrollWidth - bar.clientWidth,
        Math.ceil(Math.max(r.right, ...parts) - document.documentElement.clientWidth),
      ),
      fit: bar.dataset.fit ?? "",
    };
  });

test("narrow windows: the bar's keys show their icons only and every one is in the bar, at 720, 560 and 480 px", {
  skip,
  timeout: 120_000,
}, async () => {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 640 }, colorScheme: "light" });
    await ctx.addInitScript(WINDOW);
    const page = await ctx.newPage();
    await openTank(page, dist);
    await page.evaluate(() => document.fonts.ready);
    const shot = async (name: string, height = 64) => {
      if (process.env.PB_SHOTS)
        await page.screenshot({
          path: path.join(process.env.PB_SHOTS, `articula-topbar-${name}.png`),
          clip: { x: 0, y: 0, width: page.viewportSize()!.width, height },
        });
    };
    await page.waitForTimeout(4000); // every transition done: the PR's wide screenshots compare pixel for pixel
    await shot("1280");
    assert.deepEqual(await measure(page), { past: [], over: 0, fit: "" }, "at 1280 the full bar");

    for (const width of [720, 560, 480]) {
      await page.setViewportSize({ width, height: 640 });
      await page.waitForTimeout(900);
      await shot(`${width}`);
      const m = await measure(page);
      assert.deepEqual(m.past, [], `at ${width} every key is inside the bar (${m.fit})`);
      assert.equal(m.over, 0, `at ${width} the bar takes the page no wider than the window`);
    }

    // Check: its icon only, named in the kit's tooltip with its keys, no native title, its name kept for a screen
    // reader (its label out of view, its aria-label the kit's meanwhile)
    await page.setViewportSize({ width: 720, height: 640 });
    await page.waitForTimeout(600);
    const check = page.locator(".win > .bar .bend > .key.sm").first();
    assert.equal(await check.getAttribute("aria-label"), "Check");
    assert.equal(
      await check.evaluate((k) =>
        [k.textContent, k.querySelector(".bar-label")!.getBoundingClientRect().width <= 1].join(),
      ),
      "Check,true",
    );
    assert.equal(await check.getAttribute("title"), null, "no native title");
    await check.hover();
    await page.waitForFunction(
      () => document.querySelector(".bar-tip")?.textContent === "Check the modelCtrl Shift C",
      null,
      { timeout: 3000 },
    );
    await page.waitForTimeout(400); // its fade in
    await shot("720-tip", 110);
    await page.getByRole("button", { name: "Console (Ctrl `)" }).hover();
    await page.waitForFunction(() => document.querySelector(".bar-tip")?.textContent === "ConsoleCtrl `", null, {
      timeout: 3000,
    });

    // the menus are one Menu key; Alt opens it
    await page.mouse.move(300, 400);
    await page.keyboard.press("Alt");
    await page.locator('.pop-float .menu[aria-label="Menu"]').waitFor({ timeout: 3000 });
    await page.keyboard.press("Escape");

    // wide again: the full bar, Check's name back
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.waitForTimeout(600);
    assert.deepEqual(await measure(page), { past: [], over: 0, fit: "" });
    assert.equal(await check.getAttribute("title"), "Check the model (Ctrl Shift C)");
    assert.equal(await check.getAttribute("aria-label"), null, "named by its words again");
    assert.ok(await check.getByText("Check").isVisible());
  } finally {
    await browser.close();
  }
});
