// In a browser: a shared hub's run in the Simulate pane, everyone's who has the model open: whose it is, stopping
// somebody else's asks first, the runs the server keeps are there for who comes later, read whole for the newest alone,
// and whoever's run is stopped by another is told by whom. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { SharedRun } from "../src/omc/omc.ts";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

type Win = {
  hear: (run: SharedRun) => void;
  fail: (why: string) => void;
  cancels: (number | null)[];
  results: number[];
  curves: [number, string[]][];
  keep: (n: number, who: string, over?: Record<string, number>, stoppedAt?: number) => void;
  line: (up: boolean) => void;
  owners: (string | null)[];
  toasts: string[];
};

const ada = { name: "Ada", color: 2 };
const run = (n: number, stage: SharedRun["stage"], more: Partial<SharedRun> = {}): SharedRun => ({
  n,
  model: "Motor",
  stop: 40,
  stage,
  who: ada,
  mine: false,
  ...more,
});

test("a shared hub's run: seen with whose it is, another's stopped only after asking", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-sharedrun-"));
  const browser = await launch();
  try {
    const url = await buildPage("sharedRun", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const hear = (r: SharedRun) => page.evaluate((said) => (window as unknown as Win).hear(said), r);
    const heard = <K extends keyof Win>(key: K) =>
      page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key) as Promise<Win[K]>;
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    const simulate = page.getByRole("button", { name: "Simulate", exact: true });
    const status = page.locator(".sim-status");
    const question = page.getByRole("dialog", { name: "Ada is simulating Motor. Stop it?" });
    await simulate.waitFor();
    const keep = (n: number, who: string, over = {}, stoppedAt?: number) =>
      page.evaluate((said) => (window as unknown as Win).keep(...said), [n, who, over, stoppedAt] as const);
    const chip = (name: string) => page.getByRole("group", { name: "Runs" }).getByRole("button", { name, exact: true });

    // the runs that were there before this window: the newest is shown, and the one before it, which had other values;
    // of that one only what is plotted is read
    await chip("run 1 · Ada").waitFor();
    assert.equal(await chip("run 2 · J=0.3").getAttribute("aria-pressed"), "true");
    assert.equal(await status.innerText(), "completed in 42 ms");
    await page.locator(".sim-plot").getByText("emf.w · the run before").waitFor();
    assert.deepEqual(await heard("results"), [2]);
    assert.deepEqual(
      (await heard("curves")).map(([n, vars]) => [n, [...vars].sort()]),
      [[1, ["emf.tau", "emf.w"]]],
    );

    // a model that isn't open here: nothing of its run shows
    await hear(run(1, "compiling", { model: "Tank", seconds: 1 }));
    assert.equal(await stop.count(), 0);
    await hear(run(1, "done", { model: "Tank" }));

    await hear(run(2, "compiling", { seconds: 3 }));
    await stop.waitFor();
    await page.locator(".run-whose", { hasText: "Ada's run" }).waitFor();
    await page.getByRole("img", { name: "Ada" }).waitFor();
    assert.match(await status.innerText(), /^compiling… [34]\.\d s$/);
    assert.equal((await heard("owners")).at(-1), "Ada's run");
    await shot(page, "shared-run-watched");

    // the question, with Cancel its default; Cancel leaves the run be
    await stop.click();
    await question.waitFor();
    await shot(page, "shared-run-question");
    await page.keyboard.press("Enter");
    await question.waitFor({ state: "detached" });
    assert.deepEqual(await heard("cancels"), []);
    await stop.click();
    await question.getByRole("button", { name: "Stop", exact: true }).click();
    assert.deepEqual(await heard("cancels"), [2]);
    await hear(run(2, "cancelled", { stoppedBy: { name: "Bo", color: 3 } }));
    await simulate.waitFor();
    assert.equal(await status.innerText(), "stopped");
    assert.equal((await heard("owners")).at(-1), null);
    assert.deepEqual(await heard("toasts"), [], "another's run stopped: nothing to tell this person");

    // a run that ends takes its question with it; it says how far it is
    await hear(run(3, "simulating", { seconds: 1.0004321 }));
    assert.match(await status.innerText(), /^simulating… 1\.\d s$/);
    await hear(run(3, "simulating", { seconds: 2, time: 12.5 }));
    await status.getByText("12.5 of 40 s").waitFor();
    await stop.click();
    await question.waitFor();
    await keep(3, "Ada");
    await hear(run(3, "done"));
    await question.waitFor({ state: "detached" });
    await status.getByText("completed in 43 ms").waitFor();

    // its results are there beside the ones before, each named by who ran it, and read once
    await chip("run 3 · Ada").waitFor();
    assert.equal(await chip("run 1 · Ada").getAttribute("aria-pressed"), "false");
    assert.deepEqual(await heard("results"), [2, 3]);
    await chip("run 1 · Ada").click();
    await page.locator(".sim-plot").getByText("emf.w · run 1").waitFor();
    assert.equal((await heard("curves")).length, 1, "nothing that was read is asked for again");

    await hear(run(5, "simulating", { seconds: 1 }));
    await hear(run(5, "failed", { error: "Division by zero" }));
    await page.getByRole("alert").getByText("Ada's run: Division by zero").waitFor();

    // one's own run from another window: no question
    await hear(run(6, "simulating", { seconds: 1, mine: true }));
    await page.locator(".run-whose", { hasText: "Your run" }).waitFor();
    await stop.click();
    assert.deepEqual(await heard("cancels"), [2, null]);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await hear(run(6, "cancelled", { mine: true }));

    // one's own run, stopped by somebody else: they are named
    await simulate.click();
    await stop.waitFor();
    await hear(run(7, "simulating", { seconds: 0, mine: true }));
    assert.equal(await page.locator(".run-whose").count(), 0, "one's own run has no disc");
    await hear(run(7, "cancelled", { mine: true, stoppedBy: { name: "Bo", color: 3 } }));
    await page.evaluate(() => (window as unknown as Win).fail("cancelled"));
    await simulate.waitFor();
    assert.equal((await heard("toasts")).at(-1), "Bo stopped the simulation of Motor");
    assert.equal(await status.innerText(), "stopped");
    assert.equal(await page.getByRole("alert").count(), 0);

    // the connection goes with one's own run on its way: back, what ended meanwhile is there, and the failure isn't
    await simulate.click();
    await page.evaluate(() => (window as unknown as Win).line(false));
    await page.evaluate(() => (window as unknown as Win).fail("Articula's server went away"));
    await page.getByRole("alert").waitFor();
    await keep(4, "You", { J: 0.4 });
    await page.evaluate(() => (window as unknown as Win).line(true));
    await status.getByText("completed in 44 ms").waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(await heard("results"), [2, 3, 4]);

    // one's own run stopped here: what it had calculated is there, and that isn't a failure
    await simulate.click();
    await stop.click();
    await page.evaluate(() => (window as unknown as Win).fail("stopped"));
    assert.equal((await heard("toasts")).at(-1), "Simulation stopped");
    await keep(5, "You", {}, 12.5);
    await status.getByText("stopped at 12.5 s").waitFor();
    await chip("run 5").waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal(await page.locator(".sim-status.bad").count(), 0);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
