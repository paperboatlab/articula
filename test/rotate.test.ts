// A part turned or flipped on the diagram (the Placement's rotation and flipped extent): its wires end on its ports
// and leave them outwards, its ports sit where the turned icon has them, and its parameter's label stays upright.
// Every rotation, with no flip and a flip on each axis, made with the canvas's own keys on a part already wired
// (R turns it clockwise, F flips it left to right, Shift+F top to bottom). Needs a Chrome or Chromium (set CHROME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { flipPlacement, rotateIcon, rotatePlacement, type PlacementTransform } from "@paperboatlab/ui/canvas";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

const pins = [
  { id: "p", class: "PositivePin", side: "left" as const, at: 50 },
  { id: "n", class: "NegativePin", side: "right" as const, at: 50 },
];
type Pt = { x: number; y: number };
type Seen = {
  wires: Record<string, { from: Pt; fromNext: Pt; to: Pt; toNext: Pt }>;
  ports: Record<string, { at: Pt; half: Pt; side: string }[]>;
  labels: { text: string; a: number; b: number; c: number; d: number }[];
};

const OUT: Record<string, Pt> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

test("a turned or flipped part: its wires end on its ports, its ports go round with it, its label stays upright", {
  skip: skipPage,
  timeout: 180_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-rotate-"));
  const browser = await launch();
  try {
    const url = await buildPage("rotate", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.locator('.react-flow__node[data-id="C1"] .icon-art').waitFor();

    const settle = () => page.waitForTimeout(150);
    const seen = (): Promise<Seen> =>
      page.evaluate(() => {
        const centre = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        const onScreen = (p: SVGGeometryElement, at: number) => {
          const q = p.getPointAtLength(at).matrixTransform(p.getScreenCTM()!);
          return { x: q.x, y: q.y };
        };
        const wires: Seen["wires"] = {};
        for (const g of document.querySelectorAll<SVGGElement>(".react-flow__edge")) {
          const p = g.querySelector<SVGPathElement>("path.react-flow__edge-path")!;
          const n = p.getTotalLength();
          wires[g.dataset.id!] = {
            from: onScreen(p, 0),
            fromNext: onScreen(p, 4),
            to: onScreen(p, n),
            toNext: onScreen(p, n - 4),
          };
        }
        const ports: Seen["ports"] = {};
        for (const h of document.querySelectorAll<HTMLElement>(".react-flow__handle")) {
          const key = `${h.closest<HTMLElement>(".react-flow__node")!.dataset.id}.${h.dataset.handleid}`;
          const side = ["left", "right", "top", "bottom"].find((s) => h.classList.contains(`react-flow__handle-${s}`))!;
          const r = h.getBoundingClientRect();
          (ports[key] ??= []).push({ at: centre(r), half: { x: r.width / 2, y: r.height / 2 }, side });
        }
        const labels = [
          ...document.querySelectorAll<SVGTextElement>('.react-flow__node[data-id="C1"] .icon-art text'),
        ].map((t) => {
          const { a, b, c, d } = t.getScreenCTM()!;
          return { text: t.textContent ?? "", a, b, c, d };
        });
        return { wires, ports, labels };
      });

    const check = async (what: string, place: PlacementTransform) => {
      const s = await seen();
      const sides = Object.fromEntries(rotateIcon({ g: [], ports: pins }, place).ports!.map((p) => [p.id, p.side]));
      // the port squares are where the turned icon puts them, both handles of an acausal port in one place
      for (const port of ["p", "n"]) {
        const here = s.ports[`C1.${port}`];
        assert.ok(here?.length, `${what}: C1.${port} is drawn`);
        for (const h of here) assert.equal(h.side, sides[port], `${what}: C1.${port} on the ${sides[port]}`);
      }
      // each wire ends on its port and leaves it outwards, at both its ends
      for (const [id, w] of Object.entries(s.wires)) {
        const [a, b] = id.split("|");
        for (const [end, at, next] of [
          [a, w.from, w.fromNext],
          [b, w.to, w.toNext],
        ] as const) {
          const port = s.ports[end][0];
          // on the port's square (React Flow ends a wire on the square's outer edge)
          const off = Math.hypot(
            Math.max(0, Math.abs(at.x - port.at.x) - port.half.x),
            Math.max(0, Math.abs(at.y - port.at.y) - port.half.y),
          );
          assert.ok(off <= 1, `${what}: ${id} ends ${off.toFixed(1)}px off ${end}'s square`);
          const out = OUT[port.side];
          assert.ok((next.x - at.x) * out.x + (next.y - at.y) * out.y > 2, `${what}: ${id} leaves ${end} outwards`);
        }
      }
      // the parameter's label reads upright: no turn and no mirror on screen
      const label = s.labels.find((l) => l.text === "C=1");
      assert.ok(label, `${what}: C1's label is drawn`);
      assert.ok(
        label.a > 0 && label.d > 0 && Math.abs(label.b) < 1e-6 && Math.abs(label.c) < 1e-6,
        `${what}: C=1 is upright (${JSON.stringify(label)})`,
      );
    };

    const home = { x: 480, y: 360, rotation: 0 as const };
    for (const turns of [0, 1, 2, 3])
      for (const flip of [null, "x", "y"] as const) {
        await page.evaluate((at) => window.setPlacement("C1", at), home);
        await settle();
        await page.locator('.react-flow__node[data-id="C1"] .plate').click();
        let want: PlacementTransform = { rotation: 0 };
        for (let i = 0; i < turns; i++) {
          await page.keyboard.press("r");
          want = rotatePlacement(want, true);
        }
        if (flip) {
          await page.keyboard.press(flip === "x" ? "f" : "Shift+F");
          want = flipPlacement(want, flip);
        }
        await settle();
        const what = `${turns * 90}° clockwise${flip ? `, flipped on ${flip}` : ""}`;
        const placed = (await page.evaluate(() => window.placements())).C1;
        assert.equal(placed.rotation, want.rotation ?? 0, `${what}: rotation`);
        assert.equal(Boolean(placed.mirror), Boolean(want.mirror), `${what}: mirror`);
        await check(what, want);
        if (turns === 1 && !flip) await shot(page, "rotate-90cw");
      }

    // a part read from a file already turned (the bug report's C1): the same
    await page.evaluate(() => window.setPlacement("C1", { x: 480, y: 360, rotation: 90 }));
    await settle();
    await check("read turned 90°", { rotation: 90 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
