// End to end in a browser (articula#414): in a file with two classes, a save from the Diagram view writes the class that
// was edited and keeps the rest. A file that no longer holds the class isn't written over, and the toast says why.
// PB_SHOTS=<dir> keeps that in light and dark. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("twoClasses.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const PIPE = `// kept: what stands between the two
model Pipe
  parameter Real q = 2;
end Pipe;
`;
const TWO = `// kept: the file's first words
model Tank
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;

${PIPE}`;

async function setK(page: Page, value: string) {
  await page.locator('.react-flow__node[data-id="c"]').click();
  const k = page.getByRole("dialog", { name: "c parameters" }).getByLabel("c.k", { exact: true });
  await k.fill(value);
  await k.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("● "), undefined, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${KEY}+s`);
}

test("a save of one class of a file keeps the other (#414)", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-two-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const two = path.join(work, "Two.mo");
  fs.writeFileSync(two, TWO);
  const { page, close } = await startApp(two, tmp);
  try {
    await page.getByRole("radio", { name: "Diagram" }).click({ timeout: 120_000 });
    await setK(page, "3");
    await page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
    const saved = fs.readFileSync(two, "utf8");
    assert.ok(saved.startsWith("// kept: the file's first words\nmodel Tank\n"), saved);
    assert.match(saved, /Constant c\(k = 3\)/);
    assert.ok(saved.endsWith(`\n\n${PIPE}`), saved);

    // another program rewrote the file without the class
    fs.writeFileSync(two, PIPE);
    await setK(page, "4");
    const toast = page.locator(".toast", { hasText: "isn't saved" });
    await toast.first().waitFor({ timeout: 60_000 });
    assert.match(await toast.first().innerText(), /can't tell which part of .*Two\.mo/);
    assert.equal(fs.readFileSync(two, "utf8"), PIPE);
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-two-classes-${theme}.png`) });
      }
  } finally {
    await close();
  }
});
