// In a browser (articula#134): Ctrl S pressed while an earlier save is still writing is not dropped: it writes the
// text as it is then, after the first, and a caller that awaits the save (the unsaved-changes guard's) hears of it
// only when its text is on the disk. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a save asked for during another waits its turn and writes the text as it is then", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tsave-"));
  const browser = await launch();
  try {
    const url = await buildPage("textSave", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const code = page.locator(".cm-content");
    const until = async (f: () => Promise<boolean>, what: string) => {
      for (let i = 0; i < 100 && !(await f()); i++) await page.waitForTimeout(50);
      assert.ok(await f(), `${what}: timed out; errors: ${errors.join(" | ")}`);
    };
    const writes = () => page.evaluate(() => window.state.writes.length);
    await until(async () => (await code.innerText()).includes("model A"), "the file reads");

    // type, Ctrl S: the write starts and waits
    await code.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// one");
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => (await writes()) === 1, "the first write starts");

    // type on, Ctrl S again, while the first is writing; and the unsaved guard's save of the handle
    await page.keyboard.type(" two");
    await page.keyboard.press("ControlOrMeta+s");
    const guard = page.evaluate(() =>
      window.editor!.save().then(
        () => "saved",
        (e: Error) => e.message,
      ),
    );
    await page.waitForTimeout(200);
    assert.equal(await writes(), 1, "the second waits for the first");

    await page.evaluate(() => window.release());
    await until(async () => (await writes()) === 2, "the second write starts after the first");
    assert.equal(
      await page.evaluate(
        () => window.state.writes[1].endsWith("// one two\n") || window.state.writes[1].includes("// one two"),
      ),
      true,
      "with the text as it is then",
    );
    assert.equal(await page.evaluate(() => window.state.disk.includes("// one two")), false, "not on the disk yet");
    assert.equal(
      await Promise.race([guard, page.waitForTimeout(100).then(() => "waiting")]),
      "waiting",
      "the guard waits for its text",
    );
    await page.evaluate(() => window.release());
    assert.equal(await guard, "saved");
    assert.equal(await page.evaluate(() => window.state.disk.includes("// one two")), true);
    assert.equal(
      await page.evaluate(() => window.state.writes.length),
      2,
      "no third write: the guard's text was written",
    );
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a check's faults are marked in a file with Windows line endings, once it is saved", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tsave-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(`${await buildPage("textSave", dir)}#windows`);
    await page.locator(".cm-line", { hasText: "Real x" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" // m");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.state.writes.length === 1);
    await page.evaluate(() => window.release());
    await page.waitForFunction(() => !window.editor?.dirty);
    await page.evaluate(() => window.checked());
    await page.locator(".cm-lintRange-error").first().waitFor({ timeout: 5000 });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a file with Windows line endings keeps them when another program changes it and it is typed in again", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tsave-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(`${await buildPage("textSave", dir)}#windows`);
    await page.locator(".cm-line", { hasText: "Real x" }).waitFor();
    await page.evaluate(() => {
      window.state.disk = window.state.disk.replace("Real x;\r\n", "Real x;\r\n  Real y;\r\n");
    });
    await page.locator(".cm-line", { hasText: "Real y" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" // m");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.state.writes.length === 1);
    assert.equal(
      await page.evaluate(() => window.state.writes[0]),
      "model A\r\n  Real x;\r\n  Real y; // m\r\nend A;\r\n",
    );
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a file that is gone is asked about by its name, and written again only once the person says so", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tsave-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(await buildPage("textSave", dir));
    await page.locator(".cm-line", { hasText: "Real x" }).click();
    await page.keyboard.type("// m");
    await page.evaluate(() => {
      window.state.gone = true;
    });
    const asks = page.getByRole("dialog", { name: "A.mo isn't there any more" });
    await page.keyboard.press("ControlOrMeta+s");
    await asks.waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await asks.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => window.state.writes.length), 0);
    await page.keyboard.press("ControlOrMeta+s");
    await asks.getByRole("button", { name: "Save it again" }).click();
    await page.waitForFunction(() => window.state.writes.length === 1);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a text that was saved but can't be read is the file's: typing on isn't asked about, and the next save writes it", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tsave-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(await buildPage("textSave", dir));
    await page.locator(".cm-line", { hasText: "Real x" }).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace"); // its ;
    await page.evaluate(() => (window.state.unread = true));
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.state.writes.length === 1);
    await page.evaluate(() => window.release());
    await page.locator(".code-error").waitFor();
    // typing on, over the next looks at the file
    const asked = page.getByRole("dialog", { name: /changed on disk/ });
    for (const key of "; // m, in metres".split("")) {
      await page.keyboard.type(key);
      await page.waitForTimeout(200);
      assert.equal(await asked.count(), 0, "asked about one's own save");
    }
    await page.evaluate(() => (window.state.unread = false));
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.state.writes.length === 2);
    await page.evaluate(() => window.release());
    await page.waitForFunction(() => !window.editor?.dirty);
    assert.equal(await page.evaluate(() => window.state.disk), "model A\n  Real x; // m, in metres\nend A;\n");
    assert.equal(await page.locator(".code-error").count(), 0);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
