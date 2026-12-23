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
