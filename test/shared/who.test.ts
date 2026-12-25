// Who else is in the shared hub: a disc for each in the bar, the menu that says where they are and goes there, and a disc
// beside the file they have open.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");
const row = (page: Page, file: string) => page.locator(`.file-row[data-path$="/${file}"]`);
/** The disc beside a file's name. */
const disc = (page: Page, file: string, name: RegExp) => row(page, file).getByRole("img", { name });
const people = (page: Page) => page.getByRole("button", { name: "People" });

test("each person sees who else is in the hub, and in which file", { skip, timeout: 120_000 }, async () => {
  const hub = await threeInAHub();
  try {
    const [ada, ben, cleo] = hub.people;
    await people(ada.page).waitFor();
    // the hub's first model is what each of them sees first
    await disc(ada.page, "Pendulum.mo", /^Ben/).waitFor();
    for (const { page } of [ada, ben]) await page.locator(".file-row", { hasText: "Control" }).click();
    await row(ben.page, "Balance.mo").click();
    await disc(ada.page, "Balance.mo", /^Ben/).waitFor();
    await disc(ada.page, "Pendulum.mo", /^Ben/).waitFor({ state: "detached" });
    assert.equal(await disc(ben.page, "Balance.mo", /^Ben/).count(), 0, "not oneself");

    // the menu says where each is, and goes to Ben's file
    await people(ada.page).click();
    const ofBen = ada.page.getByRole("menuitem", { name: /Ben/ });
    assert.match(await ofBen.innerText(), /Balance\.mo/);
    assert.match(await ada.page.getByRole("menuitem", { name: /Cleo/ }).innerText(), /Pendulum\.mo/);
    await ofBen.click();
    await ada.page.waitForFunction(() => document.title.includes("Balance"));
    await disc(ben.page, "Balance.mo", /^Ada/).waitFor();

    // who leaves is gone
    await cleo.page.close({ runBeforeUnload: true });
    await people(ada.page).click();
    await ada.page.getByRole("menuitem", { name: /Cleo/ }).waitFor({ state: "detached" });
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await hub.close();
  }
});
