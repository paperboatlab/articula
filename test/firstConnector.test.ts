// End to end in a browser: the first part put on an empty diagram goes by its place in the view, whose middle is the
// model's, so a connector dropped at the left stands at the left of the icon. Needs the built page and server, omc and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("firstConnector.test.ts", { omc: true });

test("a connector dropped at the left of an empty diagram stands at the left of the model's icon", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-first-connector-");
  const file = path.join(tmp, "work", "Empty.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "model Empty\nend Empty;\n");
  const { page, port, close } = await startApp(file, tmp);
  try {
    page.setDefaultTimeout(120_000);
    const canvas = page.locator(".canvas");
    await canvas.waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library .tree-num").first().waitFor();
    const row = (name: string) =>
      page
        .locator('.library [role="treeitem"]')
        .filter({ has: page.locator(`.tree-name:text-is("${name}")`) })
        .first();
    for (const name of ["Modelica", "Blocks"]) await row(name).locator(".tree-caret").click();
    await row("Interfaces").locator(".tree-name").click();
    const card = page
      .locator(".lib-cards-col .library-card")
      .filter({ has: page.locator('b.card-name:text-is("RealInput")') });
    const view = (await canvas.boundingBox())!;
    const drop = { x: 60, y: view.height / 2 - 30 };
    await card.dragTo(canvas, { targetPosition: drop });
    const node = page.locator(".react-flow__node").first();
    await node.waitFor();
    // where it was let go
    const stands = (await node.boundingBox())!;
    assert.ok(Math.abs(stands.x + stands.width / 2 - view.x - drop.x) < 30, "across");
    assert.ok(Math.abs(stands.y + stands.height / 2 - view.y - drop.y) < 30, "down");
    await shot(page, "first-connector");
    const omc = omcFrom(page, port);
    const [, x] = /origin ?= ?\{(-?[\d.]+),/.exec(await omc("list(Empty)")) ?? [];
    assert.ok(Number(x) < 0, `left of the model's middle: ${x}`);
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    const pin = page.locator(".icon-port title");
    await pin.first().waitFor({ state: "attached" });
    assert.match((await pin.allTextContents()).join("; "), /^\w+ · left \d+$/);
  } finally {
    await close();
  }
});
