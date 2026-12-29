// In a browser: a variable's name stands in a plot as it is written. The kit's plot reads TeX unless told otherwise, and
// bearing.a_rel stood in the legend with a small r. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, skipPage, tempDir } from "./browser.ts";
import { openPlotVars } from "./run-cards.ts";

const NAMES = ["bearing.a_rel", "'x^2'", "'k\\alpha'"];

test("a name with _ ^ or \\ stands in the plots as written: chips, axes and a run's words", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-plot-names-");
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(await buildPage("plotNames", dir));
    await page.locator(".tex .pb-tex-math").waitFor();

    const plot = page.locator(".sim-plot");
    const chips = page.locator(".chips .chip b");
    const simulate = () => page.getByRole("button", { name: "Simulate", exact: true }).click();
    await simulate();
    await chips.first().waitFor();
    assert.deepEqual((await chips.allInnerTexts()).sort(), [...NAMES].sort());
    assert.equal(await plot.getByRole("list").count(), 0, "single run uses chips, not a legend of the plot");

    // a second run with another alpha_0, and an x–y plot: names on its chips and axes, the run's words over it
    await page.getByRole("textbox", { name: "alpha_0", exact: true }).fill("0.3");
    await page.keyboard.press("Enter");
    await simulate();
    await page.locator(".run-list").getByText("alpha_0 = 0.3").waitFor();
    await page.locator(".run-says").getByText("alpha_0 = 0.3").waitFor();
    const picker = await openPlotVars(page);
    await picker.getByRole("radio", { name: "x–y" }).click();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    assert.deepEqual(await chips.allInnerTexts(), ["'k\\alpha'", "'x^2'"]);
    await plot.locator(".pb-results canvas").first().waitFor();
    assert.equal(await plot.locator(".pb-tex-math").count(), 0, "TeX in the plot");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
