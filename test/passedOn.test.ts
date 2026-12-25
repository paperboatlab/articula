// In a browser: the Variables sheet's paperboat tab lists every parameter that the station has as a property, those of a
// class the model extends too, which are changed there. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage, tempDir } from "./browser.ts";

test("the paperboat tab lists the public parameters of a class the model extends", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-passed-on-");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 260 } });
    const url = await buildPage("passedOn", dir);
    for (const theme of ["light", "dark"]) {
      await page.goto("about:blank");
      await page.goto(`${url}#${theme}`);
      const row = (name: string) => page.locator(".var-row", { has: page.getByText(name, { exact: true }) });
      await row("damping").waitFor();
      await shot(page, `passed-on-${theme}`);
      assert.deepEqual(await page.locator(".var-name").allInnerTexts(), ["damping", "length"]);
      const key = (name: string) => row(name).getByRole("button", { name: "passthrough" });
      assert.ok(await key("damping").isEnabled());
      assert.ok(await key("length").isDisabled());
      assert.equal(await key("length").evaluate((e) => getComputedStyle(e).opacity), "0.45");
      assert.match((await key("length").getAttribute("title"))!, /It comes from Arm: change it there/);
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
