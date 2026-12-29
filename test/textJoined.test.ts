// In a browser: what is typed in Text and what a guest of the shared hub, or another program, writes into the file
// meanwhile are both kept when they are in different lines. Only where both changed the same line does Text ask, and
// Keep mine is about those lines. A real file of two windows is in textAfterSave.test.ts. Needs a Chrome or Chromium
// (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { buildPage, editorText, launch, skipPage } from "./browser.ts";

const options = { skip: skipPage, timeout: 60_000 };
let dir: string, url: string, browser: Browser;
before(async () => {
  if (skipPage) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-joined-"));
  url = await buildPage("textSave", dir);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

/** The Text view with ` // mine` typed behind `Real x;`. */
async function typed(hash = "", also = "") {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(url + hash);
  if (also) {
    await writes(page, "end A;", `${also}\nend A;`);
    await says(page, also.split("\n")[0]);
  }
  await page.locator(".cm-line", { hasText: "Real x" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" // mine");
  return page;
}
/** Somebody else writes the file. */
const writes = (page: Page, from: string, to: string) =>
  page.evaluate(([a, b]) => void (window.state.disk = window.state.disk.replace(a, b)), [from, to]);
const text = async (page: Page) => (await editorText(page.locator(".cm-content"))).split("\n").map((l) => l.trimEnd());
const says = (page: Page, line: string) => page.locator(".cm-line", { hasText: line }).waitFor({ timeout: 8000 });
const asks = (page: Page) => page.getByRole("dialog", { name: "A.mo changed on disk" });
const save = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => window.state.waiting.length === 1);
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => !window.editor?.dirty);
};

test("another person's line comes in beside what is typed here, without a question", options, async () => {
  const page = await typed();
  await writes(page, "end A;", "  Real y;\nend A;");
  await says(page, "Real y;");
  assert.equal(await asks(page).count(), 0);
  assert.deepEqual(await text(page), ["model A", "  Real x; // mine", "  Real y;", "end A;", ""]);
  // the caret is where it was, and Ctrl Z takes back what was typed here, not theirs
  await page.keyboard.type("!");
  assert.equal((await text(page))[1], "  Real x; // mine!");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+z");
  assert.deepEqual(await text(page), ["model A", "  Real x;", "  Real y;", "end A;", ""]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+Shift+z");
  await save(page);
  assert.equal(await page.evaluate(() => window.state.disk), "model A\n  Real x; // mine!\n  Real y;\nend A;\n");
  await page.close();
});

test("a save made before Text saw the other person's line writes both", options, async () => {
  const page = await typed("#windows");
  await page.evaluate(() => {
    window.state.disk = window.state.disk.replace("end A;", "  Real y;\r\nend A;");
    void window.editor?.save();
  });
  await page.waitForFunction(() => window.state.waiting.length === 1);
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => !window.editor?.dirty);
  assert.equal(await asks(page).count(), 0);
  assert.equal(await page.evaluate(() => window.state.disk), "model A\r\n  Real x; // mine\r\n  Real y;\r\nend A;\r\n");
  await page.close();
});

test("the same line changed on both sides asks, and Keep mine keeps their other lines", options, async () => {
  const page = await typed("", "  Real y;\n  Real z;");
  await writes(page, "  Real x;\n  Real y;\n  Real z;", "  Real x = 1;\n  Real y;\n  Real z = 3;");
  await asks(page).waitFor({ timeout: 8000 });
  assert.equal((await text(page))[1], "  Real x; // mine");
  await page.keyboard.press("Escape");
  await asks(page).waitFor({ state: "detached" });
  await page.keyboard.press("ControlOrMeta+s");
  // what they wrote next to the line goes with it: the words speak of the place, not of its lines
  assert.match(
    await asks(page).innerText(),
    /Keep mine keeps yours where both changed, and their other changes stay\./,
  );
  await asks(page).getByRole("button", { name: "Keep mine" }).click();
  await page.waitForFunction(() => window.state.waiting.length === 1);
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => !window.editor?.dirty);
  assert.equal(
    await page.evaluate(() => window.state.disk),
    "model A\n  Real x; // mine\n  Real y;\n  Real z = 3;\nend A;\n",
  );
  await page.close();
});

test("after Not now nothing asks again while they go on typing, until a save", options, async () => {
  const page = await typed();
  await writes(page, "Real x;", "Real x = 1;");
  await asks(page).waitFor({ timeout: 8000 });
  await page.keyboard.press("Escape");
  await asks(page).waitFor({ state: "detached" });
  for (const value of ["12", "123"]) {
    await page.evaluate((v) => void (window.state.disk = window.state.disk.replace(/x = \d+;/, `x = ${v};`)), value);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(500);
    assert.equal(await asks(page).count(), 0, `asked again at ${value}`);
  }
  await page.keyboard.press("ControlOrMeta+s");
  await asks(page).waitFor({ timeout: 8000 });
  await page.close();
});

test("a look at the file that a save overtook takes nothing back", options, async () => {
  const page = await typed();
  // the file is read, and before that arrives it is saved and typed in again, in another line
  await page.evaluate(() => void (window.state.hold = true));
  await page.waitForFunction(() => window.state.reading.length === 1, undefined, { timeout: 8000 });
  await page.evaluate(() => void (window.state.hold = false));
  await save(page);
  await page.locator(".cm-line", { hasText: "end A;" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" // more");
  await page.evaluate(() => window.arrive());
  await page.waitForTimeout(300);
  assert.equal(await asks(page).count(), 0);
  assert.deepEqual(await text(page), ["model A", "  Real x; // mine", "end A; // more", ""]);
  await page.close();
});
