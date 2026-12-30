// End to end in a browser: a part's popover stands beside its block, and the plot's variable picker beside its plot, at
// any interface scale. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";
import { ended, openPlotVars } from "./run-cards.ts";

const skip = skipServer("popoverScale.test.ts", { omc: true });

const RIG = `model Rig
  Modelica.Blocks.Sources.Sine sine(f = 1) annotation(Placement(transformation(extent = {{-40, -10}, {-20, 10}})));
  Modelica.Blocks.Continuous.Integrator integrator annotation(Placement(transformation(extent = {{0, -10}, {20, 10}})));
equation
  connect(sine.y, integrator.u) annotation(Line(points = {{-19, 0}, {-2, 0}}));
end Rig;
`;

/** A browser tab's interface scale: CSS zoom on the page, as the kit's applyScale sets it. */
const scaled = (page: Page, zoom: number) =>
  page.evaluate((z) => {
    const root = document.documentElement;
    root.style.zoom = z === 1 ? "" : String(z);
    if (z === 1) root.style.removeProperty("--page-zoom");
    else root.style.setProperty("--page-zoom", String(z));
  }, zoom);

test("a popover stands beside its block at 75, 100 and 125 %", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-popover-scale-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = page.locator('.react-flow__node[data-id="integrator"]');
    await node.waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const popover = page.locator(".studio-popover");
    for (const zoom of [1.25, 0.75, 1]) {
      await scaled(page, zoom);
      await page.waitForTimeout(500);
      await node.click();
      await popover.waitFor();
      await page.waitForTimeout(500); // its units are read, and it takes its place once more
      const block = (await node.boundingBox())!,
        box = (await popover.boundingBox())!;
      const gap = box.x - (block.x + block.width);
      assert.ok(Math.abs(gap - 8 * zoom) < 3, `at ${zoom}: ${gap} px right of the block`);
      assert.ok(Math.abs(box.y - block.y) < 3, `at ${zoom}: the popover's top ${box.y}, the block's ${block.y}`);
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "detached" });
    }
  } finally {
    await close();
  }
});

test("the plot's variable picker opens beside its plot at 75, 100 and 125 %", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-picker-scale-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    await page.locator('.react-flow__node[data-id="integrator"]').waitFor({ timeout: 180_000 });
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    await ended(page, 1);
    const plot = page.locator(".run-plot");
    const picker = page.getByRole("dialog", { name: "Variables of the plot" });
    const window = page.viewportSize()!;
    for (const zoom of [1.25, 0.75, 1]) {
      await scaled(page, zoom);
      await page.waitForTimeout(500);
      await openPlotVars(page);
      await page.waitForTimeout(800); // it follows its plot while that moves
      const at = (await plot.boundingBox())!,
        box = (await picker.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= window.width, `at ${zoom}: the picker from x ${box.x}`);
      assert.ok(box.y >= 0 && box.y + box.height <= window.height, `at ${zoom}: the picker from y ${box.y}`);
      const gap = Math.max(box.x - (at.x + at.width), at.x - (box.x + box.width));
      assert.ok(Math.abs(gap - 8 * zoom) < 3, `at ${zoom}: ${gap} px beside the plot`);
      await page.keyboard.press("Escape");
      await picker.waitFor({ state: "hidden" });
    }
  } finally {
    await close();
  }
});
