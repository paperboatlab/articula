// In a browser: the Boards of a folder (articula#653) with runs dragged out of the Simulate panel. Needs a Chrome or
// Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

const options = { skip: skipPage, timeout: 180_000 };

/** The page, opened with `query`, for as long as `run` takes; nothing on it may throw. */
async function onPage(query: string, run: (page: Page) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-boards-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
    const wrong: string[] = [];
    page.on("pageerror", (e) => wrong.push(String(e)));
    await page.goto(`${await buildPage("boards", dir)}${query}`);
    await page.locator(".run-list .pb-picture-card").first().waitFor();
    await run(page);
    assert.deepEqual(wrong, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const board = (page: Page) => page.locator(".board-layer-board");
const key = (page: Page) => page.getByRole("button", { name: "Board", exact: true });
const card = (page: Page, name: string) =>
  board(page).locator(".board-cell", { has: page.locator("figcaption b", { hasText: new RegExp(`^${name}$`) }) });
const run = (page: Page, n: number) => page.locator(".run-list .pb-picture-card-face", { hasText: `Run ${n}` });
/** The captions of the Board's cards, in the page's order: "Run 2 | J = 0.3 | 14:24". */
const captions = (page: Page) =>
  board(page)
    .locator(".board-cell figcaption")
    .evaluateAll((all) =>
      all.map((e) => ["b", ".detail", "output"].map((s) => e.querySelector(s)?.textContent).join(" | ")),
    );

/** A run's card dragged out of the panel until the Board shows, and let go at `x`, `y` of the Board's cards; or not. */
async function drag(page: Page, n: number, to?: { x: number; y: number }) {
  await run(page, n).hover();
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 6 });
  await board(page).locator(".board-tabs-drop").waitFor();
  if (!to) return;
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
const note = (page: Page, title: string) => page.locator(".toast", { hasText: title });
const files = (page: Page) => page.evaluate(() => (window as unknown as { disk: Record<string, string> }).disk);
/** Waits until the server has a Board's file for which `is` holds. */
const written = (page: Page, is: string) =>
  page.waitForFunction(
    `(() => { const all = Object.keys(window.disk), text = (f) => window.disk[f] ?? ""; return ${is}; })()`,
  );

test("the Board takes the model's place, its cards as they were kept, and goes back", options, () =>
  onPage("?kept", async (page) => {
    await key(page).click();
    await card(page, "Runs 1, 2").locator(".pb-results canvas").waitFor();
    assert.deepEqual(await captions(page), [
      "Runs 1, 2 | Drive | 14:24",
      "Run 2 | J = 0.3 | 14:24",
      "Run 3 | J = 0.3 · d = 0.2 | 14:27",
    ]);
    const legend = card(page, "Runs 1, 2").locator(".fig-legend span");
    assert.deepEqual(await legend.allInnerTexts(), ["Run 1", "Run 2"]);
    // each card uses RunPlot's chips over the plot (+ opens the picker)
    assert.deepEqual(await card(page, "Run 3").locator(".chips .chip b").allInnerTexts(), ["load.w"]);
    // the plot's tools lie over its foot while the pointer is there
    const tools = card(page, "Run 3").locator(".pb-results-bar");
    assert.equal(await tools.evaluate((e) => getComputedStyle(e).opacity), "0");
    await card(page, "Run 3").locator(".pb-results").hover();
    await page.waitForFunction((e) => getComputedStyle(e as Element).opacity === "1", await tools.elementHandle());
    await page.mouse.move(700, 700);
    await page.waitForTimeout(400);
    await shot(page, "board");
    // a slim bar at its side goes back to the model
    await board(page)
      .getByRole("button", { name: /Simulate/ })
      .first()
      .click();
    await page.waitForFunction(() => !document.querySelector("[data-board]"));
    assert.equal(await key(page).getAttribute("aria-pressed"), "false");
  }),
);

test("a run dragged out of the panel is a card that keeps it; Show goes there, Undo takes it off", options, () =>
  onPage("", async (page) => {
    await drag(page, 1, { x: 200, y: 300 });
    await written(page, "all.length === 2");
    await note(page, "Run 1 added to Board 1").getByRole("button", { name: "Undo" }).click();
    await written(page, "!all.length"); // the Board that the drop made went with it
    // gone before the next drop: the kit's note of a drop has one id, and one that leaves takes the next with it
    await note(page, "Run 1 added to Board 1").waitFor({ state: "detached" });
    await drag(page, 3, { x: 200, y: 300 });
    // back at the model, with a note
    await note(page, "Run 3 added to Board 1").waitFor();
    assert.equal(await page.locator("[data-board]").count(), 0);
    await written(page, 'all.length === 2 && all.some((f) => f.endsWith(".json"))');
    const disk = await files(page);
    const [toml, copy] = [
      Object.keys(disk).find((f) => f.endsWith(".toml"))!,
      Object.keys(disk).find((f) => f.endsWith(".json"))!,
    ];
    assert.match(disk[toml], /kind = "run"\n/);
    assert.match(disk[toml], /model = "Drive"\n/);
    assert.match(disk[toml], /file = "Drive\.mo"\n/);
    assert.match(disk[toml], /pinned = "3@/);
    const { runs } = JSON.parse(disk[copy]);
    assert.deepEqual(
      [runs[0].run, runs[0].over, Object.keys(runs[0].series).sort()],
      [3, { J: 0.3, d: 0.2 }, ["load.phi", "load.w", "motor.i"]],
    );

    await page.getByRole("button", { name: "Show" }).click();
    await page.waitForSelector("[data-board]");
    assert.deepEqual(await captions(page), ["Run 3 | J = 0.3 · d = 0.2 | 14:27"]);
    // its run is deleted, and the card stays as it is
    await page.evaluate(() => (window as unknown as { drop: (n: number) => void }).drop(3));
    await card(page, "Run 3").locator(".pb-results canvas").waitFor();
    assert.deepEqual(await captions(page), ["Run 3 | J = 0.3 · d = 0.2 | 14:27"]);
  }),
);

test(
  "all the picked runs are dragged with one of them; the same ones in the same plot are there already",
  options,
  () =>
    onPage("", async (page) => {
      await run(page, 1).click();
      await run(page, 2).click({ modifiers: ["ControlOrMeta"] });
      await page.locator(".figure .run-diff").waitFor();
      await drag(page, 2, { x: 200, y: 300 });
      await note(page, "Runs 1, 2 added to Board 1").waitFor();
      await drag(page, 1, { x: 900, y: 300 });
      await note(page, "Runs 1, 2 is on Board 1 already").waitFor();
      // one that isn't picked comes alone
      await drag(page, 3, { x: 900, y: 300 });
      await note(page, "Run 3 added to Board 1").waitFor();
      await key(page).click();
      await card(page, "Runs 1, 2").locator(".fig-one").nth(2).waitFor();
      // a plot for each variable, and which colour is which run over them
      assert.deepEqual(await card(page, "Runs 1, 2").locator(".fig-name").allInnerTexts(), [
        "load.phi",
        "load.w",
        "motor.i",
      ]);
      assert.equal(await card(page, "Runs 1, 2").locator(".fig-legend").count(), 1);
      await page.waitForTimeout(400);
      await shot(page, "board-variables");
    }),
);

test("dragging the figure head adds its plotted run to the Board and returns to the open figure", options, () =>
  onPage("", async (page) => {
    await run(page, 2).click();
    const head = page.locator(".figure .panel-head");
    await head.waitFor();
    assert.equal(await head.getAttribute("draggable"), "true");
    await head.hover();
    await page.mouse.down();
    await page.mouse.move(180, 300, { steps: 6 });
    await board(page).locator(".board-tabs-drop").waitFor();
    await page.mouse.move(260, 300, { steps: 4 });
    await page.mouse.up();
    await note(page, "Run 2 added to Board 1").waitFor();
    // back at the diagram with Run 2 still open
    assert.equal(await page.locator("[data-board]").count(), 0);
    await page.locator(".figure .panel-head", { hasText: "Run 2" }).waitFor();
    await key(page).click();
    await card(page, "Run 2").locator(".pb-results canvas").waitFor();
    assert.deepEqual(await captions(page), ["Run 2 | J = 0.3 | 14:24"]);
  }),
);

test("Esc while a run is dragged: nothing is added, and the model shows again", options, () =>
  onPage("?kept", async (page) => {
    const before = await files(page);
    await drag(page, 1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[data-board]"));
    await page.mouse.up();
    assert.deepEqual(await files(page), before);
  }),
);

test("a card that is unpinned follows its model's newest run; pinned again, it keeps that one", options, () =>
  onPage("?kept", async (page) => {
    await key(page).click();
    await card(page, "Run 3").hover();
    await card(page, "Run 3")
      .getByRole("button", { name: /^Pinned: unpin Run 3 to show the newest run of Drive/ })
      .click();
    await card(page, "Newest run").locator(".pb-results canvas").waitFor();
    assert.equal((await captions(page))[2], "Newest run | Drive · Run 3 · J = 0.3 · d = 0.2 | 14:27");
    await written(page, '!text("heavier-load.toml").includes("3@") && !all.includes("heavier-load/c3.json")');
    await page.evaluate(() => (window as unknown as { run: (over: object) => void }).run({ d: 0.4 }));
    await card(page, "Newest run").getByText("Drive · Run 4 · d = 0.4").waitFor();
    await card(page, "Newest run").hover();
    await card(page, "Newest run")
      .getByRole("button", { name: /^Pin Newest run: keep this run when Drive runs again/ })
      .click();
    await card(page, "Run 4").waitFor();
    await written(page, 'text("heavier-load.toml").includes("4@") && all.includes("heavier-load/c3.json")');
    // another run: the other cards keep theirs, and so does this one
    await page.evaluate(() => (window as unknown as { run: () => void }).run());
    assert.deepEqual(
      (await captions(page)).map((c) => c.split(" | ")[0]),
      ["Runs 1, 2", "Run 2", "Run 4"],
    );
  }),
);

test("a Board card's chips add and remove variables with + and × and persist to the Board file", options, () =>
  onPage("?kept", async (page) => {
    await key(page).click();
    const c3 = card(page, "Run 3");
    await c3.locator(".pb-results canvas").waitFor();
    assert.deepEqual(await c3.locator(".chips .chip b").allInnerTexts(), ["load.w"]);
    await c3.locator("[data-add]").click();
    const picker = page.getByRole("dialog", { name: "Variables of the plot" });
    await picker.waitFor();
    await picker.locator('.var[title="motor.i"] input').check();
    await page.waitForTimeout(200);
    await shot(page, "board-runplot-picker");
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    assert.deepEqual(await c3.locator(".chips .chip b").allInnerTexts(), ["load.w", "motor.i"]);
    await written(page, 'text("heavier-load.toml").includes("motor.i")');
    await c3.getByRole("button", { name: "Take load.w out" }).click();
    assert.deepEqual(await c3.locator(".chips .chip b").allInnerTexts(), ["motor.i"]);
    await written(page, 'text("heavier-load.toml").includes(\'vars = ["motor.i"]\')');
    await page.waitForTimeout(300);
    await shot(page, "board-runplot");
  }),
);

test("an S or M card keeps its drawing: one line of names, the rest gathered at its end", options, () =>
  onPage("?kept&small", async (page) => {
    await key(page).click();
    const cards = ["Runs 1, 2", "Run 2", "Run 3"].map((name) => card(page, name));
    for (const c of cards) await c.locator(".u-over").first().waitFor();
    const five = ["load.w", "load.phi", "motor.i", "load.flange_b.tau", "controller.gain.y"];
    // 75, 100 and 125 %: a browser tab's interface scale is CSS zoom on the page, as the kit's applyScale sets it
    for (const zoom of [0.75, 1, 1.25]) {
      await page.evaluate((z) => {
        document.documentElement.style.zoom = String(z);
        document.documentElement.style.setProperty("--page-zoom", String(z));
      }, zoom);
      await page.mouse.move(2, 2);
      await page.waitForTimeout(600);
      for (const c of cards) {
        const screen = (await c.locator(".instrument > .screen").boundingBox())!;
        const drawing = (await c.locator(".u-over").first().boundingBox())!;
        assert.ok(
          drawing.height >= screen.height / 2,
          `${drawing.height} of ${screen.height} at ${zoom}: the drawing has half of the card`,
        );
        const line = await c.locator(".pb-names").evaluate((el) => {
          const shown = [...el.querySelectorAll(":scope > .chip:not(.add)")].filter((e) => !e.matches("[data-waits]"));
          return {
            rows: new Set(shown.map((e) => Math.round(e.getBoundingClientRect().top))).size,
            shown: shown.length,
            more: el.querySelector(".pb-names-more")?.textContent ?? "",
            title: el.getAttribute("title"),
          };
        });
        assert.equal(line.rows, 1, `the names are one line at ${zoom}`);
        const waiting = five.length - line.shown;
        assert.equal(line.more, waiting ? `and ${waiting} more` : "");
        assert.equal(line.title, waiting ? five.join(", ") : null);
      }
      assert.match((await cards[2].locator(".pb-names-more").textContent())!, /^and [2-4] more$/);
      await shot(page, `board-small-${zoom * 100}`);
    }
    await page.evaluate(() => {
      document.documentElement.style.zoom = "";
      document.documentElement.style.removeProperty("--page-zoom");
    });
    // under the pointer the line opens over the drawing: every name, its × and the +
    const small = cards[2];
    const gone = small.getByRole("button", { name: "Take controller.gain.y out" });
    assert.equal(await gone.evaluate((e) => getComputedStyle(e).opacity), "0");
    await small.locator(".chips .chip b").first().hover();
    for (const name of five) await small.locator(".chips .chip b", { hasText: name }).waitFor({ state: "visible" });
    assert.equal(await gone.evaluate((e) => getComputedStyle(e).opacity), "1");
    assert.equal(await small.locator("[data-add]").evaluate((e) => getComputedStyle(e).opacity), "1");
    await shot(page, "board-small-open");
    // and with the keyboard in it
    await page.mouse.move(2, 2);
    await page.waitForFunction((e) => getComputedStyle(e as Element).opacity === "0", await gone.elementHandle());
    await small.getByRole("button", { name: "Take load.w out" }).focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Take load.phi out");
    assert.equal(await gone.evaluate((e) => getComputedStyle(e).opacity), "1");
    await small.locator(".chips .chip b").first().hover();
    await gone.click();
    await written(page, '!text("heavier-load.toml").split("[[card]]").at(-1).includes("controller.gain.y")');
  }),
);

test("a pinned card that saw null before its copy landed recovers when Boards broadcasts", options, () =>
  onPage("?kept&lost", async (page) => {
    await key(page).click();
    await card(page, "Run 2")
      .getByText(
        "Its pinned copy is gone (.articula/boards/heavier-load/c2.json): unpin it to show the newest run of Drive",
      )
      .waitFor();
    // op_board_keep_pin finishes writing the pin file and pushes `boards`
    await page.evaluate(() =>
      (window as unknown as { landPin: (b: string, c: string, runs: number[]) => void }).landPin(
        "heavier-load",
        "c2",
        [2],
      ),
    );
    await card(page, "Run 2").locator(".pb-results canvas").waitFor();
    assert.equal((await captions(page))[1], "Run 2 | J = 0.3 | 14:24");
  }),
);

test("a card with nothing to draw says why: its copy is gone, or its model has no run", options, () =>
  onPage("?kept&lost", async (page) => {
    await key(page).click();
    await card(page, "Run 2")
      .getByText(
        "Its pinned copy is gone (.articula/boards/heavier-load/c2.json): unpin it to show the newest run of Drive",
      )
      .waitFor();
    for (const n of [1, 2, 3])
      await page.evaluate((n) => (window as unknown as { drop: (n: number) => void }).drop(n), n);
    await card(page, "Run 2").hover();
    await card(page, "Run 2")
      .getByRole("button", { name: /^Pinned: unpin Run 2/ })
      .click();
    await card(page, "Newest run")
      .getByText("No run of Drive yet: simulate it, and its newest run shows here")
      .waitFor();
    await card(page, "Newest run").hover();
    assert.equal(
      await card(page, "Newest run")
        .getByRole("button", { name: /^Nothing to pin/ })
        .isDisabled(),
      true,
    );
    await page.evaluate(() => (window as unknown as { run: () => void }).run());
    await card(page, "Newest run").locator(".pb-results canvas").waitFor();
  }),
);

test(
  "Ctrl Z on the Board brings a removed card back, wherever the focus is, and never reaches the model",
  options,
  () =>
    onPage("?kept", async (page) => {
      await page.evaluate(() => {
        const w = window as unknown as { heard: string[] };
        w.heard = [];
        window.addEventListener("keydown", (e) => e.key !== "Control" && w.heard.push(e.key));
      });
      const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
      await key(page).click();
      await card(page, "Run 2").hover();
      await card(page, "Run 2")
        .getByRole("button", { name: /^Remove/ })
        .click();
      await written(page, '!text("heavier-load.toml").includes("c2")');
      await key(page).focus();
      await page.keyboard.press("Control+z");
      await written(page, 'text("heavier-load.toml").includes("c2") && all.includes("heavier-load/c2.json")');
      assert.deepEqual(
        (await captions(page)).map((c) => c.split(" | ")[0]),
        ["Runs 1, 2", "Run 2", "Run 3"],
      );
      // nothing more to undo: the model under the Board isn't changed instead
      await page.keyboard.press("Control+z");
      assert.deepEqual(await heard(), []);
      await key(page).click();
      await page.keyboard.press("Control+z");
      assert.deepEqual(await heard(), ["z"]);
    }),
);
