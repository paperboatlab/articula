// End to end in a browser: `/` with a wire selected opens quick add beside the wire. The box lies on neither the wire nor
// its two parts: under them, over them near the window's bottom, and beside a wire as tall as the canvas. Needs the
// built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { besideWire } from "../src/canvas/QuickAdd.tsx";

const skip = skipServer("quickAddWire.test.ts", { omc: true });

const gain = (name: string, x: number, y: number) =>
  `  Modelica.Blocks.Math.Gain ${name}(k = 1) annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})));\n`;
const RIG = `model Rig
${gain("top1", -40, 100)}${gain("top2", 40, 100)}${gain("low1", -40, -100)}${gain("low2", 40, -100)}equation
  connect(top1.y, top2.u);
  connect(low1.y, low2.u);
  connect(top2.y, low1.u);
end Rig;
`;

test("quick add stands beside the wire it splices into", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("articula-quickadd-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp, { context: { viewport: { width: 1360, height: 820 } } });
  try {
    await page.locator('.react-flow__node[data-id="low2"]').waitFor({ timeout: 120_000 });
    const box = page.locator(".search-box");
    for (const [a, b] of [
      ["top1.y", "top2.u"],
      ["low1.y", "low2.u"],
      ["top2.y", "low1.u"],
    ] as const) {
      const wire = page.locator(`.react-flow__edge[data-id="${a}|${b}"] path.react-flow__edge-path`);
      await wire.waitFor({ state: "attached" });
      // a quarter of the way along: the middle of the long one lies under the map
      const [x, y] = await wire.evaluate((p: SVGPathElement) => {
        const on = p.getPointAtLength(p.getTotalLength() / 4).matrixTransform(p.getScreenCTM()!);
        return [on.x, on.y] as const;
      });
      await page.mouse.click(x, y);
      await page.keyboard.press("/");
      await page.getByPlaceholder(`Insert into ${a} - ${b}…`).waitFor();
      await box.getByRole("option").first().waitFor();
      await box.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))); // it glides into place
      await shot(page, `quick-add-${a}`);
      const at = (await box.boundingBox())!;
      const on = await page.evaluate(
        ([wire, ends, r]) =>
          [...document.querySelectorAll<HTMLElement>(".react-flow__edge, .react-flow__node")]
            .filter((el) => el.dataset.id === wire || ends.includes(el.dataset.id!))
            .flatMap((el) => [el, ...el.querySelectorAll(".plate-cap")])
            .map((el) => el.getBoundingClientRect())
            .filter((e) => e.left < r.x + r.width && e.right > r.x && e.top < r.y + r.height && e.bottom > r.y).length,
        [`${a}|${b}`, [a, b].map((p) => p.split(".")[0]!), at] as const,
      );
      assert.equal(on, 0, `${a} - ${b}: the box at ${JSON.stringify(at)} lies on it`);
      assert.ok(at.x >= 0 && at.y >= 0 && at.x + at.width <= 1360 && at.y + at.height <= 820, "whole in the window");
      await page.keyboard.press("Escape");
      await box.waitFor({ state: "detached" });
    }
  } finally {
    await close();
  }
});

test("where quick add stands: under or over a wire, else at its side, else the canvas's top", () => {
  const canvas = { left: 300, top: 100, right: 1100, bottom: 700 };
  const view = { width: 1400, height: 800 };
  const beside = (left: number, top: number, right: number, bottom: number, z = 1) =>
    besideWire({ left, top, right, bottom }, canvas, view, z);
  const gap = 8;
  assert.deepEqual(beside(600, 200, 800, 280), { line: { top: 200 - gap, bottom: 280 + gap, left: 500 } });
  assert.deepEqual(beside(300, 600, 400, 680), { line: { top: 600 - gap, bottom: 680 + gap, left: 300 + gap } });
  assert.deepEqual(beside(600, 150, 800, 650), { at: { x: 800 + gap, y: 150 - gap } }, "its right side");
  assert.deepEqual(beside(800, 150, 1000, 650), { at: { x: 800 - gap - 400, y: 150 - gap } }, "its left side");
  // at 125 % the box is that much wider in the viewport
  assert.deepEqual(beside(600, 150, 800, 650, 1.25), { at: { x: 800 + gap, y: 150 - gap } });
  assert.deepEqual(beside(800, 150, 1000, 650, 1.25), { at: { x: 800 - gap - 500, y: 150 - gap } });
  assert.equal(beside(320, 110, 1090, 690), undefined, "no room anywhere");
  assert.equal(beside(600, 720, 800, 780), undefined, "scrolled out of the canvas");
});
