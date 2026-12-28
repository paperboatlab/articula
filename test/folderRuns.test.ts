// In a browser, two folders that each hold a model Tank: the runs of one never stand in the other's pane, though both
// count from 1. A file of the other folder is opened in this window, and then another window opens the first folder and
// comes back, while this one has something unsaved and stays. The built page (npm run build) against tank.ts's stand-in
// for the server. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocketRoute } from "playwright-core";
import type { KeptRun } from "../src/omc/omc.ts";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const FIRST = { kind: "folder", root: "/w", name: "w" };
const COPY = { kind: "folder", root: "/copy", name: "copy" };

test("a model's runs stay with its folder, where another has a model of the same name", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    let socket: WebSocketRoute | undefined;
    let open = FIRST;
    let runs: KeptRun[] = [];
    /** The server's folder is another one now: it keeps no run of the last, and counts from 1. */
    const move = (to: typeof FIRST) => {
      if (to !== open) runs = [];
      open = to;
    };
    const result = (kept: KeptRun) => ({
      t: [0, 1],
      series: { h: [1, 0] },
      names: ["h"],
      parameters: {},
      over: {},
      kept,
    });
    const answers: Record<string, (m: { op: string; file?: string }) => unknown> = {
      workspace: () => open,
      recent: () => ({
        version: 1,
        recent: [{ kind: "file", path: `${COPY.root}/Tank.mo`, app: "articula", at: 1 }],
      }),
      open: (m) => {
        move(m.file?.startsWith(COPY.root) ? COPY : open);
        return { file: `${open.root}/Tank.mo`, model: "Tank", workspace: open };
      },
      tree: () => ({
        root: open.root,
        entries: [{ name: "Tank", path: `${open.root}/Tank.mo`, kind: "class", classKind: "model", depth: 0 }],
      }),
      runs: () => (runs.length ? { Tank: { runs, next: runs.length + 1 } } : {}),
      simulate: () => {
        const run = { run: runs.length + 1, at: runs.length, ms: 40, start: 0, stop: 1, rows: 2, over: {}, mine: true };
        runs = [...runs, run as KeptRun];
        return result(run as KeptRun);
      },
    };
    await openTank(
      page,
      dist,
      (m) => answers[m.op]?.(m) ?? reply(m),
      "",
      (ws) => {
        socket ??= ws;
      },
    );
    const cards = page.getByRole("group", { name: "Runs" }).locator(".pb-picture-card b");
    const figure = page.locator(".figure");
    const none = async (why: string) => {
      for (let i = 0; i < 50 && (await cards.count()); i++) await page.waitForTimeout(100);
      assert.equal(await cards.count(), 0, why);
      await figure.waitFor({ state: "hidden" });
    };
    /** One more run: its figure opens, and `all` stand there then. */
    const simulate = async (all: string[]) => {
      await page.keyboard.press("ControlOrMeta+r");
      await page.getByRole("region", { name: all[0], exact: true }).waitFor();
      assert.deepEqual(await cards.allInnerTexts(), all);
    };
    await simulate(["Run 1"]);
    await simulate(["Run 2", "Run 1"]);

    await page.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: "Open recent" }).click();
    await page.locator('[role="menuitem"]', { hasText: "Tank.mo" }).click();
    await page.locator(".ws-well .nm", { hasText: "copy" }).waitFor();
    await none("no run of the folder that was left");
    await simulate(["Run 1"]);

    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".stage-text .cm-content").click();
    await page.keyboard.type("// typed ");
    await page.waitForFunction(() => document.title.startsWith("● "));
    for (const to of [FIRST, COPY]) {
      move(to);
      socket!.send(JSON.stringify({ op: "workspace", workspace: to }));
      await page.waitForTimeout(300);
    }
    await none("the server has none any more");
  } finally {
    await browser.close();
  }
});
