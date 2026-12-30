// A part's row in Ctrl K and quick add has the part's own icon, and the highlighted row's line of help its drawing. Only
// the rows in view are asked for, each class once, one at a time, and only while nothing is typed and nothing else that
// the window asked for is on its way. The built page (npm run build) against tank.ts's stand-in for the server. Needs a Chrome or Chromium;
// skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const BARE = "Modelica.Blocks.Math.Bare"; // a class without an icon
const WIDGETS = Array.from({ length: 60 }, (_, i) => `Modelica.Blocks.Sources.Widget${String(i).padStart(2, "0")}`);

/** A class's icon as the server's `icon` op says it: a box between two pins. */
const icon = (cls: string) =>
  cls === BARE
    ? { icon: { g: [] }, art: [], connectors: {} }
    : {
        icon: {
          g: [{ t: "rect", x: 10, y: 25, w: 80, h: 50 }],
          ports: [
            { id: "p", class: "Pin", side: "left", at: 50 },
            { id: "n", class: "Pin", side: "right", at: 50, variant: "filled" },
            // a part has no such port until a parameter makes it
            { id: "heatPort", class: "Pin", side: "bottom", at: 50, if: "useHeatPort" },
          ],
        },
        art: [
          {
            extent: [-100, -100, 100, 100],
            g: [
              {
                t: "Rectangle",
                extent: [-70, -30, 70, 30],
                lineColor: [0, 0, 255],
                fillColor: [255, 255, 255],
                fillPattern: "Solid",
              },
            ],
          },
        ],
        connectors: { Pin: { kind: "acausal", handle: "square", size: 8, weight: 1.2 } },
      };

/** Tank open on a server whose library has the parts above. `asked`: the parts whose icons were asked for (the window asks
 *  for Tank's own too); `held`: the ops it leaves unanswered until `answer`, of the icons the parts' alone. */
async function open(page: Page) {
  const asked: string[] = [];
  const held = new Set<string>();
  const unanswered: { id: number; op: string; class?: string }[] = [];
  let server: WebSocketRoute | undefined;
  const answerOf = (m: { op: string; class?: string }) =>
    m.op === "parts" ? { names: [...WIDGETS, BARE] } : m.op === "icon" ? icon(m.class!) : reply(m);
  await openTank(
    page,
    dist,
    (m) => {
      const q = m as { id: number; op: string; class?: string };
      const part = q.op === "icon" && q.class!.startsWith("Modelica.");
      if (part) asked.push(q.class!);
      if (!held.has(q.op) || (q.op === "icon" && !part)) return answerOf(q);
      unanswered.push(q);
      return HELD;
    },
    "",
    (ws) => (server ??= ws),
  );
  const answer = (op: string) => {
    held.delete(op);
    for (const q of unanswered.splice(0)) server!.send(JSON.stringify({ id: q.id, ok: true, result: answerOf(q) }));
  };
  return { asked, held, unanswered, answer };
}

const rows = (page: Page) => page.locator('.search-row[id^="pb-search-Modelica."]');
const row = (page: Page, cls: string) => page.locator(`[id="pb-search-${cls}"]`);

/** The parts whose rows show in the list just now, any of each. */
const inView = (page: Page) =>
  page.locator(".search-list").evaluate((list) => {
    const box = list.getBoundingClientRect();
    return [...list.querySelectorAll('.search-row[id^="pb-search-Modelica."]')]
      .filter((r) => {
        const b = r.querySelector(".part-mark")!.getBoundingClientRect();
        return b.bottom > box.top && b.top < box.bottom;
      })
      .map((r) => r.id.slice("pb-search-".length));
  });

/** Resolves once `asked` has not grown for half a second. */
async function settled(page: Page, asked: string[]) {
  for (let n = -1; n !== asked.length; ) {
    n = asked.length;
    await page.waitForTimeout(500);
  }
}

test("a part's row has its own icon and the highlighted one its drawing; rows out of view aren't asked for", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const { asked } = await open(page);

    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".search input").fill("widget");
    await row(page, WIDGETS[0]).locator(".part-mark .icon-art").waitFor();
    await settled(page, asked);
    const first = await inView(page);
    assert.ok((await rows(page).count()) > 3 * first.length, "the search found many more than show");
    assert.deepEqual([...asked].sort(), [...first].sort(), "asked for the rows in view and no others");
    for (const cls of first) assert.equal(await row(page, cls).locator(".part-mark .icon-art").count(), 1, cls);
    // what is drawn fills the row's place, not the plate with its margin: this box, wider than high, goes across it
    const shape = row(page, WIDGETS[0]).locator(".part-mark .icon-art rect");
    const drawn = (await shape.boundingBox())!;
    assert.ok(drawn.width > 23 && drawn.width < 25 && drawn.height <= 22, `${drawn.width} by ${drawn.height}`);
    assert.equal(await shape.evaluate((e) => getComputedStyle(e).strokeWidth), "1px");

    // the highlighted row's drawing: the icon and the ports a new part has, by name
    const drawing = page.locator(".search-help-drawing .part-drawing");
    await drawing.locator(".icon-art").waitFor();
    assert.deepEqual(await drawing.locator(".part-port").allTextContents(), ["p", "n"]);
    const plate = (await drawing.locator(".plate").boundingBox())!;
    assert.deepEqual([plate.width, plate.height], [64, 56], "the plate the canvas and Simplicial's search draw");
    await shot(page, "search-icons");

    // down the list and back: the new rows are asked for, none twice
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowDown");
    await row(page, WIDGETS[20]).locator(".part-mark .icon-art").waitFor();
    const at = (await row(page, WIDGETS[20]).boundingBox())!;
    const art = (await row(page, WIDGETS[20]).locator(".part-mark .icon-art").boundingBox())!;
    assert.ok(
      art.y >= at.y && art.y + art.height <= at.y + at.height,
      `the icon goes with its row: ${art.y} of ${at.y}`,
    );
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowUp");
    await page.locator(".search input").fill("widget0");
    await page.locator(".search input").fill("widget");
    await settled(page, asked);
    assert.equal(asked.length, new Set(asked).size, `asked twice: ${asked}`);
    assert.ok(asked.length < WIDGETS.length, "never all of them");

    // a class without an icon keeps the library's mark, in its row and in the drawing
    await page.locator(".search input").fill("bare");
    await drawing.locator(".pb-icon").waitFor();
    assert.equal(await row(page, BARE).locator(".part-mark .pb-icon").count(), 1);
    assert.equal(await row(page, BARE).locator(".part-mark .icon-art").count(), 0);

    // quick add has the same, from what is kept
    await page.keyboard.press("Escape");
    const before = asked.length;
    await page.locator(".canvas").focus();
    await page.keyboard.press("/");
    await page.locator(".search input").fill("widget00");
    await row(page, WIDGETS[0]).locator(".part-mark .icon-art").waitFor();
    await drawing.locator(".icon-art").waitFor();
    assert.equal(asked.length, before, "nothing is asked again");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("icons wait for a check on its way and for a pause in typing, one at a time; no row moves as its icon comes", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { asked, held, unanswered, answer } = await open(page);
    const until = async (ok: () => boolean) => {
      for (const end = Date.now() + 10_000; !ok(); await page.waitForTimeout(20)) assert.ok(Date.now() < end);
    };

    held.add("check_model");
    await page.keyboard.press("ControlOrMeta+Shift+c");
    await until(() => unanswered.some((q) => q.op === "check_model"));
    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".search input").fill("widget");
    await row(page, WIDGETS[0]).waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(asked, [], "no icon is asked for while the check is on its way");

    const boxes = () => rows(page).evaluateAll((all) => all.slice(0, 7).map((r) => r.getBoundingClientRect().toJSON()));
    const without = await boxes();
    held.add("icon");
    // typing that goes on: none is asked under it, the check answered or not
    const typing = await page.evaluate(() => {
      const type = () => document.querySelector(".search input")!.dispatchEvent(new Event("input", { bubbles: true }));
      type();
      return window.setInterval(type, 40);
    });
    answer("check_model");
    await page.waitForTimeout(500);
    assert.deepEqual(asked, [], "no icon is asked while somebody types");
    await page.evaluate((id) => clearInterval(id), typing);
    await until(() => asked.length > 0);
    await page.waitForTimeout(500);
    assert.equal(asked.length, 1, "one at a time: the next waits for the answer");

    answer("icon");
    for (const cls of await inView(page)) await row(page, cls).locator(".part-mark .icon-art").waitFor();
    assert.deepEqual(await boxes(), without, "a row stands where it stood");
  } finally {
    await browser.close();
  }
});
