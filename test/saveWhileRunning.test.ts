// End to end in a browser (articula#1064): a save made while a simulation runs is in its file at once, Save as too, and
// nothing typed is replaced when OpenModelica, free again, reads the file or makes a new model. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("saveWhileRunning.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

// each of its 100 000 output points takes omc a while: it runs until it is cancelled
const SHORT = `model Short
  function busy
    input Real t;
    output Real y;
  protected
    Real s = 0;
  algorithm
    for i in 1:3000000 loop
      s := s + sin(i * t);
    end for;
    y := s * 1e-7;
  end busy;
  Real x(start = 0, fixed = true);
equation
  der(x) = busy(time) - x;
  annotation(experiment(StopTime = 100000, Interval = 1));
end Short;
`;

// a Paperboat window's Save dialog: it answers with what the test put in `picks`
declare global {
  interface Window {
    picks: string[];
    paperboatShell?: object;
  }
}
const SHELL = () => {
  window.picks = [];
  window.paperboatShell = {
    pickSave: async () => window.picks.shift() ?? null,
    pickFile: async () => null,
    pickFolder: async () => null,
    reveal() {},
  };
};

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
/** Waits until `file` has `line`: long before the run ends. */
async function written(page: Page, file: string, line: string) {
  for (let i = 0; i < 100 && !read(file).includes(line); i++) await page.waitForTimeout(100);
  assert.ok(read(file).includes(line), `${path.basename(file)} has ${line}`);
}

// the notch counts a run's seconds while it goes (its card is of the file it was started in)
const goes = (page: Page) =>
  page.evaluate(() => /^[\d.]+ s$/.test(document.querySelector(".notch-peek")?.textContent?.trim() ?? ""));
const run = async (page: Page) => {
  await page.keyboard.press(`${KEY}+r`);
  await page
    .locator(".run-list .pb-picture-card", { hasText: /simulating…| of / })
    .first()
    .waitFor({ timeout: 300_000 });
};
const cancel = async (page: Page) => {
  await page.locator('[data-menu="model"]').click();
  await page.locator(".menu-item", { hasText: "Cancel simulation" }).click();
  await page.waitForFunction(
    () => !/^[\d.]+ s$/.test(document.querySelector(".notch-peek")?.textContent?.trim() ?? ""),
    undefined,
    { timeout: 120_000 },
  );
};

test("a save made while a simulation runs is written at once, and what is typed stays", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-save-run-");
  const work = path.join(tmp, "work"),
    file = path.join(work, "Short.mo"),
    copy = path.join(work, "Copy.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, SHORT);
  const { page, url, close } = await startApp(file, tmp, { go: false });
  try {
    await page.addInitScript(SHELL);
    // where no Modelica library is installed, its offer comes over the window
    await page.addLocatorHandler(page.getByRole("button", { name: "Not now" }), (b) => b.click());
    await page.goto(url);
    const text = page.locator(".stage-text");
    const editor = text.locator(".cm-content");
    const unsaved = () => text.getByText("unsaved", { exact: true }).count();
    const titled = (title: string) =>
      page.waitForFunction((t) => document.title === t, `${title} · Articula`, { timeout: 60_000 });
    const type = async (line: string) => {
      await editor.click();
      await page.keyboard.press(`${KEY}+End`);
      await page.keyboard.type(`${line}\n`);
      await editor.getByText(line).waitFor();
    };
    await page.getByRole("radio", { name: "Text" }).click({ timeout: 120_000 });
    await editor.getByText("end Short;").waitFor({ timeout: 120_000 });
    await run(page);

    // Save, twice
    for (const line of ["// one", "// two"]) {
      await type(line);
      await page.keyboard.press(`${KEY}+s`);
      await written(page, file, line);
      await page.waitForFunction(
        () => !document.querySelector(".stage-text .code-head")?.textContent?.includes("unsaved"),
      );
    }

    // Save as: the new file is written, the window is on it, and the old one is as it was last saved
    await type("// three");
    await page.evaluate((to) => window.picks.push(to), copy);
    await page.keyboard.press(`${KEY}+Shift+S`);
    await written(page, copy, "// three");
    await titled("Copy.mo");
    await editor.getByText("// three").waitFor();
    await page.locator('.file-row[data-path$="/work/Copy.mo"]').waitFor({ timeout: 45_000 }); // in Files, too
    assert.ok(!read(file).includes("// three"), "the old file is as it was");
    // what is typed next is the new file's
    await type("// four");
    await page.keyboard.press(`${KEY}+s`);
    await written(page, copy, "// four");
    assert.ok(!read(file).includes("// four"));
    assert.ok(await goes(page), "all of it while the run goes");
    await shot(page, "save-while-running");

    // the run ends, and omc reads the file: what was typed and not saved stays
    await type("// five, not saved");
    await cancel(page);
    await page.waitForTimeout(5000);
    await editor.getByText("// five, not saved").waitFor();
    assert.equal(await unsaved(), 1);
    await page.keyboard.press(`${KEY}+s`);
    await written(page, copy, "// five, not saved");
    await titled("Copy.mo");

    // New model while a run goes is made once it ends: what is typed meanwhile goes into the file that shows
    await run(page);
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: /New model/ }).click();
    const dialog = page.getByRole("dialog", { name: "New model" });
    await dialog.getByRole("textbox").fill("Fresh");
    await dialog.getByRole("button", { name: "Create" }).click();
    await dialog.waitFor({ state: "detached" });
    await type("// six, typed while it waits");
    await cancel(page);
    await titled("Fresh.mo");
    await written(page, copy, "// six, typed while it waits");
    assert.equal(await page.locator(".toast.error").count(), 0);
    assert.ok(!read(file).includes("// three"), "the old file is still as it was");
  } finally {
    await close();
  }
});

test("the diagram's unsaved changes are saved while a simulation runs", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-save-run-diagram-");
  const work = path.join(tmp, "work"),
    file = path.join(work, "Short.mo"),
    copy = path.join(work, "Copy.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Gain.mo"), "model Gain\n  parameter Real k = 1;\nend Gain;\n");
  fs.writeFileSync(
    file,
    SHORT.replace(
      "equation\n",
      "  Gain g(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));\nequation\n",
    ),
  );
  const { page, url, close } = await startApp(file, tmp, { go: false });
  try {
    await page.addInitScript(SHELL);
    await page.addLocatorHandler(page.getByRole("button", { name: "Not now" }), (b) => b.click());
    await page.goto(url);
    await page.locator('.react-flow__node[data-id="g"]').click({ timeout: 120_000 });
    const k = page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true });
    await k.fill("3");
    await k.press("Enter");
    await page.waitForFunction(() => document.title.startsWith("●"));
    await page.keyboard.press("Escape");
    await run(page);
    assert.ok(!read(file).includes("k = 3"), "a run saves nothing by itself");
    await page.keyboard.press(`${KEY}+s`);
    await written(page, file, "k = 3");
    await page.waitForFunction(() => !document.title.startsWith("●"));
    // the Text view reads it while the run goes
    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".stage-text .cm-content").getByText("k = 3").waitFor({ timeout: 30_000 });
    // Save as of a model with nothing unsaved: the copy is there at once too
    await page.evaluate((to) => window.picks.push(to), copy);
    await page.keyboard.press(`${KEY}+Shift+S`);
    await written(page, copy, "k = 3");
    await page.waitForFunction(() => document.title === "Copy.mo · Articula");
    assert.ok(await goes(page), "all of it while the run goes");
    await cancel(page);
    await page.waitForTimeout(3000);
    assert.equal(await page.title(), "Copy.mo · Articula", "nothing is unsaved once omc is told");
    assert.equal(await page.locator(".toast.error").count(), 0);
  } finally {
    await close();
  }
});
