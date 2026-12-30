// End to end in a browser: the Modelica Standard Library's examples, interfaces and types are found in the Library and
// in Ctrl K and opened read-only, and none is placed on a diagram (#170). Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) with the library, and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("libraryExamples.test.ts", { omc: true });

test("an example is opened from the Library and from Ctrl K, and dragged onto a diagram only says so", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-examples-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), "model Tank\nend Tank;\n");
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    page.setDefaultTimeout(60_000);
    await page.getByRole("main", { name: "Tank" }).waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library .tree-num").first().waitFor(); // the library is read
    const row = (name: string) =>
      page
        .locator('.library [role="treeitem"]')
        .filter({ has: page.locator(`.tree-name:text-is("${name}")`) })
        .first();
    const cards = page.locator(".lib-cards-col");
    const card = (name: string) =>
      cards.locator(".library-card").filter({ has: page.locator(`b.card-name:text-is("${name}")`) });
    const words = (all: string[]) => all.map((t) => t.replace(/\s+/g, " ").trim());

    // a package's cards are its parts, as before
    for (const name of ["Modelica", "Electrical", "Analog"]) await row(name).locator(".tree-caret").click();
    await row("Analog").locator(".tree-name").click();
    await cards.locator(".library-card").first().waitFor();
    assert.equal(await card("ChuaCircuit").count(), 0);

    // its Examples have a row of their own: opened, not added
    await row("Examples").locator(".tree-name").click();
    const chua = card("ChuaCircuit");
    await chua.waitFor();
    assert.equal(await chua.getByRole("button", { name: /^Add/ }).count(), 0, "no Add on an example");
    assert.match((await chua.getAttribute("title"))!, /^Double-click to open \(read-only\)\n/);
    await chua.scrollIntoViewIfNeeded(); // a menu closes when its list scrolls under it
    await chua.getByRole("button", { name: "More for ChuaCircuit" }).click();
    const menu = page.getByRole("menu", { name: "ChuaCircuit" });
    await menu.waitFor();
    assert.deepEqual(words(await menu.getByRole("menuitem").allInnerTexts()), [
      "Open (read-only) double-click",
      "Duplicate into the workspace…",
      "Extend into a new model…",
      "Documentation",
      "Copy name",
    ]);
    await page.keyboard.press("Escape");

    // dragged onto the diagram: it says why nothing came, and the model is as it was
    await chua.dragTo(page.locator(".canvas"));
    await page.getByText("ChuaCircuit isn't a part to place: double-click it in the Library to open it").waitFor();
    assert.equal(await page.locator(".react-flow__node").count(), 0);
    assert.equal(fs.readFileSync(path.join(work, "Tank.mo"), "utf8"), "model Tank\nend Tank;\n");

    // double-click opens it, read-only
    await chua.dblclick();
    await page.getByRole("region", { name: "ChuaCircuit, read-only" }).waitFor();

    // an interface is found by the Library's search and offers Extend
    await page.getByLabel("Search components").fill("OnePort");
    await cards.getByRole("button", { name: "Search everywhere" }).click(); // not in the package that is chosen
    const onePort = card("OnePort").first();
    await onePort.scrollIntoViewIfNeeded();
    await onePort.getByRole("button", { name: "More for OnePort" }).click();
    await page.getByRole("menuitem", { name: "Extend into a new model…" }).waitFor();
    await page.keyboard.press("Escape");

    // Ctrl K: under Classes, opened by Enter
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("CauerLowPassAnalog");
    const found = page.locator("#pb-search-list [role=option]", { hasText: "CauerLowPassAnalog" }).first();
    await found.waitFor();
    await page.locator("#pb-search-list .search-group", { hasText: "Classes" }).waitFor();
    await found.click();
    await page.getByRole("region", { name: "CauerLowPassAnalog, read-only" }).waitFor();
  } finally {
    await close();
  }
});
