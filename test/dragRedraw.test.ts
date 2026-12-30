// In a browser: a part dragged is drawn again with its own wires; the other parts, their wires and their squares of the
// overview stay as they were drawn. The built page (npm run build) against tank.ts's stand-in for the server, with three
// parts in Tank. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const PARTS = ["a", "b", "c"];
const at = (part: string, port: string) => ({ parts: [{ name: part }, { name: port }] });
const INSTANCE = {
  name: "Tank",
  elements: PARTS.map((name, i) => ({
    $kind: "component",
    name,
    type: "Tank.Two",
    annotation: {
      Placement: {
        transformation: {
          origin: [60 * i - 60, 0],
          extent: [
            [-10, -10],
            [10, 10],
          ],
        },
      },
    },
  })),
  connections: [{ lhs: at("b", "n"), rhs: at("c", "p") }],
};
const PIN = { kind: "acausal", handle: "square", size: 8, weight: 1.2 };
const ICON = {
  icon: {
    g: [],
    ports: [
      { id: "p", class: "Pin", side: "left", at: 50 },
      { id: "n", class: "Pin", side: "right", at: 50 },
    ],
  },
  connectors: { Pin: PIN },
};

// React tells its devtools of every commit. Counted from there, by the names of the parts and wires, which a built page
// keeps: an element of a part or a wire whose props are new, and a square of the overview that was drawn again.
const DRAWINGS = `
  window.drawn = [];
  const walk = (f) => {
    for (; f; f = f.sibling) {
      const was = f.alternate, p = f.memoizedProps;
      if (was && p !== was.memoizedProps) {
        const c = typeof p?.className === "string" ? p.className : "";
        if (/(^| )react-flow__(node|edge)( |$)/.test(c)) window.drawn.push(p["data-id"]);
      }
      if (was && p?.nodeColorFunc && f.flags & 1) window.drawn.push("overview " + p.id);
      if (!was || f.child !== was.child) walk(f.child);
    }
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {}, onScheduleFiberRoot() {},
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onCommitFiberRoot: (_, root) => walk(root.current),
  };
`;

test("a dragged part leaves the other parts, their wires and the overview's other squares as they were drawn", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.addInitScript(DRAWINGS);
    await openTank(page, dist, (m) => {
      if (m.expr === "getModelInstance(Tank)") return JSON.stringify(JSON.stringify(INSTANCE));
      return m.op === "icon" ? ICON : reply(m);
    });
    await page.locator(".react-flow__edge").waitFor({ state: "attached" });
    await page.waitForTimeout(1000); // the parts measured, the wire routed, the view fitted
    const box = (await page.locator('.react-flow__node[data-id="a"]').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 40, { steps: 2 }); // the drag begins, and the part is picked
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      (window as unknown as { drawn: string[] }).drawn.length = 0;
    });
    await page.mouse.move(x, y + 140, { steps: 10 });
    await page.waitForTimeout(500);
    const drawn = await page.evaluate(() => [...new Set((window as unknown as { drawn: string[] }).drawn)].sort());
    await page.mouse.up();
    assert.deepEqual(drawn, ["a", "overview a"]);
  } finally {
    await browser.close();
  }
});
