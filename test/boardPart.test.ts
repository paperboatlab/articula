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
      type: { name: "PaperboatHardware.RoverUno", restriction: "model" },
      annotation: at(0, 0),
    },
    { $kind: "component", name: "load", type: { name: "Tank.Load", restriction: "model" }, annotation: at(200, -40) },
  ],
  connections: [{ lhs: cref("uno", "GND"), rhs: cref("load", "p") }],
  annotation: { Diagram: { graphics: [1] } }, // any: the drawing itself is the `diagram` op's
};
// a filled frame round the board
const DIAGRAM = [
  {
    extent: [-100, -100, 100, 100],
    g: [{ t: "Rectangle", extent: [-60, -40, 60, 40], fillColor: [200, 220, 240], fillPattern: "Solid" }],
  },
];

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
  "PaperboatHardware.RoverUno": {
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
      if (m.op === "diagram") return { art: DIAGRAM };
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
    // the model's own drawing lies under the board: a press on the board is the board's
    await page.locator(".react-flow__node-drawing").waitFor();
    const { x, y, width, height } = (await board.locator(".pb-pinout").boundingBox())!;
    const hit = await page.evaluate(
      ([px, py]) => document.elementFromPoint(px!, py!)!.closest(".react-flow__node")?.getAttribute("data-id"),
      [x + width / 2, y + (height * 3) / 4],
    );
    assert.equal(hit, "uno");
    // by its layer, and not only by coming first in the list
    const layer = (node: string) => page.locator(node).evaluate((el) => Number(getComputedStyle(el).zIndex));
    assert.ok((await layer(".react-flow__node-drawing")) < (await layer('.react-flow__node[data-id="uno"]')));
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

test("a wired pin of a board is an arrow: into it where the board reads, out of it where it drives", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const picture = {
    size: [300, 200],
    shapes: [{ rect: [0, 0, 300, 200], look: "board" }],
    pins: ["A0", "D1", "D2"].map((pin, i) => ({ pin, at: [60 + 60 * i, 8] })),
  };
  const icon = {
    icon: { g: [], ports: [port("A0", "top", 20), port("D1", "top", 40), port("D2", "top", 60)] },
    picture,
    connectors,
    // D2 is set in the model, the two others do what the board has them do
    kinds: { A0: ["analog_in", "digital_out"], D1: ["pwm_out", "digital_in"], D2: ["digital_in", "digital_out"] },
  };
  const uno = { ...INSTANCE.elements[0]!, modifiers: { pinD2: { kind: "PaperboatHardware.Kind.digital_out" } } };
  const wired = (pins: string[]) => ({
    ...INSTANCE,
    elements: [uno, INSTANCE.elements[1]],
    connections: pins.map((pin) => ({ lhs: cref("uno", pin), rhs: cref("load", "p") })),
  });
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await openTank(page, dist, (m) => {
      if (m.expr === "getModelInstance(Tank)") return JSON.stringify(JSON.stringify(wired(["A0", "D2"])));
      const cls = (m as { class?: string }).class ?? "";
      return m.op === "icon" ? (cls === "PaperboatHardware.RoverUno" ? icon : (ICONS[cls] ?? {})) : reply(m);
    });
    await page.locator('.react-flow__node[data-id="uno"] .pb-pinout').waitFor();
    await page.locator(".react-flow__edge-path").first().waitFor();
    const looks = await page.locator('.react-flow__node[data-id="uno"] .react-flow__handle.source').evaluateAll((all) =>
      all.map((h) => {
        const has = (c: string) => h.classList.contains(c);
        return `${h.getAttribute("data-handleid")} ${has("ip-triangle") ? (has("k-input") ? "in" : "out") : "plain"}`;
      }),
    );
    assert.deepEqual(looks, ["A0 in", "D1 plain", "D2 out"]); // nothing is wired to D1
  } finally {
    await browser.close();
  }
});
