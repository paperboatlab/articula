// In a browser: what a run's program says shows while it runs, in the Simulate pane and the Messages list, and stays
// when the run is stopped. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Message } from "@paperboatlab/ui";
import { buildPage, launch, shot, skipPage } from "./browser.ts";
import { ended } from "./run-cards.ts";

type Win = {
  says: (messages: Message[]) => void;
  ends: (result: object) => void;
  fails: (why: string) => void;
  list: string[];
};
const info = (text: string): Message => ({ level: "info", text });
const chatters = "Chattering detected around time 25.1..25.2. The zero-crossing was: T < 20.0";

test("what a run says shows while it runs and stays after Stop", { skip: skipPage, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-runsays-"));
  const browser = await launch();
  try {
    const url = await buildPage("runSays", dir);
    const page = await browser.newPage();
    await page.goto(url);
    const says = (...m: Message[]) => page.evaluate((said) => (window as unknown as Win).says(said), m);
    const list = () => page.evaluate(() => (window as unknown as Win).list);
    const simulate = page.getByRole("button", { name: "Simulate", exact: true });
    const note = page.locator("p.sim-note");
    const card = page.locator(".run-list .pb-picture-card", { hasText: "Run 2" });

    // a run with a warning from its build, and one from its program
    await simulate.click();
    await says(info("solved"));
    await page.evaluate(() =>
      (window as unknown as Win).ends({
        messages: [{ level: "warning", text: "assumed a start value" }],
        said: [{ level: "info", text: "solved" }],
      }),
    );
    await ended(page, 1);
    assert.deepEqual(await list(), ["warning: assumed a start value", "info: solved"]);
    assert.equal(await note.count(), 0, "its figure is there now");

    // the next one starts with none of them, and says its own while it goes
    await simulate.click();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    assert.deepEqual(await list(), []);
    await says(info("the level is low"));
    await note.getByText("the level is low").waitFor();
    await says(info(chatters));
    await note.getByText(chatters).waitFor();
    await card.getByText("simulating…").waitFor();
    assert.deepEqual(await list(), ["info: the level is low", `info: ${chatters}`]);
    await shot(page, "run-says");

    // stopped: they stay, and its last words still come
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await card.getByText("stopping…").waitFor();
    assert.equal(await note.innerText(), chatters);
    await says(info("and its last word"));
    await note.getByText("and its last word").waitFor();
    await page.evaluate(() => (window as unknown as Win).fails("cancelled"));
    assert.deepEqual(await list(), ["info: the level is low", `info: ${chatters}`, "info: and its last word"]);
    await shot(page, "run-says-stopped");

    // the next run's page is empty again
    await simulate.click();
    await note.waitFor({ state: "detached" });
    assert.deepEqual(await list(), []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
