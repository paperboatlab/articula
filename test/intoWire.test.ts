// End to end in a browser: a part put into a signal wire (select it, `/`, Enter) takes the signal from where it comes, also
// when that is the model's own input, and gives it on to where it went. Needs the built page and server, omc and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("intoWire.test.ts", { omc: true });

const gain = (name: string, x: number, y: number) =>
  `  Modelica.Blocks.Math.Gain ${name}(k = 1) annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})));\n`;

// `wind` is the model's own input, and to what is inside the model it is where the signal comes from
const INTO = `model Into
  Modelica.Blocks.Interfaces.RealInput wind annotation(Placement(transformation(origin = {-100, 0}, extent = {{-10, -10}, {10, 10}})));
${gain("craft", 0, 0)}  Modelica.Blocks.Interfaces.RealOutput lift annotation(Placement(transformation(origin = {100, 0}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(wind, craft.u);
  connect(craft.y, lift);
end Into;
`;

test("a part put into a wire from the model's own input or to its own output is wired the way the signal runs", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-into-wire-");
  const file = path.join(tmp, "work", "Into.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, INTO);
  const { page, port, close } = await startApp(file, tmp);
  try {
    page.setDefaultTimeout(120_000);
    await page.locator('.react-flow__node[data-id="craft"]').waitFor();
    const omc = omcFrom(page, port);
    for (const [a, b, part, wires] of [
      ["wind", "craft.u", "F1", ["wind|F1.u", "F1.y|craft.u"]],
      ["craft.y", "lift", "F2", ["craft.y|F2.u", "F2.y|lift"]],
    ] as const) {
      const wire = page.locator(`.react-flow__edge[data-id="${a}|${b}"] path.react-flow__edge-path`);
      await wire.waitFor({ state: "attached" });
      const [x, y] = await wire.evaluate((p: SVGPathElement) => {
        const on = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(p.getScreenCTM()!);
        return [on.x, on.y] as const;
      });
      await page.mouse.click(x, y);
      await page.keyboard.press("/");
      await page.getByPlaceholder(`Insert into ${a} - ${b}…`).waitFor();
      await page.keyboard.type("Continuous.FirstOrder");
      const line = page.getByTestId("splice-line");
      await line.filter({ hasText: `${part}:` }).waitFor();
      await shot(page, `into-wire-${part}`);
      assert.equal(await line.textContent(), `Insert ${part}: ${a} -> u, y -> ${b}`);
      await page.keyboard.press("Enter");
      for (const id of wires) await page.locator(`.react-flow__edge[data-id="${id}"]`).waitFor({ state: "attached" });
    }
    assert.match(await omc("checkModel(Into)"), /completed successfully/, await omc("list(Into)"));
  } finally {
    await close();
  }
});
