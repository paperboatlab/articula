// End to end in a browser: a part's popover stands beside its block at any interface scale. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("popoverScale.test.ts", { omc: true });

const RIG = `model Rig
  Modelica.Blocks.Continuous.Integrator integrator annotation(Placement(transformation(extent = {{0, -10}, {20, 10}})));
end Rig;
`;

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
      // a browser tab's interface scale: CSS zoom on the page, as the kit's applyScale sets it
      await page.evaluate((z) => {
        const root = document.documentElement;
        root.style.zoom = z === 1 ? "" : String(z);
        if (z === 1) root.style.removeProperty("--page-zoom");
        else root.style.setProperty("--page-zoom", String(z));
      }, zoom);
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
