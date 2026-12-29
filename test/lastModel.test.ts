// End to end in a browser: Delete on the only model takes it to the trash and the window shows its empty start. The
// toast's Undo and Ctrl Z in Files bring it back, and New model starts another from there. Needs what
// deleteMany.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("lastModel.test.ts", { omc: true });

test("the only model can go to the trash; Undo brings it back, and New model starts another", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-last-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = (name: string) => path.join(work, `${name}.mo`);
  fs.writeFileSync(file("Tank"), "model Tank\nend Tank;\n");
  fs.writeFileSync(path.join(work, "notes.txt"), "kept\n"); // a row that stays, for Ctrl Z in Files to reach
  const { page, close } = await startApp(file("Tank"), tmp);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    const row = (name: string) =>
      page.locator(".side-files").getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });
    const shows = (name: string) => page.getByRole("main", { name }).waitFor({ timeout: 60_000 });
    const there = async (name: string, holds: boolean) => {
      for (let i = 0; i < 100 && fs.existsSync(file(name)) !== holds; i++) await page.waitForTimeout(100);
      assert.equal(fs.existsSync(file(name)), holds, `${name}.mo ${holds ? "didn't come back" : "stayed"}`);
    };
    const bin = async (name: string) => {
      await row(name).press("Delete");
      await there(name, false);
      await shows("No model open");
    };

    await bin("Tank");
    await page.locator(".toast", { hasText: "Tank" }).getByRole("button", { name: "Undo" }).click();
    await there("Tank", true);
    await shows("Tank");

    await bin("Tank");
    await page.keyboard.press("ControlOrMeta+z");
    await there("Tank", true);
    await shows("Tank");

    await bin("Tank");
    await page.keyboard.press("ControlOrMeta+n");
    const dialog = page.getByRole("dialog", { name: "New model" });
    await dialog.getByLabel("Model name").fill("Pump");
    await dialog.getByRole("button", { name: "Create" }).click();
    await shows("Pump");
    await there("Pump", true);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
