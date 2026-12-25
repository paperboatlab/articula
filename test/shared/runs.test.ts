// The runs of a shared hub are everybody's: who comes after them sees their cards, by whom and with what, and each stays
// after a reload; one that somebody pins is pinned for all, and one that somebody deletes goes for all, until Undo.
// Needs: the app shared (share/), the server's guest rules, live text, and kept runs (server/src/kept.hpp).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot } from "../browser.ts";
import { cards, pin, pinned, press } from "../run-cards.ts";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { openText, until } from "./text.ts";

const simulate = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
const has = async (page: Page, runs: string[], what: string) =>
  assert.ok(
    await until(async () => JSON.stringify(await cards(page)) === JSON.stringify(runs), 120_000),
    `${what}: ${JSON.stringify(await cards(page))}`,
  );
const figure = (page: Page, run: number) => page.getByRole("region", { name: `Run ${run}`, exact: true });

test("the runs are there for who comes later, and after a reload", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 300_000,
}, async (t) => {
  const hub = await threeInAHub({ execute: true });
  t.after(() => hub.close());
  const [ada, ben, cleo] = hub.people;
  await openText(ada.page, "Pendulum.mo");
  await openText(ben.page, "Pendulum.mo");
  await simulate(ada.page);
  await has(ben.page, ["Run 1 · Ada · as the model"], "Ada's run in Ben's window");
  await figure(ada.page, 1).waitFor();
  assert.equal(await figure(ben.page, 1).count(), 0, "Ada's run opens no figure in Ben's window");
  // Ada pins hers: it is pinned for each of them, and stays above the newer ones
  await pin(ada.page, 1);
  assert.ok(await until(async () => (await pinned(ben.page))[0] === "Run 1", 60_000), "pinned in Ben's window");

  // Ben's, with another length: each of them has both, named by who ran it, and Ada's figure stays
  const params = ben.page.getByRole("region", { name: "Parameters" });
  await params
    .locator(".var-row-head")
    .filter({ has: ben.page.getByText("l", { exact: true }) })
    .click();
  await ben.page.getByRole("textbox", { name: "l", exact: true }).fill("0.6");
  await ben.page.keyboard.press("Enter");
  await simulate(ben.page);
  await has(ada.page, ["Run 1 · as the model", "Run 2 · Ben · l = 0.6"], "Ada's window");
  await has(ben.page, ["Run 1 · Ada · as the model", "Run 2 · l = 0.6"], "Ben's window");
  await figure(ben.page, 2).getByText("q", { exact: true }).waitFor();
  assert.equal(await figure(ada.page, 1).count(), 1);

  // Cleo opens the model only now
  await openText(cleo.page, "Pendulum.mo");
  await has(cleo.page, ["Run 1 · Ada · as the model", "Run 2 · Ben · l = 0.6"], "Cleo's window");
  await press(cleo.page, 1);
  await figure(cleo.page, 1).getByText("q", { exact: true }).waitFor();
  await shot(cleo.page, "shared-runs-later");

  await ben.page.reload();
  await openText(ben.page, "Pendulum.mo");
  await has(ben.page, ["Run 1 · Ada · as the model", "Run 2 · l = 0.6"], "Ben's window after a reload");

  // Ben deletes Ada's: it goes for everybody, with the figure that Cleo has open, and Undo brings it back
  await ben.page.locator(".run-list").getByText("Run 1", { exact: true }).hover();
  await ben.page.getByRole("button", { name: "Delete Run 1" }).click();
  await has(ada.page, ["Run 2 · Ben · l = 0.6"], "Ada's window, her run deleted");
  await has(cleo.page, ["Run 2 · Ben · l = 0.6"], "Cleo's window, the run deleted");
  await figure(cleo.page, 1).waitFor({ state: "detached" });
  await ben.page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await has(cleo.page, ["Run 1 · Ada · as the model", "Run 2 · Ben · l = 0.6"], "Cleo's window, the run back");
  // pinned again a moment after it is back
  assert.ok(await until(async () => (await pinned(cleo.page))[0] === "Run 1", 30_000), "pinned in Cleo's window");
  assert.deepEqual([...ada.errors, ...ben.errors, ...cleo.errors], []);
});
