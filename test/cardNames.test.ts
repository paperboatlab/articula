// In a browser: a part's card in the Library has its name whole beside a long library's name, and a list of one library's
// parts doesn't say that name again on every card. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage, tempDir } from "./browser.ts";

test("a card's name is whole; the library's name takes what is left, and goes from that library's own list", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-card-names-");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 620, height: 640 } });
    await page.goto(await buildPage("cardNames", dir));
    const cards = page.locator(".library-card");
    const names = () => cards.locator("b.card-name").allInnerTexts();
    // a name is whole where its box is as wide as its letters, and the box is inside its card
    const cut = () =>
      cards.locator("b.card-name").evaluateAll(
        (all) =>
          all.filter((b) => {
            const card = b.closest(".library-card")!.getBoundingClientRect();
            return b.scrollWidth > b.clientWidth || b.getBoundingClientRect().right > card.right;
          }).length,
      );

    await page.getByRole("tree", { name: "Packages" }).locator('.tree-name:text-is("PaperboatHardware")').click();
    await cards.nth(1).waitFor({ timeout: 30_000 });
    await shot(page, "card-names-own");
    assert.deepEqual(await names(), ["ArduinoUnoR3", "DistanceSensor"]);
    assert.equal(await cut(), 0);
    assert.equal(await cards.locator(".card-badge").count(), 0, "the list says whose parts these are");
    assert.deepEqual(await cards.locator(".card-sub").allInnerTexts(), ["Parts"]);
    // a card is still found by its whole class where no line under the name says it
    assert.equal(
      await cards.filter({ has: page.getByTitle("PaperboatHardware.ArduinoUnoR3", { exact: true }) }).count(),
      1,
    );

    // a search of every library says each card's
    await page.getByRole("button", { name: "Close components" }).click();
    await page.getByRole("searchbox", { name: "Search components" }).fill("sensor");
    await cards.locator('b.card-name:text-is("PotentialSensor")').waitFor();
    await shot(page, "card-names-search");
    assert.deepEqual((await names()).sort(), ["DistanceSensor", "PotentialSensor"]);
    assert.equal(await cut(), 0);
    assert.deepEqual((await cards.locator(".card-badge").allInnerTexts()).length, 2);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
