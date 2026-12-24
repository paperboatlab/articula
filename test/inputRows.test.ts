// In a browser: an input's row in Simulate shows what the run holds it at, its start value, until somebody sets it
// (articula#546). Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

type Win = { held: Record<string, number[]>; read: () => void; runs: unknown[] };

test("an input's row shows its start value, and a 0 somebody types is sent", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-inputrows-"));
  const browser = await launch();
  try {
    const url = await buildPage("inputRows", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const field = (name: string) => page.getByRole("textbox", { name, exact: true });
    const shows = async (name: string, value: string) => {
      await page.waitForFunction(
        ([n, v]) => document.querySelector<HTMLInputElement>(`input[aria-label="${n}"]`)?.value === v,
        [name, value],
      );
    };
    const run = async () => {
      const before = await page.evaluate(() => (window as unknown as Win).runs.length);
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      await page.waitForFunction((n) => (window as unknown as Win).runs.length > n, before);
      return page.evaluate(() => (window as unknown as Win).runs.at(-1));
    };
    await shows("u value", "5");
    await shows("v value", "1, 2, 3"); // an array's elements, each with its own
    await shows("w value", "4");
    await shows("on value", "1");
    await shows("n value", "0");
    await shot(page, "input-rows");
    assert.deepEqual(await run(), {}, "nobody set one: the run holds each at its start value itself");

    // the model says another one now: the row follows
    await page.evaluate(() => {
      const w = window as unknown as Win;
      w.held = { ...w.held, u: [7] };
      w.read();
    });
    await shows("u value", "7");

    // typed: a 0 stays a 0, one number is for all of an array, and the model read again leaves them
    await field("u value").fill("0");
    await field("v value").fill("42");
    await page.evaluate(() => (window as unknown as Win).read());
    assert.deepEqual(await run(), { u: { kind: "constant", k: 0 }, v: { kind: "constant", k: 42 } });
    await shows("u value", "0");
    await shows("v value", "42");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
