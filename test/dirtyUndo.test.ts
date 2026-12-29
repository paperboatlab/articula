// End to end in a browser (articula#252): a parameter changed on the canvas marks the model unsaved; Ctrl Z back to the
// saved state takes the mark off again (the window title's ●), where it stayed because the flag was set by every edit.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { editorText, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("dirtyUndo.test.ts", { omc: true });

test("undo on the canvas back to the saved state clears the unsaved mark; another edit sets it again", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-dirty-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const at = (x: number) =>
    `annotation(Placement(transformation(origin = {${x}, 0}, extent = {{-10, -10}, {10, 10}})))`;
  fs.writeFileSync(
    path.join(work, "Two.mo"),
    `model Two\n  Modelica.Electrical.Analog.Basic.Resistor R(R = 10) ${at(-40)};\n  Modelica.Electrical.Analog.Basic.Ground G ${at(40)};\nequation\n  connect(R.n, G.p);\nend Two;\n`,
  );
  const { page, close } = await startApp(path.join(work, "Two.mo"), tmp);
  try {
    const part = page.locator('.react-flow__node[data-id="R"]');
    await part.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    assert.equal(await page.title(), "Two.mo · Articula", "saved at the start");
    // a part dragged and put back: its Placement has no `visible`, and undo writes none in (#415)
    const box = (await part.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 10); // no connector there
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 110, { steps: 5 });
    await page.mouse.up();
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "moved: unsaved");
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "moved back: no mark");
    await part.click();
    const pop = page.getByRole("dialog", { name: "R parameters" });
    await pop.locator("input").first().fill("20");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "changed: unsaved");
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "undone back to the saved state: no mark");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "redone: unsaved again");
    // on the Icon tab Ctrl Z would take back what nobody sees there (#433): it does nothing, nor does Edit ▸ Undo
    await page.waitForTimeout(1000);
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    await page.locator(".icon-stage").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await page.locator('[data-menu="edit"]').click();
    assert.equal(await page.getByRole("menuitem", { name: /^Undo/ }).getAttribute("aria-disabled"), "true");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    assert.equal(await page.title(), "● Two.mo · Articula", "still there");
    await page.getByRole("radio", { name: "Diagram", exact: true }).click();
    await page.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "and taken back on the Diagram tab");
  } finally {
    await close();
  }
});

test("undo of a model's first wire leaves nothing of it: no mark, and the file as it was (#415)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-wire-");
  const file = path.join(tmp, "work", "Two.mo");
  const at = (x: number) => `annotation(Placement(transformation(extent={{${x},-10},{${x + 20},10}})))`;
  const text = `model Two\n  Modelica.Blocks.Math.Gain a(k=1.50) ${at(-50)};\n  Modelica.Blocks.Math.Gain b ${at(30)};\nend Two;\n`;
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, text);
  const { page, close } = await startApp(file, tmp);
  try {
    const port = (part: string, name: string) =>
      page.locator(`.react-flow__node[data-id="${part}"] .react-flow__handle[data-handleid="${name}"]`);
    await port("b", "u").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const [from, to] = [(await port("a", "y").boundingBox())!, (await port("b", "u").boundingBox())!];
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.locator(".react-flow__edge").waitFor({ state: "attached" });
    for (let i = 0; i < 80 && !(await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "● Two.mo · Articula", "wired: unsaved");
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.keyboard.press("ControlOrMeta+z");
    await page.locator(".react-flow__edge").waitFor({ state: "detached" });
    for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
    assert.equal(await page.title(), "Two.mo · Articula", "the wire is gone: no mark");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(1000);
    assert.equal(fs.readFileSync(file, "utf8"), text);
  } finally {
    await close();
  }
});

test("what was done on the diagram and saved is a step of Ctrl Z in Text, after what was typed there before", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-textundo-");
  const work = path.join(tmp, "work");
  const file = path.join(work, "One.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(
    file,
    "model One\n  Modelica.Electrical.Analog.Basic.Resistor R(R = 10) annotation(\n" +
      "    Placement(transformation(origin = {-40, 0}, extent = {{-10, -10}, {10, 10}})));\nend One;\n",
  );
  const { page, close } = await startApp(file, tmp);
  const holds = async (what: RegExp) => {
    for (let i = 0; i < 80 && !what.test(fs.readFileSync(file, "utf8")); i++) await page.waitForTimeout(250);
    assert.match(fs.readFileSync(file, "utf8"), what);
  };
  const view = (name: string) => page.getByRole("radio", { name, exact: true }).click();
  const code = page.locator(".code-editor .cm-content");
  const reads = async (what: RegExp) => {
    for (let i = 0; i < 80 && !what.test(await code.innerText()); i++) await page.waitForTimeout(250);
    assert.match(await code.innerText(), what);
  };
  try {
    const part = page.locator('.react-flow__node[data-id="R"]');
    await part.waitFor({ timeout: 120_000 });
    await view("Text");
    await reads(/model One/);
    await code.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("End");
    await page.keyboard.type(" // typed");
    await page.keyboard.press("ControlOrMeta+s");
    await holds(/\/\/ typed/);
    await view("Diagram");
    await page.waitForTimeout(1500);
    const box = (await part.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 110, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await holds(/origin = \{-40, -\d/);
    await view("Text");
    await reads(/origin = \{-40, -\d/);
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await reads(/origin = \{-40, 0\}/);
    assert.match(await code.innerText(), /\/\/ typed/);
    await page.keyboard.press("ControlOrMeta+z");
    await reads(/model One\n/);
    assert.doesNotMatch(await editorText(code), /typed/);
  } finally {
    await close();
  }
});
