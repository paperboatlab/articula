// A wire bent by hand, in a browser: the class's Line takes the corners with the two ports at its ends, so every corner
// is there when the file is read again. Needs the built page (npm run build), the built server (npm run build:server),
// omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("wireBend.test.ts", { omc: true });

const gain = (name: string, x: number, y: number) =>
  `  Modelica.Blocks.Math.Gain ${name}(k = 1) annotation(Placement(transformation(extent = {{${x - 10}, ${y - 10}}, {${x + 10}, ${y + 10}}})));`;
// one wire with a Line in its own colour, and one with none
const RIG = `model Rig
${gain("a", -60, 0)}
${gain("b", 60, 40)}
${gain("c", -60, -60)}
${gain("d", 60, -100)}
equation
  connect(a.y, b.u) annotation(Line(points = {{-49, 0}, {0, 0}, {0, 40}, {48, 40}}, color = {200, 0, 0}));
  connect(c.y, d.u);
end Rig;
`;

/** The points of the Line of `connect(from, …` in the class's text. */
function line(text: string, from: string): number[][] {
  const said = new RegExp(`connect\\(${from.replace(".", "\\.")},[^;]*?points\\s*=\\s*\\{(.*?)\\}\\}`, "s").exec(text);
  return said ? [...`${said[1]}}`.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!.split(",").map(Number)) : [];
}

async function until(what: string, right: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 80; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

test("a wire bent by hand keeps every corner when the file is read again", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-wire-bend-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const wire = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`);
    const drawn = (id: string) => wire(id).getAttribute("d");
    const read = () => fs.readFileSync(file, "utf8");
    await wire("c.y|d.u").waitFor({ state: "attached", timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles

    /** Takes the wire's upright piece and puts it `by` pixels further right. */
    const bend = async (id: string, by: number) => {
      const was = await drawn(id);
      const at = await wire(id).evaluate((el: SVGPathElement) => {
        const p = el.getPointAtLength(el.getTotalLength() * 0.15).matrixTransform(el.getScreenCTM()!);
        return [p.x, p.y] as const;
      });
      await page.mouse.click(at[0], at[1]);
      const grip = page.locator(".wire-bend.ew");
      await grip.waitFor();
      const box = (await grip.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + by, y, { steps: 6 });
      await page.mouse.up();
      await until("the wire is drawn through its new corners", async () => (await drawn(id)) !== was);
      await page.waitForTimeout(1000);
      await page.keyboard.press("Escape");
    };

    await bend("a.y|b.u", 60);
    await bend("c.y|d.u", -50);
    const kept = [await drawn("a.y|b.u"), await drawn("c.y|d.u")];
    await page.keyboard.press("ControlOrMeta+s");
    await until("the file is written", () => read() !== RIG);
    for (const from of ["a.y", "c.y"])
      assert.equal(line(read(), from).length, 4, `${from}: two ends and two corners, in\n${read()}`);
    assert.match(read(), /color = \{200, 0, 0\}/, "the wire keeps its colour");

    await page.reload();
    await wire("c.y|d.u").waitFor({ state: "attached", timeout: 120_000 });
    await page.waitForTimeout(1500);
    assert.deepEqual([await drawn("a.y|b.u"), await drawn("c.y|d.u")], kept);

    // a second bend of the same wire, and back: the corners of the first are there again
    await bend("a.y|b.u", -30);
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await until("the bend is taken back", async () => (await drawn("a.y|b.u")) === kept[0]);
  } finally {
    await close();
  }
});
