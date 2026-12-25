// End to end in a browser: several chosen parts move, turn and go as one. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("severalParts.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const RIG = `model Rig "Three resistors"
  Modelica.Electrical.Analog.Basic.Resistor a ${at(-40)};
  Modelica.Electrical.Analog.Basic.Resistor b ${at(0)};
  Modelica.Electrical.Analog.Basic.Resistor c ${at(40, 60)};
end Rig;
`;

test("two chosen parts keep their new places, and a box drawn with Shift chooses for real (#698, #699)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-several-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
  const box = async (n: string) => (await node(n).boundingBox())!;
  const saved = async (ready: (text: string) => boolean) => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForTimeout(300);
      const text = fs.readFileSync(file, "utf8");
      if (ready(text)) return text;
      assert.ok(Date.now() < deadline, text);
    }
  };
  const origin = (text: string, part: string) =>
    new RegExp(` ${part} annotation\\(.*?origin = \\{([^}]*)\\}`).exec(text)![1];
  try {
    await node("c").waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles

    // Ctrl and a click chooses two; dragging one takes both. The right one first: a part's popover opens on its right
    await node("b").click({ position: { x: 5, y: 5 } });
    await node("a").click({ modifiers: ["ControlOrMeta"], position: { x: 5, y: 5 } });
    const a = await box("a");
    await page.mouse.move(a.x + 5, a.y + 5);
    await page.mouse.down();
    await page.mouse.move(a.x + 5, a.y + 125, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(1000);
    await shot(page, "two-moved");
    const moved = await saved((t) => origin(t, "a") !== "-40, 0");
    assert.notEqual(origin(moved, "b"), "0, 0", "the other one stays where it was put, too");
    assert.equal(origin(moved, "c"), "40, 60");
    // one step
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await saved((t) => t === RIG);

    // a box with Shift around a and b: Delete takes them
    await page.waitForTimeout(500);
    const [left, right] = [await box("a"), await box("b")];
    await page.keyboard.down("Shift");
    await page.mouse.move(left.x - 20, left.y - 20);
    await page.mouse.down();
    await page.mouse.move(right.x + right.width + 20, right.y + right.height + 20, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await shot(page, "box-chosen");
    await page.locator(".canvas").focus();
    await page.keyboard.press("Delete");
    await node("a").waitFor({ state: "detached", timeout: 30_000 });
    await node("b").waitFor({ state: "detached", timeout: 30_000 });
    assert.equal(await node("c").count(), 1);
  } finally {
    await close();
  }
});
