// In a browser: a board's part is drawn from its picture, with a port on each pin's pad. A wire to a pin that the board
// has twice goes to the place nearest its other end, and the part isn't turned. The built page (npm run build) against
// tank.ts's stand-in for the server. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const at = (x: number, y: number) => ({
  Placement: { transformation: { origin: [x, y], extent: [[-10, -10] as const, [10, 10] as const] } },
});
const cref = (part: string, port: string) => ({ $kind: "cref", parts: [{ name: part }, { name: port }] });
const INSTANCE = {
  name: "Tank",
  elements: [
    {
      $kind: "component",
      name: "uno",
      type: { name: "PaperboatBoards.rover.uno", restriction: "model" },
      annotation: at(0, 0),
    },
    { $kind: "component", name: "load", type: { name: "Tank.Load", restriction: "model" }, annotation: at(200, -40) },
  ],
  connections: [{ lhs: cref("uno", "GND"), rhs: cref("load", "p") }],
};

const PIN = "Modelica.Electrical.Analog.Interfaces.PositivePin";
const port = (id: string, side: string, place: number) => ({ id, class: PIN, side, at: place });
const PICTURE = {
  size: [300, 200],
  shapes: [{ rect: [0, 0, 300, 200], look: "board" }],
  pins: [
    { pin: "D1", text: "1", at: [60, 8] },
    { pin: "AREF", at: [90, 8] }, // printed, and no port
    { pin: "GND", at: [8, 100] },
    { pin: "GND", at: [292, 100] },
  ],
};
const connectors = { [PIN]: { kind: "acausal", handle: "square", alt: "filled", size: 8 } };
const ICONS: Record<string, unknown> = {
  "PaperboatBoards.rover.uno": {
    icon: { g: [], ports: [port("D1", "top", 30), port("GND", "left", 50)] },
    picture: PICTURE,
    connectors,
  },
  "Tank.Load": { icon: { g: [], ports: [port("p", "left", 50), port("n", "right", 50)] }, connectors },
};

test("a board's part has a port on each pin's pad, wires go to the nearest GND, and it isn't turned", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const asked: string[] = [];
    await openTank(page, dist, (m) => {
      asked.push(m.expr ?? m.op);
      if (m.expr === "getModelInstance(Tank)") return JSON.stringify(JSON.stringify(INSTANCE));
      return m.op === "icon" ? (ICONS[(m as { class?: string }).class ?? ""] ?? {}) : reply(m);
    });
    const board = page.locator('.react-flow__node[data-id="uno"]');
    await board.locator(".pb-pinout").waitFor();
    await page.locator(".react-flow__edge-path").waitFor();

    const seen = await page.evaluate(() => {
      const node = document.querySelector('.react-flow__node[data-id="uno"]')!;
      const middle = (el: Element) => {
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      const pads = [...node.querySelectorAll(".pb-pinout-pin rect")].map(middle);
      const handles = [...node.querySelectorAll(".react-flow__handle.source")].map((h) => {
        const [x, y] = middle(h);
        return {
          id: h.getAttribute("data-handleid"),
          off: Math.min(...pads.map(([px, py]) => Math.hypot(x! - px!, y! - py!))),
        };
      });
      // the end of the wire that is at the board
      const path = document.querySelector<SVGPathElement>(".react-flow__edge-path")!;
      const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
      const nearest = [...node.querySelectorAll(".react-flow__handle.source")]
        .map((h) => ({
          id: h.getAttribute("data-handleid"),
          far: Math.hypot(start.x - middle(h)[0]!, start.y - middle(h)[1]!),
        }))
        .sort((a, b) => a.far - b.far)[0]!;
      const inks = [
        getComputedStyle(node.querySelector(".react-flow__handle.source")!).getPropertyValue("--ip-color"),
        getComputedStyle(path).stroke,
      ];
      return { handles, wire: nearest.id, inks };
    });
    assert.deepEqual(
      seen.handles.map((h) => h.id),
      ["D1", "GND", "GND~1"],
    );
    assert.ok(
      seen.handles.every((h) => h.off < 1),
      JSON.stringify(seen.handles),
    );
    assert.equal(seen.wire, "GND~1", "the GND on the load's side");
    // neither part has a domain: the pin and its wire are in the electrical one all the same
    const electrical = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--dom-electrical)";
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      return rgb;
    });
    assert.ok(seen.inks[0], "the pin has an ink of its own");
    assert.equal(seen.inks[1], electrical);

    // R and F leave the board as it is: its drawing doesn't turn
    await board.locator(".pb-pinout").click({ position: { x: 150, y: 120 } });
    await page.locator('.react-flow__node[data-id="uno"].selected').waitFor();
    await page.waitForTimeout(300);
    asked.length = 0;
    for (const key of ["r", "f"]) await page.keyboard.press(key);
    await page.waitForTimeout(1000);
    assert.deepEqual(
      asked.filter((e) => /^updateComponent/.test(e)),
      [],
    );
  } finally {
    await browser.close();
  }
});
