// In a browser: an input's row in Simulate shows what the run holds it at, its start value, until somebody sets it
// (articula#546). Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

type Win = {
  held: Record<string, number[]>;
  off: string[];
  read: () => void;
  board: () => void;
  plain: () => void;
  show: (on: boolean) => void;
  runs: unknown[];
  asked: number;
  refuse: boolean;
};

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
    await shows("u", "5");
    await shows("v", "1, 2, 3"); // an array's elements, each with its own
    await shows("w", "4");
    await shows("on", "1");
    await shows("n", "0");
    await shot(page, "input-rows");
    assert.deepEqual(await run(), {}, "nobody set one: the run holds each at its start value itself");

    // the model says another one now: the row follows
    await page.evaluate(() => {
      const w = window as unknown as Win;
      w.held = { ...w.held, u: [7] };
      w.read();
    });
    await shows("u", "7");

    // typed: a 0 stays a 0, one number is for all of an array, and the model read again leaves them
    await field("u").fill("0");
    await field("v").fill("42");
    await page.evaluate(() => (window as unknown as Win).read());
    assert.deepEqual(await run(), { u: { kind: "constant", k: 0 }, v: { kind: "constant", k: 42 } });
    await shows("u", "0");
    await shows("v", "42");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an input that is switched off has no row, and its value is back when it is on again (#568)", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-inputrows-"));
  const browser = await launch();
  try {
    const url = await buildPage("inputRows", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const switchOff = (off: string[]) =>
      page.evaluate((names) => {
        const w = window as unknown as Win;
        w.off = names;
        w.read();
      }, off);
    const rows = () => page.getByRole("group", { name: "Inputs" }).locator(".val-name").allInnerTexts();
    const run = async () => {
      const before = await page.evaluate(() => (window as unknown as Win).runs.length);
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      await page.waitForFunction((n) => (window as unknown as Win).runs.length > n, before);
      return page.evaluate(() => (window as unknown as Win).runs.at(-1));
    };
    const field = page.getByRole("textbox", { name: "u", exact: true });
    await field.fill("3");
    assert.deepEqual(await rows(), ["u", "v", "w", "on", "n"]);

    await switchOff(["u", "w"]);
    await field.waitFor({ state: "detached" });
    assert.deepEqual(await rows(), ["v", "on", "n"]);
    assert.deepEqual(await run(), {}, "nothing is sent for it");

    await switchOff(["w"]);
    await field.waitFor();
    assert.deepEqual(await rows(), ["u", "v", "on", "n"]);
    assert.equal(await field.inputValue(), "3");
    assert.deepEqual(await run(), { u: { kind: "constant", k: 3 } });

    await switchOff(["u", "v", "w", "on", "n"]);
    await page.getByRole("group", { name: "Inputs" }).waitFor({ state: "detached" });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the server is asked for the inputs' values only while their rows show, once the edits pause", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-inputrows-"));
  const browser = await launch();
  try {
    const url = await buildPage("inputRows", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const asked = () => page.evaluate(() => (window as unknown as Win).asked);
    const askedNow = (n: number) => page.waitForFunction((k) => (window as unknown as Win).asked === k, n);
    const read = (times = 1) =>
      page.evaluate(async (n) => {
        for (let i = 0; i < n; i++) {
          (window as unknown as Win).read();
          await new Promise((ok) => setTimeout(ok, 100));
        }
      }, times);
    const show = (on: boolean) => page.evaluate((o) => (window as unknown as Win).show(o), on);
    const still = () => page.waitForTimeout(1500); // longer than the pause after an edit
    await askedNow(1);

    // edits one after another: one question, after the last
    await read(8);
    assert.equal(await asked(), 1, "not while the edits go on");
    await askedNow(2);
    await still();
    assert.equal(await asked(), 2);

    // out of sight nothing is asked; back in sight once, and not again for the same model
    await show(false);
    await read(2);
    await still();
    assert.equal(await asked(), 2, "not while the rows are out of sight");
    await show(true);
    await askedNow(3);
    await show(false);
    await show(true);
    await still();
    assert.equal(await asked(), 3, "not twice for one state of the model");

    // refused, as the folder's code isn't allowed: asked again after the run that allows it
    await page.evaluate(() => void ((window as unknown as Win).refuse = true));
    await read();
    await askedNow(4);
    await still();
    assert.equal(await asked(), 4);
    await page.evaluate(() => void ((window as unknown as Win).refuse = false));
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await askedNow(5);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a board's wired pins have rows though the model has no such inputs, and what is set for one is sent", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-inputrows-"));
  const browser = await launch();
  try {
    const url = await buildPage("inputRows", dir);
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => (window as unknown as Win).board());
    const rows = page.getByRole("group", { name: "Inputs" }).locator(".val-name");
    await rows.getByText("D9").waitFor();
    assert.deepEqual(await rows.allInnerTexts(), ["D2", "D9"]);
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="D9"]')?.value === "0");
    await page.getByRole("textbox", { name: "D9", exact: true }).fill("0.5");
    const before = await page.evaluate(() => (window as unknown as Win).runs.length);
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.waitForFunction((n) => (window as unknown as Win).runs.length > n, before);
    assert.deepEqual(await page.evaluate(() => (window as unknown as Win).runs.at(-1)), {
      D9: { kind: "constant", k: 0.5 },
    });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a plain `input Real` (and other server-drivable inputs) gets a row in Simulate (#567)", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-inputrows-"));
  const browser = await launch();
  try {
    const url = await buildPage("inputRows", dir);
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => (window as unknown as Win).plain());
    const rows = page.getByRole("group", { name: "Inputs" }).locator(".val-name");
    await rows.getByText("u").waitFor();
    assert.deepEqual(await rows.allInnerTexts(), ["u", "c"]);
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="u"]')?.value === "5");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="c"]')?.value === "2");
    await page.getByRole("textbox", { name: "u", exact: true }).fill("3");
    const before = await page.evaluate(() => (window as unknown as Win).runs.length);
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.waitForFunction((n) => (window as unknown as Win).runs.length > n, before);
    assert.deepEqual(await page.evaluate(() => (window as unknown as Win).runs.at(-1)), {
      u: { kind: "constant", k: 3 },
    });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
