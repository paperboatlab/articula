// The Boards of a shared hub are everybody's: what one drags onto a Board is there for the others at once, with whose
// run it is, and any of them takes it off again, for all. Needs: the app shared (share/), the server's guest rules, live
// text, and kept runs (server/src/kept.hpp).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot } from "../browser.ts";
import { cards } from "../run-cards.ts";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { openText, until } from "./text.ts";

const board = (page: Page) => page.locator(".board-layer-board");
const card = (page: Page) => board(page).locator(".board-cell", { has: page.getByText("Run 1", { exact: true }) });

test("a run that one drags onto a Board is there for the others, and goes for all when one takes it off", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 300_000,
}, async (t) => {
  const hub = await threeInAHub({ execute: true });
  t.after(() => hub.close());
  const [ada, ben] = hub.people;
  await openText(ada.page, "Pendulum.mo");
  await openText(ben.page, "Pendulum.mo");
  await ada.page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
  assert.ok(await until(async () => (await cards(ada.page)).length === 1, 120_000), "Ada's run");
  await ada.page.locator(".run-list .pb-picture-card-face", { hasText: "Run 1" }).hover();
  await ada.page.mouse.down();
  await ada.page.mouse.move(600, 400, { steps: 6 });
  await board(ada.page).locator(".board-tabs-drop").waitFor();
  await ada.page.mouse.move(300, 300, { steps: 4 });
  await ada.page.mouse.up();
  await ada.page.locator(".toast", { hasText: "Run 1 added to Board 1" }).waitFor();

  // Ben's Board has it, drawn, and says whose it is
  await ben.page.keyboard.press("Alt+b");
  await card(ben.page).locator(".pb-plot2d canvas").waitFor();
  assert.match(await card(ben.page).locator("figcaption").innerText(), /Ada/);
  await ada.page.keyboard.press("Alt+b");
  await card(ada.page).locator(".pb-plot2d canvas").waitFor();
  assert.doesNotMatch(await card(ada.page).locator("figcaption").innerText(), /Ada/, "her own isn't named after her");
  await shot(ben.page, "shared-board");

  await card(ben.page).hover();
  await card(ben.page)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await card(ada.page).waitFor({ state: "detached" });
  assert.deepEqual([...ada.errors, ...ben.errors], []);
});
