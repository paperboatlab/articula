// In a browser (articula#75): New class is a dialog as the others are. Selecting the text of a field with the mouse and
// letting go beside the dialog keeps it, with what was typed; Tab stays inside; Esc closes an open list first, then the
// dialog, and the focus goes back to the key that opened it. PB_SHOTS=<dir> keeps it in light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage, tempDir } from "./browser.ts";

test("New class: what is typed stays when a selection ends beside it, Tab stays inside, Esc closes the list first", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-new-class-");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    await page.goto(await buildPage("newClass", dir));
    const opener = page.getByRole("button", { name: "Open it" });
    const dialog = page.getByRole("dialog", { name: "New class" });
    const name = dialog.getByLabel("name", { exact: true });
    const active = () => page.evaluate(() => document.activeElement?.textContent || document.activeElement?.id);
    await opener.click();
    await dialog.waitFor();
    assert.equal(await active(), "new-class-name", "the name is ready to type");
    await page.keyboard.type("ExpansionValve");
    await dialog.getByText("/w/Chiller/ExpansionValve.mo").waitFor();
    await shot(page, "new-class");
    if (process.env.PB_SHOTS) {
      await page.evaluate(() => void (document.documentElement.dataset.theme = "dark"));
      await page.waitForTimeout(400);
      await shot(page, "new-class-dark");
      await page.evaluate(() => void (document.documentElement.dataset.theme = "light"));
    }

    const field = (await name.boundingBox())!;
    const box = (await dialog.boundingBox())!;
    await page.mouse.move(field.x + 60, field.y + field.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 40, field.y + field.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.equal(await dialog.count(), 1, "a selection that ends beside the dialog closed it");
    assert.equal(await name.inputValue(), "ExpansionValve");

    for (let i = 0; i < 16; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await dialog.evaluate((d) => d.contains(document.activeElement)), `Tab ${i + 1} left the dialog`);
    }

    await dialog.getByRole("button", { name: "package" }).click();
    const inside = page.getByRole("menuitemcheckbox", { name: "Chiller.Interfaces" });
    await inside.waitFor();
    await page.keyboard.press("Escape");
    await inside.waitFor({ state: "detached" });
    assert.equal(await dialog.count(), 1, "Esc closed the dialog with the list");

    // a refusal is said in the dialog, which stays; Enter creates
    await name.fill("Taken");
    await name.press("Enter");
    await dialog.getByRole("alert").getByText("Taken.mo exists already").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await active(), "Open it", "the focus is back");
    await opener.click();
    await name.fill("Valve");
    await name.press("Enter");
    await dialog.waitFor({ state: "detached" });
    const created = await page.evaluate(() => window.created.map((c) => [c.file, c.name, c.kind, c.within]));
    assert.deepEqual(created, [["/w/Chiller/Valve.mo", "Valve", "model", "Chiller"]]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
