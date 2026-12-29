// A model that goes to the trash while `paperboat share` shares the hub and the host's own window is on it (#615).
// Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import type { Someone } from "./people.ts";
import { hostAndShare, isLive, needsShare, passesMoved } from "./share.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;

const banner = (who: Someone, words: string) => who.page.locator(".pb-banner", { hasText: words });
const read = (file: string) => fs.readFileSync(file, "utf8");
const times = (text: string, words: string) => text.split(words).length - 1;

/** Another model shows: Balance, in its folder. */
async function showBalance(who: Someone) {
  await who.page.locator(".file-row", { hasText: "Control" }).click();
  await openText(who.page, "Balance.mo");
}

/** `who` moves Pendulum.mo to the trash, from another model. */
const bin = (who: Someone) => who.page.locator('.file-row[data-path$="/Pendulum.mo"]').press("Delete");

/** What each watched page asked: its requests, and on its socket to Articula's server the operations. */
const asked = new WeakMap<Page, string[]>();
function watch(page: Page) {
  const log: string[] = [];
  asked.set(page, log);
  page.on("request", (r) => r.method() === "GET" || log.push(`${r.method()} ${new URL(r.url()).pathname}`));
  page.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => {
      const op = /"op":"([^"]*)"/.exec(String(payload))?.[1];
      if (op) log.push(op);
    }),
  );
}

/** A guest trashes Pendulum.mo, and its `file` goes. When it stays, the failure says what their page had. */
async function trashed(who: Someone, file: string) {
  await bin(who);
  if (await until(() => !fs.existsSync(file))) return;
  const focus = await who.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200));
  const toasts = await who.page.locator(".toast").allInnerTexts();
  await who.page.keyboard.press("Control+Backquote"); // the Console, where the app says why it wouldn't
  const said = await who.page.locator(".console-window .logs li").allInnerTexts();
  const last = asked.get(who.page)?.slice(-20);
  const lines = said.slice(-5).join(" | ");
  assert.fail(`the file stayed\nfocus: ${focus}\ntoasts: ${toasts}\nconsole: ${lines}\nasked: ${last}`);
}

/** The hub shared, the host's window live on Pendulum.mo with a line of its own in it, and Ada on Balance. */
async function typedAndJoined() {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    await host.page.locator(".file-row", { hasText: "Control" }).click();
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const words = "// typed before it went";
    await typeAfter(host.page, "parameter Real l", words);
    assert.ok(await until(() => read(file).includes(words)));
    const ada = await hub.join(running, "Ada", watch);
    await showBalance(ada);
    return { hub, file, running, host, ada, words };
  } catch (e) {
    await hub.close();
    throw e;
  }
}

for (const ends of [false, true])
  test(`a model a guest trashes stays on the host's screen, and nothing is written back until it is restored${ends ? ", also when the share ends first" : ""}`, {
    skip: needsShare(...parts),
    timeout: 240_000,
  }, async () => {
    const { hub, file, running, host, ada, words } = await typedAndJoined();
    try {
      await trashed(ada, file);
      const gone = banner(host, "Moved to the trash");
      await gone.waitFor();
      if (ends) await running.stop();
      await delay(3000);
      assert.ok((await textSeen(host.page)).includes(words), "the text left the screen");
      await gone.waitFor();
      assert.ok(!fs.existsSync(file), "the file was written back");

      await gone.getByRole("button", { name: "Restore" }).click();
      assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
      assert.equal(times(read(file), words), 1);
      await gone.waitFor({ state: "detached" });
      // and typing goes on into it
      const after = "// typed after it came back";
      await typeAfter(host.page, "parameter Real g", after);
      if (ends) await host.page.keyboard.press("ControlOrMeta+s");
      assert.ok(await until(() => read(file).includes(after)), read(file));
      assert.deepEqual([...host.errors, ...ada.errors], []);
    } finally {
      await hub.close();
    }
  });

test("a guest trashes the only model, which the host has open: the host keeps it, the guest's Undo brings it back", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo"); // Control/Balance.mo is in no package: no class to show instead
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    await host.page.locator(".file-row", { hasText: "Control" }).click();
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const ada = await hub.join(running, "Ada", watch);
    await openText(ada.page, "Pendulum.mo");

    await trashed(ada, file);
    await ada.page.getByRole("main", { name: "No model open" }).waitFor();
    const gone = banner(host, "Moved to the trash");
    await gone.waitFor();
    assert.ok((await textSeen(host.page)).includes("model Pendulum"), "the text left the host's screen");

    await ada.page.locator(".toast", { hasText: "Pendulum" }).getByRole("button", { name: "Undo" }).click();
    assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
    await ada.page.getByRole("main", { name: "Pendulum" }).waitFor();
    await gone.waitFor({ state: "detached" });
    const after = "// typed after it came back";
    await typeAfter(host.page, "parameter Real l", after);
    assert.ok(await until(() => read(file).includes(after)), read(file));
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

test("a model the host trashes while a guest types in it is locked for the guest until it is restored", {
  skip: needsShare(...parts) || (!passesMoved() && "this Paperboat's share doesn't pass on what the host trashed"),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    await host.page.locator(".file-row", { hasText: "Control" }).click();
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    await openText(host.page, "Balance.mo");
    const ada = await hub.join(running, "Ada");
    await openText(ada.page, "Pendulum.mo");
    const words = "// Ada typed";
    await typeAfter(ada.page, "parameter Real l", words);
    assert.ok(await until(() => read(file).includes(words)));

    await bin(host);
    assert.ok(await until(() => !fs.existsSync(file)), "the file is in the trash");
    const gone = banner(ada, "Moved to the trash");
    await gone.waitFor();
    await typeAfter(ada.page, "parameter Real g", "// while it is gone");
    await delay(2000);
    const shown = await textSeen(ada.page);
    assert.ok(shown.includes(words) && !shown.includes("while it is gone"), shown);
    assert.ok(!fs.existsSync(file), "the file was written back");

    await host.page.getByRole("button", { name: "More in Files" }).click();
    await host.page.getByRole("menuitem", { name: /Undo move to trash/ }).click();
    assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
    await gone.waitFor({ state: "detached" });
    const after = "// Ada goes on";
    await typeAfter(ada.page, "parameter Real g", after);
    assert.ok(await until(() => read(file).includes(after)), read(file));
    assert.equal(times(read(file), words), 1);
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

/** `who` opens Files' trash. */
async function openTrash(who: Someone) {
  await who.page.getByRole("button", { name: "More in Files" }).click();
  await who.page.getByRole("menuitem", { name: /Trash \(1\)/ }).click();
  return who.page.locator(".trash-row");
}

test("words on their way as a guest trashes the model stay when the share then ends, and are saved after Restore", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, file, running, host, ada, words } = await typedAndJoined();
  try {
    // what the window sends while `holding` never arrives: its words are on their way for as long as it takes
    let holding = false;
    let held = 0;
    await host.page.routeWebSocket(/\/live\/[^/]+\/socket/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => (holding ? held++ : server.send(message)));
    });
    await host.page.route(/\/live\/[^/]+\/steps$/, (route) => (holding ? void held++ : void route.continue()));
    // the socket it has opened before it could be watched
    await host.page.reload();
    await openText(host.page, "Pendulum.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");

    holding = true;
    const late = "// typed as it went";
    await typeAfter(host.page, "parameter Real g", late);
    assert.ok(await until(() => held > 0));
    await trashed(ada, file);
    const gone = banner(host, "Moved to the trash");
    await gone.waitFor();
    await running.stop();
    await delay(3000);
    assert.ok((await textSeen(host.page)).includes(late), "the words left the screen");
    assert.ok(!fs.existsSync(file), "the file was written back");

    await gone.getByRole("button", { name: "Restore" }).click();
    await gone.waitFor({ state: "detached" });
    await delay(1000);
    await host.page.keyboard.press("ControlOrMeta+s");
    assert.ok(await until(() => fs.existsSync(file) && read(file).includes(late)), "the words were not saved");
    assert.equal(times(read(file), words), 1);
    assert.equal(times(read(file), late), 1);
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

for (const by of ["host", "guest"])
  test(`a trashed model the ${by} restores beside another of its name goes on under the new name in the host's window`, {
    skip:
      needsShare(...parts) ||
      (by === "host" && !passesMoved() && "this Paperboat's share doesn't pass on what the host restored"),
    timeout: 240_000,
  }, async () => {
    const { hub, file, host, ada, words } = await typedAndJoined();
    try {
      await trashed(ada, file);
      const gone = banner(host, "Moved to the trash");
      await gone.waitFor();
      // another program puts a model where it was: what the window shows is still the trashed one
      const newcomer = 'model Pendulum "Another"\nend Pendulum;\n';
      fs.writeFileSync(file, newcomer);
      await delay(5000);
      await gone.waitFor();
      assert.ok((await textSeen(host.page)).includes(words), "the text left the screen");

      if (by === "host") await gone.getByRole("button", { name: "Restore" }).click();
      else await (await openTrash(ada)).getByRole("button", { name: "Restore" }).click();
      const restored = path.join(hub.root, "Pendulum (restored).mo");
      assert.ok(await until(() => fs.existsSync(restored)), "it didn't come back");
      await gone.waitFor({ state: "detached" });
      assert.ok(await until(async () => (await textSeen(host.page)).includes(words)), "the restored file doesn't show");
      const after = "// typed under its new name";
      await typeAfter(host.page, "parameter Real g", after);
      assert.ok(await until(() => read(restored).includes(after)), read(restored));
      assert.equal(times(read(restored), words), 1);
      assert.equal(read(file), newcomer);
      assert.deepEqual([...host.errors, ...ada.errors], []);
    } finally {
      await hub.close();
    }
  });

test("a trashed model deleted for good stays on the host's screen, with nothing to restore", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, file, host, ada, words } = await typedAndJoined();
  try {
    await trashed(ada, file);
    await banner(host, "Moved to the trash").waitFor();
    await (await openTrash(ada)).getByRole("button", { name: "Delete forever" }).click();
    await ada.page.getByRole("button", { name: "Delete forever" }).last().click();
    const trash = path.join(hub.root, ".paperboat/trash");
    assert.ok(await until(() => fs.readdirSync(trash).length === 0), `still in the trash: ${fs.readdirSync(trash)}`);

    const gone = banner(host, "This file is no longer there");
    await gone.waitFor();
    assert.equal(await gone.getByRole("button", { name: "Restore" }).count(), 0);
    await delay(3000);
    assert.ok((await textSeen(host.page)).includes(words), "the text left the screen");
    assert.ok(!fs.existsSync(file), "the file was written back");
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});
