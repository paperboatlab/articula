// End to end in a browser (follow-up to articula#436): after a Save as the window, Articula's kept copy of the model
// and omc agree on the new file, also when the original, which holds a class of the same name, is opened again. An
// edit in the Diagram view then goes into the copy with what the Save as wrote, and the original stays as it was
// saved. Saved from typed text, from a diagram edit, and out of the workspace. Needs the built page (npm run build),
// the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CTRL, omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("saveAsCopy.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const SA = `model Sa
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-80, -10}, {-60, 10}})));
  Modelica.Blocks.Sources.Constant d(k = 1) annotation(Placement(transformation(extent = {{60, -10}, {80, 10}})));
end Sa;
`;

declare global {
  interface Window {
    picks: string[];
    paperboatShell?: object;
  }
}

/** A Paperboat window's dialogs: Save as and Open file answer with what the test put in `picks`. */
const SHELL = () => {
  window.picks = [];
  const pick = async () => window.picks.shift() ?? null;
  window.paperboatShell = { pickSave: pick, pickFile: pick, pickFolder: async () => null, reveal() {} };
};

async function run(how: "typed" | "drawn" | "out") {
  const tmp = tempDir("articula-copy-");
  const work = path.join(tmp, "work");
  const elsewhere = path.join(tmp, "elsewhere");
  fs.mkdirSync(work);
  fs.mkdirSync(elsewhere);
  const sa = path.join(work, "Sa.mo");
  const copy = path.join(how === "out" ? elsewhere : work, "Copy.mo");
  const read = (file: string) => fs.readFileSync(file, "utf8");
  fs.writeFileSync(sa, SA);
  const { page, url, port, close } = await startApp(sa, tmp, { go: false });
  try {
    await page.addInitScript(SHELL);
    await page.goto(url);
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    const omc = omcFrom(page, port);
    /** omc's class Sa is the one of this file. */
    const loaded = async (file: string, what: string) =>
      assert.equal(await omc("getSourceFile(Sa)"), JSON.stringify(file), `${what}: omc has this file's class`);
    const text = page.locator(".stage-text");
    const editor = text.locator(".cm-content");
    const titled = (title: string) =>
      page
        .waitForFunction((t) => document.title === t, `${title} · Articula`, { timeout: 60_000 })
        .catch(async (e: Error) => {
          throw new Error(
            `${title}: ${e.message}; the title is "${await page.title()}", tabs: ${(await page.getByRole("tablist", { name: "Open models" }).innerText()).replace(/\n/g, " ")}`,
          );
        });
    const pick = (file: string) => page.evaluate((f) => window.picks.push(f), file);
    /** A parameter of a part changed in the Diagram view. */
    const setK = async (part: string, value: string) => {
      await page.getByRole("radio", { name: "Diagram" }).click();
      await page.locator(`.react-flow__node[data-id="${part}"]`).click();
      const k = page.getByRole("dialog", { name: `${part} parameters` }).getByLabel(`${part}.k`, { exact: true });
      await k.fill(value);
      await k.press("Enter");
      await page.waitForFunction(() => document.title.startsWith("● "), undefined, { timeout: 60_000 });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: `${part} parameters` }).waitFor({ state: "detached" });
    };

    // the copy: from text typed and not saved, or from a diagram edit not saved
    await page.getByRole("radio", { name: how === "typed" ? "Text" : "Diagram" }).click();
    if (how === "typed") {
      await editor.getByText("end Sa;").waitFor({ timeout: 60_000 });
      await editor.click();
      await page.keyboard.press(`${KEY}+End`);
      await page.keyboard.type("// typed");
      await text.getByText("unsaved", { exact: true }).waitFor();
    } else {
      await setK("c", "2");
    }
    await pick(copy);
    await page.keyboard.press(`${KEY}+Shift+S`);
    await titled("Copy.mo");
    await loaded(copy, "after the Save as");
    const made = read(copy);
    assert.equal(read(sa), SA, "the original is as it was saved");
    assert.match(made, how === "typed" ? /\/\/ typed/ : /c\(k = 2\)/, "the copy has what was not saved");

    // the original, which holds a class of the same name, opened again: a second tab
    if (how === "out") {
      await pick(sa);
      await page.keyboard.press(`${KEY}+o`);
    } else {
      await page.getByRole("tab", { name: "Files" }).click();
      const files = page.locator(".side-files");
      // the title doesn't wait for Files to read the folder again: the copy's row then comes in above the original's,
      // and a press on a row as it moves down opens nothing
      await files.getByText("Copy", { exact: true }).waitFor({ timeout: 60_000 });
      await files.getByText("Sa", { exact: true }).click();
    }
    await titled("Sa.mo");
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator('.react-flow__node[data-id="c"]').waitFor({ timeout: 60_000 });

    await loaded(sa, "the original opened");
    // back to the copy
    if (how === "out") {
      await pick(copy);
      await page.keyboard.press(`${KEY}+o`);
    } else {
      await page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { selected: false }).click(); // the other, also named Sa
    }
    await titled("Copy.mo");
    await loaded(copy, "back on the copy");
    await setK("d", "3");
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });

    const saved = read(copy);
    assert.match(saved, /d\(k = 3\)/, "the new parameter is saved");
    assert.match(saved, how === "typed" ? /\/\/ typed/ : /c\(k = 2\)/, "and what the Save as wrote stays");
    assert.equal(read(sa), SA, "the original is as it was saved");
  } finally {
    await close();
  }
}

test("a copy saved from typed text keeps it when the original is opened again", { skip, timeout: 300_000 }, () =>
  run("typed"),
);
test("a copy saved from a diagram edit keeps it when the original is opened again", { skip, timeout: 300_000 }, () =>
  run("drawn"),
);
test(
  "a copy saved out of the workspace keeps its text when the original is opened again",
  {
    skip,
    timeout: 300_000,
  },
  () => run("out"),
);
