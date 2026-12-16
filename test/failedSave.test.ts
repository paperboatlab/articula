// End to end in a browser (articula#412): a save that can't be written is never shown as saved, in the Text view and in
// the Diagram view. The mark stays, one toast says why, leaving the page asks, another tab or closing this one stops,
// and the file is as it was. PB_SHOTS=<dir> keeps the failed save in light and dark. Needs the built page (npm run
// build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("failedSave.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const TANK = `model Tank
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

const marked = async (page: Page) => (await page.title()).startsWith("● ");
/** The page asks before it is left (a browser tab closed, a reload). */
const asks = (page: Page) =>
  page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
const toasts = (page: Page) => page.locator(".toast", { hasText: "Couldn't save" });

/** The one toast of a failed save, its reason in it; then dismissed. */
async function said(page: Page, what: string) {
  await toasts(page).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(500); // a second one would be here by now
  assert.equal(await toasts(page).count(), 1, `${what}: one toast`);
  assert.match(await toasts(page).innerText(), /cannot write .*Tank\.mo: the file is read-only/, what);
  for (const key of await page.locator(".toasts").getByRole("button", { name: "Dismiss" }).all()) await key.click();
  await toasts(page).waitFor({ state: "detached" });
}

async function shots(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("a save that fails is never shown as saved, in the Text and the Diagram view (#412)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-save-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const tank = path.join(work, "Tank.mo");
  fs.writeFileSync(tank, TANK);
  fs.writeFileSync(path.join(work, "Pipe.mo"), "model Pipe\nend Pipe;\n");
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    const main = page.getByRole("main", { name: "Tank" });
    const tab = (name: string) => page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name });
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Pipe", { exact: true }).click();
    await page.getByRole("main", { name: "Pipe" }).waitFor({ timeout: 60_000 });
    await tab("Tank").click();
    await main.waitFor({ timeout: 60_000 });

    /** Another tab, then this one's close: each tries to save first, says why it can't, and stays. */
    const stays = async (view: string) => {
      await tab("Pipe").click();
      await said(page, `${view}: another tab`);
      assert.equal(await main.count(), 1, `${view}: the model stays shown`);
      await page.getByRole("button", { name: "Close Tank.mo" }).or(page.getByRole("button", { name: "Close Tank" })).click();
      const ask = page.getByRole("dialog", { name: /Save changes to Tank/ });
      await ask.waitFor();
      await said(page, `${view}: closing its tab`);
      await ask.getByRole("button", { name: "Save", exact: true }).click();
      await said(page, `${view}: Save in the question`);
      assert.equal(await tab("Tank").count(), 1, `${view}: the tab stays`);
      assert.ok(await marked(page), `${view}: the mark stays`);
    };

    // the Text view
    fs.chmodSync(tank, 0o444);
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.locator(".stage-text .cm-content");
    await editor.click();
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.type("// typed");
    await page.keyboard.press(`${KEY}+s`);
    await toasts(page).first().waitFor({ timeout: 60_000 });
    await shots(page, "failed-save-text");
    await said(page, "Ctrl S in the Text view");
    assert.equal(fs.readFileSync(tank, "utf8"), TANK);
    assert.ok(await marked(page));
    assert.ok(await asks(page), "leaving the page asks");
    assert.equal(await page.locator(".stage-text").getByText("unsaved", { exact: true }).count(), 1);
    assert.match(await editor.innerText(), /\/\/ typed/);
    await page.locator(".stage-text").getByRole("button", { name: "Save", exact: true }).click();
    await said(page, "the Save key in the Text view");
    await stays("Text view");

    // writable again: the same text lands, and the mark goes
    fs.chmodSync(tank, 0o644);
    await editor.click();
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    assert.match(fs.readFileSync(tank, "utf8"), /\/\/ typed/);

    // the Diagram view, a parameter changed
    await page.getByRole("radio", { name: "Diagram" }).click();
    const saved = fs.readFileSync(tank, "utf8");
    fs.chmodSync(tank, 0o444);
    await page.locator('.react-flow__node[data-id="c"]').click();
    const k = page.getByRole("dialog", { name: "c parameters" }).getByLabel("c.k", { exact: true });
    await k.fill("3");
    await k.press("Enter");
    await page.waitForFunction(() => document.title.startsWith("● "), undefined, { timeout: 60_000 });
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${KEY}+s`);
    await toasts(page).first().waitFor({ timeout: 60_000 });
    await shots(page, "failed-save-diagram");
    await said(page, "Ctrl S in the Diagram view");
    assert.equal(fs.readFileSync(tank, "utf8"), saved);
    assert.ok(await marked(page));
    assert.ok(await asks(page), "leaving the page asks");
    await stays("Diagram view");

    fs.chmodSync(tank, 0o644);
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    assert.match(fs.readFileSync(tank, "utf8"), /k = 3/);
  } finally {
    await close();
  }
});
