// End to end in a browser: a wire a loop writes with an index name is drawn at its parts, and is changed in Text only.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("loopWire.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const RIG = `model Rig "Two sources added up in a loop"
  Modelica.Blocks.Sources.Constant src[2](each k = 1) ${at(-40)};
  Modelica.Blocks.Math.Sum sum(nin = 2) ${at(20)};
equation
  for i in 1:2 loop
    connect(src[i].y, sum.u[i]);
  end for;
end Rig;
`;

test("a wire with a loop's index is drawn, and Delete on it says to change the text (#701)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-loopwire-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    await page.locator('.react-flow__node[data-id="sum"]').waitFor({ timeout: 180_000 });
    const wire = page.locator(".react-flow__edge");
    await wire.waitFor({ state: "attached", timeout: 30_000 }); // a level wire has no height
    assert.equal(await wire.count(), 1);
    await shot(page, "loop-wire");
    const [x, y] = await wire.locator("path.react-flow__edge-path").evaluate((path: SVGPathElement) => {
      const middle = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
      return [middle.x, middle.y] as const;
    });
    await page.mouse.click(x, y);
    await page.keyboard.press("Delete");
    await page
      .getByText("The wire from src to sum has an index that is no number, as in a loop: delete it in the Text view")
      .first()
      .waitFor({ timeout: 30_000 });
    assert.equal(await wire.count(), 1);
    assert.equal(fs.readFileSync(file, "utf8"), RIG);
  } finally {
    await close();
  }
});
