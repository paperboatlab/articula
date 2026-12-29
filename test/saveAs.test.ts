// End to end in a browser (articula#436 and #446): Save as with text typed in the Text view and not saved puts it into the new
// file, leaves the old one as it was last saved, and moves the window there, saved. Cancelled or failed, the text stays
// typed and marked. In a browser tab the download has it. PB_SHOTS=<dir> keeps the Text view before and after, in light
// and dark. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime)
// and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, editorText, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("saveAs.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const TANK = `model Tank
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

// a Paperboat window's dialogs: Save answers with what the test put in `picks` (none: cancelled)
declare global {
  interface Window {
    picks: string[];
    asked: number;
    paperboatShell?: object;
  }
}
const SHELL = () => {
  window.picks = [];
  window.asked = 0;
  window.paperboatShell = {
    pickSave: async () => {
      window.asked++;
      return window.picks.shift() ?? null;
    },
    pickFile: async () => null,
    pickFolder: async () => null,
    reveal() {},
  };
};

async function shots(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("Save as keeps typed text and reports a written copy for invalid text (#446)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-saveas-");
  const work = path.join(tmp, "work");
  const out = path.join(tmp, "elsewhere");
  fs.mkdirSync(work);
  fs.mkdirSync(out);
  const tank = path.join(work, "Tank.mo");
  const read = (file: string) => fs.readFileSync(file, "utf8");
  fs.writeFileSync(tank, TANK);
  const { page, url, close } = await startApp(tank, tmp, { go: false });
  try {
    await page.addInitScript(SHELL);
    await page.goto(url);
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    const text = page.locator(".stage-text");
    const editor = text.locator(".cm-content");
    const unsaved = () => text.getByText("unsaved", { exact: true }).count();
    const titled = (title: string) =>
      page.waitForFunction((t) => document.title === t, `${title} · Articula`, { timeout: 60_000 });
    const type = async (line: string) => {
      await page.getByRole("radio", { name: "Text" }).click();
      await editor.getByText("end Tank;").waitFor({ timeout: 60_000 });
      await editor.click();
      await page.keyboard.press(`${KEY}+End`);
      await page.keyboard.type(line);
      await text.getByText("unsaved", { exact: true }).waitFor();
    };
    const saveAs = async (to?: string) => {
      const asked = await page.evaluate((to) => {
        if (to) window.picks.push(to);
        return window.asked;
      }, to);
      await page.keyboard.press(`${KEY}+Shift+S`);
      await page.waitForFunction((n) => window.asked > n, asked);
    };
    /** Nothing of a Save as that didn't happen: the text is still typed and marked, the old file as it was. */
    const stillTyped = async (line: string, what: string) => {
      assert.ok((await editor.innerText()).includes(line), `${what}: the text is in the window`);
      assert.equal(await unsaved(), 1, `${what}: marked in Text`);
      assert.equal(await page.title(), "● Tank.mo · Articula", `${what}: marked in the title`);
      assert.equal(read(tank), TANK, `${what}: the old file is as it was`);
    };
    const failed = async (why: RegExp) => {
      const toast = page.locator(".toast", { hasText: "Couldn't save" });
      await toast.waitFor({ timeout: 60_000 });
      assert.match(await toast.innerText(), why);
      await toast.getByRole("button", { name: "Dismiss" }).click();
      await toast.waitFor({ state: "detached" });
    };
    const copyWritten = async () => {
      const toast = page.locator(".toast", { hasText: "Copy written, but it couldn't be opened" });
      await toast.waitFor({ timeout: 60_000 });
      assert.match((await toast.textContent()) ?? "", /Copy written, but it couldn't be opened/);
      await toast.getByRole("button", { name: "Dismiss" }).click();
      await toast.waitFor({ state: "detached" });
    };

    await type("// typed");
    const typed = `${TANK}// typed`;
    await saveAs(); // cancelled
    await page.waitForTimeout(500);
    await stillTyped("// typed", "cancelled");

    const locked = path.join(out, "Locked.mo");
    fs.writeFileSync(locked, "model Locked\nend Locked;\n", { mode: 0o444 });
    await saveAs(locked);
    await failed(/the file is read-only/);
    await stillTyped("// typed", "a write that fails");
    assert.equal(read(locked), "model Locked\nend Locked;\n");

    // into the workspace: the new file has the text, and the window is on it, saved
    const kept = path.join(work, "Kept.mo");
    await shots(page, "save-as-typed");
    await saveAs(kept);
    await titled("Kept.mo");
    await editor.getByText("// typed").waitFor({ timeout: 60_000 });
    assert.equal(read(kept), typed);
    assert.equal(read(tank), TANK);
    assert.equal(await unsaved(), 0);
    await shots(page, "save-as-saved");
    // the old file opens as it was last saved
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Tank", { exact: true }).click();
    await titled("Tank.mo");
    await editor.getByText("end Tank;").waitFor({ timeout: 60_000 });
    assert.ok(!(await editorText(editor)).includes("// typed"));
    assert.equal(await unsaved(), 0);

    // out of the workspace, which moves there
    const moved = path.join(out, "Moved.mo");
    await type("// moved");
    await saveAs(moved);
    await titled("Moved.mo");
    await editor.getByText("// moved").waitFor({ timeout: 60_000 });
    assert.equal(read(moved), `${TANK}// moved`);
    assert.equal(read(tank), TANK);
    assert.equal(await unsaved(), 0);

    // text omc can't read, saved out of the workspace: the copy is written, the window stays on the old file, and Save still works
    const unreadable = path.join(tmp, "unreadable", "Broken.mo");
    await type("\n?");
    await saveAs(unreadable);
    await copyWritten();
    assert.equal(read(unreadable), `${TANK}// moved\n?`);
    assert.equal(read(moved), `${TANK}// moved`);
    assert.equal(await unsaved(), 1);
    assert.equal(await page.title(), "● Moved.mo · Articula");
    assert.match((await editor.textContent()) ?? "", /\?/);
    await editor.click();
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.press("Backspace");
    await page.keyboard.press(`${KEY}+s`);
    await titled("Moved.mo");
    assert.equal(read(moved), `${TANK}// moved\n`);

    // onto the model's own file: a Save
    await type("// again");
    await saveAs(moved);
    await titled("Moved.mo");
    await page.waitForFunction(
      () => !document.querySelector(".stage-text .code-head")?.textContent?.includes("unsaved"),
    );
    assert.equal(read(moved), `${TANK}// moved\n// again`);

    // a browser tab downloads: the text is in the download, and stays typed here
    await type("// downloaded");
    await page.evaluate(() => delete window.paperboatShell);
    const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press(`${KEY}+Shift+S`)]);
    assert.equal(read(await download.path()), `${TANK}// moved\n// again// downloaded`);
    assert.equal(await unsaved(), 1);
    await page.evaluate(SHELL);

    // the diagram changed too: one new file can't hold both, so nothing is written and both stay
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator('.react-flow__node[data-id="c"]').click();
    const k = page.getByRole("dialog", { name: "c parameters" }).getByLabel("c.k", { exact: true });
    await k.fill("3");
    await k.press("Enter");
    await k.waitFor();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1000);
    const both = path.join(out, "Both.mo");
    const before = read(moved);
    await saveAs(both);
    await failed(/the diagram has unsaved changes too/);
    assert.ok(!fs.existsSync(both));
    assert.equal(read(moved), before);
    assert.equal(await page.title(), "● Moved.mo · Articula");
  } finally {
    await close();
  }
});
