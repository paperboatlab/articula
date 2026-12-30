// The model's own graphics on the diagram, a text, a rectangle and a line: selected with the parts' frame by what is
// drawn of them, moved, resized by the squares at their corners, reworded by a double-click, deleted, and in Fit to
// view. An example's are only selected. Needs a Chrome or Chromium (set CHROME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { ArtGraphic } from "../src/model/types.ts";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

/** A page with the diagram drawn, and where a place of it, in its units, is on the screen by now. */
async function diagram(
  run: (page: Page, at: (x: number, y: number) => Promise<[number, number]>) => Promise<void>,
  hash = "",
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-drawings-"));
  const browser = await launch();
  try {
    const url = await buildPage("drawings", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url + hash);
    await page.locator('.react-flow__node[data-id="b"]').waitFor();
    await page.waitForTimeout(500); // the view is fitted once
    await run(page, async (x, y) =>
      page.evaluate(
        ([px, py]) => {
          const flow = document.querySelector<HTMLElement>(".react-flow")!.getBoundingClientRect();
          const { a, e, f } = new DOMMatrix(
            getComputedStyle(document.querySelector(".react-flow__viewport")!).transform,
          );
          return [flow.x + px * a + e, flow.y + py * a + f] as [number, number];
        },
        [x * 2, -y * 2] as const,
      ),
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const graphics = (page: Page) => page.evaluate(() => window.graphics());
const settle = (page: Page) => page.waitForTimeout(150);

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 5 });
  await page.mouse.move(...to, { steps: 5 });
  await page.mouse.up();
  await settle(page);
}

test(
  "a text, a rectangle and a line of the diagram are selected, moved, resized, reworded and deleted there",
  {
    skip: skipPage,
    timeout: 180_000,
  },
  () =>
    diagram(async (page, at) => {
      // Fit to view has the text that stands far away, too
      const far = (await page.locator(".diagram-art text", { hasText: "Far away" }).boundingBox())!;
      assert.ok(far.x > 0 && far.x + far.width < 900 && far.y > 0 && far.y + far.height < 600, JSON.stringify(far));

      // the rectangle by its line: the same frame as a part has, and no dialog of a part
      await page.mouse.click(...(await at(-100, 0)));
      await settle(page);
      assert.deepEqual((await graphics(page)).selection, ["drawing:0"]);
      const outline = (sel: string) => page.locator(sel).evaluate((e) => getComputedStyle(e).outline);
      const frame = await outline(".diagram-frame");
      assert.equal(await page.locator(".wire-bend").count(), 4);
      await shot(page, "drawing-selected");
      // the empty middle of it is the diagram's still
      await page.mouse.click(...(await at(0, 15)));
      assert.deepEqual((await graphics(page)).selection, []);
      // … and one with a fill is taken by that
      await page.mouse.click(...(await at(150, 30)));
      assert.deepEqual((await graphics(page)).selection, ["drawing:1"]);
      await page.mouse.click(...(await at(0, 0)));
      assert.deepEqual((await graphics(page)).selection, ["b"]);
      await page.waitForTimeout(400); // the frame of a part fades in
      assert.equal(await outline(".compact-block.selected .plate"), frame);

      // moved: by the grid's half steps
      await drag(page, await at(-100, 0), await at(-89, 21));
      assert.deepEqual((await graphics(page)).g[0]!.origin, [10, 20]);
      // a press that hardly moves leaves it where it was, and shows it there
      const box = () =>
        page.locator('.react-flow__node[data-id="drawing:3"]').evaluate((e) => (e as HTMLElement).style.transform);
      const [stood, line] = [await box(), await at(30, -40)];
      await drag(page, line, [line[0] + 1, line[1]]);
      assert.equal((await graphics(page)).g[3]!.origin, undefined);
      assert.equal(await box(), stood);

      // a corner of the text's box, and an end of the line
      await page.mouse.click(...(await at(0, 40)));
      await drag(page, await at(60, 30), await at(80, 20));
      assert.deepEqual((await graphics(page)).g[2]!.extent, [-60, 50, 80, 20]);
      await page.mouse.click(...(await at(30, -40)));
      assert.equal(await page.locator(".wire-bend").count(), 2);
      await drag(page, await at(60, -40), await at(60, -20));
      assert.deepEqual((await graphics(page)).g[3]!.points, [
        [-60, -40],
        [60, -20],
      ]);

      // a double-click on the text: Enter keeps the new words, Escape the old ones
      const field = page.getByRole("textbox", { name: "Text on the diagram" });
      await page.mouse.dblclick(...(await at(10, 35)));
      await field.waitFor();
      await shot(page, "drawing-reworded");
      await field.fill("The tank");
      // the Enter that takes an input method's spelling is the word's
      await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      await page.waitForTimeout(300);
      assert.equal(await field.count(), 1);
      await field.press("Enter");
      await field.waitFor({ state: "detached" });
      assert.equal((await graphics(page)).g[2]!.text, "The tank");
      await page.mouse.dblclick(...(await at(10, 35)));
      await field.fill("Nothing");
      await field.press("Escape");
      await field.waitFor({ state: "detached" });
      assert.equal((await graphics(page)).g[2]!.text, "The tank");
      assert.deepEqual((await graphics(page)).opened, ["b"]);

      // Ctrl S takes what is typed and saves it; so it does after Enter, before the model has the new words
      const saved = () => page.evaluate(() => window.saved);
      await page.evaluate(() => (window.slow = 600));
      await page.mouse.dblclick(...(await at(10, 35)));
      await field.fill("The pump");
      await field.press("ControlOrMeta+s");
      await field.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      assert.deepEqual(await saved(), ["The pump"]);
      await page.mouse.dblclick(...(await at(10, 35)));
      await field.fill("The tank");
      await field.press("Enter");
      await page.keyboard.press("ControlOrMeta+s");
      await field.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      assert.deepEqual(await saved(), ["The pump", "The tank"]);
      await page.evaluate(() => (window.slow = 0));

      // T, then a click on the plate: it goes there, and is the one selected
      await page.getByRole("button", { name: "Text on the diagram", exact: true }).click();
      // while a tool is chosen the canvas shows a crosshair, and a press goes through what is drawn already
      const armed = () =>
        page.evaluate(() => [
          getComputedStyle(document.querySelector(".react-flow__pane")!).cursor,
          getComputedStyle(document.querySelector(".diagram-press *")!).pointerEvents,
        ]);
      assert.deepEqual(await armed(), ["crosshair", "none"]);
      await page.mouse.click(...(await at(150, 30)));
      await settle(page);
      assert.notEqual((await armed())[0], "crosshair");
      assert.equal((await graphics(page)).g.length, 6);
      assert.deepEqual((await graphics(page)).selection, ["drawing:5"]);

      // Delete takes the ones selected, and no part
      await page.mouse.click(...(await at(150, 10)));
      await page.keyboard.down("Control");
      await page.mouse.click(...(await at(0, -30)));
      await page.keyboard.up("Control");
      assert.deepEqual((await graphics(page)).selection, ["drawing:1", "drawing:3"]);
      await page.keyboard.press("Delete");
      await settle(page);
      assert.deepEqual(
        (await graphics(page)).g.map((g) => g.text ?? g.t),
        ["Rectangle", "The tank", "Far away", "A note"],
      );
    }),
);

test(
  "a text typed on the diagram stays until Enter, Escape or a press elsewhere, whatever arrives meanwhile",
  {
    skip: skipPage,
    timeout: 180_000,
  },
  () =>
    diagram(async (page, at) => {
      const field = page.getByRole("textbox", { name: "Text on the diagram" });
      const all = async () => (await graphics(page)).g;
      const words = async () => (await all()).map((g) => g.text ?? g.t);
      /** What another window or program wrote of the graphics, as this one reads it; null: a reading that has none. */
      const theirs = async (g: ArtGraphic[] | null) => {
        await page.evaluate((to) => window.theirs(to), g);
        await settle(page);
      };
      const open = async (x: number, y: number) => {
        await page.mouse.dblclick(...(await at(x, y)));
        await field.waitFor();
      };
      const stays = async (value: string) => {
        assert.equal(await field.inputValue({ timeout: 1000 }), value);
        assert.ok(await field.evaluate((e) => e === document.activeElement), "typed in still");
      };
      const moved = (place: number) => async (origin: [number, number]) =>
        theirs((await all()).map((one, i) => (i === place ? { ...one, origin } : one)));

      await open(0, 40);
      await page.keyboard.type("The pu");
      // moved, and the field with it
      await moved(2)([0, 40]);
      await stays("The pu");
      const box = (await field.boundingBox())!;
      const middle = await at(0, 80);
      assert.ok(Math.abs(box.y + box.height / 2 - middle[1]) < 4, JSON.stringify({ box, middle }));
      // one drawn before it, so that it is at another place in the list
      await theirs([{ t: "Rectangle", extent: [-90, 90, -70, 80] }, ...(await all())]);
      await stays("The pu");
      // a reading of the class that has no graphics, and the next one that has them
      const had = await all();
      await theirs(null);
      await stays("The pu");
      await theirs(had);
      await page.keyboard.type("mp");
      await stays("The pump");
      await field.press("Enter");
      await field.waitFor({ state: "detached" });
      assert.deepEqual(await words(), ["Rectangle", "Rectangle", "Rectangle", "The pump", "Line", "Far away"]);

      // worded by another while nothing is typed here: a press elsewhere leaves theirs
      await open(0, 80);
      await theirs((await all()).map((one, i) => (i === 3 ? { ...one, text: "Their tank" } : one)));
      await stays("The pump");
      await page.mouse.click(...(await at(-150, -80)));
      await field.waitFor({ state: "detached" });
      assert.equal((await words())[3], "Their tank");
      // … and with something typed, what is typed, on the diagram as on a part
      for (const [typed, where] of [
        ["The vessel", [-150, -80]],
        ["The drum", [0, 0]],
      ] as const) {
        await open(0, 80);
        await page.keyboard.type(typed);
        await page.mouse.click(...(await at(where[0], where[1])));
        await field.waitFor({ state: "detached" });
        assert.equal((await words())[3], typed);
      }

      // taken away by another: the field stays, and Enter says that there is nothing to word
      await open(0, 80);
      await page.keyboard.type("Too late");
      const without = (await all()).filter((_, i) => i !== 3);
      await theirs(without);
      await stays("Too late");
      await field.press("Enter");
      await field.waitFor({ state: "detached" });
      assert.deepEqual(await all(), without);
      // (a press on the diagram says "": nothing)
      assert.deepEqual(await page.evaluate(() => window.said.filter(Boolean)), [
        "Nothing changed: that drawing isn't in the text any more",
      ]);
    }),
);

test("a part and a graphic chosen together move together", { skip: skipPage, timeout: 180_000 }, () =>
  diagram(async (page, at) => {
    await page.mouse.click(...(await at(0, 0)));
    await page.keyboard.down("Control");
    await page.mouse.click(...(await at(0, 40)));
    await page.keyboard.up("Control");
    assert.deepEqual((await graphics(page)).selection, ["b", "drawing:2"]);
    assert.equal(await page.locator(".wire-bend").count(), 0, "squares are for one alone");
    await drag(page, await at(0, 40), await at(21, 62));
    const { g, part } = await graphics(page);
    assert.deepEqual([part.x, part.y], [40, -40]);
    assert.deepEqual(g[2]!.origin, [20, 20]);
  }),
);

test("an example's graphics are selected and not changed, and those without words of their own only drawn", {
  skip: skipPage,
  timeout: 180_000,
}, async () => {
  await diagram(async (page, at) => {
    await page.mouse.click(...(await at(0, 40)));
    assert.deepEqual((await graphics(page)).selection, ["drawing:2"]);
    assert.equal(await page.locator(".diagram-frame").count(), 1);
    assert.equal(await page.locator(".wire-bend").count(), 0);
    await page.mouse.dblclick(...(await at(0, 40)));
    assert.equal(await page.getByRole("textbox", { name: "Text on the diagram" }).count(), 0);
    await drag(page, await at(0, 40), await at(40, 40));
    assert.equal((await graphics(page)).g[2]!.origin, undefined);
  }, "#example");
  await diagram(async (page, at) => {
    await page.mouse.click(...(await at(0, 40)));
    assert.deepEqual((await graphics(page)).selection, []);
    assert.equal(await page.locator(".diagram-art text").count(), 2);
  }, "#fixed");
});

test("the parts of an opened diagram show where they stay: a click on one right away is on it", {
  skip: skipPage,
  timeout: 180_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-fitted-"));
  const browser = await launch();
  try {
    const url = await buildPage("drawings", dir);
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    // every place the part is drawn at, frame by frame
    await page.addInitScript(() => {
      const places = new Set<string>();
      const look = () => {
        const part = document.querySelector('.react-flow__node[data-id="b"]');
        if (part && getComputedStyle(part).visibility === "visible") {
          const { x, y, width } = part.getBoundingClientRect();
          places.add([x, y, width].map(Math.round).join(" "));
        }
        requestAnimationFrame(look);
      };
      look();
      Object.assign(window, { places });
    });
    await page.goto(url);
    await page.locator('.react-flow__node[data-id="b"]').waitFor();
    await page.waitForTimeout(500);
    const places = await page.evaluate(() => [...(window as unknown as { places: Set<string> }).places]);
    assert.equal(places.length, 1, places.join(", "));
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
