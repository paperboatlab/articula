// A model file with a typing mistake opens in Text at the mistake, however it is asked for, and the diagram says why it
// is empty. Corrected there, or by another program, it is a model as any other. Needs the built page, the server, omc and
// a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("openWithMistake.test.ts", { omc: true });
const good = "model Tank\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Tank;\n";
const arm =
  "model Arm\n  parameter Real length = 0.337;\n  Real phi(start = 0, fixed = true);\n" +
  "equation\n  der(phi) = length;\nend Arm;\n";
const broken = arm.replace("0.337;", "0.337");

const stage = (page: Page, name: string) => page.locator(`main.panel.stage[aria-label="${name}"]`);
const view = (page: Page, name: string) =>
  page.getByRole("radiogroup", { name: "View", exact: true }).getByRole("radio", { name });
/** The file is in Text with its mistake marked, and the diagram says why it is empty. */
async function openAtTheMistake(page: Page) {
  await stage(page, "Arm").waitFor({ timeout: 40_000 });
  await page.locator('.stage-text[aria-label="Arm text"] .cm-content').getByText("length = 0.337").waitFor();
  await page.locator(".stage-text .cm-lint-marker-error").first().waitFor();
}

test("a file with a typing mistake opens in Text, and is corrected there", { skip, timeout: 240_000 }, async () => {
  const tmp = tempDir("articula-open-mistake-");
  const lab = path.join(tmp, "lab");
  const file = path.join(lab, "Arm.mo");
  fs.mkdirSync(lab);
  fs.writeFileSync(path.join(lab, "Tank.mo"), good);
  fs.writeFileSync(file, broken);
  const { page, url, close } = await startApp(path.join(lab, "Tank.mo"), tmp);
  try {
    await stage(page, "Tank").waitFor({ timeout: 120_000 });
    // a double click in Files, while Text shows another model's flat model
    await view(page, "Text").click();
    await page.getByRole("radio", { name: "Flat model", exact: true }).click();
    await page.getByRole("region", { name: "Flat Modelica" }).getByText("class Tank").waitFor({ timeout: 60_000 });
    await page.getByRole("treeitem", { name: /\bArm(\.mo)?$/ }).dblclick();
    await openAtTheMistake(page);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForTimeout(500); // the colours have changed
      await shot(page, `mistake-text-${theme}`);
    }
    await view(page, "Diagram").click();
    const why = page.locator(".stage-empty", { hasText: "nothing can be drawn until it is corrected in Text" });
    // the line of the mark in Text: the `;` is missing at the end of the second, omc stumbles on the third
    assert.match(await why.innerText(), /^Arm\.mo has a mistake on line 2:/);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForTimeout(500); // the colours have changed
      await shot(page, `mistake-diagram-${theme}`);
    }

    // another program corrects it, and makes the mistake again
    fs.writeFileSync(file, arm);
    await page.locator(".react-flow").waitFor({ timeout: 30_000 });
    assert.equal(await why.count(), 0);

    // the same file by a link, with the mistake
    fs.writeFileSync(file, broken);
    await page.goto(`${url}?open=Arm.mo`);
    await openAtTheMistake(page).catch(async (e) => {
      await shot(page, "mistake-link");
      throw e;
    });
    // corrected in Text and saved
    const text = page.locator(".stage-text .cm-content");
    await text.getByText("length = 0.337").click();
    await page.keyboard.press("End");
    await page.keyboard.type(";");
    await page.keyboard.press("ControlOrMeta+s");
    await page.locator(".stage-text .cm-lint-marker-error").waitFor({ state: "detached" });
    await view(page, "Diagram").click();
    await page.locator(".react-flow").waitFor();
    assert.equal(fs.readFileSync(file, "utf8"), arm);
    // a new model's history begins there: nothing to undo on the diagram
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(fs.readFileSync(file, "utf8"), arm);
  } finally {
    await close();
  }
});

test("Articula started on a file with a typing mistake opens it, and one without a class too", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-start-mistake-");
  const lab = path.join(tmp, "lab");
  fs.mkdirSync(lab);
  fs.writeFileSync(path.join(lab, "Arm.mo"), broken);
  fs.writeFileSync(path.join(lab, "Empty.mo"), "");
  const { page, url, close } = await startApp(path.join(lab, "Arm.mo"), tmp);
  try {
    await openAtTheMistake(page);
    // Export says what Check says, and doesn't start
    const said = page.getByText("The text has a mistake: correct it in Text first");
    await page.keyboard.press("ControlOrMeta+e");
    await said.first().waitFor();
    assert.equal(await page.getByRole("dialog", { name: "Export" }).count(), 0);
    await page.goto(`${url}?open=Empty.mo`);
    await stage(page, "Empty").waitFor();
    await page.locator('.stage-text[aria-label="Empty text"] .cm-content').click();
    await page.keyboard.type(good.replaceAll("Tank", "Empty"));
    await page.keyboard.press("ControlOrMeta+s");
    await view(page, "Icon").waitFor(); // as any model has it
    assert.match(fs.readFileSync(path.join(lab, "Empty.mo"), "utf8"), /^model Empty/);
  } finally {
    await close();
  }
});
