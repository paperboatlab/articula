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
    const card = (n: number) =>
      page.getByRole("group", { name: "Motor" }).locator(".pb-picture-card", { hasText: `Run ${n}` });
    const says = (n: number) => card(n).locator(".pb-picture-card-sub").textContent();
    const figure = (n: number) => page.getByRole("region", { name: `Run ${n}`, exact: true });
    const question = page.getByRole("dialog", { name: "Ada is simulating Motor. Stop it?" });
    await simulate.waitFor();
    const keep = (n: number, who: string, over = {}, stoppedAt?: number) =>
      page.evaluate((said) => (window as unknown as Win).keep(...said), [n, who, over, stoppedAt] as const);

    // the runs that were there before this window, a card each with who ran it when that is another; the newest is read
    // for its variables, and no figure opens that nobody asked for
    await card(1).getByText("Ada", { exact: true }).waitFor();
    assert.equal(await says(2), "J = 0.3");
    await page.getByLabel("Filter variables").waitFor();
    assert.deepEqual(await heard("results"), [2]);
    assert.equal(await figure(2).isVisible(), false);

    // a model that isn't open here: its run is a card of that model, and the notch goes on
    await hear(run(1, "compiling", { model: "Tank", seconds: 1 }));
    await page.getByRole("group", { name: "Tank" }).waitFor();
    assert.equal(await stop.count(), 0);
    await hear(run(1, "done", { model: "Tank" }));
    await page.getByRole("group", { name: "Tank" }).waitFor({ state: "detached" });

    await hear(run(2, "compiling", { seconds: 3 }));
    await stop.waitFor();
    await page.locator(".run-whose", { hasText: "Ada's run" }).waitFor();
    await page.getByRole("img", { name: "Ada" }).waitFor();
    assert.match((await says(3)) ?? "", /^Ada · compiling… [34]\.\d s$/);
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
    assert.equal(await card(3).count(), 0, "it had calculated nothing");
    assert.equal((await heard("owners")).at(-1), null);
    assert.deepEqual(await heard("toasts"), [], "another's run stopped: nothing to tell this person");

    // a run that ends takes its question with it; it says how far it is
    await hear(run(3, "simulating", { seconds: 1.0004321 }));
    assert.match((await says(3)) ?? "", /^Ada · simulating… 1\.\d s$/);
    await hear(run(3, "simulating", { seconds: 2, time: 12.5 }));
    await card(3).getByText("12.5 of 40 s").waitFor();
    await card(3).getByRole("button", { name: "Stop Run 3" }).click(); // on the card as in the notch
    await question.waitFor();
    await keep(3, "Ada");
    await hear(run(3, "done"));
    await question.waitFor({ state: "detached" });
    // its variables are read, once; a figure that is open stays when another run comes
    await card(3).getByText("Ada", { exact: true }).waitFor();
    assert.deepEqual(await heard("results"), [2, 3]);
    await card(1).click();
    await figure(1).waitFor();
    assert.deepEqual(await heard("results"), [2, 3, 1]);
    await keep(4, "Ada", { d: 0.2 });
    await card(4).getByText("Ada · d = 0.2").waitFor();
    await figure(1).waitFor();
    assert.deepEqual(await heard("results"), [2, 3, 1]);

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
    assert.equal(await page.getByRole("alert").count(), 0);

    // the connection goes with one's own run on its way: back, what ended meanwhile is there, and the failure isn't
    await simulate.click();
    await page.evaluate(() => (window as unknown as Win).line(false));
    await page.evaluate(() => (window as unknown as Win).fail("Articula's server went away"));
    await page.getByRole("alert").waitFor();
    await keep(5, "You", { J: 0.4 });
    await page.evaluate(() => (window as unknown as Win).line(true));
    await card(5).getByText("J = 0.4").waitFor();

    // one's own run stopped here: what it had calculated is there, and that isn't a failure
    await simulate.click();
    await stop.click();
    await page.evaluate(() => (window as unknown as Win).fail("stopped"));
    assert.equal((await heard("toasts")).at(-1), "Simulation stopped");
    await keep(6, "You", {}, 12.5);
    await card(6).locator(".stopped", { hasText: "stopped at 12.5 s" }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
