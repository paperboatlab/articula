// In a browser (articula#213, paperboat-ui#205): the Text view keeps a file's undo while another file shows, and
// after a class rename; a file moved to the trash and back starts afresh. Needs a Chrome or Chromium (set CHROME,
// or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("the Text view keeps each file's undo across files and a rename; trashed and back, it starts afresh", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tundo-"));
  const browser = await launch();
  try {
    const url = await buildPage("textUndo", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const code = page.locator(".cm-content");
    const text = () => code.innerText();
    const until = async (f: () => Promise<boolean>, what: string) => {
      for (let i = 0; i < 100 && !(await f()); i++) await page.waitForTimeout(50);
      assert.ok(
        await f(),
        `${what}: timed out; the text is ${JSON.stringify(await text())}; errors: ${errors.join(" | ")}; stage: ${await page.locator("section.stage-text").getAttribute("aria-label")}; ${await page
          .locator(".code-editor")
          .innerHTML()
          .then((h) => h.slice(0, 200))}`,
      );
    };
    const typeAtEnd = async (s: string) => {
      await code.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(s);
    };

    // type in A, show B, back to A: Ctrl Z takes the typing back, Ctrl Shift Z does it again
    await until(async () => (await text()).includes("model A"), "step 1");
    await typeAtEnd("// one");
    await page.getByRole("button", { name: "Save" }).click();
    await until(async () => (await page.evaluate(() => window.disk["/w/A.mo"])).includes("// one"), "saved");
    await page.evaluate(() => window.show("/w/B.mo"));
    await until(async () => (await text()).includes("model B"), "step 2");
    await page.evaluate(() => window.show("/w/A.mo"));
    await until(async () => (await text()).includes("model A"), "step 3");
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await until(async () => !(await text()).includes("// one"), "step 4");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await until(async () => (await text()).includes("// one"), "step 5");

    // renamed (A → C): its steps go with it
    await page.evaluate(() => window.renamed("/w/A.mo", "/w/C.mo"));
    await until(
      async () => (await page.evaluate(() => !!window.disk["/w/C.mo"])) && (await text()).includes("model A"),
      "step 6",
    );
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await until(async () => !(await text()).includes("// one"), "step 7");

    // trashed, then restored with the same text: no steps of before
    await typeAtEnd("// two");
    await page.evaluate(() => window.trashed("/w/C.mo"));
    await until(async () => (await text()).includes("model B"), "step 8");
    await page.evaluate(() => window.show("/w/C.mo"));
    await until(async () => (await text()).includes("model A"), "step 9");
    const fresh = await text();
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(300);
    assert.equal(await text(), fresh, "nothing to undo: it starts afresh");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what somebody else wrote into the file is no step of Ctrl Z, with words of one's own unsaved or without", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tguest-"));
  const browser = await launch();
  try {
    const url = await buildPage("textUndo", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(url);
    const code = page.locator(".cm-content");
    const reads = async (has: string, what: string) => {
      for (let i = 0; i < 100 && !(await code.innerText()).includes(has); i++) await page.waitForTimeout(50);
      assert.ok((await code.innerText()).includes(has), what);
    };
    // the guest's line comes into the file: seen at the next look, which the window's return asks for
    const guest = (line: string, file = "/w/A.mo") =>
      page.evaluate(
        ([at, words]) => {
          window.disk[at] = window.disk[at].replace("end ", `  // ${words}\nend `);
          window.dispatchEvent(new Event("focus"));
        },
        [file, line],
      );
    const undo = async () => {
      await code.click();
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(300);
      return code.innerText();
    };

    await reads("model A", "shown");
    await guest("one");
    await reads("// one", "what came in, with nothing unsaved");
    assert.match(await undo(), /\/\/ one/);

    await code.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("End");
    await page.keyboard.type(" // mine");
    await guest("two");
    await reads("// two", "what came in beside unsaved words");
    const after = await undo();
    assert.doesNotMatch(after, /mine/, "one's own words are taken back");
    assert.match(after, /one[\s\S]*two/);

    // into a file that isn't shown: it comes back with the line, which is no step either
    await page.evaluate(() => window.show("/w/B.mo"));
    await reads("model B", "another file");
    await guest("three");
    await page.evaluate(() => window.show("/w/A.mo"));
    await reads("// three", "back");
    assert.match(await undo(), /\/\/ three/);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
