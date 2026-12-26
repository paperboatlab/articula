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
    // a second run with k = 1: its figure takes the place of the first one's
    await page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "k" }).click();
    await page.getByRole("textbox", { name: "k", exact: true }).fill("1");
    await page.keyboard.press("Enter");
    await simulate(2);
    assert.deepEqual(await cards(page), ["Run 2 · k = 1", "Run 1 · as the model"]);
    await plot.getByText("x", { exact: true }).waitFor();

    // Plot 2: x–y of x against der(x)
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

const RIG = `model Rig
  model Shaft
    parameter Real k = 2;
    Real w(start = 1, fixed = true);
  equation
    der(w) = -k * w;
  end Shaft;
  Shaft load annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Rig;
`;

test("a part with another name since (#653): the figure says what the new run lacks, and old and new compare", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-renamed-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const part = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    const simulate = async (run: number) => {
      await openNotch(page);
      await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
      await ended(page, run);
      await page.getByRole("region", { name: `Run ${run}`, exact: true }).waitFor();
    };
    await part("load").waitFor({ timeout: 180_000 });
    await simulate(1);
    await page.locator(".sim-plot").getByText("load.w", { exact: true }).waitFor();
    assert.equal(await page.locator(".fig-gone").count(), 0);
    // what a person ticked is said to be missing later; the plot's own first picks are not
    const filter = page.getByRole("textbox", { name: "Filter variables" });
    await filter.fill("load.w");
    const tick = page.locator('.vars-list .var[title^="load.w"] input').first();
    await tick.uncheck();
    await tick.check();
    await filter.fill("");

    fs.writeFileSync(file, RIG.replace("Shaft load", "Shaft rotor"));
    await part("rotor").waitFor({ timeout: 60_000 });
    await simulate(2);
    await page.getByText("model changed").waitFor();
    await page.locator(".fig-gone", { hasText: "load.w is not in Run 2" }).waitFor();
    await page.getByRole("button", { name: "Use rotor.w" }).click();
    await page.locator(".sim-plot").getByText("rotor.w", { exact: true }).waitFor();
    await press(page, 1, true);
    const both = page.locator(".fig-one", { hasText: "rotor.w in Run 2" });
    await both.locator("canvas").first().waitFor();
    assert.match(await both.locator(".fig-name").innerText(), /^load\.w/);
    await shot(page, "plots-renamed");
  } finally {
    await close();
  }
});
