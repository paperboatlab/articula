// End to end in a browser (articula#633): OpenModelica runs a built model on without an override that it doesn't take (a
// final parameter, a name the model doesn't have). The run isn't named after such a value, Messages says which and why,
// and a Re-simulate with nothing else changed adds no run. One that sets a size takes a build of its own, and
// Re-simulate says so beforehand (articula#636). Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium: set CHROME, or have one
// where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";
import { cards, ended, openPlotVars } from "./run-cards.ts";

const skip = skipServer("untaken.test.ts", { omc: true });

const MODEL = `model Fall
  final parameter Real mass = 0.1;
  parameter Integer n = 2;
  parameter Real k = 1;
  Real x(start = 1, fixed = true);
  Real y[n] = fill(x, n);
equation
  der(x) = -mass * k * x;
end Fall;
`;

test("a value OpenModelica left out isn't in the run's name, and Messages says why (#633)", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const tmp = tempDir("articula-untaken-"),
    file = path.join(tmp, "work", "Fall.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, MODEL);
  const { page, close } = await startApp(file, tmp);
  page.setDefaultTimeout(30_000);
  try {
    const full = page.locator(".notch-full"),
      params = page.getByRole("group", { name: "Parameters" });
    const x = async () => {
      const picker = await openPlotVars(page);
      return Number(await picker.locator(".var", { hasText: /^x/ }).first().locator(".vv").innerText());
    };
    /** A run from the notch, to its end; what the toast says of it. */
    const run = async (key: "Simulate" | "Re-simulate", says: string | RegExp) => {
      await openNotch(page);
      await full.getByRole("button", { name: key, exact: true }).click();
      await page.locator(".toast", { hasText: says }).waitFor({ timeout: key === "Simulate" ? 300_000 : 60_000 });
      await full.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    };
    const set = async (name: string, value: string) => {
      await params.getByRole("textbox", { name, exact: true }).fill(value);
      await page.keyboard.press("Enter");
    };
    /** What Messages has, read in the Console. */
    const messages = async () => {
      await page.keyboard.press("ControlOrMeta+Backquote");
      const console_ = page.getByRole("dialog", { name: "Console" });
      await console_.getByRole("tab", { name: /^Messages/ }).click();
      const text = await console_.innerText();
      await shot(page, "untaken-messages");
      await page.keyboard.press("ControlOrMeta+Backquote");
      await console_.waitFor({ state: "detached" });
      return text;
    };

    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    await run("Simulate", /Simulated Fall/);
    assert.deepEqual(await cards(page), ["Run 1"]);

    await t.test("a final parameter", async () => {
      await set("mass", "0.4");
      await run("Re-simulate", "Fall ran without mass = 0.4");
      assert.deepEqual(await cards(page), ["Run 1"], "the same run again adds none");
      assert.match(await messages(), /mass = 0\.4 was not used: it is final/);
      await shot(page, "untaken-again");
    });

    await t.test("one that sets a size takes a build", async () => {
      const key = full.getByRole("button", { name: "Re-simulate", exact: true });
      /** What Re-simulate says it will do, once it has `change`. */
      const says = async (change: string) => {
        await openNotch(page);
        await full.locator(`[aria-label="Re-simulate"][title*="${change}"]`).waitFor();
        return (await key.getAttribute("title"))!;
      };
      await set("k", "2");
      assert.match(await says("k=2"), /-override k=2,mass=0\.4, no rebuild$/);
      await set("n", "3");
      assert.equal(await says("n=3"), "Builds the model again with k=2,mass=0.4,n=3: a change of n takes a build");
      await shot(page, "untaken-builds");
      await key.click();
      await ended(page, 2);
      assert.deepEqual(await cards(page), ["Run 2 · n = 3 · k = 2", "Run 1"], "both are taken, and on the card");
      assert.doesNotMatch(await messages(), /n = 3 was not used/);
      const picker = await openPlotVars(page);
      await picker
        .locator(".var", { hasText: /^y\[3\]/ })
        .first()
        .waitFor();
      assert.ok(Math.abs((await x()) - Math.exp(-0.2)) < 1e-3, `x(1) = ${await x()}: mass is 0.1 and k 2`);
      assert.equal(fs.readFileSync(file, "utf8"), MODEL, "the model's file is as it was");
    });

    await t.test("a name the model doesn't have", async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("articula:solver"))); // Model ▸ Simulation setup…
      const dlg = page.getByRole("dialog", { name: "Simulation setup" });
      await dlg.getByRole("switch", { name: "Keep in the model" }).click();
      await dlg.getByRole("tab", { name: "Simulation flags" }).click();
      await dlg.getByRole("textbox", { name: "Override" }).fill("masss=0.4");
      await dlg.getByRole("button", { name: "Close" }).click();
      await dlg.waitFor({ state: "detached" });
      await run("Simulate", "masss = 0.4");
      assert.deepEqual(await cards(page), ["Run 3 · n = 3 · k = 2", "Run 2 · n = 3 · k = 2", "Run 1"]);
      assert.match(await messages(), /masss = 0\.4 was not used: the model has no parameter of this name/);
    });
  } finally {
    await close();
  }
});
