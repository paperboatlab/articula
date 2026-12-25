// End to end in a browser: the texts, rectangles and lines on a model's diagram are changed there, and the file has
// what was changed and everything else as it was written; Ctrl Z takes each change back. Needs the built page (npm run
// build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("drawingsKept.test.ts", { omc: true });

const NOTE = `Text(extent={{-60,60},{60,40}}, textString="The plant") /* its name */`;
const FRAME = "Rectangle(extent={{-80,70},{80,-40}},lineColor={0,0,255})";
const SHAFT = "Line(points={{-60,-30},{60.,-30}}, thickness=.5)";
const RIG = `model Rig "A tank and what is said of it"
  Modelica.Blocks.Math.Gain k(k=2)  annotation (Placement(transformation(extent={{-10,-10},{10,10}}))); // the first
  annotation (Diagram(graphics={
      ${FRAME}, // round it all
      ${NOTE},
      ${SHAFT}
    }));
end Rig;
`;

test("the graphics of a diagram are changed on it, and the file keeps the rest as it was written", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-drawings-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const drawing = (at: number) => node(`drawing:${at}`);
  /** The middle of the box of the graphic at that place, or of a side of it. */
  const at = async (i: number, dx = 0.5, dy = 0.5): Promise<[number, number]> => {
    const box = (await drawing(i).boundingBox())!;
    return [box.x + box.width * dx, box.y + box.height * dy];
  };
  const drag = async (from: [number, number], by: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + by[0], from[1] + by[1], { steps: 10 });
    await page.mouse.up();
  };
  const saved = async (is: string | RegExp) => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForTimeout(300);
      const text = fs.readFileSync(file, "utf8");
      if (typeof is === "string" ? text === is : is.test(text)) return text;
      assert.ok(Date.now() < deadline, `${text}\nand not\n${is}`);
    }
  };
  const undo = async () => {
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
  };
  try {
    await node("k").waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const zoom = (await drawing(1).boundingBox())!.width / 240; // 120 units, two px each
    const px = (units: number) => units * 2 * zoom;

    // the text, moved, with its comment
    await drag(await at(1), [px(10), px(-20)]);
    const moved = RIG.replace("{{-60,60},{60,40}}", "{{-50,80},{70,60}}");
    await saved(moved);
    await shot(page, "drawing-moved");
    // … reworded
    await page.mouse.dblclick(...(await at(1)));
    const field = page.getByRole("textbox", { name: "Text on the diagram" });
    await field.fill('The "small" tank');
    // Ctrl S, once, while it is typed: the file has it
    await field.press("ControlOrMeta+s");
    const says = moved.replace('"The plant"', '"The \\"small\\" tank"');
    for (const until = Date.now() + 30_000; fs.readFileSync(file, "utf8") !== says; await page.waitForTimeout(100))
      assert.ok(Date.now() < until, `not saved:\n${fs.readFileSync(file, "utf8")}`);
    // … and the rectangle by its line, with the part in it, in one step
    await page.mouse.click(...(await at(0, 0.5, 1)));
    await node("k").click({ modifiers: ["ControlOrMeta"], position: { x: 5, y: 5 } });
    const part = (await node("k").boundingBox())!;
    await drag([part.x + 5, part.y + 5], [px(20), 0]);
    const both = await saved(/Rectangle\(extent=\{\{-60,70\},\{100,-40\}\},lineColor=\{0,0,255\}\), \/\/ round it all/);
    assert.match(both, /Gain k\(k=2\) {2}annotation .*\/\/ the first/);
    assert.doesNotMatch(both, /extent=\{\{-10,-10\},\{10,10\}\}/);
    await undo();
    await saved(says);
    // the line's end, and then the line itself
    await page.mouse.click(...(await at(2, 0.25)));
    const end = (await page.locator(".wire-bend").nth(1).boundingBox())!;
    await drag([end.x + end.width / 2, end.y + end.height / 2], [0, px(-15)]);
    const bent = says.replace("{60.,-30}", "{60.,-15}");
    await saved(bent);
    await page.locator(".canvas").focus();
    await page.keyboard.press("Delete");
    await drawing(2).waitFor({ state: "detached" });
    await saved(/The \\"small\\" tank"\) \/\* its name \*\/\s*\}\)\);/);

    // back, step by step
    for (const was of [bent, says, moved, RIG]) {
      await undo();
      await saved(was);
    }
    // a new one is the one selected, so that Delete takes it
    await page.getByRole("button", { name: "Text on the diagram", exact: true }).click();
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    await page.mouse.click(pane.x + pane.width / 2, pane.y + 30);
    await drawing(3).waitFor();
    await saved(/textString = "A note"/);
    await page.keyboard.press("Delete");
    await drawing(3).waitFor({ state: "detached" });
    await saved(RIG);
  } finally {
    await close();
  }
});
