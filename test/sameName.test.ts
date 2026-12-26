// Two files that each have a model of one name: each has its own run, curves, values for a run, failure and stop time,
// and OpenModelica, which holds one class of a name, runs, checks and exports the one of the file that shows. The first
// two tests need a Chrome or Chromium (set CHROME), the third the built page and server and omc too; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { SharedRun } from "../src/omc/omc.ts";
import { openNotch } from "./notch-open.ts";
import { buildPage, launch, shot, skipPage, skipServer, startApp, tempDir } from "./browser.ts";
import { cards, ended, openPlotVars, press as openCard } from "./run-cards.ts";

/** What the variable picker says of the level at the end of the shown run. */
const hasLevel = async (page: Page, expected: string) => {
  const picker = await openPlotVars(page);
  await picker.locator(".var", { hasText: /^h/ }).locator(".vv").getByText(expected, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
};
const plotted = (page: Page) =>
  page
    .locator(".chips .chip b", { hasText: /^h$/ })
    .count()
    .then((c) => c > 0);
const press = (page: Page) => page.getByRole("button", { name: "Simulate", exact: true }).click();

test("two files' models of one name each have their own run, and a run lands in the file it was started for", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-same-name-");
  const browser = await launch();
  try {
    const url = await buildPage("sameName", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const [one, two] = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"];
    type Win = {
      show: (file: string, stopTime?: number) => void;
      release: () => void;
      hear: (run: SharedRun) => void;
      move: (from: string, to: string) => void;
      asked: { of: { model: string; from?: string }; stop: number }[];
    };
    const show = async (file: string, stopTime?: number) => {
      await page.evaluate(([f, t]) => (window as unknown as Win).show(f, t), [file, stopTime] as [string, number]);
      // the row above the cards is narrow here: in the window it is in the run notch
      await list.getByText(`Tank (${file.split("/").at(-2)})`).waitFor({ state: "attached" });
    };
    const release = () => page.evaluate(() => (window as unknown as Win).release());
    const list = page.getByLabel("Model to simulate");
    const none = page.locator(".run-list");
    const figure = (run: number) => page.getByRole("region", { name: `Run ${run}`, exact: true });
    const runsOf = (folder: string) =>
      page.getByRole("group", { name: "Runs" }).getByRole("group", { name: `Tank (${folder})`, exact: true });
    const stop = page.getByLabel("Stop time");

    // the first one's run is on its way as the second one opens: it lands in the first
    await press(page);
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await show(two);
    await release();
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    assert.equal(await figure(1).count(), 0, "the first one's run at the second");
    assert.equal(await runsOf("two").count(), 0);
    await show(one);
    assert.equal(await figure(1).count(), 0, "it ended as another file showed");
    await openCard(page, 1);
    await hasLevel(page, "0.5625");
    void none;
    await figure(1).waitFor();
    assert.ok(await plotted(page), "a first run is plotted, whichever file showed as it ended");

    // the second's own; the first one's stays
    await show(two);
    await press(page);
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await release();
    await hasLevel(page, "0.81");
    await show(one);
    await hasLevel(page, "0.5625");
    assert.deepEqual(
      (await page.evaluate(() => (window as unknown as Win).asked)).map((a) => a.of.from),
      [one, two],
    );

    // a value for a run, and a stop time: neither goes over
    await page.getByRole("textbox", { name: "A", exact: true }).fill("3");
    await page.keyboard.press("Enter");
    await stop.fill("4");
    await page.getByText("1 changed").waitFor();
    await show(two);
    await hasLevel(page, "0.81");
    assert.equal(await page.getByText("1 changed").count(), 0, "the first one's value at the second");
    assert.equal(await stop.inputValue(), "1", "the first one's stop time at the second");
    await show(one);
    await page.getByText("1 changed").waitFor();
    assert.equal(await stop.inputValue(), "4");
    // until its experiment(StopTime) says another
    await show(one, 7);
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('input[aria-label="Stop time"]')?.value === "7",
    );

    // another person's run of the second, as the first one shows
    const hear = (stage: SharedRun["stage"], from: string) =>
      page.evaluate(
        ([s, f]) =>
          (window as unknown as Win).hear({
            ...{ n: 1, model: "Tank", file: f, stop: 1, stage: s },
            ...{ who: { name: "Ada", color: 2 }, mine: false },
          }),
        [stage, from] as const,
      );
    await hear("compiling", two);
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    assert.equal(await runsOf("one").locator("[aria-busy]").count(), 0, "Ada's run at the other file");
    await show(two);
    await runsOf("two").getByText("compiling…").waitFor();
    await show(one);
    await hear("done", two);
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    await hasLevel(page, "0.5625");
    await show(two);
    await openCard(page, 2); // the open figure stays until one asks for Ada's
    await hasLevel(page, "0.7");

    // renamed or moved in Files while its run goes: what it had and the run are there
    await show(one);
    await press(page);
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await page.evaluate(([from, to]) => (window as unknown as Win).move(from, to), [one, "/lab/three/Tank.mo"] as [
      string,
      string,
    ]);
    await show("/lab/three/Tank.mo");
    await runsOf("three").getByText("starting…").waitFor();
    await release();
    await figure(2).waitFor();
    assert.deepEqual(await cards(page), ["Run 2", "Run 1"]);
    assert.equal(await runsOf("one").count(), 0);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("somebody else's run opens no figure, also when one is open on another tab", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = tempDir("articula-their-run-");
  const browser = await launch();
  try {
    const url = await buildPage("sameName", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const [one, two] = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"];
    type Win = { show: (file: string) => void; release: () => void; hear: (run: SharedRun) => void };
    const show = (file: string) => page.evaluate((f) => (window as unknown as Win).show(f), file);
    const figure = page.getByRole("region", { name: "Run 1", exact: true });
    await press(page);
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await page.evaluate(() => (window as unknown as Win).release());
    await figure.waitFor(); // one's own run opens its figure
    await show(two);
    await figure.waitFor({ state: "hidden" });
    await page.evaluate(
      (file) =>
        (window as unknown as Win).hear({
          ...{ n: 1, model: "Tank", file, stop: 1, stage: "done" },
          ...{ who: { name: "Ada", color: 2 }, mine: false },
        }),
      two,
    );
    await page.waitForTimeout(500);
    assert.equal(await figure.isVisible(), false, "Ada's run opened a figure");
    await openCard(page, 1);
    await hasLevel(page, "0.7"); // its variables are read
    // one's own figure is as it was
    await show(one);
    await figure.waitFor();
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a tab draws the curve of its own model, whatever the one before it was called", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-own-curve-");
  const browser = await launch();
  try {
    const url = await buildPage("sameName", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const canvas = page.locator(".sim-plot canvas").first();
    const drawn = () => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
    /** The plot once it stays as it is: the axes are drawn again as their font comes. */
    const settled = async () => {
      await canvas.waitFor();
      for (let was = ""; ; ) {
        const now = await drawn();
        if (now === was) return now;
        was = now;
        await page.waitForTimeout(300);
      }
    };
    const show = (file: string) =>
      page.evaluate((f) => (window as unknown as { show: (file: string) => void }).show(f), file);
    // each plots its h: two of one name, and one of another
    const ends = { "/lab/one/Tank.mo": "0.5625", "/lab/two/Tank.mo": "0.81", "/lab/Drum.mo": "4" };
    for (const [file, end] of Object.entries(ends)) {
      await show(file);
      await press(page);
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
      await page.evaluate(() => (window as unknown as { release: () => void }).release());
      await hasLevel(page, end);
    }

    // from one that has run to another that has, and back: each time what it draws by itself
    const files = Object.keys(ends);
    const curves = new Map<string, string>();
    for (const file of [...files, ...files, ...[...files].reverse()]) {
      await show(file);
      await hasLevel(page, ends[file as keyof typeof ends]);
      const now = await settled();
      const first = curves.get(file);
      if (first) assert.equal(now === first, true, `${file} draws another curve than before`);
      else {
        for (const [other, curve] of curves) assert.equal(now === curve, false, `${file} draws the curve of ${other}`);
        curves.set(file, now);
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A tank of the area `A` that empties: from 1 to (1 - 1 / (2 A))² in a second. */
const tank = (A: number) => `model Tank
  parameter Real A = ${A} "area";
  Real h(start = 1, fixed = true) "level";
equation
  A * der(h) = -sqrt(h);
end Tank;
`;
const after = (A: number) => String(+((1 - 1 / (2 * A)) ** 2).toPrecision(5));

test("OpenModelica runs, checks and exports the model of the file that shows, in one tab and in two", {
  skip: skipServer("sameName.test.ts", { omc: true }),
  timeout: 900_000,
}, async () => {
  const tmp = tempDir("articula-two-tanks-");
  const work = path.join(tmp, "work");
  const [one, two] = ["one", "two"].map((folder) => path.join(work, folder, "Tank.mo"));
  for (const [file, A] of [[one, 2] as const, [two, 5] as const]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, tank(A));
  }
  // Files, the diagram, the figure and Simulate beside each other
  const { page, close } = await startApp(work, tmp, { context: { viewport: { width: 1800, height: 900 } } });
  try {
    const none = page.locator(".run-list");
    void none;
    const row = (file: string) => page.locator(`.file-row[data-path="${file}"]`);
    const area = (A: number) =>
      page.waitForFunction(
        (a) => new RegExp(`A = ${a} `).test(document.querySelector(".cm-content")?.textContent ?? ""),
        A,
        { timeout: 120_000 },
      );
    const show = async (file: string) => {
      if (!(await row(file).count())) await row(path.dirname(file)).click();
      await row(file).click();
      await area(file === one ? 2 : 5);
    };
    /** Simulate, and the level it ends at. */
    const run = async (again = false) => {
      const next = (await cards(page)).length + 1;
      if (again) {
        await openNotch(page);
        await page.getByRole("button", { name: "Re-simulate" }).click();
      } else await page.keyboard.press("ControlOrMeta+r");
      await ended(page, next);
      await page.getByRole("region", { name: `Run ${next}`, exact: true }).waitFor();
      const picker = await openPlotVars(page);
      const val = await picker.locator(".var", { hasText: /^h/ }).locator(".vv").innerText();
      await page.keyboard.press("Escape");
      return val;
    };
    await row(path.dirname(one)).waitFor({ timeout: 180_000 });

    // one after the other in one tab
    await show(one);
    assert.equal(await run(), after(2));
    await show(two);
    assert.deepEqual(await cards(page), [], "a run at a model that has none");
    await shot(page, "same-name-second");
    assert.equal(await run(), after(5));
    await show(one);
    await hasLevel(page, after(2));
    // the build is the other's by now: a changed value waits for Simulate, which builds the first again
    const params = page.getByRole("group", { name: "Parameters" });
    const set = async (value: string) => {
      // a run's toast lies over the rows until it goes
      for (const key of await page.locator(".toasts").getByRole("button", { name: "Dismiss" }).all())
        await key.click({ timeout: 2000 }).catch(() => {}); // gone by itself
      await page.getByRole("textbox", { name: "A", exact: true }).fill(value);
      await page.keyboard.press("Enter");
      await params.getByText("1 changed").waitFor();
    };
    await set("3");
    await page.waitForTimeout(2000);
    assert.doesNotMatch(await page.locator(".notch-peek").innerText(), /Re-simulate/, "the other file's build");
    assert.equal(await run(), after(3));
    await set("4");
    assert.equal(await run(true), after(4));

    // what else OpenModelica is asked of it: the second has the class as it is asked
    await show(two);
    await hasLevel(page, after(5));
    await show(one);
    await page.keyboard.press("Control+e");
    const dialog = page.getByRole("dialog", { name: "Export" });
    await dialog.getByRole("option", { name: /^Flat model/ }).click();
    await dialog.getByRole("button", { name: "Export flat model" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 120_000 });
    const flat = fs.readFileSync(path.join(work, "one/out/Tank.flat.mo"), "utf8");
    assert.match(flat, /parameter Real A = 2\b/);

    // a tab each: the other one's, picked in the notch
    for (const file of [one, two]) await row(file).dblclick();
    await area(5);
    const pick = async (name: string, open: number) => {
      await openCard(page, open); // its figure leaves the notch no room for the choice
      await openNotch(page);
      await page.getByLabel("Model to simulate").click();
      await page.getByRole("menuitemcheckbox", { name }).click();
    };
    await pick("Tank (one)", 1);
    if (!(await page.locator(".run-plot [data-add]").isVisible())) await openCard(page, 3);
    await hasLevel(page, after(4));
    assert.equal(await run(), after(2));
    await pick("Tank (two)", 4);
    if (!(await page.locator(".run-plot [data-add]").isVisible())) await openCard(page, 1);
    await hasLevel(page, after(5));
    assert.equal(await run(), after(5));
    for (const [file, A] of [[one, 2] as const, [two, 5] as const])
      assert.equal(fs.readFileSync(file, "utf8"), tank(A));
  } finally {
    await close();
  }
});
