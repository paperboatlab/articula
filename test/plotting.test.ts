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
import { cards, ended, openPlotVars, press } from "./run-cards.ts";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("plotting.test.ts", { omc: true });

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("Plotting (#119): the runs as cards, one plot with chips, an x–y plot, CSV", {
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
      chips = page.locator(".chips");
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
    await page.getByRole("textbox", { name: "k", exact: true }).fill("1");
    await page.keyboard.press("Enter");
    await simulate(2);
    assert.deepEqual(await cards(page), ["Run 2 · k = 1", "Run 1"]);
    await chips.locator("b", { hasText: /^x$/ }).waitFor();

    // switch to x–y of x against der(x) inside the picker (+)
    let picker = await openPlotVars(page);
    await picker.getByRole("radio", { name: "x–y" }).click();
    await picker.locator('.var[title="der(x)"] input').check();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    assert.deepEqual(await chips.locator("em").allInnerTexts(), ["x", "y"]);
    await shot(page, "plots-xy");
    // another run's card, and this one's again: its curves alone
    await press(page, 1);
    await page.getByRole("region", { name: "Run 1", exact: true }).waitFor();
    await press(page, 2);
    await chips.locator("b", { hasText: /^x$/ }).waitFor();

    // both compared: the one parameter that differs, and a colour for each run
    await press(page, 1, true);
    await page.getByRole("region", { name: "2 runs", exact: true }).waitFor();
    const differs = page.getByRole("table", { name: "What differs" });
    await differs.getByRole("row", { name: "k 2 1" }).waitFor();
    // switch back to time plot for stacked comparison
    picker = await openPlotVars(page);
    await picker.getByRole("radio", { name: "time" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".fig-one canvas").first().waitFor();
    await shot(page, "plots-compared");
    await differs.getByRole("button", { name: "Run 1" }).click();
    await page.getByRole("region", { name: "Run 2", exact: true }).waitFor();

    // CSV: the open run's plotted curves
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click(),
    ]);
    const csv = fs.readFileSync(await download.path(), "utf8");
    assert.equal(download.suggestedFilename(), "Decay-run2.csv");
    assert.match(csv.split("\n")[0]!, /^time \(Run 2 · k=1\) \(s\),x \(Run 2 · k=1\)/);
    // kept for the model across reload
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    await ended(page, 2);
    assert.deepEqual(await cards(page), ["Run 2 · k = 1", "Run 1"]);
    assert.equal(await plot.isVisible(), false);
    await press(page, 2);
    await chips.getByText("x", { exact: true }).waitFor();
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
    await page.locator(".chips .chip b", { hasText: /^load\.w$/ }).waitFor();
    assert.equal(await page.locator(".chip.gone").count(), 0);
    // what a person ticked is said to be missing later; the plot's own first picks are not
    const picker = await openPlotVars(page);
    const filter = picker.getByRole("searchbox", { name: "Filter variables" });
    await filter.fill("load.w");
    const tick = picker.locator('.var[title^="load.w"] input').first();
    await tick.uncheck();
    await tick.check();
    await page.keyboard.press("Escape");

    fs.writeFileSync(file, RIG.replace("Shaft load", "Shaft rotor"));
    await part("rotor").waitFor({ timeout: 60_000 });
    await simulate(2);
    await page.getByText("model changed").waitFor();
    await page.locator(".chip.gone", { hasText: "load.w" }).filter({ hasText: "not in Run 2" }).waitFor();
    await page.getByRole("button", { name: "use rotor.w" }).click();
    await page.locator(".chips .chip b", { hasText: /^rotor\.w$/ }).waitFor();
    await press(page, 1, true);
    const both = page.locator(".fig-one", { hasText: "rotor.w in Run 2" });
    await both.locator("canvas").first().waitFor();
    assert.match(await both.locator(".fig-name").innerText(), /^load\.w/);
    await shot(page, "plots-renamed");
  } finally {
    await close();
  }
});
