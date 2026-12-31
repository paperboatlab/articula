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
import { ended, openPlotVars, press } from "./run-cards.ts";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("setup.test.ts", { omc: true });

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("Simulation setup (#111): Output and Simulation flags beside the solver, kept in the model and read back when it opens", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-setup-");
  const work = path.join(tmp, "work"),
    file = path.join(work, "Decay.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL);
  const { page, port, close } = await startApp(file, tmp, { go: false });
  try {
    const open = async () => {
      await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
        timeout: 180_000,
      });
      await openNotch(page);
      await page.locator(".notch-full .run-solver").click();
      const dlg = page.getByRole("dialog", { name: "Simulation setup" });
      await dlg.waitFor();
      return dlg;
    };
    await page.goto(`http://127.0.0.1:${port}/`);
    let dlg = await open();
    assert.deepEqual(await dlg.getByRole("tab").allInnerTexts(), ["General", "Output", "Simulation flags"]);
    assert.equal(
      await dlg.getByRole("switch", { name: "Keep in the model" }).getAttribute("aria-checked"),
      "true",
      "on from the start, as the mockup has it",
    );
    await dlg.getByRole("tab", { name: "Output" }).click();
    await dlg.getByRole("switch", { name: "Protected variables" }).waitFor();
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    await dlg.getByRole("switch", { name: "Initialization" }).click();
    await dlg.getByRole("textbox", { name: "Override" }).fill("k=1");
    assert.match(
      await dlg.locator(".setup-ann").innerText(),
      /experiment\(StartTime=0, StopTime=1, Tolerance=1e-6, Interval=0\.002\),\s*__OpenModelica_simulationFlags\(s="dassl", lv="LOG_INIT", override="k=1"\)/,
    );
    await shot(page, "setup-flags");
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });

    // written into the model (an edit, so the model is unsaved), and Save writes the file
    await page.keyboard.press("ControlOrMeta+s"); // the app's Save: the hidden Text view's buffer has no changes (it took the key)
    await (async () => {
      for (let i = 0; i < 100 && !/experiment\(/.test(fs.readFileSync(file, "utf8")); i++)
        await new Promise((r) => setTimeout(r, 100));
    })();
    const saved = fs.readFileSync(file, "utf8");
    assert.match(saved, /experiment\(StartTime = 0, StopTime = 1, Tolerance = 1e-0?6, Interval = 0\.002\)/);
    assert.match(saved, /__OpenModelica_simulationFlags\(s = "dassl", lv = "LOG_INIT", override = "k=1"\)/);

    // the run takes the setup's override: x(1) = e^-1, not e^-2 (the notch is open still: the focus went back to its key)
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    await ended(page, 1);
    const picker = await openPlotVars(page);
    const x = Number(await picker.locator(".var", { hasText: /^x/ }).first().locator(".vv").innerText());
    assert.ok(Math.abs(x - Math.exp(-1)) < 0.01, `x(1) = ${x}`);

    // a new window reads it back from the model
    await page.reload();
    dlg = await open();
    assert.equal(await dlg.getByRole("switch", { name: "Keep in the model" }).getAttribute("aria-checked"), "true");
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    assert.equal(await dlg.getByRole("switch", { name: "Initialization" }).getAttribute("aria-checked"), "true");
    assert.equal(await dlg.getByRole("textbox", { name: "Override" }).inputValue(), "k=1");
  } finally {
    await close();
  }
});

test("a model's experiment is the setup it opens with, and a choice kept in this browser stays, the file as it was", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-setup-own-");
  const file = path.join(tmp, "work", "Decay.mo"),
    text = MODEL.replace("end Decay", "  annotation(experiment(StopTime = 1, Interval = 0.05));\nend Decay");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, text);
  const { page, close } = await startApp(file, tmp);
  try {
    const dlg = page.getByRole("dialog", { name: "Simulation setup" });
    const intervals = dlg.getByRole("textbox", { name: "Output intervals" }),
      solver = dlg.getByRole("button", { name: "Solver", exact: true }),
      keep = dlg.getByRole("switch", { name: "Keep in the model" });
    const open = async () => {
      await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
        timeout: 180_000,
      });
      await openNotch(page);
      await page.locator(".notch-full .run-solver").click();
      await dlg.waitFor();
    };
    await open();
    assert.equal(await intervals.inputValue(), "20");
    await shot(page, "setup-own");
    // not in the model: another solver and more intervals
    await keep.click();
    await solver.click();
    await page.getByRole("menuitemcheckbox", { name: /Heun/ }).click();
    await intervals.fill("40");
    await intervals.press("Tab");
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });
    await page.reload();
    await open();
    assert.equal(await keep.getAttribute("aria-checked"), "false");
    assert.equal(await solver.getAttribute("data-value"), "heun");
    assert.equal(await intervals.inputValue(), "40");
    await dlg.getByRole("button", { name: "Simulate", exact: true }).click();
    await ended(page, 1);
    assert.equal(fs.readFileSync(file, "utf8"), text);
    await press(page, 1); // its figure is over the diagram, and the notch

    // a flag that Heun sets itself, which the run refuses: the setup says so, and the model isn't given it
    await open();
    await keep.click();
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    const more = dlg.getByRole("textbox", { name: "More flags" });
    await more.fill("-gbm=esdirk3");
    for (const theme of ["light", "dark"] as const) {
      if (!process.env.PB_SHOTS) break;
      await page.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      // the colours change over some frames: until each has ended
      await page.waitForTimeout(100);
      await page.waitForFunction(() =>
        document
          .getAnimations()
          .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
      );
      await shot(page, `setup-refused-${theme}`);
    }
    assert.equal(
      await dlg.locator(".setup-note").innerText(),
      "Not kept in the model: -gbm=esdirk3 is the setup's own: set it there.",
    );
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });
    // put right it is kept, and it is the first change that the model has had
    await open();
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    await more.fill("-noRestart");
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });
    await page.keyboard.press("ControlOrMeta+s");
    for (let i = 0; i < 100 && fs.readFileSync(file, "utf8") === text; i++)
      await new Promise((r) => setTimeout(r, 100));
    const saved = fs.readFileSync(file, "utf8");
    assert.match(saved, /gbm = "heun", gbctrl = "const", noRestart = "\(\)"/);
    assert.doesNotMatch(saved, /esdirk3/);
  } finally {
    await close();
  }
});

test("an override in the model that is no number is told, and closing leaves the model what it says", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-setup-override-");
  const file = path.join(tmp, "work", "Decay.mo"),
    text = MODEL.replace(
      "end Decay",
      '  annotation(experiment(StopTime = 1, Interval = 0.05), __OpenModelica_simulationFlags(s = "dassl", override = "k=2*3"));\nend Decay',
    );
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, text);
  const { page, close } = await startApp(file, tmp);
  try {
    const dlg = page.getByRole("dialog", { name: "Simulation setup" });
    const open = async () => {
      await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
        timeout: 180_000,
      });
      await openNotch(page);
      await page.locator(".notch-full .run-solver").click();
      await dlg.waitFor();
    };
    await open();
    assert.equal(
      await dlg.locator(".setup-note").innerText(),
      "Not kept in the model: the override k=2*3 isn't a number.",
    );
    const intervals = dlg.getByRole("textbox", { name: "Output intervals" });
    await intervals.fill("40");
    await intervals.press("Tab");
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    await dlg.getByText("name = number, comma-separated: k=2*3 isn't").waitFor();
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });
    // put right it is kept, and it is the first change that the model has had
    await open();
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    await dlg.getByRole("textbox", { name: "Override" }).fill("k=6");
    await dlg.getByRole("button", { name: "Close" }).click();
    await dlg.waitFor({ state: "detached" });
    await page.keyboard.press("ControlOrMeta+s");
    for (let i = 0; i < 100 && fs.readFileSync(file, "utf8") === text; i++)
      await new Promise((r) => setTimeout(r, 100));
    const saved = fs.readFileSync(file, "utf8");
    assert.match(saved, /Interval = 0\.025/);
    assert.match(saved, /override = "k=6"/);
  } finally {
    await close();
  }
});

test("a model runs with the output intervals it asks for, and its plot and CSV have every time (#647)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-setup-fine-");
  const file = path.join(tmp, "work", "Decay.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(
    file,
    MODEL.replace("end Decay", "  annotation(experiment(StopTime = 1, Interval = 5e-5));\nend Decay"),
  );
  const { page, close } = await startApp(file, tmp);
  try {
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    await openNotch(page);
    await page.locator(".notch-full .run-solver").click();
    const dlg = page.getByRole("dialog", { name: "Simulation setup" });
    assert.equal(await dlg.getByRole("textbox", { name: "Output intervals" }).inputValue(), "20000");
    // Keep in the model writes the setup, and leaves the interval as the model has it
    await dlg.getByRole("textbox", { name: "Tolerance" }).fill("1e-7");
    await dlg.getByRole("textbox", { name: "Tolerance" }).press("Tab");
    await dlg.getByRole("button", { name: "Simulate", exact: true }).click();
    await ended(page, 1);
    await page.keyboard.press("ControlOrMeta+s");
    for (let i = 0; i < 100 && !/Tolerance/.test(fs.readFileSync(file, "utf8")); i++)
      await new Promise((r) => setTimeout(r, 100));
    const saved = fs.readFileSync(file, "utf8");
    assert.match(saved, /Tolerance\s*=\s*1e-0?7\b/);
    assert.match(saved, /Interval\s*=\s*5e-0?5\b/);
    const figure = page.locator(".figure");
    await figure.locator(".pb-results canvas").first().waitFor();
    // the answer of a long run has 10,001 of its times; once its results file is written the plot draws from that
    await figure.locator(".fig-fewer").waitFor({ state: "detached" });
    await shot(page, "every-time");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click(),
    ]);
    const lines = fs
      .readFileSync(await download.path(), "utf8")
      .trimEnd()
      .split("\n").length;
    // the run has a row for each interval and one for the start, and the last moment can stand there twice
    assert.ok(lines === 20_002 || lines === 20_003, `the CSV has every time, under its head: ${lines} lines`);

    // on a Board the card keeps a copy of its own: it shows fewer still, and says it
    await page.locator(".run-list .pb-picture-card-face", { hasText: "Run 1" }).hover();
    await page.mouse.down();
    await page.mouse.move(700, 400, { steps: 6 });
    const board = page.locator(".board-layer-board");
    await board.locator(".board-tabs-drop").waitFor();
    await page.mouse.move(200, 300, { steps: 4 });
    await page.mouse.up();
    // by the Board's own key: the drop's note, with its Show, is gone after ten seconds (#993)
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await board.locator(".board-run .pb-results canvas").first().waitFor();
    const onCard = await board.locator(".fig-fewer").innerText();
    const all = (lines - 1).toLocaleString("en-US");
    assert.match(onCard, new RegExp(`^1,\\d{3} of ${all} times shown$`));
    await shot(page, "fewer-times-board");
  } finally {
    await close();
  }
});
