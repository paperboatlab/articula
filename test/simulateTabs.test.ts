// In a browser (articula#146): the Simulate pane shows the model of the tab that's up, its run's variables, figure and
// failure card, and keeps them while another tab is up. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";
import { openPlotVars } from "./run-cards.ts";

test("each model's tab shows its own run and failure card (#146)", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-simtabs-"));
  const browser = await launch();
  try {
    const url = await buildPage("simulateTabs", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const figure = (name: string) => page.getByRole("region", { name });
    const first = (name: string) => page.locator(".pb-picture-group b").first().getByText(name).waitFor();
    const show = (name: string) =>
      page.evaluate((n) => (window as unknown as { show: (n: string) => void }).show(n), name);
    const simulate = () => page.getByRole("button", { name: "Simulate", exact: true }).click();

    await simulate();
    await figure("Run 1").waitFor();
    let picker = await openPlotVars(page);
    assert.equal(await picker.getByLabel("Filter variables").getAttribute("placeholder"), "Filter 1 variables");
    await page.keyboard.press("Escape");

    await show("Tank");
    await figure("Run 1").waitFor({ state: "hidden" }); // Tank has none to show
    assert.equal(await page.locator(".run-plot [data-add]").count(), 0, "Motor's variables on Tank's tab");
    // Tank's run ends while Motor's tab is up: its failure stays Tank's, off Motor's notch and Messages
    await simulate();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await show("Motor");
    await page.getByLabel("Model to simulate").getByText("Motor").waitFor(); // the switch is drawn before the run ends
    await page.evaluate(() => (window as unknown as { release: () => void }).release());
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    assert.equal(await page.getByText("Initialization failed").count(), 0, "Tank's failure card on Motor's tab");
    assert.equal(
      (await page.evaluate(() => (window as unknown as { stops: (string | null)[] }).stops)).at(-1),
      null,
      "Tank's failure sent to Motor's notch",
    );
    const handed = () => page.evaluate(() => (window as unknown as { runs: (string | null)[] }).runs.at(-1));
    assert.equal(await handed(), "Motor", "Tank's run handed to the 3D view and Export under Motor's tab");
    await show("Tank");
    await page.getByText("Initialization failed").first().waitFor();
    assert.equal(await handed(), "Tank", "Tank's tab: its own run");
    await first("Tank"); // the tab's model heads the cards

    await show("Motor");
    await first("Motor");
    await figure("Run 1").waitFor();
    assert.equal(await page.getByText("Initialization failed").count(), 0, "Tank's failure card on Motor's tab");
    picker = await openPlotVars(page);
    assert.equal(
      await picker.getByLabel("Filter variables").getAttribute("placeholder"),
      "Filter 1 variables",
      "Motor's run is kept",
    );
    await page.keyboard.press("Escape");
    await show("Tank");
    await page.getByText("Initialization failed").first().waitFor();
    // the Messages list follows each switch: Tank's failure, none for Motor, Tank's again
    assert.deepEqual(
      (await page.evaluate(() => (window as unknown as { stops: (string | null)[] }).stops)).filter(
        (s, i, a) => s !== a[i - 1],
      ),
      [null, "Failed to solve the initialization problem.", null, "Failed to solve the initialization problem."],
    );
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
