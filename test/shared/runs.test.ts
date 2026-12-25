// The runs of a shared hub are everybody's: who comes after them sees them, by whom and with what, and each stays after
// a reload. Needs: the app shared (share/), the server's guest rules, live text, and kept runs (server/src/kept.hpp).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot } from "../browser.ts";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { openText, until } from "./text.ts";

const simulate = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
const said = async (page: Page) => (await page.locator(".sim-status").allTextContents()).join("");
const chips = (page: Page) => page.locator(".run-chip").allInnerTexts();
const has = async (page: Page, runs: string[], what: string) =>
  assert.ok(
    await until(async () => JSON.stringify(await chips(page)) === JSON.stringify(runs), 90_000),
    `${what}: ${JSON.stringify(await chips(page))}, ${await said(page)}`,
  );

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
  assert.ok(await until(async () => /^completed/.test(await said(ben.page)), 120_000), await said(ben.page));

  // Ben's, with another length: each of them has both, named by who ran it
  const params = ben.page.getByRole("region", { name: "Parameters" });
  await params
    .locator(".var-row-head")
    .filter({ has: ben.page.getByText("l", { exact: true }) })
    .click();
  await ben.page.getByRole("textbox", { name: "l", exact: true }).fill("0.6");
  await ben.page.keyboard.press("Enter");
  await simulate(ben.page);
  await has(ada.page, ["run 1", "run 2 · Ben · l=0.6"], "Ada's window");
  await has(ben.page, ["run 1 · Ada", "run 2 · l=0.6"], "Ben's window");

  // Cleo opens the model only now
  await openText(cleo.page, "Pendulum.mo");
  await has(cleo.page, ["run 1 · Ada", "run 2 · Ben · l=0.6"], "Cleo's window");
  const plot = cleo.page.locator(".sim-plot");
  await plot.getByText("q", { exact: true }).waitFor();
  await plot.getByText("q · the run before").waitFor();
  assert.match(await said(cleo.page), /^completed in \d+ ms$/);
  await shot(cleo.page, "shared-runs-later");

  await ben.page.reload();
  await openText(ben.page, "Pendulum.mo");
  await has(ben.page, ["run 1 · Ada", "run 2 · l=0.6"], "Ben's window after a reload");
  assert.deepEqual([...ada.errors, ...ben.errors, ...cleo.errors], []);
});
