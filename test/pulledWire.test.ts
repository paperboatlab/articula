// End to end in a browser: the wire one pulls from a port is the wire that lands. With the button down it runs level and
// upright between the kit's round corners, leaves the port on the side where the port stands (on a turned part too), and
// has the ink, weight and dash of the wire it becomes. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("pulledWire.test.ts", { omc: true });

const part = (declared: string, x: number, y: number, turned = 0) =>
  `  Modelica.${declared} annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}}, rotation = ${turned})));\n`;
const RIG = `model Rig
${[
  part("Electrical.Analog.Basic.Resistor R1(useHeatPort = true)", -60, 60),
  part("Electrical.Analog.Basic.Capacitor C1(C = 1)", 40, 60, 90),
  part("Mechanics.Rotational.Components.Inertia J1(J = 1)", -60, 10),
  part("Mechanics.Rotational.Components.Inertia J2(J = 1)", 40, 10),
  part("Thermal.HeatTransfer.Components.HeatCapacitor H1(C = 1)", -60, -40),
  part("Thermal.HeatTransfer.Components.HeatCapacitor H2(C = 1)", 40, -40),
  part("Blocks.Sources.Constant k1(k = 1)", -60, -90),
  part("Blocks.Math.Gain g1(k = 1)", 40, -90),
].join("")}end Rig;
`;

/** `by`: where the pointer stops on the way, from the port, clear of every port. `same`: the port it starts at already
 *  says how the wire will look. A resistor's heat port doesn't: its wire is pulled in the resistor's electrical blue and
 *  lands in the thermal red of the other end. */
const PULLS = [
  { from: "R1.p", to: "C1.p", by: [-90, 70], same: true },
  { from: "J1.flange_b", to: "J2.flange_a", by: [90, 60], same: true },
  { from: "H1.port", to: "H2.port", by: [90, 60], same: true },
  { from: "k1.y", to: "g1.u", by: [90, 60], same: true },
  { from: "C1.n", to: "R1.n", by: [90, -70], same: true },
  { from: "R1.heatPort", to: "H1.port", by: [90, 60], same: false },
] as const;

/** Level or upright between its corners: M, L and the kit's rounded corners (Q), nothing else. Returns the way it
 *  leaves the port. */
function square(d: string, what: string): string {
  const steps = [...d.matchAll(/([A-Z])([^A-Z]*)/g)].map(
    ([, command, rest]) => [command!, rest!.trim().split(/[ ,]+/).map(Number)] as const,
  );
  assert.deepEqual(
    steps.filter(([command]) => !"MLQ".includes(command)),
    [],
    `${what}: ${d}`,
  );
  const straight = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) < 0.01 || Math.abs(a[1]! - b[1]!) < 0.01;
  let at = steps[0]![1];
  for (const [command, numbers] of steps.slice(1)) {
    const end = numbers.slice(-2);
    const corner = command === "Q" ? numbers.slice(0, 2) : end;
    assert.ok(straight(at, corner) && straight(corner, end), `${what}: slants at ${command} ${numbers}: ${d}`);
    at = end;
  }
  const [dx, dy] = [0, 1].map((i) => steps[1]![1][i]! - steps[0]![1][i]!);
  return Math.abs(dx!) > Math.abs(dy!) ? (dx! < 0 ? "left" : "right") : dy! < 0 ? "top" : "bottom";
}

test("the wire pulled from a port looks as it will when it lands", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("articula-pulled-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.locator('.react-flow__node[data-id="g1"]').waitFor({ timeout: 120_000 });
    const port = (end: string) => {
      const [name, id] = end.split(".");
      return page.locator(`.react-flow__node[data-id="${name}"] .react-flow__handle[data-handleid="${id}"]`).first();
    };
    const middle = async (end: string) => {
      const box = (await port(end).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };
    const style = (selector: string) =>
      page.locator(selector).evaluate((p) => {
        const { stroke, strokeWidth, strokeDasharray } = getComputedStyle(p);
        return { stroke, strokeWidth, strokeDasharray };
      });
    const pulled = ".react-flow__connection path";

    for (const { from, to, by, same } of PULLS) {
      const what = `${from} to ${to}`;
      const stands = await port(from).evaluate((h) =>
        ["left", "right", "top", "bottom"].find((s) => h.classList.contains(`react-flow__handle-${s}`)),
      );
      const [fx, fy] = await middle(from);
      const [tx, ty] = await middle(to);
      await page.mouse.move(fx, fy);
      await page.mouse.down();
      await page.mouse.move(fx + by[0], fy + by[1], { steps: 8 });
      await page.locator(pulled).waitFor({ state: "attached" });
      await shot(page, `pulled-${from}`);
      const d = (await page.locator(pulled).getAttribute("d"))!;
      assert.equal(square(d, what), stands, `${what}: leaves the port on its side`);
      assert.match(d, /Q/, `${what}: round corners`);
      const free = await style(pulled);
      await page.mouse.move(tx, ty, { steps: 8 });
      const over = await style(pulled);
      await page.mouse.up();
      const lands = `.react-flow__edge:is([data-id="${from}|${to}"], [data-id="${to}|${from}"]) path.react-flow__edge-path`;
      await page.locator(lands).waitFor({ state: "attached", timeout: 30_000 });
      const landed = await style(lands);
      assert.deepEqual(over, landed, `${what}: on the port it looks as it lands`);
      if (same) assert.deepEqual(free, landed, `${what}: on the way too`);
    }

    // over a port that refuses it, it stays the wire of the port it comes from
    const [fx, fy] = await middle("R1.p");
    const [tx, ty] = await middle("J2.flange_a");
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move(fx - 90, fy + 70, { steps: 8 });
    const free = await style(pulled);
    await page.mouse.move(tx, ty, { steps: 8 });
    assert.deepEqual(await style(pulled), free, "over a port that refuses it");
    await page.mouse.up();
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
