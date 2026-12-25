// In a browser (articula#653): the Text view shows the model's own text, its flat model or its C++. What is made of
// the model is asked for only while it shows, and never stands under another model's name; what is typed stays behind
// it, and Ctrl S still saves it. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("Text shows the model, its flat model or its C++, and keeps what is typed", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tchoice-"));
  const browser = await launch();
  try {
    const url = await buildPage("textChoice", dir);
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const head = async () => (await page.locator(".code-head").innerText()).replace(/\s+/g, " ");
    const pick = (name: string) => page.getByRole("radio", { name, exact: true });
    const own = page.getByRole("textbox", { name: "Modelica source editor" });
    const flat = page.getByRole("region", { name: "Flat Modelica" });
    const cpp = page.getByRole("region", { name: "Generated C++" });
    const typed = () => page.locator(".code-editor .cm-content").textContent();

    await own.getByText("model Drive").waitFor();
    assert.match(await head(), /^Drive\.mo · Drive /);
    await own.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// typed");
    assert.deepEqual(
      await page.evaluate(() => window.made),
      { flat: 0, cpp: 0 },
      "nothing made before it is asked for",
    );

    // with the keys: the choice keeps the focus
    await pick("Model").focus();
    await page.keyboard.press("ArrowRight");
    await flat.getByText("Real flat").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Flat model");
    assert.match(await head(), /^Drive\.mo · read-only unsaved /);
    assert.equal(await own.isVisible(), false);
    assert.equal(await page.getByRole("button", { name: "Save" }).count(), 0, "nothing to save in it");

    await pick("C++").click();
    await cpp.getByText("struct Params").waitFor();
    assert.match(await head(), /^drive\.cpp · read-only /);
    await page.getByText("ODE: its events on the Model's discrete state").waitFor();
    await page.getByRole("tab", { name: "CMakeLists.txt" }).click();
    await cpp.getByText("project(drive)").waitFor();
    assert.match(await head(), /^CMakeLists\.txt · read-only /);

    // the typed text is behind it, and Ctrl S saves it from here
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => window.disk["/lab/Drive.mo"].includes("// typed"));
    await pick("Model").click();
    assert.match((await typed()) ?? "", /\/\/ typed/);

    // another model, while its flat model is being made: not the last one's
    await pick("Flat model").click();
    await flat.getByText("class Drive").waitFor();
    await page.evaluate(() => window.show("Rig"));
    await flat.getByText("flattening…").waitFor();
    assert.match(await head(), /^Rig\.mo · read-only /);
    assert.equal(await page.getByRole("button", { name: "Copy" }).count(), 0, "nothing to copy yet");
    await page.waitForTimeout(500);
    await page.evaluate(() => window.release());
    await flat.getByText("class Rig").waitFor();
    await pick("Model").click();
    await own.getByText("model Rig").waitFor();
    assert.equal((await page.evaluate(() => window.made)).cpp, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
