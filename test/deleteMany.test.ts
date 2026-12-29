// End to end in a browser (paperboat-ui#440): Delete on several chosen rows of Files. They go as one step, with one
// toast and one Undo, and with every class chosen the window shows its empty start meanwhile. Needs the
// built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("deleteMany.test.ts", { omc: true });

test("chosen classes go to the trash as one step, all of them too", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-many-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const names = ["Other", "Pipe", "Tank"];
  for (const n of names) fs.writeFileSync(path.join(work, `${n}.mo`), `model ${n}\nend ${n};\n`);
  const there = () => names.filter((n) => fs.existsSync(path.join(work, `${n}.mo`)));
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    const row = (name: string) =>
      page.locator(".side-files").getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });

    await row("Other").click();
    await row("Pipe").click({ modifiers: ["ControlOrMeta"] });
    await page.keyboard.press("Delete");
    await page.locator(".toast", { hasText: "2 items" }).waitFor({ timeout: 60_000 });
    assert.deepEqual(there(), ["Tank"]);
    // the class that was opening as Delete was pressed is gone: the one that stays shows
    await page.getByRole("main", { name: "Tank" }).waitFor({ timeout: 60_000 });
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-delete-many-${theme}.png`) });
      }
    await page.waitForTimeout(500);
    assert.equal(await page.locator(".toast", { hasText: "trash" }).count(), 1, "one toast");
    await page.locator(".toast", { hasText: "2 items" }).getByRole("button", { name: "Undo" }).click();
    for (let i = 0; i < 100 && there().length < 3; i++) await page.waitForTimeout(100);
    assert.deepEqual(there(), names, "one Undo brings both back");

    await row("Tank").click();
    await row("Other").click({ modifiers: ["Shift"] }); // every class
    await page.keyboard.press("Delete");
    await page.getByRole("main", { name: "No model open" }).waitFor({ timeout: 60_000 });
    assert.deepEqual(there(), []);
    await page.locator(".toast", { hasText: "3 items" }).getByRole("button", { name: "Undo" }).click();
    // one of those that were open shows again
    await page.getByRole("main", { name: /^(Other|Pipe|Tank)$/ }).waitFor({ timeout: 60_000 });
    assert.deepEqual(there(), names);
  } finally {
    await close();
  }
});
