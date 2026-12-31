// In a browser: the runs as cards (articula#653), the figure of the open one beside them and its variables under them.
// Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { runState, runWords, trace } from "../src/simulate/runWords.ts";
import { buildPage, launch, shot, skipPage } from "./browser.ts";
import { openPlotVars } from "./run-cards.ts";

test("a run in words: its parameters, who ran it, how it ended", () => {
  assert.equal(runWords({ over: {} }), "");
  assert.equal(runWords({ over: { J: 0.3, d: 0.2, on: false } }), "J = 0.3 · d = 0.2 · on = false");
  assert.equal(runWords({ over: { J: 0.3 }, who: { name: "Ada", color: 2 }, mine: false }), "Ada · J = 0.3");
  assert.equal(runWords({ over: {}, who: { name: "Bo", color: 3 }, mine: true }), "");
  // a switch is compared as a number is; of what is written as an expression nothing is said
  assert.equal(runWords({ over: {}, values: { on: true } }, { on: false }), "on = true");
  assert.equal(runWords({ over: {}, values: { k: 2 } }, { k: null }), "");
  assert.equal(runWords({ over: {}, values: {} }, { k: null }), "", "nor where the run has no value of it");
  assert.equal(runWords({ over: { J: 3 }, values: { J: 3 } }, { J: 3, k: null }), "");
  assert.equal(runWords({ over: { J: 3 }, values: { J: 3 } }, { J: 2, k: null }), "J = 3");
  assert.equal(runState({}), undefined);
  assert.deepEqual(runState({ failure: { kind: "stopped", time: 1.25 } }), {
    is: "stopped",
    says: "stopped at 1.25 s",
  });
  assert.deepEqual(runState({ failure: { kind: "assert", time: 1.2 } }), { is: "failed", says: "failed at 1.2 s" });
  assert.deepEqual(runState({ failure: { kind: "init" } }), { is: "failed", says: "failed" });
  // whatever way it ended, what there is to see of it comes first
  assert.deepEqual(runState({ writing: true, failure: { kind: "stopped", time: 1 } }), {
    is: "running",
    says: "reading…",
  });
  assert.deepEqual(runState({ unwritten: "the disk is full" }), {
    is: "failed",
    says: "no results file: the disk is full",
  });
});

test("the picture of a curve: all of the time the run was to take, the least and the greatest at its edges", () => {
  assert.equal(trace([0, 1, 2], [0, 10, 5], [0, 2]), "2.0,34.0 27.0,4.0 52.0,19.0");
  assert.equal(trace([0, 1], [0, 1], [0, 2]), "2.0,34.0 27.0,4.0", "one that stopped ends there");
  assert.equal(trace([0, 1, 2], [3, null, 3], [0, 2]), "2.0,19.0 52.0,19.0", "a level one is in the middle");
  assert.equal(trace([0, 1], [null, null], [0, 1]), "");
});

type Win = {
  end: (time?: number) => void;
  how: (stage: string, time?: number) => void;
  theirs: () => void;
  rename: () => void;
  full?: boolean;
  slow: boolean;
  come: () => void;
  written: () => void;
  writes: boolean;
  exported?: number;
  asked: { over: Record<string, number>; results: string[]; pictures: string[] };
  toast: { title: string; actions: { label: string; run: () => void }[] };
};

test("a model's runs are cards: one opens its figure, runs again, is stopped and is deleted", {
  skip: skipPage,
  timeout: 180_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(url);
    const group = (name: string) => page.getByRole("group", { name: "Runs" }).getByRole("group", { name });
    const card = (name: string, of = "Drive") => group(of).locator(".pb-picture-card", { hasText: name });
    const face = (name: string, of = "Drive") => card(name, of).locator(".pb-picture-card-face");
    const cards = (of = "Drive") => group(of).locator(".pb-picture-card b").allInnerTexts();
    const figure = page.locator(".figure");
    const title = (name: string) => page.getByRole("region", { name, exact: true });
    const now = <K extends keyof Win>(key: K) =>
      page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key) as Promise<Win[K]>;
    const parameter = (name: string) => page.locator(`.val-name[title="${name}"]`);
    const holds = (name: string, value: string) =>
      page.waitForFunction(
        ([n, v]) => document.querySelector<HTMLInputElement>(`.val input[aria-label="${n}"]`)?.value === v,
        [name, value],
      );

    // the newest first, another model's folded away; no figure until one is asked for
    await card("Run 4").waitFor();
    assert.deepEqual(await cards(), ["Run 4", "Run 3", "Run 2", "Run 1"]);
    await group("Drive").getByText("4 runs").waitFor();
    assert.equal(await card("Run 1", "Rig").count(), 0);
    assert.equal(await figure.isVisible(), false);
    await card("Run 3").getByText("J = 0.3 · d = 0.2").waitFor();
    await card("Run 3").getByText("14:23").waitFor();
    await card("Run 4").locator(".failed", { hasText: "failed at 1.2 s" }).waitFor();
    // the variables are the newest run's, read once
    await page.waitForTimeout(100);
    assert.deepEqual((await now("asked")).results, ["Drive 4"]);

    // clicking Run 4 opens its figure, with its alert and its variable chips
    await face("Run 4").click();
    await title("Run 4").waitFor();
    await figure.getByRole("alert").getByText("the shaft turns too fast").waitFor();

    await face("Run 3").click();
    await title("Run 3").waitFor();
    await figure.getByText("14:23 · 2 s").waitFor();
    assert.equal(await figure.getByRole("alert").count(), 0);
    assert.equal(await face("Run 3").getAttribute("aria-pressed"), "true");
    assert.equal(await face("Run 4").getAttribute("aria-pressed"), "false");
    await card("Run 3").locator("polyline[points*=',']").waitFor();
    // its parameters are the panel's
    await holds("J", "0.3");
    await shot(page, "run-cards-open");
    // the open one again: the figure closes, and the variables stay
    await face("Run 3").click();
    await figure.waitFor({ state: "hidden" });
    assert.equal(await face("Run 3").getAttribute("aria-pressed"), "false");
    await holds("J", "0.3");

    // another model's run: its card, its figure, its variables; the model to simulate stays
    await group("Rig").getByRole("button", { name: "Rig", exact: true }).click();
    await card("Run 1", "Rig").getByText("stopped at 0.5 s").waitFor();
    await face("Run 1", "Rig").click();
    await figure.locator(".panel-head").getByText("Rig", { exact: true }).waitFor();
    assert.equal(await figure.getByRole("alert").count(), 0, "a person stopped it: nothing failed");
    await holds("J", "0.3"); // the parameters stay those of the model to simulate

    // the next run goes on from the open one; it says how far it is, and its figure opens as it ends
    await face("Run 3").click();
    await parameter("J").waitFor();
    await page
      .getByRole("textbox", { name: "J" })
      .or(page.getByRole("spinbutton", { name: "J" }))
      .fill("0.5");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await card("Run 5").getByText("starting…").waitFor();
    await card("Run 5").getByText("J = 0.5 · d = 0.2").waitFor();
    assert.deepEqual((await now("asked")).over, { J: 0.5, d: 0.2 });
    await page.evaluate(() => (window as unknown as Win).how("simulating", 1.24));
    await card("Run 5").getByText("1.24 of 2 s").waitFor();
    await shot(page, "run-cards-going");
    await page.evaluate(() => (window as unknown as Win).end());
    await title("Run 5").waitFor();
    assert.deepEqual((await cards()).slice(0, 2), ["Run 5", "Run 4"]);
    await figure.locator(".chips .chip b", { hasText: /^load\.w$/ }).waitFor();
    assert.equal(await figure.getByRole("table").count(), 0, "it stands alone");

    // Stop on the card: what it had by then is there, and nothing failed
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await card("Run 6").getByRole("button", { name: "Stop Run 6" }).click();
    await title("Run 6").waitFor();
    await card("Run 6").locator(".stopped", { hasText: "stopped at 0.8 s" }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);

    // somebody else's is a card, and the open figure stays
    await page.evaluate(() => (window as unknown as Win).theirs());
    await card("Run 7").getByText("Ada · L = 0.1").waitFor();
    await title("Run 6").waitFor();

    // deleted: the figure of that one closes; Undo brings it back
    await card("Run 6").hover();
    await card("Run 6").getByRole("button", { name: "Delete Run 6" }).click();
    await card("Run 6").waitFor({ state: "detached" });
    await figure.waitFor({ state: "hidden" });
    assert.equal((await now("toast")).title, "Run 6 of Drive deleted");
    await page.evaluate(() => (window as unknown as Win).toast.actions[0].run());
    await card("Run 6").waitFor();
    await group("Drive").hover();
    await page.getByRole("button", { name: "Delete the runs of Drive" }).click();
    await group("Drive").waitFor({ state: "detached" });
    assert.equal((await now("toast")).title, "7 runs of Drive deleted");
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run that is stopped stays as it is on its way until its results come, and one started meanwhile is the next", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-stop-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = (name: string) => page.locator(".pb-picture-card", { hasText: name });
    const simulate = page.getByRole("button", { name: "Simulate", exact: true });
    const come = () => page.evaluate(() => (window as unknown as Win).come());
    await page.evaluate(() => void ((window as unknown as Win).slow = true));

    await simulate.click();
    await card("Run 5").getByRole("button", { name: "Stop Run 5" }).click();
    await card("Run 5").getByText("stopping…").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Stop/ }).count(), 0);
    await come();
    await card("Run 5").getByText("stopped at 0.8 s").waitFor();
    await page.getByRole("region", { name: "Run 5" }).waitFor(); // its figure

    await simulate.click();
    await card("Run 6").getByRole("button", { name: "Stop Run 6" }).click();
    await simulate.click();
    await card("Run 6").getByText("starting…").waitFor();
    await come();
    await card("Run 6").getByText("stopped at 0.8 s").waitFor();
    await card("Run 7").getByRole("button", { name: "Stop Run 7" }).waitFor();
    await page.evaluate(() => (window as unknown as Win).end());
    await page.getByRole("region", { name: "Run 7" }).waitFor();
    assert.equal(await page.getByText(/ing…/).count(), 0, "nothing is on its way");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a key on a run card or in the figure is the card's or the figure's, not the diagram's", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runkeys-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = page.locator(".run-list .pb-picture-card", { hasText: "Run 1" });
    const canvas = () => page.evaluate(() => (window as unknown as { canvas: string[] }).canvas);
    const press = async () => {
      for (const key of ["r", "f", "Backspace", "Delete"]) await page.keyboard.press(key);
    };
    await card.locator(".pb-picture-card-face").click();
    await page.getByRole("region", { name: "Run 1", exact: true }).waitFor();
    await page.locator(".figure .chip.add").focus();
    await press();
    assert.deepEqual(await canvas(), [], "from the figure");
    await card.locator(".pb-picture-card-face").focus();
    await press();
    assert.deepEqual(await canvas(), [], "from a card");
    await card.waitFor({ state: "detached" }); // Delete is the card's
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await press();
    assert.deepEqual(await canvas(), ["turn", "flip", "delete", "delete"], "from the diagram");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a card gives the next run what was set by hand for its run, and the setup's values are the setup's now", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runsetup-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    // run 5 had J = 3 from the setup, which says 4 by now
    await page.evaluate(() =>
      localStorage.setItem(
        "articula-solver:Drive",
        JSON.stringify({ method: "dassl", override: "J=4", browser: true }),
      ),
    );
    await page.goto(`${url}?setup`);
    await page.locator(".run-list .pb-picture-card", { hasText: "Run 5" }).locator(".pb-picture-card-face").click();
    await page.getByRole("region", { name: "Run 5" }).waitFor();
    // the list says what the next run takes, and what the open one had where that was another value
    const was = (name: string) =>
      page.locator(".val", { has: page.locator(`.val-name[title="${name}"]`) }).locator(".val-was s");
    const field = (name: string) => page.getByRole("textbox", { name, exact: true });
    assert.deepEqual([await was("J").innerText(), await field("J").inputValue()], ["3", "4"]);
    assert.equal((await was("d").count()) + (await was("R").count()), 0);
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    const asked = () => page.evaluate(() => (window as unknown as { asked: { over: object; hand: string[] } }).asked);
    assert.deepEqual(await asked().then((a) => [a.over, a.hand]), [{ J: 4, d: 0.5 }, ["d"]]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an older run is told by what was kept with it, and its card by what the model says now", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runolder-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(`${url}?older`);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    // the model says J = 2 now; the run had 5, though the model did then too
    await card("Run 5").getByText("J = 5").waitFor();
    await card("Run 4").getByText("R = 2").waitFor();
    // changed in nothing: its number and its time, no words
    assert.equal(await card("Run 1").locator(".pb-picture-card-sub").count(), 0);
    await card("Run 5").locator(".pb-picture-card-face").click();
    await page.getByRole("region", { name: "Run 5" }).getByText("J = 5").waitFor();
    const was = page.locator(".val", { has: page.locator('.val-name[title="J"]') }).locator(".val-was s");
    const value = await page.getByRole("textbox", { name: "J", exact: true }).inputValue();
    assert.deepEqual([await was.innerText(), value], ["5", "2"]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("with no run left the values changed by hand go too, and Undo brings a card back with its own", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runnone-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    const open = (name: string) => card(name).locator(".pb-picture-card-face").click();
    const simulate = async () => {
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      const over = await page.evaluate(() => (window as unknown as { asked: { over: object } }).asked.over);
      await page.evaluate(() => (window as unknown as Win).end());
      return over;
    };
    await open("Run 3");
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    await page.getByRole("group", { name: "Runs" }).getByRole("group", { name: "Drive" }).hover();
    await page.getByRole("button", { name: "Delete the runs of Drive" }).click();
    await card("Run 3").waitFor({ state: "detached" });
    // the toast of the delete, which the next run's takes the place of
    const undo = await page.evaluateHandle(() => (window as unknown as Win).toast.actions[0]);
    assert.deepEqual(await simulate(), {});
    // the run above is number 5; Undo puts the four back under it
    await undo.evaluate((a) => a.run());
    await open("Run 3");
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    assert.deepEqual(await simulate(), { J: 0.3, d: 0.2 });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run stopped while it is built leaves no run of somebody else under its values", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runbuild-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    await card("Run 4").waitFor();
    await page.evaluate(() => void ((window as unknown as { building: boolean }).building = true));
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await card("Run 5").getByText("starting…").waitFor();
    // Ada's run comes while this one is being built
    await page.evaluate(() => (window as unknown as Win).theirs());
    await card("Run 5").getByText("Ada").waitFor();
    await page.locator(".sim-setup, [role=toolbar]").getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".figure").isVisible(), false, "none of hers opens as the stopped one");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("deleting a run that leaves nothing to bring back offers no Undo", { skip: skipPage, timeout: 60_000 }, () =>
  exporting("", async (page) => {
    const remove = async (run: number) => {
      const card = page.locator(".run-list .pb-picture-card", { hasText: `Run ${run}` });
      await card.hover();
      await card.getByRole("button", { name: `Delete Run ${run}` }).click();
      await card.waitFor({ state: "detached" });
      return page.evaluate(() => (window as unknown as Win).toast.actions?.map((a) => a.label) ?? []);
    };
    await page.evaluate(() => ((window as unknown as { lost: number[] }).lost = [2]));
    assert.deepEqual(await remove(2), []);
    assert.deepEqual(await remove(3), ["Undo"]);
  }),
);

test("a run deleted and brought back has its curve again", { skip: skipPage, timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runback-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    const face = (name: string) => card(name).locator(".pb-picture-card-face");
    const add = async (name: string) => {
      await face(name).click({ modifiers: ["ControlOrMeta"] });
      await page.getByRole("region", { name: "2 runs" }).waitFor();
      await page.waitForTimeout(500);
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click(),
      ]);
      return fs.readFileSync(await file.path(), "utf8").split("\n")[0];
    };
    // the later of the two is the open one: the earlier one's curves are asked for on their own
    await face("Run 3").click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    assert.match(await add("Run 1"), /\(Run 1\).*\(Run 3 /);
    await card("Run 1").hover();
    await card("Run 1").getByRole("button", { name: "Delete Run 1" }).click();
    await card("Run 1").waitFor({ state: "detached" });
    await page.evaluate(() => (window as unknown as Win).toast.actions[0].run());
    await card("Run 1").waitFor();
    assert.match(await add("Run 1"), /\(Run 1\).*\(Run 3 /, "the curve of the run that is back");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a curve that was left out as another run was opened is read again when it is plotted", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runtrim-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    const add = async () => {
      await face("Run 1").click({ modifiers: ["ControlOrMeta"] });
      await page.getByRole("region", { name: "2 runs" }).waitFor();
      await page.waitForTimeout(500);
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click(),
      ]);
      return fs.readFileSync(await file.path(), "utf8").split("\n")[0];
    };
    const alone = async (name: string) => {
      await face(name).click();
      await page.getByRole("region", { name }).waitFor();
      await page.waitForTimeout(500);
      const picker = await openPlotVars(page);
      await picker.locator('label[title="load.w"] input').click();
      await page.keyboard.press("Escape");
    };
    await face("Run 3").click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    assert.match(await add(), /load\.w \(Run 1\)/);
    await alone("Run 1"); // unticked
    await alone("Run 3"); // and ticked again
    assert.match(await add(), /load\.w \(Run 1\)/, "Run 1's curve again");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run with a variable in another unit stays out of its plot, which says so", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-rununits-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(`${url}?units`);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    await face("Run 1").click();
    await page.getByRole("region", { name: "Run 1" }).waitFor();
    await face("Run 3").click({ modifiers: ["ControlOrMeta"] });
    const chip = page.locator(".chip", { hasText: "load.w" });
    await chip.locator(".chip-unit", { hasText: "rpm in Run 1" }).waitFor();
    const plot = page.locator(".fig-one", { hasText: "load.w" });
    assert.equal(await plot.locator(".fig-name small").innerText(), "rad/s");
    const cells = page.getByRole("table", { name: "What differs" }).locator("tr", { hasText: "J" }).locator("td");
    assert.deepEqual(await cells.allInnerTexts(), ["2g.m2", "0.3kg.m2"]);
    await shot(page, "run-cards-units");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runs are compared: each has its colour, the table says what differs, every variable has a plot", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcompare-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(url);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    const face = (name: string) => card(name).locator(".pb-picture-card-face");
    const colour = (name: string) =>
      card(name)
        .locator("polyline")
        .evaluate((e) => (e as SVGElement).style.getPropertyValue("--trace"));
    const on = () => page.locator('.pb-picture-card-face[aria-pressed="true"] b').allInnerTexts();
    const title = (name: string) => page.getByRole("region", { name, exact: true });
    const table = page.getByRole("table", { name: "What differs" });
    const said = () =>
      table.locator("tr").evaluateAll((all) => all.map((r) => [...r.children].map((c) => c.textContent?.trim())));
    const plots = page.locator(".fig-one");

    await face("Run 1").click();
    await title("Run 1").waitFor();
    assert.equal(await table.count(), 0, "one run has nothing to differ from");
    assert.equal(await colour("Run 1"), "", "its colours are the variables'");
    // Ctrl and a click: one more; the parameters that differ, with what each had, and the first run keeps its colour
    await face("Run 3").click({ modifiers: ["ControlOrMeta"] });
    await title("2 runs").waitFor();
    await table.getByText("0.3", { exact: true }).waitFor();
    assert.deepEqual(await said(), [
      ["", "Run 1", "Run 3"],
      ["Jkg.m2", "2", "0.3"],
      ["dN.m.s/rad", "0.1", "0.2"],
    ]);
    assert.deepEqual([await colour("Run 1"), await colour("Run 3")], ["var(--series-1)", "var(--series-2)"]);
    // a plot for each variable, with its unit; the picker (+) is the newest run's
    assert.deepEqual(await plots.locator(".fig-name").allInnerTexts(), ["load.phi", "load.w\nrad/s", "motor.i\nA"]);
    await plots.nth(2).locator("canvas").first().waitFor();
    const picker = await openPlotVars(page);
    await picker.getByRole("checkbox", { name: /^phi/ }).uncheck();
    await page.keyboard.press("Escape");
    assert.equal(await plots.count(), 2);

    // Shift and a click: all of them between; a run the table's head takes out, the others keep their colours
    await face("Run 1").click();
    await face("Run 3").click({ modifiers: ["ControlOrMeta"] });
    await title("2 runs").waitFor();
    // both plots are of one height and go to the end of the runs
    const heights = await plots.locator(".u-over").evaluateAll((all) => all.map((e) => e.clientHeight));
    assert.equal(heights.length, 2);
    assert.ok(Math.abs(heights[0] - heights[1]) < 20, String(heights));
    for (const k of [0, 1]) {
      const over = plots.nth(k).locator(".u-over");
      const { width, height } = (await over.boundingBox())!;
      await over.hover({ position: { x: width - 2, y: height / 2 } });
      assert.match(await plots.nth(k).locator(".pb-results-box.hover").innerText(), /t (2|1\.9)/);
    }
    // More stands under the last plot and saves the figure: every plot, each run by the name it has at the figure's head
    const saved = async (press: () => Promise<void>) => {
      const [file] = await Promise.all([page.waitForEvent("download"), press()]);
      return fs.readFileSync(await file.path(), "utf8");
    };
    const more = (item: string) =>
      saved(async () => {
        await page.locator(".fig-plots").getByRole("button", { name: "More", exact: true }).click();
        await page.locator(".pb-plot-pop .menu-item", { hasText: item }).click();
      });
    const csv = await more("CSV, all");
    assert.equal(csv, await saved(() => page.getByRole("button", { name: "Save the plotted curves (CSV)" }).click()));
    assert.match(
      csv.split("\n")[0]!,
      /^time \(Run 1\) \(s\),load\.w \(Run 1\).*,motor\.i \(Run 1\).*,time \(Run 3 · J=0\.3 · d=0\.2\) \(s\),load\.w \(Run 3 · /,
    );
    const picture = await more("Picture, SVG");
    for (const words of ["load.w", "motor.i", "Run 1", "Run 3 · J=0.3 · d=0.2"])
      assert.ok(picture.includes(`>${words}</text>`), `the picture names ${words}`);
    await face("Run 2").click({ modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await on(), ["Run 3", "Run 2", "Run 1"]);
    assert.equal(await colour("Run 2"), "var(--series-3)");
    await shot(page, "run-cards-compare");
    await table.getByRole("button", { name: "Run 1" }).click();
    await title("2 runs").waitFor();
    assert.deepEqual([await colour("Run 2"), await colour("Run 3")], ["var(--series-3)", "var(--series-2)"]);
    assert.deepEqual((await said())[1], ["dN.m.s/rad", "0.1", "0.2"], "J is the same in both");

    // the tick does it too; the last two of three out again leave one, whose card closes the figure
    await card("Run 4").hover();
    await page.getByRole("checkbox", { name: "Compare Run 4" }).check();
    await title("3 runs").waitFor();
    assert.equal(await page.locator(".figure").getByRole("alert").count(), 0, "what stopped one is on its card");
    await face("Run 2").click();
    await face("Run 4").click({ modifiers: ["Shift"] });
    assert.deepEqual(await on(), ["Run 4", "Run 3", "Run 2"]);
    await face("Run 4").click();
    await title("Run 4").waitFor();
    await face("Run 4").click();
    await page.locator(".figure").waitFor({ state: "hidden" });
    assert.deepEqual(await on(), []);
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** The plot as a person who ticked these left it: only what a person chose is said to be missing. */
const chosen = async (page: Page, picks: string[]) => {
  await page.evaluate(
    (p) => localStorage.setItem("articula.plots:Drive", p),
    JSON.stringify([{ name: "Plot 1", kind: "time", picks }]),
  );
  await page.reload();
};

test("a chosen variable that a run lacks is said in its plot, and another takes its place there", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-rungone-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(url);
    await chosen(page, ["load.phi", "load.w", "motor.i"]);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator("button").first();
    const title = (name: string) => page.getByRole("region", { name, exact: true });
    const gone = page.locator(".chip.gone");
    const said = async () => (await gone.allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
    const names = async () =>
      (await page.locator(".fig-one .fig-name").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());

    // a part has another name since; the next run has two of three chosen variables no more
    await face("Run 3").click();
    await title("Run 3").waitFor();
    assert.equal(await gone.count(), 0);
    assert.equal(await page.locator(".run-changed").count(), 0);
    await page.evaluate(() => (window as unknown as Win).rename());
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.evaluate(() => (window as unknown as Win).end());
    await title("Run 5").waitFor();
    // the runs of one version and of the other, a line between them
    await page.locator(".run-changed", { hasText: "model changed" }).waitFor();
    const lines = await page.locator(".run-list").innerText();
    assert.match(lines, /Run 5[\s\S]*model changed[\s\S]*Run 4[\s\S]*Run 3/);
    assert.equal(await page.locator(".run-changed").count(), 1);
    // one variable has the last name of load.w and is new; two have load.phi's
    await gone.getByRole("button", { name: "use rotor.w" }).waitFor();
    assert.deepEqual(await said(), ["load.phi not in Run 5", "load.w not in Run 5 use rotor.w"]);
    await page.locator(".chip b", { hasText: /^motor\.i$/ }).waitFor();
    await shot(page, "run-cards-gone");

    // in the place of load.w, in the same plot, whose old curves stay; its colour is load.w's
    await gone.getByRole("button", { name: "use rotor.w" }).click();
    await page.locator(".chips .chip b", { hasText: /^rotor\.w$/ }).waitFor();
    assert.deepEqual(await said(), ["load.phi not in Run 5"]);
    assert.equal(
      await page
        .locator(".chips .chip", { hasText: "rotor.w" })
        .evaluate((e) => (e as HTMLElement).style.getPropertyValue("--trace")),
      "var(--series-2)",
    );
    await face("Run 3").click({ modifiers: ["ControlOrMeta"] });
    await title("2 runs").waitFor();
    assert.deepEqual(await names(), ["load.phi", "load.w rad/s · rotor.w in Run 5", "motor.i A"]);
    assert.deepEqual(await said(), ["load.phi not in Run 5"]);
    await shot(page, "run-cards-gone-both");

    // pressing the grey chip opens the picker in swap mode; Cancel leaves it as it was
    await gone.locator(".chip-body").click();
    const picker = page.getByRole("dialog", { name: "Variables of the plot" });
    await picker.waitFor();
    await picker.getByText("In the place of load.phi").waitFor();
    const filtered = (words: string) =>
      page.waitForFunction(
        (w) => document.querySelector<HTMLInputElement>('.choose [aria-label="Filter variables"]')?.value === w,
        words,
      );
    await filtered("phi");
    assert.equal(await picker.locator("input:checked").count(), 0);
    await shot(page, "run-cards-gone-choose");
    await picker.getByRole("button", { name: "Cancel", exact: true }).click();
    await filtered("");
    await page.keyboard.press("Escape");
    await gone.locator(".chip-body").click();
    await picker.waitFor();
    await picker.locator('label[title^="fan.phi"] input').click();
    await gone.waitFor({ state: "detached" });
    assert.deepEqual(await names(), ["load.phi · fan.phi in Run 5", "load.w rad/s · rotor.w in Run 5", "motor.i A"]);

    // remove chips: the plots go, under both names
    await page.getByRole("button", { name: "Take rotor.w out" }).click();
    assert.deepEqual(await names(), ["load.phi · fan.phi in Run 5", "motor.i A"]);
    await page.getByRole("button", { name: "Take fan.phi out" }).click();
    assert.deepEqual(await names(), ["motor.i A"]);

    // another day: what an older run had, read for it, tells what is new; a lost one is unticked where it stands
    await page.evaluate(() =>
      localStorage.setItem(
        "articula.plots:Drive",
        JSON.stringify([{ name: "Plot 1", kind: "time", picks: ["load.w"] }]),
      ),
    );
    await page.goto(`${url}?renamed`);
    await face("Run 5").click();
    await gone.getByRole("button", { name: "use rotor.w" }).waitFor();
    assert.equal(await page.locator(".sim-plot").first().innerText(), "", "no word on ticking a variable: one is");
    await gone.getByRole("button", { name: "Take load.w out" }).click();
    assert.equal(await gone.count(), 0);
    await page.getByText("Choose a variable with +.").waitFor();
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Choose… lists what the run without the variable has, and its own name stays in the plot", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runchoose-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(`${url}?renamed`);
    await chosen(page, ["fan.phi", "motor.i", "rotor.phi"]);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    const names = async () =>
      (await page.locator(".fig-one .fig-name").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
    // the newer run of the two has the part under its other name, the older one lacks that
    await face("Run 3").click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    await face("Run 5").click({ modifiers: ["ControlOrMeta"] });
    await page.getByRole("region", { name: "2 runs" }).waitFor();
    const picker = await openPlotVars(page);
    await picker.locator('label[title="rotor.w"] input').click();
    await page.keyboard.press("Escape");
    const gone = page.locator(".chip.gone", { hasText: "rotor.w" });
    await gone.getByText("not in Run 3").waitFor();
    await gone.locator(".chip-body").click();
    await picker.waitFor();
    await picker.getByText("In the place of rotor.w").waitFor();
    await picker.locator('label[title="load.w"]').waitFor();
    assert.equal(await picker.locator('label[title="rotor.w"]').count(), 0);
    // what of that run isn't read has no value to show, and none stands there; what is read has its own
    assert.doesNotMatch((await picker.locator('label[title="load.w"] .vv').allInnerTexts()).join(" "), /\d/);
    const filter = picker.getByRole("searchbox", { name: "Filter variables" });
    await filter.fill("motor");
    assert.match(await picker.locator('label[title="motor.i"] .vv').innerText(), /\d/);
    await filter.fill("w");
    await picker.locator('label[title="load.w"] input').click();
    await gone.waitFor({ state: "detached" });
    assert.ok(
      (await names()).some((n) => n.startsWith("rotor.w") && n.endsWith("load.w in Run 3")),
      String(await names()),
    );
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what took a variable's place is remembered for the next run, also a model's only one", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runalso-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    // as another day left it: rotor.w in the place of load.w, which the model has no more
    const plots = [{ name: "Plot 1", kind: "time", picks: ["load.w"], also: { "load.w": ["rotor.w"] } }];
    await page.evaluate((p) => localStorage.setItem("articula.plots:Drive", JSON.stringify(p)), plots);
    await page.goto(url);
    await page.getByRole("group", { name: "Runs" }).getByRole("group", { name: "Drive" }).hover();
    await page.getByRole("button", { name: "Delete the runs of Drive" }).click();
    await page
      .getByRole("group", { name: "Runs" })
      .getByRole("group", { name: "Drive" })
      .waitFor({ state: "detached" });
    await page.evaluate(() => (window as unknown as Win).rename());
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.evaluate(() => (window as unknown as Win).end());
    await page.getByRole("region", { name: "Run 5" }).waitFor();
    await page.locator(".chips .chip b", { hasText: /^rotor\.w$/ }).waitFor();
    assert.deepEqual(JSON.parse((await page.evaluate(() => localStorage.getItem("articula.plots:Drive")))!), plots);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("another model's figure leaves the parameters those of the model to simulate", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runother-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const group = (name: string) => page.getByRole("group", { name: "Runs" }).getByRole("group", { name });
    const face = group("Rig").locator(".pb-picture-card-face");
    const parameter = page.locator('.val-name[title="J"]');
    await parameter.waitFor();
    await group("Rig").getByRole("button", { name: "Rig", exact: true }).click();
    // by the card again, and by the figure's own key
    for (const close of [
      () => face.click(),
      () => page.locator(".figure").getByRole("button", { name: /^Hide/ }).click(),
    ]) {
      await face.click();
      await page.locator(".figure .panel-head").getByText("Rig", { exact: true }).waitFor();
      await parameter.waitFor();
      assert.equal(await page.locator(".val-was").count(), 0, "nothing is struck by another model's run");
      await close();
      await page.locator(".figure").waitFor({ state: "hidden" });
    }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Export gets the open run, and the newest when none is open", { skip: skipPage, timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runexport-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    const gets = (run: number, when: string) =>
      page
        .waitForFunction((n) => (window as unknown as { exported?: number }).exported === n, run, { timeout: 5000 })
        .catch(async () => {
          const got = await page.evaluate(() => (window as unknown as { exported?: number }).exported);
          assert.fail(`${when}: Run ${got}, not Run ${run}`);
        });
    await gets(4, "as it opens");
    await face("Run 1").click();
    await gets(1, "Run 1 open");
    await face("Run 1").click();
    await gets(4, "Run 1 closed again");
    await face("Run 2").click();
    await gets(2, "Run 2 open");
    // another model's run is open: Export is the shown model's, its newest
    const rig = page.getByRole("group", { name: "Runs" }).getByRole("group", { name: "Rig" });
    await rig.getByRole("button", { name: "Rig", exact: true }).click();
    await rig.locator(".pb-picture-card-face").click();
    await page.locator(".figure .panel-head").getByText("Rig", { exact: true }).waitFor();
    await gets(4, "Rig's run open");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** What Export has on the run cards' page (`query`), and what the person does there. */
async function exporting(query: string, does: (page: Page, gets: Gets) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runexportkeeps-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url + query);
    await does(page, (run, when) =>
      page
        .waitForFunction((n) => (window as unknown as { exported?: number }).exported === n, run, { timeout: 5000 })
        .then(
          () => undefined,
          async () => {
            const got = await page.evaluate(() => (window as unknown as { exported?: number }).exported);
            assert.fail(`${when}: Run ${got}, not Run ${run}`);
          },
        ),
    );
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
type Gets = (run: number | undefined, when: string) => Promise<void>;
const faceOf = (page: Page, name: string) =>
  page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");

test(
  "Export has the newest run once one that was asked for came to nothing",
  {
    skip: skipPage,
    timeout: 60_000,
  },
  () =>
    exporting("", async (page, gets) => {
      const setup = page.getByRole("toolbar", { name: "Simulation setup" });
      await gets(4, "as it opens");
      await page.evaluate(() => ((window as unknown as { building: boolean }).building = true));
      await setup.getByRole("button", { name: "Simulate", exact: true }).click();
      await faceOf(page, "Run 1").click();
      await gets(1, "Run 1 open while one is built");
      await faceOf(page, "Run 1").click();
      await page.locator(".figure").waitFor({ state: "hidden" });
      await setup.getByRole("button", { name: "Stop" }).click();
      await gets(4, "the build stopped, no run open");
    }),
);

test("Export keeps the open run while the Icon tab is up", { skip: skipPage, timeout: 60_000 }, () =>
  exporting("", async (page, gets) => {
    await faceOf(page, "Run 1").click();
    await gets(1, "Run 1 open");
    await page.evaluate(() => (window as unknown as { icon: (on: boolean) => void }).icon(true));
    await page.locator(".figure").waitFor({ state: "hidden" });
    await page.waitForTimeout(500);
    await gets(1, "on the Icon tab");
  }),
);

test("Export has nothing until the shown model's run is there", { skip: skipPage, timeout: 60_000 }, () =>
  exporting("?tabs", async (page, gets) => {
    await gets(4, "Drive in front");
    await page.evaluate(() => (window as unknown as { tab: (m: string) => void }).tab("Rig"));
    await page.getByRole("group", { name: "Runs" }).getByRole("group", { name: "Rig" }).waitFor();
    await page.waitForTimeout(500);
    await gets(undefined, "Rig in front, its result not there yet");
    await page.evaluate(() => (window as unknown as { release: () => void }).release());
    await gets(1, "Rig's result there");
  }),
);

test("a folded figure comes out for a press on a card, a tick and a run of your own", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runfold-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const face = (name: string) =>
      page.locator(".run-list .pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    const plot = page.locator(".figure .sim-plot").first();
    const fold = async () => {
      await page.evaluate(() => (window as unknown as { fold: () => void }).fold());
      await plot.waitFor({ state: "hidden" });
    };
    const out = (by: string) => plot.waitFor({ timeout: 5000 }).catch(() => assert.fail(`still folded after ${by}`));
    await face("Run 1").click();
    await out("the first press");
    await fold();
    await face("Run 2").click();
    await out("a press on another card");
    await fold();
    await face("Run 2").click();
    await out("a press on the open card, which stays open");
    await fold();
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.evaluate(() => (window as unknown as Win).end());
    await out("a run of your own");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("where Simulate and the figure don't both fit, what is ticked or typed there keeps Simulate", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runlaid-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.goto(`${url}?layout`);
    const face = (name: string) => faceOf(page, name);
    type Laid = { folded: () => { simulate: boolean; figure: boolean }; simulate: () => void };
    const laid = async (simulate: boolean, figure: boolean, when: string) => {
      await page.waitForTimeout(300);
      const got = await page.evaluate(() => (window as unknown as Laid).folded());
      assert.deepEqual(got, { simulate, figure }, when);
    };
    const back = () => page.evaluate(() => (window as unknown as Laid).simulate());
    const tick = (run: number) => page.getByRole("checkbox", { name: `Compare Run ${run}` }).click();
    // a tick with no figure yet
    await face("Run 1").waitFor();
    await face("Run 1").hover();
    await tick(1);
    await laid(false, true, "a first tick");
    // a card pressed alone opens its run
    await face("Run 2").click();
    await laid(true, false, "a press on a card");
    await back();
    await laid(false, true, "Simulate opened again");
    await face("Run 3").hover();
    await tick(3);
    await laid(false, true, "a run added by its tick");
    await face("Run 1").click({ modifiers: ["ControlOrMeta"] });
    await laid(false, true, "a run added with Ctrl");
    // one's own run ends while the caret stands in a field of the pane: it stays; else the figure comes out
    const stop = page.getByLabel("Stop time");
    const run = async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("articula:simulate")));
      await page.waitForTimeout(100);
      await page.evaluate(() => (window as unknown as Win).end());
    };
    await stop.click();
    await run();
    await face("Run 5").waitFor();
    await laid(false, true, "a run that ended while one types");
    assert.equal(await stop.evaluate((e) => e === document.activeElement), true, "the caret stays");
    await stop.evaluate((e) => (e as HTMLElement).blur());
    await run();
    await laid(true, false, "a run that ended");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a pinned run stands on top, stays in the figure when the model runs again, and is not cleared", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runpins-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(url);
    const group = (name: string) => page.getByRole("group", { name: "Runs" }).getByRole("group", { name });
    const card = (name: string, of = "Drive") => group(of).locator(".pb-picture-card", { hasText: name });
    const face = (name: string) => card(name).locator(".pb-picture-card-face");
    const cards = () => group("Drive").locator(".pb-picture-card-name > b").allInnerTexts();
    const title = (name: string) => page.getByRole("region", { name, exact: true });
    const pin = async (name: string, label: RegExp) => {
      await card(name).hover();
      await card(name).getByRole("button", { name: label }).click();
    };
    const simulate = async (run: number) => {
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      await card(`Run ${run}`).getByText("starting…").waitFor();
      const shown = await cards();
      await page.evaluate(() => (window as unknown as Win).end());
      await card(`Run ${run}`).locator("time").waitFor();
      return shown;
    };

    await face("Run 1").click();
    await title("Run 1").waitFor();
    await pin("Run 1", /^Pin Run 1: it is kept, and stays in the figure when you run again$/);
    await card("Run 1").getByRole("button", { name: "Unpin Run 1" }).waitFor();
    assert.deepEqual(await cards(), ["Run 1", "Run 4", "Run 3", "Run 2"]);
    // the new one comes beside it, in the next colour; the one before the new one is not in the figure any more
    assert.deepEqual(await simulate(5), ["Run 1", "Run 5", "Run 4", "Run 3", "Run 2"]);
    await title("2 runs").waitFor();
    await simulate(6);
    const heads = page.getByRole("table", { name: "What differs" }).locator("thead th");
    await heads.getByText("Run 6").waitFor();
    assert.deepEqual(await heads.allInnerTexts(), ["Run 1", "Run 6"]);
    assert.equal(await heads.nth(0).getByRole("img", { name: "Pinned" }).count(), 1);
    assert.equal(await heads.nth(1).getByRole("img", { name: "Pinned" }).count(), 0);
    await shot(page, "run-cards-pinned");
    // out of the figure, it stays out, and pinned
    await heads.getByRole("button", { name: "Run 1" }).click();
    await title("Run 6").waitFor();
    await simulate(7);
    await title("Run 7").waitFor();
    assert.deepEqual((await cards()).slice(0, 2), ["Run 1", "Run 7"]);

    // the group's × leaves it, and says so
    await group("Drive").hover();
    await page.getByRole("button", { name: "Delete the runs of Drive that aren't pinned" }).click();
    await card("Run 7").waitFor({ state: "detached" });
    assert.deepEqual(await cards(), ["Run 1"]);
    const toast = await page.evaluate(() => (window as unknown as { toast: { title: string; detail?: string } }).toast);
    assert.deepEqual([toast.title, toast.detail], ["6 runs of Drive deleted", "Those pinned are kept"]);
    assert.equal(await page.getByRole("button", { name: /^Delete the runs of Drive/ }).count(), 0);

    // one that can't be written says why, and is not pinned; unpinned, it is one of the others
    await page.evaluate(() => ((window as unknown as Win).full = true));
    await pin("Run 1", /^Unpin Run 1$/);
    await page.getByText("the disk is full").waitFor();
    await card("Run 1").getByRole("button", { name: "Unpin Run 1" }).waitFor();
    await page.evaluate(() => ((window as unknown as Win).full = false));
    await pin("Run 1", /^Unpin Run 1$/);
    await page.getByRole("button", { name: "Delete the runs of Drive", exact: true }).waitFor({ state: "attached" });
    // one of another day says its date
    await group("Rig").getByRole("button", { name: "Rig", exact: true }).click();
    assert.match(await card("Run 1", "Rig").locator("time").innerText(), /2/);
    assert.doesNotMatch(await card("Run 1", "Rig").locator("time").innerText(), /:/);

    // in an example there is no place for one
    await page.goto(`${url}?example`);
    await card("Run 4").waitFor();
    assert.equal(await page.getByRole("button", { name: /^(Pin|Unpin) / }).count(), 0);
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a guest who may only look opens runs, and pins and deletes none", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-look-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage();
    await page.goto(`${url}?look`);
    await page.getByRole("button", { name: /^Run 3/ }).click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /^(Delete|Pin|Unpin)/ }).count(), 0);
    await page.getByRole("button", { name: "Rig", exact: true }).click();
    await page.getByRole("group", { name: "Rig" }).getByRole("img", { name: "Pinned" }).waitFor();
    await page.keyboard.press("Delete");
    assert.equal(await page.getByRole("button", { name: /^Run/ }).count(), 5);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run whose results file is being written says so until it is there, and one that got none says why", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-states-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(`${url}?states`);
    const card = (name: string) => page.locator(".pb-picture-card", { hasText: name });
    const face = (name: string) => card(name).locator(".pb-picture-card-face");
    const asked = () => page.evaluate(() => (window as unknown as Win).asked);
    await card("Run 5").getByText("reading…").waitFor();
    await card("Run 6").getByText("no results file: the disk is full").waitFor();
    // the newest that there is something of is read meanwhile, so the others have their pictures
    await card("Run 4").locator("polyline[points*=',']").waitFor();
    assert.deepEqual((await asked()).results, ["Drive 4"]);
    await shot(page, "run-cards-states");
    // neither is read, opened or compared meanwhile
    await face("Run 5").click();
    await face("Run 6").click();
    await page.waitForTimeout(100);
    assert.equal(await page.locator(".figure").isVisible(), false);
    assert.equal(await card("Run 5").getByRole("checkbox").count(), 0);
    assert.deepEqual(
      (await asked()).results.filter((r) => r === "Drive 5"),
      [],
    );
    assert.deepEqual(
      (await asked()).pictures.filter((p) => p.startsWith("Drive 5")),
      [],
    );
    // the file comes: the card fills by itself
    await page.evaluate(() => (window as unknown as Win).written());
    await card("Run 5").locator("polyline[points*=',']").waitFor();
    assert.equal(await card("Run 5").getByText("reading…").count(), 0);
    await face("Run 5").click();
    await page.getByRole("region", { name: "Run 5" }).waitFor();
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the window that ran a run shows it while its results file is written, and asks the server for none of it", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-own-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const face = (name: string) => page.locator(".pb-picture-card", { hasText: name }).locator(".pb-picture-card-face");
    const title = (name: string) => page.getByRole("region", { name, exact: true });
    await face("Run 4").waitFor();
    await page.evaluate(() => void ((window as unknown as Win).writes = true));
    for (const name of ["Run 5", "Run 6"]) {
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      await page.evaluate(() => (window as unknown as Win).end());
      await title(name).waitFor();
    }
    // back to the one before: it has its curves here, and the server would refuse to read it
    await face("Run 5").click();
    await title("Run 5").waitFor();
    await page.waitForTimeout(100);
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(
      (await page.evaluate(() => (window as unknown as Win).asked)).results.filter((r) => /[56]$/.test(r)),
      [],
    );
    assert.equal(await page.evaluate(() => (window as unknown as Win).exported), 5);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("while a run goes, Enter in the stop time and the setup window's Simulate start no second one", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runtwice-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    await page.locator(".run-list .pb-picture-card").first().waitFor();
    const calls = () => page.evaluate(() => (window as unknown as { calls: number }).calls);
    const stop = page.getByLabel("Stop time");
    await stop.press("Enter");
    await page.locator(".run-list .pb-picture-card", { hasText: "Run 5" }).waitFor();
    await stop.fill("7");
    await stop.press("Enter");
    await page.waitForTimeout(200);
    assert.equal(await calls(), 1);
    assert.equal(await stop.inputValue(), "7", "what was typed stays");
    await page.locator(".run-solver").click();
    const key = page.getByRole("dialog").getByRole("button", { name: "Simulate" });
    assert.equal(await key.isDisabled(), true);
    assert.equal(await key.getAttribute("title"), "a simulation is running");
    // it ends: both start the next one again
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as unknown as Win).end());
    await page.getByRole("button", { name: "Simulate", exact: true }).waitFor();
    await stop.press("Enter");
    assert.equal(await calls(), 2);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a value set by hand that is the model's own goes to the card's next run, over the setup's", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runbyhand-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    await page.evaluate(() =>
      localStorage.setItem(
        "articula-solver:Drive",
        JSON.stringify({ method: "dassl", override: "J=4", browser: true }),
      ),
    );
    await page.goto(`${url}?byhand`);
    await page.locator(".run-list .pb-picture-card", { hasText: "Run 5" }).locator(".pb-picture-card-face").click();
    await page.getByRole("region", { name: "Run 5" }).waitFor();
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    assert.equal(await page.evaluate(() => (window as unknown as Win).asked.over.J), 2);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a card compares a switch too, and the model's with no value to compare leave nothing to say", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runflags-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    await page.goto(`${url}?flags`);
    await card("Run 1").getByText("on = true").waitFor();
    await page.goto(`${url}?flags&written`);
    await card("Run 2").getByText("J = 0.3").waitFor();
    await card("Run 1").getByText("on = true").waitFor(); // the switch still tells; the expression says nothing
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Stop is nothing to a run that is over and being read, and one that came late is taken back in words", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runread-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const simulate = page.getByRole("button", { name: "Simulate", exact: true });
    const stop = page.locator(".sim-setup, [role=toolbar]").getByRole("button", { name: "Stop", exact: true });
    const said = async () => (await page.evaluate(() => (window as unknown as Win).toast.title)) as string;
    await page.locator(".run-list .pb-picture-card").first().waitFor();
    await simulate.click();
    await page.evaluate(() => (window as unknown as Win).how("reading"));
    await page.locator(".run-list").getByText("reading…").waitFor();
    await stop.click();
    assert.equal(await page.evaluate(() => (window as unknown as { cancels: number }).cancels), 0);
    assert.equal(await said(), "Simulating Drive");
    await page.evaluate(() => (window as unknown as Win).end());
    await simulate.waitFor();
    assert.equal(await said(), "Simulated Drive");
    // one that reached the server after the run's end, before this window had heard of it
    await simulate.click();
    await page.evaluate(() => void ((window as unknown as { late: boolean }).late = true));
    await stop.click();
    assert.equal(await said(), "Simulation stopped");
    await page.evaluate(() => (window as unknown as Win).end());
    await page.locator(".run-list .pb-picture-card", { hasText: "Run 6" }).waitFor();
    assert.equal(await said(), "Simulated Drive");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("all runs deleted while one is built, and that one stopped: the values set by hand go with them", {
  skip: skipPage,
  timeout: 60_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-rungone-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(url);
    const card = (name: string) => page.locator(".run-list .pb-picture-card", { hasText: name });
    const simulate = page.getByRole("button", { name: "Simulate", exact: true });
    const asked = () => page.evaluate(() => (window as unknown as Win).asked.over);
    await card("Run 3").locator(".pb-picture-card-face").click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    await page.evaluate(() => void ((window as unknown as { building: boolean }).building = true));
    await simulate.click();
    assert.deepEqual(await asked(), { J: 0.3, d: 0.2 });
    await page.getByRole("group", { name: "Runs" }).getByRole("group", { name: "Drive" }).hover();
    await page.getByRole("button", { name: "Delete the runs of Drive" }).click();
    await card("Run 3").waitFor({ state: "detached" });
    await page.locator(".sim-setup, [role=toolbar]").getByRole("button", { name: "Stop", exact: true }).click();
    await simulate.waitFor();
    await page.evaluate(() => void ((window as unknown as { building: boolean }).building = false));
    await simulate.click();
    assert.deepEqual(await asked(), {});
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
