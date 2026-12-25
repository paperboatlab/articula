// A model in a folder that is no package is a model in Files all the same: counted, with a model's menu. Needs a Chrome
// or Chromium (set CHROME); skipped without. And what a row's class is, where the trash put it beside a newcomer.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classIn, plainModels } from "../src/shell/workspace.ts";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a restored file's class is the one before the trash's words", () => {
  assert.equal(classIn("Tank (restored)"), "Tank");
  assert.equal(classIn("Tank (restored 2)"), "Tank");
  assert.equal(classIn("Tank"), "Tank");
});

test("the models of plain folders, not those of a package inside one", () => {
  const file = (p: string) => ({ name: p.slice(p.lastIndexOf("/") + 1), path: p, kind: "file" as const, depth: 1 });
  const others = ["/w/a/One.mo", "/w/b/package.mo", "/w/b/Two.mo", "/w/a/notes.txt"].map(file);
  assert.deepEqual(
    plainModels({ others }).map((m) => [m.name, m.path, m.kind]),
    [["One", "/w/a/One.mo", "class"]],
  );
});

test("a model in a plain folder is counted and has a model's menu", { skip: skipPage, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-plain-"));
  const browser = await launch();
  try {
    const url = await buildPage("filesPlain", dir);
    const page = await browser.newPage();
    await page.goto(url);
    await page.getByTitle("2 classes").first().waitFor({ timeout: 30_000 });
    const menuOf = async (file: string) => {
      await page.locator(`.file-row[data-path="${file}"]`).click({ button: "right" });
      const items = await page.getByRole("menuitem").allInnerTexts();
      await page.keyboard.press("Escape");
      return items.map((t) => t.split("\n")[0]);
    };
    // the folder's rows open on their own as far as the tree opens them: open it where it is shut
    if (!(await page.locator('.file-row[data-path="/w/pedal/ToneFilter.mo"]').count()))
      await page.locator('.file-row[data-path="/w/pedal"]').click();
    const model = await menuOf("/w/pedal/ToneFilter.mo");
    for (const item of ["Open", "Rename…", "Duplicate…", "Move to trash"])
      assert.ok(model.includes(item), `${item} in ${model.join(", ")}`);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
