// End to end in a browser (articula#424, #433, #445): a save after a layer is dragged changes the order in the Modelica
// annotation and nothing else, and one after a shape is changed writes that shape: comments, the coordinate system's
// flags, a %name text and colours that aren't the drawing's own stay as they were written. Brought back, a shape has the
// words it had. Needs the built page (npm run build), the built server (npm run build:server),
// omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openVariable, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("iconOrder.test.ts", { omc: true });

// back to front, each with the comments that are its own
const frame = `Rectangle(extent = {{-80, 80}, {80, -80}}, lineColor = {0, 0, 127}, radius = 10)`;
const axes = `// the axes
    Line(points = {{-60, 60}, {-60, -55}, {65, -55}}, color = {160, 160, 160})`;
const trace = `// the trace
    Line(points={{-60,30},{-5,30},{45,-30}},
         color={0,0,255}, thickness = 0.5)`;
const pole = `Ellipse(extent = {{-20, 45}, {10, 15}}, lineColor = {255, 0, 0})`;
const named = `Text(extent = {{-100, -82}, {100, -100}}, textString = "%name")`;
const label = `Text(extent = {{10, 70}, {60, 40}}, textString = "LP")`;

/** The model with `items` in its Icon; `note` ends the line of the one it belongs to. */
const lowPass = (items: string[]) => `// Filters
// kept by hand
model LowPass   "First-order low-pass filter"
  parameter Real T = 0.1  "Time constant";   // seconds
  Real y(start = 1, fixed = true);
equation
  T * der(y) = -y;
  annotation (experiment(StopTime = 1),
    Icon(coordinateSystem(preserveAspectRatio = false), graphics = {
    ${items.map((item, i) => `${item}${i < items.length - 1 ? "," : ""}${item === pole ? " // decays" : ""}`).join("\n    ")}
    }));
end LowPass;
`;

test("a save after a layer is dragged changes only the order in the file (#424, #445)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-order-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "LowPass.mo");
  const before = lowPass([frame, axes, trace, pole, named, label]);
  fs.writeFileSync(file, before);
  const { page, close } = await startApp(file, tmp);
  try {
    await page.getByRole("radio", { name: "Icon" }).click({ timeout: 120_000 });
    const layers = page.locator('[aria-label="Layers"] > .item-row');
    await layers.first().waitFor({ timeout: 60_000 });
    const names = () => layers.locator("b").allInnerTexts();
    assert.deepEqual(await names(), ["LP", "Ellipse", "Line", "Line", "Rectangle"]); // the %name text draws no layer

    /** Drags the layer at `from` onto the place of the one at `to`, saves, and waits until it is written. */
    const drag = async (from: number, to: number, save: "button" | "shortcut" = "button") => {
      const a = (await layers.nth(from).boundingBox())!;
      const b = (await layers.nth(to).boundingBox())!;
      await page.mouse.move(a.x + 40, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 40, to > from ? b.y + b.height - 4 : b.y + 4, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(() => document.title.startsWith("● "));
      if (save === "shortcut") await page.keyboard.press("ControlOrMeta+s");
      else await page.locator(".panel.simside .panel-head").getByRole("button", { name: "Save" }).click();
      await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    };

    await drag(1, 4); // the ellipse, to the back
    assert.deepEqual(await names(), ["LP", "Line", "Line", "Rectangle", "Ellipse"]);
    assert.equal(fs.readFileSync(file, "utf8"), lowPass([pole, frame, axes, trace, named, label]));

    await drag(4, 1); // and where it was: the file as it was
    assert.deepEqual(await names(), ["LP", "Ellipse", "Line", "Line", "Rectangle"]);
    assert.equal(fs.readFileSync(file, "utf8"), before);

    await drag(1, 4, "shortcut"); // Ctrl S takes the generic save path, which must keep the same source text
    assert.deepEqual(await names(), ["LP", "Line", "Line", "Rectangle", "Ellipse"]);
    assert.equal(fs.readFileSync(file, "utf8"), lowPass([pole, frame, axes, trace, named, label]));
  } finally {
    await close();
  }
});

test("a save after a shape is changed writes that shape alone, and brought back it is as it was (#433)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-shape-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "LowPass.mo");
  const all = [frame, axes, trace, pole, named, label];
  const before = lowPass(all);
  fs.writeFileSync(file, before);
  const { page, close } = await startApp(file, tmp);
  try {
    await page.getByRole("radio", { name: "Icon" }).click({ timeout: 120_000 });
    const layers = page.locator('[aria-label="Layers"] > .item-row');
    await layers.first().waitFor({ timeout: 60_000 });
    const stroke = async (at: number, colour: string) => {
      await layers.nth(at).click();
      await page.getByRole("radio", { name: `stroke: ${colour}` }).click();
    };
    const saved = async () => {
      await page.waitForFunction(() => document.title.startsWith("● "));
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
      return fs.readFileSync(file, "utf8");
    };
    // front to back: LP, the ellipse, the trace, the axes, the frame
    await stroke(2, "red");
    const red = trace.replace("{0,0,255}", "{185, 28, 28}");
    assert.equal(await saved(), lowPass([frame, axes, red, pole, named, label]));
    // another edit nobody saved goes into the file's own text beside it
    await page.keyboard.press("Alt+v"); // the Diagram, the panel on its Variables side
    await openVariable(page, "T");
    await page.getByLabel("Value of T", { exact: true }).fill("0.25");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.title.startsWith("● "));
    await page.getByRole("radio", { name: "Icon" }).click();
    await layers.nth(1).click();
    await page.keyboard.press("Delete");
    assert.equal(await layers.count(), 4);
    const less = lowPass([frame, axes, red, named, label]).replace("T = 0.1", "T = 0.25");
    assert.equal(await saved(), less.replace(`${red},\n`, `${red},\n    // decays\n`));
    // blue again: the trace is written as it was
    await stroke(1, "blue");
    assert.equal(await saved(), less.replace(`${red},\n`, `${trace},\n    // decays\n`));
  } finally {
    await close();
  }
});
