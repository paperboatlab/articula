// The live writer says to every window what was renamed, moved or put in the trash, so that a window on such a file can
// follow it: what a guest does in Files, and what the one who shares does in their own window, which says it itself.
// Needs: the app shared (share/), the server's guest rules and the live routes.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { until } from "./text.ts";

type Listening = typeof globalThis & { moves: [string, string | null, string?][] };

/** The page listens as its live text does, and keeps what it is told was moved. */
const listen = (page: Page) =>
  page.evaluate(async () => {
    const heard = ((globalThis as Listening).moves = [] as Listening["moves"]);
    const { actor } = (await (await fetch("live/access")).json()) as { actor: string };
    const url = new URL(`live/events?${new URLSearchParams({ window: crypto.randomUUID(), actor })}`, location.href);
    url.protocol = "ws:";
    const stream = new WebSocket(url);
    await new Promise<void>((done, refused) => {
      stream.onerror = () => refused(new Error("no event stream"));
      // the stream's own text, a message for each write: the first says that the share has it
      stream.onmessage = (e) => {
        for (const line of String(e.data).split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const said = JSON.parse(line.slice(6)) as { type: string; moved?: Listening["moves"] };
          if (said.type === "moved") heard.push(...(said.moved ?? []));
        }
        done();
      };
    });
  });
const heard = (page: Page) => page.evaluate(() => (globalThis as Listening).moves);

/** The status `live/moved` answers this page with. */
const say = (page: Page, moved: unknown) =>
  page.evaluate(
    async (moved) =>
      (
        await fetch("live/moved", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ moved }),
        })
      ).status,
    moved,
  );

test("what is renamed or trashed is said to every window, by the sharer's own window too and no guest's", {
  skip: needs("share", "guestRules", "liveRoutes"),
  timeout: 120_000,
}, async () => {
  const hub = await threeInAHub({ sharer: "Cleo" });
  try {
    const [ada, ben, cleo] = hub.people;
    await listen(ben.page);
    const row = (name: string) => ada.page.locator(`.file-row[data-path$="/${name}.mo"]`);

    await row("Pendulum").click({ button: "right" });
    await ada.page.getByRole("menuitem", { name: /Rename/ }).click();
    await ada.page.getByLabel("New class name").fill("Rod");
    await ada.page.getByRole("button", { name: "Rename", exact: true }).click();
    assert.ok(await until(async () => (await heard(ben.page)).length === 1), `${await heard(ben.page)}`);
    assert.deepEqual(await heard(ben.page), [["Pendulum.mo", "Rod.mo"]]);

    // Rod is the only class at the top of the folder now, which is not trashed while it shows: Balance shows instead
    await ada.page.locator(".file-row", { hasText: "Control" }).click();
    await ada.page.locator('.file-row[data-path$="/Balance.mo"]').click();
    await ada.page.waitForFunction(() => document.title.includes("Balance"));
    await row("Rod").press("Delete");
    assert.ok(await until(async () => (await heard(ben.page)).length === 2), `${await heard(ben.page)}`);
    const [from, to, entry] = (await heard(ben.page))[1]!;
    assert.deepEqual([from, to], ["Rod.mo", null]);
    assert.match(String(entry), /^\d{4}-/); // by the trash's entry

    // a guest can't say it; of what the sharer says, only the hub's own files are passed on
    assert.equal(await say(ada.page, [["Control/Balance.mo", null]]), 403);
    const moved = [
      ["Control/Balance.mo", "Control/Hold.mo"],
      ["../outside.mo", null],
      [".paperboat/hub.toml", null],
      ["Control/Hold.mo", "/etc/passwd"],
      ["short"],
      [null, null],
      ["Control/Balance.mo", null, ""],
    ];
    assert.equal(await say(cleo.page, moved), 200);
    assert.ok(await until(async () => (await heard(ben.page)).length === 3), `${await heard(ben.page)}`);
    assert.deepEqual((await heard(ben.page))[2], ["Control/Balance.mo", "Control/Hold.mo"]);
    await ben.page.waitForTimeout(500);
    assert.equal((await heard(ben.page)).length, 3);
  } finally {
    await hub.close();
  }
});
