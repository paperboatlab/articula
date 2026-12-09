// Wires go round the parts in their way (the kit's routeWires): on the RC circuit (test/pages/rotate.page.tsx), at
// every turn and flip of C1, no wire runs under a part's plate past its own port, and no two wires run along each
// other. Needs a Chrome or Chromium (set CHROME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

type Seen = { wire: string; under: string[]; along: string[] }[];

test("a wire goes round the parts in its way and never along another wire", {
  skip: skipPage,
  timeout: 180_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-route-"));
  const browser = await launch();
  try {
    const url = await buildPage("rotate", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.locator('.react-flow__node[data-id="C1"] .icon-art').waitFor();

    // each wire sampled every 2 px on screen, past 8 px from its ends (its stubs out of its ports): the plates it
    // runs under, and the wires it runs along (within 1.5 px of their samples, for 12 px or more)
    const seen = (): Promise<Seen> =>
      page.evaluate(() => {
        const plates = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].map((n) => ({
          id: n.dataset.id!,
          r: n.querySelector(".plate")!.getBoundingClientRect(),
        }));
        const wires = [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].map((g) => {
          const p = g.querySelector<SVGPathElement>("path.react-flow__edge-path")!;
          const n = p.getTotalLength();
          const pts: { x: number; y: number }[] = [];
          for (let at = 8; at <= n - 8; at += 2) {
            const q = p.getPointAtLength(at).matrixTransform(p.getScreenCTM()!);
            pts.push({ x: q.x, y: q.y });
          }
          return { id: g.dataset.id!, pts };
        });
        return wires.map((w) => ({
          wire: w.id,
          under: plates
            .filter(({ r }) =>
              w.pts.some((q) => q.x > r.left + 2 && q.x < r.right - 2 && q.y > r.top + 2 && q.y < r.bottom - 2),
            )
            .map((p) => p.id),
          along: wires
            .filter((o) => o !== w)
            .filter((o) => w.pts.filter((q) => o.pts.some((u) => Math.hypot(u.x - q.x, u.y - q.y) <= 1.5)).length >= 6)
            .map((o) => o.id),
        }));
      });

    const home = { x: 480, y: 360, rotation: 0 as const };
    for (const turns of [0, 1, 2, 3])
      for (const flip of [null, "f", "Shift+F"] as const) {
        await page.evaluate((at) => window.setPlacement("C1", at), home);
        await page.waitForTimeout(150);
        await page.locator('.react-flow__node[data-id="C1"] .plate').click();
        for (let i = 0; i < turns; i++) await page.keyboard.press("r");
        if (flip) await page.keyboard.press(flip);
        await page.waitForTimeout(150);
        const what = `${turns * 90}° clockwise${flip ? `, ${flip}` : ""}`;
        for (const w of await seen()) {
          assert.deepEqual(w.under, [], `${what}: ${w.wire} runs under ${w.under.join(", ")}`);
          assert.deepEqual(w.along, [], `${what}: ${w.wire} runs along ${w.along.join(", ")}`);
        }
        if (turns === 3 && !flip) await shot(page, "route-90ccw");
      }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
