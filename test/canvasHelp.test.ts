// End to end in a browser: the list behind the diagram's "?" names what Articula does, opened by the key too, and the
// notch's ⋯ says that inherited parts aren't drawn. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("canvasHelp.test.ts", { omc: true });

const at = (x: number) => `annotation(Placement(transformation(origin = {${x}, 0}, extent = {{-10, -10}, {10, 10}})))`;
const PLANT = `within Lab;
model Plant
  extends Lab.Base;
  Modelica.Electrical.Analog.Basic.Capacitor C(C = 1) ${at(40)};
equation
  connect(C.p, R.n);
end Plant;
`;
const BASE = `within Lab;
partial model Base
  Modelica.Electrical.Analog.Basic.Resistor R(R = 1) ${at(-40)};
  Modelica.Electrical.Analog.Basic.Ground ground ${at(0)};
end Base;
`;

test("the diagram's ? lists Articula's own gestures, and ⋯ counts the inherited parts it doesn't draw", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-canvashelp-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  fs.writeFileSync(path.join(lab, "package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(lab, "Base.mo"), BASE);
  fs.writeFileSync(path.join(lab, "Plant.mo"), PLANT);
  const { page, close } = await startApp(path.join(lab, "Plant.mo"), tmp);
  const shots = async (of: string) => {
    if (!process.env.PB_SHOTS) return;
    for (const theme of ["light", "dark"]) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${of}-${theme}.png`) });
    }
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "light";
    });
  };
  try {
    await page.locator('.react-flow__node[data-id="C"]').waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    await page.keyboard.press("?");
    const help = page.getByRole("dialog", { name: "Canvas gestures" });
    await help.waitFor({ timeout: 10_000 });
    const said = await help.innerText();
    assert.match(said, /Shift.*-drag a box/s);
    assert.match(said, /Bend a wire/);
    assert.match(said, /Branch a wire/);
    assert.match(said, /Remove a wire\s+Drag its end off the port/);
    assert.doesNotMatch(said, /Comment out|bypass|Move a port|double-click the canvas/);
    await shots("canvas-help");
    await page.keyboard.press("Escape");
    await help.waitFor({ state: "hidden" });

    await page.keyboard.press("ControlOrMeta+.");
    await page.locator('.notch-full button[aria-label^="More: Export"]').click();
    await page.getByText("2 not drawn as declared · 2 inherited parts are not drawn").waitFor({ timeout: 30_000 });
    await shots("inherited-note");
  } finally {
    await close();
  }
});
