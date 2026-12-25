// End to end in a browser (articula#100): the run notch and the Console window. At rest the notch says how many errors
// the model has; open (Ctrl .), it fixes them (two behind their key, then one inline); it says balanced; Simulate runs from
// it, its ring turning (still with reduced motion); the Console key opens the kit's window with Log and Messages, its badge
// the errors in them. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) with the MSL and a Chrome or Chromium: set CHROME, or have one where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openNotch } from "./notch-open.ts";
import { cards, ended, press } from "./run-cards.ts";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("plotting.test.ts", { omc: true });

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("Plotting (#119): the runs as cards, the figure of the open one, plot tabs, an x–y plot, CSV", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-plots-");
  const work = path.join(tmp, "work"),
    file = path.join(work, "Decay.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL);
  const { page, close } = await startApp(file, tmp, { context: { acceptDownloads: true } });
  try {
    const full = page.locator(".notch-full"),
      plot = page.locator(".sim-plot"),
      bar = page.getByRole("toolbar", { name: "Plots" });
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    const simulate = async (run: number) => {
      await openNotch(page);
      await full.getByRole("button", { name: run > 1 ? "Re-simulate" : "Simulate", exact: true }).click();
      await ended(page, run);
      await page.getByRole("region", { name: `Run ${run}`, exact: true }).waitFor();
    };
    await simulate(1);
    // a second run with k = 1: its figure takes the place of the first one's, whose curve is dashed
    await page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "k" }).click();
    await page.getByRole("textbox", { name: "k", exact: true }).fill("1");
    await page.keyboard.press("Enter");
    await simulate(2);
    assert.deepEqual(await cards(page), ["Run 2 · k = 1", "Run 1 · as the model"]);
    await plot.getByText("x · the run before").waitFor();

    // Plot 2: x–y of x against der(x), a curve per run
    await bar.getByRole("button", { name: "New plot" }).click();
    await bar.getByRole("radio", { name: "x–y" }).click();
    await page.getByText("Check two variables at the right").waitFor();
    // x by a check (the first check is x), y by its picker
    await page.locator('.vars-list .var[title="x"] input').check();
    const axes = page.getByRole("group", { name: "x and y" });
    await axes.getByRole("button", { name: "y", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: /^der\(x\)/ }).click();
    assert.equal(await axes.getByRole("button", { name: "x", exact: true }).innerText(), "x");
    await plot.getByText("run 2 · k=1").waitFor();
    await plot.getByText("run 1", { exact: true }).waitFor();
    assert.deepEqual(
      (await bar.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
      ["Plot 1", "Plot 2 x–y"],
    );
    await shot(page, "plots-xy");
    // another run's card, and this one's again: its curves alone
    await press(page, 1);
    await page.getByRole("region", { name: "Run 1", exact: true }).waitFor();
    await press(page, 2);
    await plot.getByText("run 2 · k=1").waitFor();
    assert.equal(await plot.getByText("run 1", { exact: true }).count(), 0);

    // both compared: the one parameter that differs, and a colour for each run
    await press(page, 1, true);
    await page.getByRole("region", { name: "2 runs", exact: true }).waitFor();
    const differs = page.getByRole("table", { name: "What differs" });
    await differs.getByRole("row", { name: "k 2 1" }).waitFor();
    await bar.getByRole("tab", { name: /Plot 1/ }).click();
    await page.locator(".fig-one canvas").first().waitFor();
    await shot(page, "plots-compared");
    await bar.getByRole("tab", { name: /Plot 2/ }).click();
    await differs.getByRole("button", { name: "Run 1" }).click();
    await page.getByRole("region", { name: "Run 2", exact: true }).waitFor();

    // CSV: the open run's x and der(x)
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click(),
    ]);
    const csv = fs.readFileSync(await download.path(), "utf8");
    assert.equal(download.suggestedFilename(), "Decay-run2-plot2.csv");
    assert.equal(csv.split("\n")[0], "x (run 2 · k=1),der(x) (run 2 · k=1)");
    // back on Plot 1, the time plot, and kept for the model
    await bar.getByRole("tab", { name: /Plot 1/ }).click();
    await plot.getByText("x", { exact: true }).waitFor();
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    // the runs are kept by the server, and the plots for the model; the figure waits for a card
    await ended(page, 2);
    assert.deepEqual(await cards(page), ["Run 2 · k = 1", "Run 1 · as the model"]);
    assert.equal(await plot.isVisible(), false);
    await press(page, 2);
    await plot.getByText("x", { exact: true }).waitFor();
    assert.equal(await bar.getByRole("tab").count(), 2, "the plots are kept for the model");
    // the open one's card closes it
    await press(page, 2);
    await plot.waitFor({ state: "hidden" });
  } finally {
    await close();
  }
});
