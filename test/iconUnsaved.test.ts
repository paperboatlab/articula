// End to end in a browser (articula#419): an icon drawing that isn't saved counts as unsaved like any other change.
// The mark shows and leaving the page asks, it stays when the view or the tab changes, Ctrl S saves it, closing its
// file asks, and a save that fails says why in a toast and keeps the drawing. PB_SHOTS=<dir> keeps the unsaved
// drawing and the failed save in light and dark. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("iconUnsaved.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const TANK = `model Tank
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

const marked = async (page: Page) => (await page.title()).startsWith("● ");
const unmarked = (page: Page) =>
  page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
/** The page asks before it is left (a browser tab closed, a reload). */
const asks = (page: Page) =>
  page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });

async function shots(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("an unsaved icon drawing is an unsaved change like any other (#419)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const tank = path.join(work, "Tank.mo");
  fs.writeFileSync(tank, TANK);
  fs.writeFileSync(path.join(work, "Pipe.mo"), "model Pipe\nend Pipe;\n");
  const file = () => fs.readFileSync(tank, "utf8");
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    const tab = (name: string) => page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name });
    const shown = (name: string) => page.getByRole("main", { name }).waitFor({ timeout: 60_000 });
    const view = (name: string) => page.getByRole("radio", { name, exact: true }).click();
    const count = () => page.locator('[aria-label="Layers"] > .item-row').count();
    const save = page.locator(".panel.simside .panel-head").getByRole("button", { name: /^Saved?$/ });
    /** Drags out a shape with `tool`, `at` a fraction across the canvas. */
    const draw = async (tool: string, at: number) => {
      const before = await count();
      await page.getByRole("button", { name: tool, exact: true }).click();
      const stage = (await page.locator(".icon-stage").boundingBox())!;
      await page.mouse.move(stage.x + stage.width * at, stage.y + stage.height * at);
      await page.mouse.down();
      await page.mouse.move(stage.x + stage.width * (at + 0.2), stage.y + stage.height * (at + 0.2), { steps: 4 });
      await page.mouse.up();
      assert.equal(await count(), before + 1, `${tool} drawn`);
    };

    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Pipe", { exact: true }).click();
    await shown("Pipe");
    await tab("Tank").click();
    await shown("Tank");

    await view("Icon");
    assert.ok(await save.isDisabled(), "nothing to save yet");
    await draw("rect", 0.15);
    assert.ok(await marked(page), "the mark shows");
    assert.ok(await asks(page), "leaving the page asks");
    assert.ok(await save.isEnabled());
    assert.equal(file(), TANK, "drawing writes nothing");
    await shots(page, "icon-unsaved");

    // it stays across views
    await view("Diagram");
    await view("Icon");
    assert.equal(await count(), 1, "the drawing stays when the view changes");
    assert.ok(await marked(page));

    // closing its file asks; Cancel keeps both
    await page.keyboard.press(`${KEY}+w`);
    const ask = page.getByRole("dialog", { name: /Save changes to Tank/ });
    await ask.waitFor();
    await ask.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await count(), 1);
    assert.equal(file(), TANK);

    // Ctrl S saves it
    await page.keyboard.press(`${KEY}+s`);
    await unmarked(page);
    assert.match(file(), /Icon\(.*Rectangle\(/s);
    assert.ok(await save.isDisabled());

    // another tab saves it first, as for any change
    await draw("ellipse", 0.4);
    await tab("Pipe").click();
    await shown("Pipe");
    assert.match(file(), /Ellipse\(/);
    await tab("Tank").click();
    await shown("Tank");
    await view("Icon");
    assert.equal(await count(), 2);

    // Don't save drops it
    const two = file();
    await draw("rect", 0.65);
    await page.keyboard.press(`${KEY}+w`);
    await ask.getByRole("button", { name: "Don't save" }).click();
    await shown("Pipe");
    assert.equal(file(), two);
    await page.locator(".side-files").getByText("Tank", { exact: true }).click();
    await shown("Tank");
    await view("Icon");
    assert.equal(await count(), 2);
    assert.ok(!(await marked(page)));

    // a text's words typed in its field, Ctrl S from there
    const before = await count();
    await page.getByRole("button", { name: "text", exact: true }).click();
    await page.locator(".icon-stage").click({ position: { x: 40, y: 240 } }); // clear of the shapes and their handles
    assert.equal(await count(), before + 1);
    const words = page.getByRole("textbox", { name: "Text", exact: true });
    await words.fill("tank");
    await page.keyboard.press(`${KEY}+s`);
    await unmarked(page);
    assert.match(file(), /textString = "tank"/);

    // a connector added while something is drawn keeps the drawing
    await draw("line", 0.55);
    const drawn = await count();
    await page.getByRole("textbox", { name: "New connector name" }).fill("u");
    await page.getByRole("button", { name: "Add the connector to the model, then place its pin" }).click();
    await page.locator('[aria-label="Connectors"] > .item-row', { hasText: "u" }).waitFor({ timeout: 60_000 });
    assert.equal(await count(), drawn, "the connector took the drawing");

    // Text shows the file, so the drawing goes into it first
    await view("Text");
    await page.locator(".stage-text .cm-content").getByText("Line(").first().waitFor({ timeout: 60_000 });
    assert.match(file(), /Line\(/);
    await unmarked(page);

    // a save that fails: one toast says why, the drawing and the mark stay
    await view("Icon");
    const saved = file();
    fs.chmodSync(tank, 0o444);
    await draw("ellipse", 0.2);
    const kept = await count();
    await save.click();
    const toast = page.locator(".toast", { hasText: "Couldn't save" });
    await toast.waitFor({ timeout: 60_000 });
    await shots(page, "failed-save-icon");
    assert.equal(await toast.count(), 1);
    assert.match(await toast.innerText(), /cannot write .*Tank\.mo: the file is read-only/);
    assert.equal(file(), saved);
    assert.ok(await marked(page), "the mark stays");
    assert.equal(await count(), kept);
    await view("Diagram");
    await view("Icon");
    assert.equal(await count(), kept);
    fs.chmodSync(tank, 0o644);
    await save.click();
    await unmarked(page);
    assert.notEqual(file(), saved);
  } finally {
    await close();
  }
});

test("a parameter gets another name while the icon that says it is drawn and not saved: the icon follows", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-icon-name-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Sense.mo");
  const icon = (text: string) => `Icon(graphics = {Text(extent = {{-40, 60}, {40, 40}}, textString = "${text}")})`;
  fs.writeFileSync(file, `model Sense\n  parameter Real k = 1;\n  annotation(${icon("k = %k")});\nend Sense;\n`);
  const { page, close } = await startApp(file, tmp);
  try {
    const view = (name: string) => page.getByRole("radio", { name, exact: true }).click();
    const layer = page.locator('[aria-label="Layers"] > .item-row').first();
    const name = (of: string) => page.getByLabel(`Name of ${of}`, { exact: true });
    const save = async () => {
      await page.keyboard.press(`${KEY}+s`);
      await unmarked(page);
      return fs.readFileSync(file, "utf8");
    };
    await view("Icon");
    await layer.click({ timeout: 120_000 });
    await page.getByRole("radio", { name: "stroke: red" }).click();
    // its sheet covers the layers
    const variables = (does: "Show" | "Hide") => page.getByRole("button", { name: `${does} Variables` }).click();
    await variables("Show");
    await name("k").fill("gain");
    await page.keyboard.press("Enter");
    await name("gain").waitFor();
    assert.match(await save(), /parameter Real gain = 1;.*textString = "k = %gain"/s);

    // and its undo
    await view("Diagram");
    await name("gain").fill("rate");
    await page.keyboard.press("Enter");
    await name("rate").waitFor();
    await page.waitForTimeout(700); // the canvas settles into one undo step
    await variables("Hide");
    await view("Icon");
    await layer.click();
    await page.getByRole("radio", { name: "stroke: blue" }).click();
    await view("Diagram");
    await page.locator(".canvas").focus();
    await page.keyboard.press(`${KEY}+z`);
    await variables("Show");
    await name("gain").waitFor();
    assert.match(await save(), /parameter Real gain = 1;.*textString = "k = %gain"/s);
  } finally {
    await close();
  }
});
