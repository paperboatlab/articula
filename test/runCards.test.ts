// In a browser: the runs as cards (articula#653), the figure of the open one beside them and its variables under them.
// Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runState, runWords, trace } from "../src/simulate/runWords.ts";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

test("a run in words: its parameters, who ran it, how it ended", () => {
  assert.equal(runWords({ over: {} }), "as the model");
  assert.equal(runWords({ over: { J: 0.3, d: 0.2, on: false } }), "J = 0.3 · d = 0.2 · on = false");
  assert.equal(runWords({ over: { J: 0.3 }, who: { name: "Ada", color: 2 }, mine: false }), "Ada · J = 0.3");
  assert.equal(runWords({ over: {}, who: { name: "Bo", color: 3 }, mine: true }), "as the model");
  assert.equal(runState({}), undefined);
  assert.deepEqual(runState({ failure: { kind: "stopped", time: 1.25 } }), {
    is: "stopped",
    says: "stopped at 1.25 s",
  });
  assert.deepEqual(runState({ failure: { kind: "assert", time: 1.2 } }), { is: "failed", says: "failed at 1.2 s" });
  assert.deepEqual(runState({ failure: { kind: "init" } }), { is: "failed", says: "failed" });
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
  slow: boolean;
  come: () => void;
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
    const legend = async () => (await figure.locator(".sim-plot").innerText()).split("\n").map((x) => x.trim());
    const now = <K extends keyof Win>(key: K) =>
      page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key) as Promise<Win[K]>;
    const variable = (name: string) => page.getByRole("checkbox", { name });
    const parameter = (name: string) => page.locator(".var-row", { hasText: name });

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
    await page.getByLabel("Filter variables").waitFor();
    assert.deepEqual((await now("asked")).results, ["Drive 4"]);

    // a tick shows its curve, so the figure is there; each card has a picture of the first one
    await page.getByRole("button", { name: /^load/ }).click();
    await variable("w").uncheck();
    assert.equal(await figure.isVisible(), false);
    await variable("w").check();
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
    await parameter("J").getByText("0.3", { exact: true }).waitFor();
    await shot(page, "run-cards-open");
    // the open one again: the figure closes, and the variables stay
    await face("Run 3").click();
    await figure.waitFor({ state: "hidden" });
    assert.equal(await face("Run 3").getAttribute("aria-pressed"), "false");
    await parameter("J").getByText("0.3", { exact: true }).waitFor();

    // another model's run: its card, its figure, its variables; the model to simulate stays
    await group("Rig").getByRole("button", { name: "Rig", exact: true }).click();
    await card("Run 1", "Rig").getByText("stopped at 0.5 s").waitFor();
    await face("Run 1", "Rig").click();
    await figure.locator(".panel-head").getByText("Rig", { exact: true }).waitFor();
    assert.equal(await figure.getByRole("alert").count(), 0, "a person stopped it: nothing failed");
    assert.equal(await parameter("J").count(), 0, "the parameters here are Drive's");

    // the next run goes on from the open one; it says how far it is, and its figure opens as it ends, with the run
    // before dashed
    await face("Run 3").click();
    await parameter("J").waitFor();
    await parameter("J").getByRole("button").first().click();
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
    await figure
      .getByText("load.w · the run before")
      .waitFor()
      .catch(async (e) => {
        console.log(await legend());
        throw e;
      });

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
    await page.getByText("to see the variables").waitFor();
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

test("a guest who may only look opens runs and deletes none", { skip: skipPage, timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runcards-look-"));
  const browser = await launch();
  try {
    const url = await buildPage("runCards", dir);
    const page = await browser.newPage();
    await page.goto(`${url}?look`);
    await page.getByRole("button", { name: /^Run 3/ }).click();
    await page.getByRole("region", { name: "Run 3" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /^Delete/ }).count(), 0);
    await page.keyboard.press("Delete");
    assert.equal(await page.getByRole("button", { name: /^Run/ }).count(), 4);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
