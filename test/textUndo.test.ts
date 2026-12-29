// In a browser (articula#213, paperboat-ui#205): the Text view keeps a file's undo while another file shows, and
// after a class rename; a file moved to the trash and back starts afresh. Needs a Chrome or Chromium (set CHROME,
// or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, editorText, launch, skipPage } from "./browser.ts";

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
    const text = () => editorText(code);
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
      for (let i = 0; i < 100 && !(await editorText(code)).includes(has); i++) await page.waitForTimeout(50);
      assert.ok((await editorText(code)).includes(has), what);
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
      return editorText(code);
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

test("Ctrl Z never changes a line that somebody else has changed since: that step goes, and those before it", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tcut-"));
  const browser = await launch();
  try {
    const url = await buildPage("textUndo", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(url);
    const code = page.locator(".cm-content");
    const reads = async (has: string) => {
      for (let i = 0; i < 100 && !(await editorText(code)).includes(has); i++) await page.waitForTimeout(50);
      assert.ok((await editorText(code)).includes(has), `the text reads ${has}: ${await editorText(code)}`);
    };
    // words at the end of a line, as one step of their own
    const type = async (line: number, words: string) => {
      await code.click();
      await page.keyboard.press("ControlOrMeta+Home");
      for (let i = 1; i < line; i++) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("End");
      await page.waitForTimeout(600);
      await page.keyboard.type(words);
    };
    const save = async (has: string) => {
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForFunction((has) => window.disk["/w/A.mo"].includes(has), has);
    };
    // somebody else writes the file, seen at the next look, which the window's return asks for
    const theirs = async (from: string, to: string) => {
      await page.evaluate(
        ([from, to]) => {
          window.disk["/w/A.mo"] = window.disk["/w/A.mo"].replace(from, to);
          window.dispatchEvent(new Event("focus"));
        },
        [from, to],
      );
      await reads(to.trim());
    };
    const undo = async (times = 1) => {
      await code.click();
      for (let i = 0; i < times; i++) await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(300);
      return editorText(code);
    };
    const fresh = async () => {
      await page.goto(url);
      await reads("model A");
    };

    // the line that was typed in, rewritten
    await fresh();
    await type(1, " // gain is 10");
    await save("gain is 10");
    await theirs("gain is 10", "gain is 25");
    assert.match(await undo(), /model A \/\/ gain is 25\n/);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.waitForTimeout(300);
    assert.match(await editorText(code), /model A \/\/ gain is 25\n/, "nor does Ctrl Shift Z");

    // a newer step in another line stays, and the one before it on their line goes
    await fresh();
    await type(1, " // gain is 10");
    await type(3, " // later");
    await save("// later");
    await theirs("gain is 10", "gain is 25");
    const kept = await undo(3);
    assert.match(kept, /model A \/\/ gain is 25\n/);
    assert.doesNotMatch(kept, /later/, "the newer step is taken back");

    // a step on their line takes the older one with it
    await fresh();
    await type(3, " // older");
    await type(1, " // gain is 10");
    await save("gain is 10");
    await theirs("gain is 10", "gain is 25");
    assert.match(await undo(3), /gain is 25[\s\S]*end A; \/\/ older/);

    // their lines elsewhere: every step stays
    await fresh();
    await type(1, " // mine");
    await save("// mine");
    await theirs("end A;", "  // theirs\nend A;");
    const after = await undo();
    assert.doesNotMatch(after, /mine/);
    assert.match(after, /theirs/);

    // a whole line of theirs that came in within what a step would take stays a line of its own
    const lines = async () => (await editorText(code)).split("\n").map((l) => l.trim());
    for (const [above, their] of [
      ["Real x;", "// note by them"],
      ["Real x; // the state", "Real theirs;"],
    ]) {
      await fresh();
      if (above !== "Real x;") await type(2, above.slice("Real x;".length));
      await type(2, "\nReal mine;");
      await save("Real mine;");
      await theirs("  Real mine;", `  ${their}\n  Real mine;`);
      await undo();
      assert.deepEqual((await lines()).slice(1, 3), [above, their]);
    }

    // and so for Ctrl Shift Z: a line of one's own taken out, back again, and theirs just above it
    await fresh();
    await code.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+End");
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => !window.disk["/w/A.mo"].includes("Real x;"));
    await undo();
    await save("Real x;");
    await theirs("  Real x;", "  // note by them\n  Real x;");
    await code.click();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.waitForTimeout(300);
    assert.deepEqual((await lines()).slice(0, 2), ["model A", "// note by them"]);

    // "Load from disk" drops one's own words, and the steps with them
    await fresh();
    await type(3, " // older");
    await type(1, " // MYWORDS");
    await page.evaluate(() => {
      window.disk["/w/A.mo"] = "model A // THEIRS\n  Real x;\nend A;\n";
      window.dispatchEvent(new Event("focus"));
    });
    await page.getByRole("button", { name: "Load from disk" }).click();
    await reads("// THEIRS");
    const loaded = await undo(3);
    assert.equal(loaded.trim(), "model A // THEIRS\n  Real x;\nend A;");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what the window itself wrote from another view is a step of Ctrl Z, and what a guest wrote before it is none", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-town-"));
  const browser = await launch();
  try {
    const url = await buildPage("textUndo", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(url);
    const code = page.locator(".cm-content");
    const reads = async (has: string) => {
      for (let i = 0; i < 100 && !(await editorText(code)).includes(has); i++) await page.waitForTimeout(50);
      assert.ok((await editorText(code)).includes(has), `the text reads ${has}: ${await editorText(code)}`);
    };
    const undo = async () => {
      await code.click();
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(300);
      return editorText(code);
    };
    await reads("model A");
    await code.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("End");
    await page.keyboard.type(" // typed");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.disk["/w/A.mo"].includes("// typed"));
    // a guest writes, and then the diagram, before the Text view has looked
    await page.evaluate(() => {
      window.disk["/w/A.mo"] = window.disk["/w/A.mo"].replace("  Real x;", "  Real x; // guest");
      window.draw("drawn");
    });
    await reads("// drawn");

    const first = await undo();
    assert.doesNotMatch(first, /drawn/, "the diagram's change is taken back first");
    assert.match(first, /typed[\s\S]*guest/);
    const second = await undo();
    assert.doesNotMatch(second, /typed/, "then what was typed");
    assert.match(second, /guest/, "and never the guest's words");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
