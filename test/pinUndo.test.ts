// End to end in a browser: a pin moved on Export station's block is written into the model as it is moved, and Ctrl Z and
// Redo take it back and bring it again, as any edit, from the diagram. Needs the built page (npm run build), the built
// server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("pinUndo.test.ts", { omc: true });

const TANK = `model Tank
  Modelica.Blocks.Interfaces.RealInput u annotation (Placement(transformation(extent={{-120,-10},{-100,10}})));
  Modelica.Blocks.Math.Gain g(k=1) annotation (Placement(transformation(extent={{-10,-10},{10,10}})));
equation
  connect(u, g.u);
end Tank;
`;

test("a pin moved in Export station is in the file at once, and Ctrl Z takes it back", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-pinundo-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TANK);
  const { page, close } = await startApp(file, tmp);
  try {
    const read = () => fs.readFileSync(file, "utf8");
    const until = async (what: string, ok: () => boolean) => {
      for (let i = 0; i < 80 && !ok(); i++) await page.waitForTimeout(250);
      assert.ok(ok(), `${what}:\n${read()}`);
    };
    await page.locator('.react-flow__node[data-id="g"]').waitFor();
    await page.keyboard.press("ControlOrMeta+e");
    const dialog = page.getByRole("dialog", { name: "Export" });
    await dialog.getByRole("option", { name: /^Station/ }).click();
    const pin = dialog.locator(".station-pin", { hasText: "u" });
    assert.equal(await pin.getAttribute("aria-label"), "u: left side at 0.5");
    await pin.focus();
    await page.keyboard.press("ArrowRight");
    await until("moved", () => read() !== TANK);
    const moved = read();
    assert.equal(await pin.getAttribute("aria-label"), "u: right side at 0.5");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForTimeout(700);

    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+e");
    await dialog.getByRole("option", { name: /^Station/ }).click();
    await dialog.locator('[aria-label="u: left side at 0.5"]').waitFor({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.press("ControlOrMeta+e");
    await dialog.getByRole("option", { name: /^Station/ }).click();
    await dialog.locator('[aria-label="u: right side at 0.5"]').waitFor({ timeout: 20_000 });
    await until("redone", () => read() === moved);
  } finally {
    await close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
