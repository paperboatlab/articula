// End to end in a browser (articula#424): the Icon tab's tools are in the right panel, in the place of Simulate, which
// comes back as it was left. Several layers are chosen and changed at once, a drag or Alt ↑ ↓ changes their order, the
// tools stand on the canvas while the panel is closed (also in focus mode and a narrow window), and a run goes to the
// Diagram tab with the drawing kept. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CTRL, skipServer, startApp, tempDir } from "./browser.ts";
import { ended } from "./run-cards.ts";

const skip = skipServer("iconTab.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const LOW_PASS = `model LowPass "First-order low-pass filter"
  parameter Real T = 0.1 "Time constant";
  Modelica.Blocks.Interfaces.RealInput u annotation(Placement(transformation(extent = {{-120, -10}, {-100, 10}})));
  Modelica.Blocks.Interfaces.RealOutput y annotation(Placement(transformation(extent = {{100, -10}, {120, 10}})));
initial equation
  y = 1;
equation
  T * der(y) = u - y;
  annotation(Icon(graphics = {
    Rectangle(extent = {{-80, 80}, {80, -80}}, lineColor = {0, 0, 0}),
    Line(points = {{-60, 60}, {-60, -55}, {65, -55}}, color = {160, 160, 160}),
    Line(points = {{-60, 30}, {-5, 30}, {45, -30}}, color = {0, 0, 255}),
    Ellipse(extent = {{-20, 45}, {10, 15}}, lineColor = {255, 0, 0}),
    Text(extent = {{10, 70}, {60, 40}}, textString = "LP")}), experiment(StopTime = 1));
end LowPass;
`;

test("the Icon tab's tools are in the right panel, and Simulate comes back as it was (#424)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-tab-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "LowPass.mo");
  fs.writeFileSync(file, LOW_PASS);
  const { page, close } = await startApp(file, tmp);
  try {
    const view = (name: string) => page.getByRole("radio", { name, exact: true });
    const panel = page.locator(".panel.simside");
    const layers = page.locator('[aria-label="Layers"] > .item-row');
    const names = () => layers.locator("b").allInnerTexts();
    const onCanvas = page.getByRole("toolbar", { name: "Drawing tools" }).and(page.locator(".pb-toolbar"));
    const run = panel.getByText("Run 1", { exact: true });

    // a run and a typed value on the Diagram tab
    await view("Diagram").waitFor({ timeout: 120_000 });
    await page.keyboard.press(`${KEY}+r`);
    await ended(page, 1);

    await view("Icon").click();
    await layers.first().waitFor({ timeout: 60_000 });
    assert.deepEqual(await names(), ["LP", "Ellipse", "Line", "Line", "Rectangle"], "front to back");
    assert.equal(await run.isVisible(), false, "Simulate is out of the panel");
    assert.equal(await onCanvas.count(), 0, "with the panel open the canvas has no tool bar");
    await view("Diagram").click();
    await run.waitFor();
    await view("Icon").click();

    // several chosen: one change goes to all of them, and both views of the choice agree
    await layers.nth(2).click();
    await layers.nth(4).click({ modifiers: [KEY as "Control"] });
    assert.equal(await page.locator(".studio-look-sel-box").count(), 2);
    await panel.getByRole("heading", { name: "2 shapes" }).waitFor();
    await panel.getByRole("radio", { name: "stroke: red" }).click();
    assert.match(await layers.nth(2).innerText(), /red/);
    assert.match(await layers.nth(4).innerText(), /red/);

    // Alt ↓ takes the focused layer one back, and the focus goes with it
    await layers.nth(0).click();
    await page.keyboard.press("Alt+ArrowDown");
    assert.deepEqual(await names(), ["Ellipse", "LP", "Line", "Line", "Rectangle"]);
    await page.keyboard.press("Alt+ArrowDown");
    assert.deepEqual(await names(), ["Ellipse", "Line", "LP", "Line", "Rectangle"]);
    // a drag takes the rectangle to the front
    const from = (await layers.nth(4).boundingBox())!;
    const to = (await layers.nth(0).boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + 4, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(
      () => document.querySelector('[aria-label="Layers"] > .item-row b')?.textContent === "Rectangle",
    );
    // the file's order is the list's, turned round
    await panel.locator(".panel-head").getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    const saved = fs.readFileSync(file, "utf8");
    assert.deepEqual(saved.slice(saved.indexOf("Icon(")).match(/\b(Rectangle|Line|Ellipse|Text)\(/g), [
      "Line(",
      "Text(",
      "Line(",
      "Ellipse(",
      "Rectangle(",
    ]);

    // the panel closed, in focus mode, and in a narrow window: the tools and Save are on the canvas
    await panel.locator(".hide-key").click();
    await onCanvas.waitFor();
    await onCanvas.getByRole("button", { name: "rect", exact: true }).waitFor();
    await onCanvas.getByRole("button", { name: /^Saved?$/ }).waitFor();
    await panel.locator(".panel-slim").click();
    await onCanvas.waitFor({ state: "detached" });
    await page.keyboard.press(`${KEY}+Shift+F`);
    await onCanvas.waitFor();
    await page.keyboard.press(`${KEY}+Shift+F`);
    await onCanvas.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 820, height: 700 }); // too narrow for the stage and the panel
    await onCanvas.waitFor();
    // the window's new size moves the layout a while: the bar is measured once it stands still at its place
    const room = async () => {
      const bar = (await onCanvas.boundingBox())!;
      const canvas = (await page.locator(".icon-view").boundingBox())!;
      return { left: bar.x - canvas.x, right: canvas.x + canvas.width - (bar.x + bar.width), width: canvas.width };
    };
    const centred = ({ left, right }: { left: number; right: number }) => Math.abs(left - right) < 4;
    let beside = await room();
    for (let i = 0; i < 100; i++) {
      await page.waitForTimeout(100);
      const was = JSON.stringify(beside);
      beside = await room();
      if (JSON.stringify(beside) === was && beside.left >= 0 && beside.right >= 0 && centred(beside)) break;
    }
    assert.ok(beside.left >= 0 && beside.right >= 0, "the tool bar fits the canvas");
    assert.ok(centred(beside), "at its top centre");
    await panel.locator(".panel-slim").click();
    await onCanvas.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await onCanvas.waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await onCanvas.waitFor({ state: "detached" });

    // off the tab the editor's keys do nothing
    await layers.nth(0).click();
    await view("Diagram").click();
    await page.keyboard.press("Delete");
    await view("Icon").click();
    assert.equal(await layers.count(), 5);

    // a run from the Icon tab goes to the Diagram tab; the drawing stays
    await layers.nth(0).click();
    await page.keyboard.press(`${KEY}+d`);
    assert.equal(await layers.count(), 6);
    await page.keyboard.press(`${KEY}+r`);
    await page.getByRole("radio", { name: "Diagram", checked: true }).waitFor({ timeout: 60_000 });
    await ended(page, 2);
    await view("Icon").click();
    assert.equal(await layers.count(), 6, "the drawing came back with the tab");
  } finally {
    await close();
  }
});

test("a connector's pin is dragged to another place and another side", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-icon-pin-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "LowPass.mo");
  fs.writeFileSync(file, LOW_PASS);
  const { page, close } = await startApp(file, tmp);
  try {
    await page.getByRole("radio", { name: "Icon" }).click({ timeout: 120_000 });
    const pin = page.locator(".icon-port").first(); // u, on the left
    await pin.waitFor({ timeout: 60_000 });
    const stage = (await page.locator(".icon-stage").boundingBox())!;
    const from = (await pin.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.25, stage.y + stage.height, { steps: 8 });
    await page.mouse.up();
    assert.equal(await page.getByRole("button", { name: "u side" }).innerText(), "bottom");
    assert.equal(await page.getByRole("textbox", { name: "u at" }).inputValue(), "25");
    // and it is a change to save, which moves the connector on the block
    await page.locator(".panel.simside .panel-head").getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    // on the block alone, in the size it had there and turned with its side: its place on the diagram stays
    assert.match(
      fs.readFileSync(file, "utf8").replace(/\s+/g, " "),
      /RealInput u annotation\(Placement\(transformation\(extent = \{\{-120, -10\}, \{-100, 10\}\}\), iconTransformation\(extent = \{\{-10, -10\}, \{10, 10\}\}, origin = \{-50, -110\}, rotation = 90\.0\)\)\);/,
    );
  } finally {
    await close();
  }
});

test("a save of the icon leaves a connector's size and its place on the diagram, and turns it with its side", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-keeps-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Plant.mo");
  // larger than usual on the diagram, off its grid, smaller and turned on the icon, with an iconVisible, which omc doesn't
  // evaluate; the other has no place there
  const u =
    'Dialog(group = "x"), Placement(visible = true, transformation(origin = {-123, 0}, extent = {{-20, -20}, {20, 20}}), iconTransformation(origin = {0, 110}, extent = {{-15, -15}, {15, 15}}, rotation = 270), iconVisible = true)';
  const y = "Placement(transformation(extent = {{100, -20}, {140, 20}}))";
  fs.writeFileSync(
    file,
    `model Plant
  Modelica.Blocks.Interfaces.RealInput u annotation(${u});
  Modelica.Blocks.Interfaces.RealOutput y annotation(${y});
equation
  y = u;
  annotation(Icon(graphics = {Rectangle(extent = {{-80, 80}, {80, -80}}), Line(points = {{-60, 0}, {60, 0}})}));
end Plant;
`,
  );
  const { page, close } = await startApp(file, tmp);
  try {
    const panel = page.locator(".panel.simside");
    /** The annotations of u and y in the file, once it is saved. */
    const saved = async () => {
      await panel.locator(".panel-head").getByRole("button", { name: "Save" }).click();
      await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
      const text = fs.readFileSync(file, "utf8").replace(/\s+/g, " ");
      return [...text.matchAll(/Real(?:In|Out)put [uy] annotation\( ?(.*?)\);/g)].map((m) => m[1]);
    };
    await page.getByRole("radio", { name: "Icon" }).click({ timeout: 120_000 });
    // the drawing alone
    await page.locator('[aria-label="Layers"] > .item-row').first().click({ timeout: 60_000 });
    await panel.getByRole("radio", { name: "stroke: red" }).click();
    assert.deepEqual(await saved(), [u, y]);
    assert.match(fs.readFileSync(file, "utf8"), /185, 28, 28/, "the line is red in the file");

    // u moved from the top of the block to its left side: it still points into the block
    assert.equal(await page.getByRole("button", { name: "u side" }).innerText(), "top");
    const pin = page.locator(".icon-port").first();
    const stage = (await page.locator(".icon-stage").boundingBox())!;
    const from = (await pin.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(stage.x, stage.y + stage.height * 0.25, { steps: 8 });
    await page.mouse.up();
    assert.equal(await page.getByRole("button", { name: "u side" }).innerText(), "left");
    assert.deepEqual(await saved(), [
      u.replace("origin = {0, 110}", "origin = {-110, 50}").replace("rotation = 270", "rotation = 0.0"),
      y,
    ]);
  } finally {
    await close();
  }
});
