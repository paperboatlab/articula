// In a browser: a plot that filled itself takes what a later run has and says nothing; only a variable that a person
// chose is said to be missing. A plot kept from before loses OpenModelica's own names. Needs a Chrome or Chromium (set
// CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, skipPage, tempDir } from "./browser.ts";

test("'is not in Run n' is said only of a variable that a person chose", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-own-picks-");
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const url = await buildPage("ownPicks", dir);
    await page.goto(url);
    const plotted = async () => (await page.locator(".sim-plot").getByRole("listitem").allInnerTexts()).sort();
    let k = 1;
    const run = async (names: string[]) => {
      await page.evaluate((n) => Object.assign(window, { next: n }), names);
      // the parameters are there once a run is: a value of its own makes the next one another run
      const head = page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "k" });
      if (await head.count()) {
        const field = page.getByRole("textbox", { name: "k", exact: true });
        if (!(await field.isVisible())) await head.click();
        await field.fill(String(++k));
        await page.keyboard.press("Enter");
      }
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
    };
    await run(["a", "b", "c"]);
    await page.locator(".sim-plot").getByText("a", { exact: true }).waitFor();
    assert.deepEqual(await plotted(), ["a", "b", "c"]);

    // the next run lacks one that nobody chose: the plot takes what this one has, and says nothing
    await run(["b", "c", "d"]);
    await page.locator(".sim-plot").getByText("d", { exact: true }).waitFor();
    assert.deepEqual(await plotted(), ["b", "c", "d"]);
    assert.equal(await page.locator(".fig-gone").count(), 0);
    assert.equal(await page.getByText(/not in Run/i).count(), 0);

    // once a person unticks one, the choice is theirs, after a reload too
    await page.getByRole("checkbox", { name: "d" }).uncheck();
    await run(["c", "d", "e"]);
    await page.locator(".fig-gone", { hasText: "b is not in Run 3" }).waitFor();
    assert.deepEqual(await plotted(), ["c"]);

    // a plot kept from before loses OpenModelica's own names, and says nothing of them
    await page.evaluate(() =>
      localStorage.setItem(
        "articula.plots:Rig",
        JSON.stringify([{ name: "Plot 1", kind: "time", picks: ["$cse9", "c", "der($STATESET1.x)"] }]),
      ),
    );
    await page.goto(url);
    await run(["c", "d"]);
    await page.locator(".sim-plot").getByText("c", { exact: true }).waitFor();
    assert.deepEqual(await plotted(), ["c"]);
    assert.equal(await page.getByText(/not in Run/i).count(), 0);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
