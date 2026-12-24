// End to end in a browser (articula#566): one model in two windows. Ctrl Z in one takes back what was done in that one,
// and what the other has changed, deleted or set over it since stays, for the redo too. Needs the built page (npm run
// build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("twoWindows.test.ts", { omc: true });

const at = (x: number) => `annotation(Placement(transformation(extent = {{${x - 10}, -10}, {${x + 10}, 10}})))`;
const TWO = `model Two
  Modelica.Blocks.Sources.Constant one(k = 1) ${at(-70)};
  Modelica.Blocks.Math.Gain c(k = 2) ${at(0)};
  Modelica.Blocks.Math.Gain d(k = 3) ${at(70)};
equation
  connect(c.y, d.u);
end Two;
`;

const node = (page: Page, part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);

async function setK(page: Page, part: string, value: string) {
  await node(page, part).click();
  await page
    .getByRole("dialog", { name: `${part} parameters` })
    .locator("input")
    .first()
    .fill(value);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
}

test("Ctrl Z in one of two windows leaves what the other changed, and so does its redo (#566)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-two-");
  const file = path.join(tmp, "work", "Two.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TWO);
  const { page: mine, port, url, close } = await startApp(file, tmp);
  try {
    const omc = omcFrom(mine, port);
    /** Waits until the model says all of `says`, and none of `not`. */
    const model = async (what: string, says: string[], not: string[] = []) => {
      let text = "";
      const right = () => says.every((s) => text.includes(s)) && !not.some((s) => text.includes(s));
      for (let i = 0; i < 60 && !right(); i++) {
        await mine.waitForTimeout(250);
        text = (await omc("list(Two)")).replaceAll(/\s+/g, " ");
      }
      assert.ok(right(), `${what}: ${text}`);
      await mine.waitForTimeout(1000); // the canvas settles into one undo step
    };
    const theirs = await mine.context().newPage();
    await theirs.goto(url);
    for (const page of [mine, theirs]) await node(page, "one").waitFor({ timeout: 120_000 });
    await mine.waitForTimeout(1500); // the first layout settles

    await setK(theirs, "c", "7");
    await model("the other window's value", ["c(k = 7)"]);
    await node(theirs, "d").click({ position: { x: 16, y: 8 } });
    await theirs.keyboard.press("Delete");
    await model("the other window's Delete", ["c(k = 7)"], ["Gain d", "connect("]);

    await mine.bringToFront();
    const [still, moved] = ["{{-80, -10}, {-60, 10}}", "Constant one(k = 1)"];
    const box = (await node(mine, "one").boundingBox())!;
    await mine.mouse.move(box.x + box.width / 2, box.y + 8); // no connector there
    await mine.mouse.down();
    await mine.mouse.move(box.x + box.width / 2, box.y + 108, { steps: 8 });
    await mine.mouse.up();
    await model("moved", [moved, "c(k = 7)"], [still, "Gain d", "connect("]);
    assert.equal(await node(mine, "d").count(), 0, "this window shows the other's Delete");
    await mine.keyboard.press("ControlOrMeta+z");
    await model("undone", [still, "c(k = 7)"], ["Gain d", "connect("]);
    await mine.keyboard.press("ControlOrMeta+Shift+z");
    await model("redone", [moved, "c(k = 7)"], [still, "Gain d", "connect("]);

    // a value set here, and set over there since: it stays, and the window says so
    await setK(mine, "c", "8");
    await model("set here", ["c(k = 8)"]);
    await theirs.bringToFront();
    await setK(theirs, "c", "9");
    await model("set over it", ["c(k = 9)"]);
    await mine.bringToFront();
    await mine.locator(".react-flow__pane").click({ position: { x: 10, y: 10 } });
    await mine.keyboard.press("ControlOrMeta+z");
    await mine
      .locator(".stage")
      .getByText("Nothing to take back: it was changed elsewhere since")
      .waitFor({ timeout: 15_000 });
    await model("nothing taken back", ["c(k = 9)"], [still, "Gain d"]);
  } finally {
    await close();
  }
});
