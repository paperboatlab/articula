// In a browser: the Text view of a shared hub, two windows on one file. What one types the other sees, each sees where
// the other is, Ctrl Z takes back one's own typing only, never a drawing, and the history outlives the view; there is no
// Save, and what isn't written yet can be downloaded. Needs a Chrome or Chromium (set CHROME, or have one where Linux
// keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("two windows type into one text; each takes back only its own, and a drawing stays", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tlive-"));
  const browser = await launch();
  try {
    const url = await buildPage("liveText", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const mira = page.locator("#mira .cm-content"),
      jonas = page.locator("#jonas .cm-content");
    const file = () => page.evaluate(() => window.liveFile());
    /** Both windows and the file hold `want`, but for the views' own last line break. */
    const all = async (want: string, what: string) => {
      const read = async () => [await file(), await mira.innerText(), await jonas.innerText()];
      const same = (texts: string[]) => texts.every((t) => t.trimEnd() === want.trimEnd());
      for (let i = 0; i < 100 && !same(await read()); i++) await page.waitForTimeout(50);
      assert.ok(same(await read()), `${what}: ${JSON.stringify(await read())}; errors: ${errors.join(" | ")}`);
    };
    const START = "model Arm\n  Real x;\nequation\nend Arm;\n";
    await all(START, "both read the file");

    // where the other is: their caret and selection, then their pointer, each with their name
    await jonas.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("Shift+End");
    await page.locator("#mira .pb-text-peer-caret[data-name=Jonas]").waitFor();
    await page.locator("#mira .pb-text-peer-selection[data-name=Jonas]").waitFor();
    await jonas.locator(".cm-line").nth(2).hover();
    await page.locator("#mira .peer-pointer[data-name=Jonas]").waitFor();
    assert.equal(await page.locator("#jonas .pb-text-peer-caret").count(), 0, "nobody sees their own");

    await mira.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// mira");
    await all(`${START}// mira`, "Mira types");
    await jonas.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.type("// jonas");
    await page.keyboard.press("Enter");
    await all(`// jonas\n${START}// mira`, "Jonas types");

    await mira.click();
    await page.keyboard.press("ControlOrMeta+z");
    await all(`// jonas\n${START}`, "Mira takes back her own only");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await all(`// jonas\n${START}// mira`, "and types it again");

    await page.evaluate(() => window.liveDraw("Real x;", "Real y;"));
    const drawn = `// jonas\n${START.replace("Real x;", "Real y;")}// mira`;
    await all(drawn, "a drawing shows in both");
    // another file shows and this one comes back: the history is as it was left
    await page.evaluate(() => window.liveShow(false));
    await page.locator("#mira").waitFor({ state: "detached" });
    await page.evaluate(() => window.liveShow(true));
    await all(drawn, "back");
    await mira.click();
    await page.keyboard.press("ControlOrMeta+z");
    await all(drawn.replace("// mira", ""), "Ctrl Z takes the typing back, not the drawing");

    const head = page.locator("#mira .code-head");
    await head.getByRole("status").filter({ hasText: "saved" }).waitFor();
    assert.equal(await head.getByRole("button", { name: "Save" }).count(), 0);
    assert.doesNotMatch(await head.innerText(), /unsaved/);

    // while the host has not answered, the text as it stands here can be downloaded
    assert.equal(await head.getByRole("button", { name: "Download copy" }).count(), 0);
    await page.evaluate(() => window.liveHush());
    await mira.click();
    await page.keyboard.type("// unsent");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      head.getByRole("button", { name: "Download copy" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "Arm.mo");
    assert.equal(fs.readFileSync(await download.path(), "utf8").trimEnd(), (await mira.innerText()).trimEnd());
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what is typed goes on in a text that is read again, and none goes into one that another file takes the place of", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tlive-"));
  const browser = await launch();
  try {
    const url = await buildPage("liveText", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(url);
    const stage = page.locator("#mira .stage-text"),
      text = stage.locator(".cm-content"),
      jonas = page.locator("#jonas .cm-content");
    const typed = (words: string) => jonas.locator(".cm-line", { hasText: words }).waitFor();

    // another program writes the file as Mira types: her editor is made anew
    await text.locator(".cm-line", { hasText: "Real x;" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" // one");
    await typed("Real x; // one");
    await page.evaluate(() => window.liveReplace("model Arm\n  Real x; // one\n  Real y;\nequation\nend Arm;\n"));
    await text.locator(".cm-line", { hasText: "Real y;" }).waitFor();
    await page.keyboard.type(" two");
    await typed("Real x; // one two");

    // another file is asked for: past a moment the view says so, and until it is here this one takes no typing
    const name = stage.locator(".code-head b");
    await page.evaluate(() => window.liveComing({ file: "/Furuta Lab/Tank.mo", late: false }));
    // what is typed before the page has drawn that is still the old file's, in the app too
    await stage.locator(".code-editor[inert]").waitFor();
    await page.keyboard.type(" three");
    assert.equal(await name.innerText(), "Arm.mo");
    await page.evaluate(() => window.liveComing({ file: "/Furuta Lab/Tank.mo", late: true }));
    await stage.getByText("reading…").waitFor();
    assert.equal(await name.innerText(), "Tank.mo");
    assert.equal(await text.isVisible(), false);
    // it can't be opened: the text is as it was
    await page.evaluate(() => window.liveComing());
    await text.locator(".cm-line", { hasText: /one two$/ }).click();
    assert.equal(await name.innerText(), "Arm.mo");
    await page.keyboard.press("End");
    await page.keyboard.type(" four");
    await typed("Real x; // one two four");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a sentence in the text's head has a line of its own, and comes and goes without moving the text", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tlive-"));
  const browser = await launch();
  try {
    const url = await buildPage("liveText", dir);
    const page = await browser.newPage({ viewport: { width: 480, height: 700 } });
    await page.goto(url);
    await page.locator("#mira .cm-line", { hasText: "equation" }).waitFor();
    const rows = Array.from({ length: 80 }, (_, i) => `  // row ${i}`).join("\n");
    await page.evaluate((rows) => window.liveDraw("equation", `equation\n${rows}`), rows);
    const scroller = page.locator("#mira .cm-scroller");
    await scroller.evaluate((e) => {
      e.scrollTop = 600;
    });
    await page.locator("#mira .cm-line", { hasText: "row 34" }).click();
    await page.keyboard.press("End");
    const stands = () =>
      page.evaluate(() => {
        const caret = getSelection() as Selection;
        const line = caret.anchorNode?.parentElement?.closest(".cm-line")?.textContent;
        return [line, caret.anchorOffset, document.querySelector("#mira .cm-scroller")?.scrollTop];
      });
    const head = page.locator("#mira .code-head"),
      status = head.getByRole("status");
    const box = async (what: typeof head) => (await what.boundingBox()) as { y: number; width: number; height: number };
    await status.filter({ hasText: /^saved$/ }).waitFor();
    const before = await stands(),
      height = (await box(head)).height;
    assert.equal(before[0], "  // row 34");

    const why = "What you typed can't be saved in this file: it would be larger than 8 MB. A copy is kept.";
    await page.evaluate((why) => window.liveHeld(why), why);
    await status.filter({ hasText: why }).waitFor();
    const name = await box(head.locator("b")),
      sentence = await box(status);
    assert.ok(sentence.y >= name.y + name.height, "under the file's name");
    assert.ok(sentence.width > 0.9 * (await box(head)).width, "as wide as the head");
    assert.deepEqual(await stands(), before, "it came");

    await page.evaluate(() => window.liveHeld());
    await status.filter({ hasText: /^saved$/ }).waitFor();
    assert.equal((await box(head)).height, height);
    assert.deepEqual(await stands(), before, "it went");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Retry save and Ctrl S say what the hub answers, not why an earlier write failed", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tlive-"));
  const browser = await launch();
  try {
    const url = await buildPage("liveText", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(url);
    const head = page.locator("#mira .code-head"),
      status = head.getByRole("status"),
      saved = status.filter({ hasText: /^saved$/ }),
      joining = status.filter({ hasText: /^The hub is joining again$/ });
    const failed = "Write failed. Retry Save or download a copy.";
    const retry = () => head.getByRole("button", { name: "Retry save" }).click();
    const ctrlS = async () => {
      await page.locator("#mira .cm-content").click();
      await page.keyboard.press("ControlOrMeta+s");
    };
    for (const press of [retry, ctrlS]) {
      await saved.waitFor();
      await page.evaluate((why) => window.liveHeld(why), failed);
      await status.filter({ hasText: failed }).waitFor();
      // the line was lost and is back: the window joins again, and the hub is long about it
      await page.evaluate(() => window.liveRejoin());
      await press();
      await joining.waitFor({ timeout: 10_000 });
      await page.evaluate(() => window.liveJoined());
      await saved.waitFor();
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
