// In a browser, a model open: Files and the Variables sheet are sized by dragging their inner edge (the kit's Panel
// `onWidth`): the widths follow the drag, are kept after a reload, and are held to the window, the fit counting them
// (narrower, Files folds to its slim bar rather than squeeze the stage). The built page (npm run build) talks to the stand-in
// for the server (tank.ts), as narrow.test.ts. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIGURE_MIN, firstFigureWidth } from "../src/shell/layout.ts";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { openTank } from "./tank.ts";

test("the figure of a run starts at 45% of the room, and counts on Files to fold where there isn't enough", () => {
  assert.equal(firstFigureWidth(1920, 288, 380), 520);
  assert.equal(firstFigureWidth(1440, 288, 380), 417, "as wide as with Files folded");
  assert.equal(firstFigureWidth(1440, 38, 380), 417);
  assert.equal(firstFigureWidth(1000, 288, 380), FIGURE_MIN);
  assert.equal(firstFigureWidth(3840, 288, 380), 900);
});

test("Files and the Variables sheet are sized by their inner edge, kept after a reload, and held to the window", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openTank(page, dist);
    const settle = () => page.waitForTimeout(900); // the panels' slide
    await settle();
    const width = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((e) => e.getBoundingClientRect().width);
    const drag = async (sel: string, dx: number) => {
      const b = await page.locator(`${sel} > .panel-handle`).first().boundingBox();
      assert.ok(b, `${sel} has a handle`);
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 2, y, { steps: 4 });
      await page.mouse.move(x + dx, y, { steps: 4 });
      await page.mouse.up();
      await settle();
    };
    const FILES = ".panel.side-files";
    const SHEET = ".panel.studio-sheet";
    await page.getByRole("button", { name: "Show Variables" }).click();
    await settle();

    // Files: its right edge dragged 80 px wider
    const files0 = await width(FILES);
    await drag(FILES, 80);
    assert.ok(Math.abs((await width(FILES)) - (files0 + 80)) <= 2, `Files grew by the drag (${files0})`);
    // the sheet: its left edge dragged 60 px to the left
    const sheet0 = await width(SHEET);
    await drag(SHEET, -60);
    assert.ok(Math.abs((await width(SHEET)) - (sheet0 + 60)) <= 2, `the sheet grew by the drag (${sheet0})`);

    // kept after a reload
    const files1 = await width(FILES);
    const sheet1 = await width(SHEET);
    await page.reload();
    await openTank(page, dist);
    await settle();
    assert.ok(Math.abs((await width(FILES)) - files1) <= 2, "Files keeps its width after a reload");
    await page
      .getByRole("button", { name: "Show Variables" })
      .click()
      .catch(() => undefined); // open as left, or shown
    await settle();
    assert.ok(Math.abs((await width(SHEET)) - sheet1) <= 2, "the sheet keeps its width after a reload");

    // held to the window: in a window narrower than the kept widths the cards fit rather than the stage squeezed
    await page.setViewportSize({ width: 900, height: 900 });
    await settle();
    const stage = await width("main.panel.stage");
    assert.ok(stage >= 420 - 0.5 || (await width(FILES)) <= 40, `the stage keeps its width at 900 px (${stage})`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("a card dragged wider stops at the widest that fits, and folds none (#415)", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    let page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await openTank(page, dist);
    const settle = () => page.waitForTimeout(900); // the panels' slide
    await settle();
    const width = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((e) => e.getBoundingClientRect().width);
    const drag = async (sel: string, dx: number) => {
      const b = await page.locator(sel).first().boundingBox();
      assert.ok(b, `${sel} is there`);
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 8 });
      await page.mouse.up();
      await settle();
    };
    const FILES = ".panel.side-files";
    const SIMULATE = ".panel.simside";
    const SHEET = ".panel.studio-sheet";
    /** The stage is at its minimum, and `open` are cards still, not slim bars. */
    const fits = async (what: string, ...open: string[]) => {
      for (const sel of open) assert.ok((await width(sel)) > 100, `${what}: ${sel} stays open`);
      const stage = await width("main.panel.stage");
      assert.ok(Math.abs(stage - 420) <= 2, `${what}: it stops at the stage's minimum (${stage})`);
    };

    await drag(`${FILES} > .panel-handle`, 300);
    await fits("Files dragged wider", FILES, SIMULATE);
    for (const theme of ["light", "dark"] as const) {
      if (!process.env.PB_SHOTS) break;
      await page.emulateMedia({ colorScheme: theme });
      await shot(page, `widest-files-${theme}`);
    }
    await page.emulateMedia({ colorScheme: "light" });
    await settle(); // the theme fades over, and the page takes no drag meanwhile
    await drag(`${FILES} > .panel-handle`, -300); // back to its narrowest
    await drag(".split-handle[aria-label='Simulate width']", -600);
    await fits("Simulate dragged wider", FILES, SIMULATE);
    await drag(".split-handle[aria-label='Simulate width']", 600 - (await width(SIMULATE)) + 320);
    await page.getByRole("button", { name: "Show Variables" }).click();
    await settle();
    await drag(`${SHEET} > .panel-handle`, -500);
    await fits("Variables dragged wider", FILES, SHEET);

    // over Simulate, at the widths a new window has
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await openTank(page, dist);
    await page.getByRole("button", { name: "Show Variables" }).click();
    await settle();
    await drag(`${SHEET} > .panel-handle`, -500);
    await fits("Variables dragged wider over Simulate", FILES, SIMULATE, SHEET);
  } finally {
    await browser.close();
  }
});
