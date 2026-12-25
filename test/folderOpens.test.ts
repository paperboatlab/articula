// End to end in a browser: a window on a folder with nothing named shows a model at once. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("folderOpens.test.ts", { omc: true });
const model = (name: string) => `model ${name}\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend ${name};\n`;

test("a folder opens its example's model, else its first one, and a link's file before either", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-folder-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  for (const name of ["Alpha", "Rig", "Zulu"]) fs.writeFileSync(path.join(work, `${name}.mo`), model(name));
  const manifest = path.join(work, "example.toml");
  fs.writeFileSync(manifest, '[[check]]\nfile = "build/Rig_res.csv"\n');
  const { page, url, close } = await startApp(work, tmp);
  try {
    page.setDefaultTimeout(60_000);
    await page.getByRole("main", { name: "Rig" }).waitFor();
    await page.goto(`${url}?open=Zulu.mo`);
    await page.getByRole("main", { name: "Zulu" }).waitFor();
    fs.rmSync(manifest);
    await page.goto(url);
    await page.getByRole("main", { name: "Alpha" }).waitFor();
    // a file picked while the example's manifest is still on its way stays
    fs.writeFileSync(manifest, '[[check]]\nfile = "build/Rig_res.csv"\n');
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/example\.toml/, async (route) => {
      await held;
      await route.continue();
    });
    await page.reload();
    await page.locator('.file-row[data-path$="/Zulu.mo"]').click();
    await page.getByRole("main", { name: "Zulu" }).waitFor();
    const answered = page.waitForResponse(/example\.toml/);
    release();
    await answered;
    await page.waitForTimeout(3000);
    assert.equal(await page.getByRole("main", { name: "Zulu" }).count(), 1);
  } finally {
    await close();
  }
});
