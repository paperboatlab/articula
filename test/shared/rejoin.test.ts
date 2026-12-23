// A connection that drops and comes back: the page finds the same server again and asks again for what it shows. A
// request that was on its way fails and isn't sent twice; a run that ended meanwhile gives its result, or says nothing.
// Needs: the app shared (share/), the server's guest rules, live text, and shared runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { openText, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");

const simulate = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
const stopKey = (page: Page) => page.getByRole("button", { name: "Stop", exact: true }).first();
const said = async (page: Page) => (await page.locator(".sim-status").allTextContents()).join("");
const completes = async (page: Page, what: string) =>
  assert.ok(await until(async () => /^completed/.test(await said(page)), 90_000), `${what}: ${await said(page)}`);
const offline = (page: Page, off: boolean) => page.context().setOffline(off);
const banner = (page: Page) => page.getByRole("status").filter({ hasText: "No connection · You can keep typing" });

/** Three in the hub, running code allowed, all on the pendulum; `sent` counts what each sends the server to run. */
async function threeOnThePendulum() {
  const hub = await threeInAHub({ execute: true });
  const sent = hub.people.map(() => 0);
  await Promise.all(
    hub.people.map(async ({ page }, i) => {
      // the page's own socket, kept so that it can be closed under it
      await page.addInitScript(() => {
        const Native = window.WebSocket;
        window.WebSocket = class extends Native {
          constructor(url: string | URL) {
            super(url);
            if (String(url).endsWith("/articula/")) Object.assign(window, { line: this });
          }
        };
      });
      page.on("websocket", (ws) =>
        ws.on("framesent", (f) => void (/"op":"simulate"/.test(String(f.payload)) && sent[i]++)),
      );
      await page.reload();
      await openText(page, "Pendulum.mo");
    }),
  );
  return { ...hub, sent };
}

test("off and on again, or a closed socket: the files are read again and Simulate answers", {
  skip,
  timeout: 240_000,
}, async () => {
  const hub = await threeOnThePendulum();
  try {
    const [ada] = hub.people;
    const row = (file: string) => ada.page.locator(`.file-row[data-path$="/${file}"]`);
    await offline(ada.page, true);
    await banner(ada.page).waitFor();
    fs.writeFileSync(path.join(hub.root, "Arm.mo"), "model Arm\nend Arm;\n");
    await offline(ada.page, false);
    await banner(ada.page).waitFor({ state: "detached" });
    await row("Arm.mo").waitFor({ timeout: 30_000 });
    assert.equal(await ada.page.getByText("OpenModelica stopped").count(), 0);

    fs.writeFileSync(path.join(hub.root, "Base.mo"), "model Base\nend Base;\n");
    await ada.page.evaluate(() => (window as unknown as { line: WebSocket }).line.close());
    await row("Base.mo").waitFor({ timeout: 30_000 });

    await simulate(ada.page);
    await completes(ada.page, "Simulate after two drops");
    assert.deepEqual(ada.errors, []);
  } finally {
    await hub.close();
  }
});

test("a run that ends while a window is away", { skip, timeout: 240_000 }, async () => {
  const hub = await threeOnThePendulum();
  try {
    const [ada, ben] = hub.people;
    // Ada watches Ben's, is cut off, and is back when it has ended: it gives its result
    await simulate(ben.page);
    await stopKey(ada.page).waitFor({ timeout: 30_000 });
    await offline(ada.page, true);
    await stopKey(ada.page).waitFor({ state: "detached" });
    await completes(ben.page, "Ben's own");
    await offline(ada.page, false);
    await completes(ada.page, "what Ada watched");

    // her own: the request fails, is not sent again, and the run she finds going is watched to its end
    await simulate(ada.page);
    await stopKey(ben.page).waitFor({ timeout: 30_000 });
    await offline(ada.page, true);
    await ada.page.getByText("Articula's server went away").first().waitFor();
    await offline(ada.page, false);
    await completes(ada.page, "her own run");
    assert.equal(hub.sent[0], 1, "Ada asked for one run");

    // one that is stopped while she is away says nothing and stops turning
    await simulate(ben.page);
    await stopKey(ada.page).waitFor({ timeout: 30_000 });
    await offline(ada.page, true);
    await stopKey(ben.page).click();
    await ben.page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
    await offline(ada.page, false);
    fs.writeFileSync(path.join(hub.root, "Arm.mo"), "model Arm\nend Arm;\n");
    await ada.page.locator(`.file-row[data-path$="/Arm.mo"]`).waitFor({ timeout: 30_000 });
    assert.equal(await stopKey(ada.page).count(), 0);
    assert.doesNotMatch(await said(ada.page), /…/);
    assert.deepEqual(ada.errors, []);
  } finally {
    await hub.close();
  }
});
