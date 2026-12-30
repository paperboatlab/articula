// End to end in a browser: a window that starts on a folder finds the parts of the Modelica Standard Library in the
// Library, in Ctrl K and in quick add, with no reload. Until omc has read it the three say so; it is read on a
// connection of its own, so what else the window asks is answered meanwhile. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) with the library, and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("libraryStart.test.ts", { omc: true });
const PARTS = ["Revolute", "World", "SpeedSensor"]; // World has a class inside of it (#640)

test("a fresh start on a folder finds every part of the library, with no reload", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-libstart-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Tank.mo"),
    "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n",
  );
  const { page, url, close } = await startApp(work, tmp, { go: false });
  try {
    page.setDefaultTimeout(30_000);
    // the reading is held back until the test lets it go
    await page.addInitScript(() => {
      const { send } = WebSocket.prototype;
      let go = () => {};
      const held = new Promise<void>((done) => (go = done));
      Object.assign(window, { letGo: go });
      let own: WebSocket; // the window's own connection: the first that asks for anything
      WebSocket.prototype.send = function (data) {
        own ??= this;
        if (!String(data).includes('"load":true')) return send.call(this, data);
        Object.assign(window, { aside: this !== own });
        void held.then(() => send.call(this, data));
      };
    });
    await page.goto(url);
    await page.locator('.file-row[data-path$="/Tank.mo"]').waitFor({ timeout: 60_000 });
    const reading = "Reading the Modelica Standard Library…";
    const search = page.getByLabel("Search components");
    const cards = page.locator(".lib-cards-col");
    const rows = page.locator("#pb-search-list [role=option]");
    // by its name, which stands after its icon; its package follows
    const row = (part: string) =>
      rows
        .filter({ has: page.locator(".search-icon + span", { hasText: new RegExp(`^${part}\\s*Mechanics`) }) })
        .first();
    const errors = page.locator(".bar .badge.bad");

    // while it is read
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library").getByText(reading).waitFor();
    await search.fill("Revolute");
    await cards.getByText("Nothing matches “Revolute” yet").waitFor();
    assert.equal(await cards.locator(".library-card").count(), 0);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Revolute");
    await rows.filter({ hasText: reading }).waitFor();
    await page.keyboard.press("Escape");
    const aside = await page.evaluate(() => (window as unknown as { aside?: boolean }).aside);
    assert.equal(aside, true, "read on a connection of its own: what else the window asks is answered meanwhile");

    // read: all of it, in the Library that shows and in Ctrl K
    await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
    await page.locator(".library").getByText(reading).waitFor({ state: "detached", timeout: 60_000 });
    for (const part of PARTS) {
      await search.fill(part);
      await cards.locator(`b.card-name:text-is("${part}")`).first().waitFor();
    }
    const all = page.locator('.library [role="treeitem"]', { hasText: "Modelica" }).locator(".tree-num");
    assert.ok(Number(await all.first().innerText()) > 2000, `${await all.first().innerText()} parts`);
    for (const part of PARTS) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type(part);
      await row(part).waitFor();
      assert.equal(await rows.filter({ hasText: reading }).count(), 0);
      await page.keyboard.press("Escape");
    }
    assert.equal(await errors.count(), 0, "nobody asked for it: it leaves no errors on the Console's key");
    await search.fill("");
    await page.locator('.library [role="treeitem"] .tree-caret').first().click();
    await page.locator('.library [role="treeitem"]', { hasText: "Mechanics" }).waitFor();

    // with a model open, quick add
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator('.file-row[data-path$="/Tank.mo"]').dblclick();
    await page.getByRole("main", { name: "Tank" }).waitFor();
    await page.locator(".canvas").focus();
    for (const part of PARTS) {
      await page.keyboard.press("/");
      await page.keyboard.type(part);
      await row(part).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".canvas").focus();
    }
    assert.equal(await errors.count(), 0, "nor does the first model");
  } finally {
    await close();
  }
});

test("a start on a model leaves no number on the Console's key", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("articula-quiet-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n");
  const { page, close } = await startApp(file, tmp);
  try {
    page.setDefaultTimeout(60_000);
    await page.getByRole("main", { name: "Tank" }).waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library .tree-num").first().waitFor(); // the library is read
    await page.waitForTimeout(1000); // what omc said of it comes after the answer
    assert.equal(await page.locator(".bar .badge.bad").count(), 0, "omc finds no package index: no fault of the model");
  } finally {
    await close();
  }
});
