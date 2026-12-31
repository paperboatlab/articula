// End to end in a browser (articula#418): the Text view never writes an old text over what another view or program
// wrote. With nothing typed it shows the file as it is on disk; with unsaved text a change in another line comes in
// beside it, one in the same line is asked about, and the typed text stays until the choice. PB_SHOTS=<dir> keeps the
// question in light and dark. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, editorText, omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("textAfterSave.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const TWO = `model Tank
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;

model Pipe
  parameter Real q = 2;
end Pipe;
`;

/** A wait for `said` to hold, with what it last saw when it never does. */
async function until(what: string, said: () => Promise<boolean> | boolean, show: () => unknown = () => "") {
  for (let i = 0; i < 100; i++) {
    if (await said()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`${what}: ${await show()}`);
}

/** With PB_SHOTS=<dir>, what the page shows, in light and dark. */
async function keep(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function views(page: Page, port: number, file: string) {
  const omc = omcFrom(page, port);
  const view = (name: "Diagram" | "Text") => page.getByRole("radio", { name }).click();
  const editor = page.locator(".stage-text .cm-content");
  const disk = () => fs.readFileSync(file, "utf8");
  const marked = async () => (await page.title()).startsWith("● ");
  const text = () => editorText(editor);
  const shows = (what: string, words: RegExp) => until(what, async () => words.test(await text()), text);
  const onDisk = (what: string, words: RegExp) => until(what, () => words.test(disk()), disk);
  const save = () => page.keyboard.press(`${KEY}+s`);
  /** A line typed at the text's end. */
  const type = async (words: string) => {
    await editor.click();
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.type(words);
  };
  /** The part's k set in the Diagram. */
  const setK = async (value: string) => {
    await page.locator('.react-flow__node[data-id="c"]').click();
    const k = page.getByRole("dialog", { name: "c parameters" }).getByLabel("c.k", { exact: true });
    await k.fill(value);
    await k.press("Enter");
    // in omc, and the page has it
    await until("the edit is in", async () => (await omc("list(Tank)")).includes(`k = ${value}`));
    await until("the page has the edit", marked);
    await page.keyboard.press("Escape");
  };
  const clean = () => until("saved", async () => !(await marked()));
  return { view, editor, disk, text, shows, onDisk, save, type, setK, clean };
}

test("a save in Text keeps what the other views and other programs wrote (#418)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-text-after-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const two = path.join(work, "Two.mo");
  fs.writeFileSync(two, TWO);
  const { page, port, close } = await startApp(two, tmp);
  try {
    await page.getByRole("radio", { name: "Diagram" }).click({ timeout: 120_000 });
    const v = await views(page, port, two);
    const asked = page.getByRole("dialog", { name: "Two.mo changed on disk" });
    const answer = (name: string) => asked.getByRole("button", { name }).click();

    // the issue's steps: saved in the Diagram, then typed and saved in Text
    await v.view("Text");
    await v.shows("Text opens the file", /k = 1/);
    await v.view("Diagram");
    await v.setK("3");
    await v.save();
    await v.clean();
    await v.view("Text");
    await v.shows("Text shows the Diagram's save", /k = 3/);
    await v.type("// typed");
    await v.save();
    await v.onDisk("the text is saved", /\/\/ typed/);
    await v.clean();
    assert.match(v.disk(), /k = 3/);
    // the other way round keeps both
    await v.view("Diagram");
    await v.setK("4");
    await v.save();
    await v.clean();
    assert.match(v.disk(), /k = 4[\s\S]*model Pipe[\s\S]*\/\/ typed/);

    // unsaved in the Diagram, then to Text: it goes into the file; an Undo of it too
    await v.setK("5");
    await v.view("Text");
    await v.shows("the unsaved edit is there", /k = 5/);
    await v.onDisk("and in the file", /k = 5/);
    await v.view("Diagram");
    await page.keyboard.press(`${KEY}+z`);
    await v.view("Text");
    await v.shows("the Undo is there", /k = 4/);

    // nothing changed: the caret stays where it was, over a few looks and another view
    const caret = () =>
      page.evaluate(() => {
        const at = window.getSelection();
        return `${at?.anchorNode?.textContent}|${at?.anchorOffset}`;
      });
    await v.editor.getByText("parameter Real q = 2;").click();
    const was = await caret();
    await page.waitForTimeout(3500);
    await v.view("Diagram");
    await v.view("Text");
    await page.waitForTimeout(1500);
    await v.editor.focus();
    assert.equal(await caret(), was);

    // another program, nothing typed: shown
    fs.writeFileSync(two, v.disk().replace("q = 2", "q = 6"));
    await v.shows("another program's change", /q = 6/);

    // another program, text typed in another line: both are there, and nothing is asked or written
    await v.type("// mine");
    fs.writeFileSync(two, v.disk().replace("q = 6", "q = 7"));
    await v.shows("their line beside mine", /q = 7[\s\S]*\/\/ typed\/\/ mine/);
    assert.equal(await asked.count(), 0);
    assert.doesNotMatch(v.disk(), /\/\/ mine/);

    // the line that was typed in: asked, nothing written, the text kept
    fs.writeFileSync(two, v.disk().replace("// typed", "// theirs"));
    await asked.waitFor();
    await keep(page, "articula-changed-on-disk");
    await answer("Not now");
    await page.waitForTimeout(3500);
    assert.equal(await asked.count(), 0, "not asked again for the same change");
    assert.match(await v.text(), /\/\/ typed\/\/ mine/);
    await v.editor.click();
    await v.save();
    await asked.waitFor();
    assert.match(v.disk(), /\/\/ theirs/);
    assert.doesNotMatch(v.disk(), /\/\/ mine/);
    await answer("Load from disk");
    await v.shows("the disk's text", /\/\/ theirs/);
    assert.doesNotMatch(await v.text(), /\/\/ mine/);
    await v.clean();

    // text typed, then the Diagram changed and saved: both are written
    await v.type("// kept");
    await v.view("Diagram");
    await v.setK("8");
    await v.save();
    await v.onDisk("the Diagram's and the typed", /k = 8[\s\S]*\/\/ theirs\/\/ kept/);
    await v.clean();
    assert.equal(await asked.count(), 0);

    // Keep mine: the line both changed is mine, and what they did in another one stays
    await v.view("Text");
    await v.type("// last");
    fs.writeFileSync(two, v.disk().replace("// kept", "// gone").replace("q = 7", "q = 9"));
    await asked.waitFor();
    await answer("Keep mine");
    await v.onDisk("mine in the line both changed, theirs in the other", /q = 9[\s\S]*\/\/ kept\/\/ last/);
    await v.clean();
  } finally {
    await close();
  }
});

test("a save from the Diagram asks before writing over what another program wrote (#420)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-diagram-over-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const two = path.join(work, "Two.mo");
  fs.writeFileSync(two, TWO);
  const { page, port, close } = await startApp(two, tmp);
  try {
    await page.getByRole("radio", { name: "Diagram" }).click({ timeout: 120_000 });
    const v = await views(page, port, two);
    const asked = page.getByRole("dialog", { name: "Two.mo changed on disk" });
    const answer = (name: string) => asked.getByRole("button", { name }).click();
    // another program changes the class that has unsaved changes here
    const outside = (k: number) => TWO.replace("k = 1", `k = ${k}`);

    await v.setK("2");
    fs.writeFileSync(two, outside(5));
    await v.save();
    await asked.waitFor();
    assert.equal(v.disk(), outside(5), "nothing is written before the answer");
    await keep(page, "articula-diagram-changed-on-disk");
    await answer("Not now");
    assert.equal(v.disk(), outside(5));
    await v.save();
    await asked.waitFor();
    await answer("Keep mine");
    await v.onDisk("mine, over it", /k = 2/);
    await v.clean();
    assert.match(v.disk(), /model Pipe/);

    await v.setK("3");
    fs.writeFileSync(two, outside(7));
    await v.save();
    await asked.waitFor();
    await answer("Load from disk");
    await v.clean();
    assert.equal(v.disk(), outside(7));
    await v.view("Text");
    await v.shows("the window has what was loaded", /k = 7/);
  } finally {
    await close();
  }
});
