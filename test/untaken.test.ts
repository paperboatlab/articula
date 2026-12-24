// End to end in a browser (articula#633): OpenModelica runs a built model on without an override that it doesn't take (a
// final parameter, one that sets a size, a name the model doesn't have). The run isn't named after such a value, Messages
// says which and why, and a Re-simulate with nothing else changed adds no run. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium: set CHROME, or have one
// where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";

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
      params = page.getByRole("region", { name: "Parameters" });
    const chips = () => page.locator(".run-chip").allInnerTexts();
    const x = async () =>
      Number(await page.locator(".vars-list .var", { hasText: /^x/ }).first().locator(".vv").innerText());
    /** A run from the notch, to its end; what the toast says of it. */
    const run = async (key: "Simulate" | "Re-simulate", says: string | RegExp) => {
      await openNotch(page);
      await full.getByRole("button", { name: key, exact: true }).click();
      await page.locator(".toast", { hasText: says }).waitFor({ timeout: 300_000 });
      await full.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    };
    const set = async (name: string, value: string) => {
      const field = page.getByRole("textbox", { name, exact: true });
      const row = params.locator(".var-row-head").filter({ has: page.getByText(name, { exact: true }) });
      if (!(await field.isVisible())) await row.click();
      await field.fill(value);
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
    assert.deepEqual(await chips(), [], "one run, so no chips");

    await t.test("a final parameter", async () => {
      await set("mass", "0.4");
      await run("Re-simulate", "Fall ran without mass = 0.4");
      assert.deepEqual(await chips(), [], "the same run again adds none");
      assert.match(await messages(), /mass = 0\.4 was not used: it is final/);
      await shot(page, "untaken-again");
    });

    await t.test("one that sets a size", async () => {
      await set("n", "3");
      await set("k", "2");
      await run("Re-simulate", "Fall ran without mass = 0.4, n = 3");
      assert.deepEqual(await chips(), ["run 1", "run 2 · k=2"], "k is taken, and it alone is in the name");
      assert.match(await messages(), /n = 3 was not used: it is fixed when the model is built/);
      assert.ok(Math.abs((await x()) - Math.exp(-0.2)) < 1e-3, `x(1) = ${await x()}: mass is 0.1 and k 2`);
    });

    await t.test("a name the model doesn't have", async () => {
      await openNotch(page);
      await full.getByRole("button", { name: "Revert" }).click(); // back to what the run took: k alone
      await openNotch(page);
      await full.locator(".run-solver").click();
      const dlg = page.getByRole("dialog", { name: "Simulation setup" });
      await dlg.getByRole("switch", { name: "Keep in the model" }).click();
      await dlg.getByRole("tab", { name: "Simulation flags" }).click();
      await dlg.getByRole("textbox", { name: "Override" }).fill("masss=0.4");
      await dlg.getByRole("button", { name: "Done" }).click();
      await dlg.waitFor({ state: "detached" });
      await run("Simulate", /Fall ran without masss = 0\.4/);
      assert.deepEqual(await chips(), ["run 1", "run 2 · k=2", "run 3 · k=2"]);
      assert.match(await messages(), /masss = 0\.4 was not used: the model has no parameter of this name/);
    });
  } finally {
    await close();
  }
});
