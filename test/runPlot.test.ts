// In a browser: RunPlot chips are the legend for 1 run, uncoloured for several, missing variable shows grey chip with
// likely replacement, unit mismatch shows on chip, + opens picker beside the plot, Esc/outside returns focus to +, and
// 10,000 variables stay fast via virtualization.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage, tempDir } from "./browser.ts";

test("RunPlot: chips, missing variable, unit mismatch, x–y picker, focus return, and 10,000 variables", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-runplot-");
  const browser = await launch();
  try {
    const url = await buildPage("runPlot", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });

    // 1. Single run: chips have colour swatch and the plot has no own legend
    await page.goto(`${url}?single`);
    await page.locator(".chip", { hasText: "load.w" }).waitFor();
    assert.equal(await page.locator(".chip i").count(), 2);
    await page.locator(".pb-results canvas").first().waitFor();
    // the kit's plot has no signal keys or legend line of its own
    assert.equal(await page.locator(".pb-plot-signal, .pb-plot-entry").count(), 0);
    await shot(page, "runplot-single");

    // + opens picker beside the plot (never over it), filter focused, stays open while ticking, Esc returns focus to +
    const plotBox = (await page.locator(".run-plot").boundingBox())!;
    const addBtn = page.locator(".chip.add");
    await addBtn.click();
    const picker = page.getByRole("dialog", { name: "Variables of the plot" });
    await picker.waitFor();
    const pickerBox = (await picker.boundingBox())!;
    assert.ok(pickerBox.x >= plotBox.x + plotBox.width, "picker sits to the right of the plot, not over it");
    const filter = picker.getByLabel("Filter variables");
    assert.ok(await filter.evaluate((e) => e === document.activeElement), "filter has focus");
    // tick load.phi: picker stays open
    await picker.locator('.var[title="load.phi"] input').check();
    await page.locator(".chip", { hasText: "load.phi" }).waitFor();
    assert.ok(await picker.isVisible(), "picker stays open while ticking");
    await shot(page, "runplot-picker");

    // switch to x–y: x and y labels instead of colour swatches
    await picker.getByRole("radio", { name: "x–y" }).click();
    assert.equal(await page.locator(".chip i").count(), 0);
    assert.deepEqual(await page.locator(".chip em").allInnerTexts(), ["x", "y"]);

    // Esc closes picker and returns focus to +
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    assert.ok(await addBtn.evaluate((e) => e === document.activeElement), "Esc returns focus to +");

    // Outside click closes picker and returns focus to +; a right click leaves it open, and so does a press on a chip,
    // which changes it (paperboat-ui#818)
    await addBtn.click();
    await picker.waitFor();
    await page.mouse.click(5, 5, { button: "right" });
    await page.locator(".chip b").first().click();
    assert.ok(await picker.isVisible(), "a right click and a press on a chip leave the picker open");
    await page.mouse.click(5, 5);
    await picker.waitFor({ state: "hidden" });
    await page.waitForTimeout(50);
    assert.ok(await addBtn.evaluate((e) => e === document.activeElement), "outside click returns focus to +");

    // Remove chip with ×
    await page.getByRole("button", { name: "Take load.w out" }).click();
    assert.equal(await page.locator(".chip", { hasText: "load.w" }).count(), 0);

    // 2. Several runs: chips have NO colour swatch
    await page.goto(`${url}?several`);
    await page.locator(".chip", { hasText: "load.w" }).waitFor();
    assert.equal(await page.locator(".chip i").count(), 0);
    // a plot for each variable, under its name
    await page.locator(".fig-one canvas").nth(1).waitFor();
    assert.deepEqual(await page.locator(".fig-name b").allInnerTexts(), ["load.w", "motor.i"]);
    await shot(page, "runplot-several");

    // 3. Missing variable: grey chip "load.w not in Run 5" + "use rotor.w" + clicking chip opens picker in swap mode
    await page.goto(`${url}?missing`);
    const goneChip = page.locator(".chip.gone");
    await goneChip.getByText("load.w").waitFor();
    await goneChip.getByText("not in Run 5").waitFor();
    await goneChip.getByRole("button", { name: "use rotor.w" }).waitFor();
    await shot(page, "runplot-missing");
    await goneChip.locator(".chip-body").click();
    await picker.getByText("In the place of load.w").waitFor();
    await page.keyboard.press("Escape");
    await goneChip.getByRole("button", { name: "use rotor.w" }).click();
    await page.locator(".chip.gone").waitFor({ state: "detached" });
    await page.locator(".chip", { hasText: "rotor.w" }).waitFor();

    // 4. Unit mismatch shown on chip
    await page.goto(`${url}?unit`);
    await page.locator(".chip-unit", { hasText: "rpm in Run 1" }).waitFor();

    // 5. 10,000 variables: opens fast, filters fast, virtualized DOM stays tiny
    await page.goto(`${url}?many`);
    await page.locator(".chip.add").click();
    await picker.waitFor();
    const t0 = await page.evaluate(() => performance.now());
    const renderedInitial = await picker.locator(".vgh, .var").count();
    assert.ok(renderedInitial < 100, `expected virtualized DOM (<100 rows), got ${renderedInitial}`);
    await picker.getByLabel("Filter variables").fill("var999");
    await picker.locator('.var[title$=".var999"]').waitFor();
    const elapsed = await page.evaluate((s) => performance.now() - s, t0);
    assert.ok(elapsed < 1000, `10,000-var filter took ${elapsed}ms`);
    const renderedFiltered = await picker.locator(".vgh, .var").count();
    assert.ok(renderedFiltered < 100, `expected virtualized DOM after filter, got ${renderedFiltered}`);
    // broad match (every variable contains "var") stays virtualized and responsive
    await picker.getByLabel("Filter variables").fill("var");
    await page.waitForTimeout(100);
    const renderedBroad = await picker.locator(".vgh, .var").count();
    assert.ok(renderedBroad < 100, `expected virtualized DOM for 10,000 matches, got ${renderedBroad}`);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
