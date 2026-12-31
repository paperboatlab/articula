// The share ends before the host's window has heard everything from it (#615): an answer it never got, a rename or a
// trash it never heard of. Nothing typed is lost or put in twice, and what showed stays on the screen.
// Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import type { Someone } from "./people.ts";
import { hostAndShare, isLive, needsShare } from "./share.ts";
import { lineAfter, openText, textSeen, type, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;
const read = (file: string) => fs.readFileSync(file, "utf8");
const times = (text: string, words: string) => text.split(words).length - 1;
const banner = (who: Someone, words: string) => who.page.locator(".pb-banner", { hasText: words });

/** The page's way from the share: what it says and answers is lost while `deaf`. */
async function watched(page: Page) {
  const line = { deaf: false, lost: 0 };
  await page.routeWebSocket(/\/live\/[^/]+\/(socket|events)/, (socket) => {
    socket.connectToServer().onMessage((message) => {
      if (line.deaf) line.lost++;
      else socket.send(message);
    });
  });
  await page.route("**/live/*/steps", async (route) => {
    if (!line.deaf) return route.continue();
    await route.fetch().catch(() => {});
    await route.abort().catch(() => {});
    line.lost++;
  });
  // the sockets it has opened before they could be watched
  await page.reload();
  await openText(page, "Pendulum.mo");
  return line;
}

async function guestRenames(who: Someone) {
  await openText(who.page, "Pendulum.mo");
  await who.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
  await who.page.getByRole("menuitem", { name: /Rename/ }).click();
  const dialog = who.page.getByRole("dialog", { name: "Rename Pendulum" });
  await dialog.getByLabel("New class name").fill("Rod");
  await dialog.getByRole("button", { name: "Rename", exact: true }).click();
}

/** From another model, as the one shown would only be closed by the key. */
async function guestTrashes(who: Someone) {
  await who.page.locator(".file-row", { hasText: "Control" }).click();
  await openText(who.page, "Balance.mo");
  await who.page.locator('.file-row[data-path$="/Pendulum.mo"]').press("Delete");
}

for (const how of ["stopped", "killed"] as const)
  test(`words the share took and never answered are there once after it is ${how}`, {
    skip: needsShare(...parts),
    timeout: 240_000,
  }, async () => {
    const hub = await hostAndShare();
    try {
      const file = path.join(hub.root, "Pendulum.mo");
      const before = read(file);
      const running = await hub.start();
      const host = await hub.open("Pendulum.mo");
      const line = await watched(host.page);
      assert.ok(await until(() => isLive(host)), "the host's window didn't join");
      await lineAfter(host.page, "parameter Real l");
      assert.ok(await until(() => read(file) !== before), "the new line wasn't written");

      line.deaf = true;
      const taken = "// taken, never answered";
      await type(host.page, taken);
      // the first keys are taken; what follows them waits for an answer
      assert.ok(await until(() => read(file).includes("/")), "nothing was taken");
      assert.ok(line.lost > 0, "no answer was lost");
      if (how === "killed") running.pause();
      await type(host.page, ", and typed on after");
      if (how === "stopped") await running.stop();
      else await running.kill();
      line.deaf = false;

      const words = `${taken}, and typed on after`;
      assert.ok(await until(async () => !(await isLive(host))), "the window stays on the share's text");
      assert.equal(times(await textSeen(host.page), words), 1, await textSeen(host.page));
      await host.page.keyboard.press("ControlOrMeta+s");
      assert.ok(await until(() => times(read(file), words) === 1), read(file));
      assert.equal(read(file).split("\n").length, before.split("\n").length + 1, read(file));
      assert.ok(await until(async () => (await textSeen(host.page)) === read(file)), await textSeen(host.page));
      assert.deepEqual(host.errors, []);
    } finally {
      await hub.close();
    }
  });

for (const what of ["renames", "trashes"] as const)
  test(`the share ends before the host's window has heard that a guest ${what} its file: what showed stays`, {
    skip: needsShare(...parts),
    timeout: 240_000,
  }, async () => {
    const hub = await hostAndShare();
    try {
      const file = path.join(hub.root, "Pendulum.mo");
      const running = await hub.start();
      const host = await hub.open("Pendulum.mo");
      const line = await watched(host.page);
      assert.ok(await until(() => isLive(host)), "the host's window didn't join");
      const words = "// the host was here";
      await typeAfter(host.page, "parameter Real l", words);
      assert.ok(await until(() => read(file).includes(words)));
      const ada = await hub.join(running, "Ada");

      line.deaf = true;
      await (what === "renames" ? guestRenames(ada) : guestTrashes(ada));
      assert.ok(await until(() => !fs.existsSync(file)));
      await running.stop();
      line.deaf = false;

      const gone = banner(host, what === "renames" ? "This file is no longer there" : "Moved to the trash");
      await gone.waitFor();
      await delay(3000);
      assert.equal(times(await textSeen(host.page), words), 1, await textSeen(host.page));
      assert.ok(!fs.existsSync(file), "the file was written back");
      if (what === "trashes") {
        await gone.getByRole("button", { name: "Restore" }).click();
        assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
        await gone.waitFor({ state: "detached" });
        assert.equal(times(read(file), words), 1);
        assert.ok(await until(async () => (await textSeen(host.page)) === read(file)), await textSeen(host.page));
      } else assert.equal(times(read(path.join(hub.root, "Rod.mo")), words), 1);
      assert.deepEqual([...host.errors, ...ada.errors], []);
    } finally {
      await hub.close();
    }
  });

for (const what of ["renames", "trashes"] as const)
  test(`a guest ${what} the file the host had typed in as the share starts, and the words stay on the screen`, {
    skip: needsShare(...parts),
    timeout: 240_000,
  }, async () => {
    const hub = await hostAndShare();
    try {
      const file = path.join(hub.root, "Pendulum.mo");
      const host = await hub.open("Pendulum.mo");
      // the window's join is held back until the guest is done
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      await host.page.route("**/live/*/join", async (route) => {
        await held;
        await route.continue().catch(() => {});
      });
      const words = "// not saved as the share started";
      await typeAfter(host.page, "parameter Real l", words);
      const running = await hub.start();
      const ada = await hub.join(running, "Ada");
      await (what === "renames" ? guestRenames(ada) : guestTrashes(ada));
      assert.ok(await until(() => !fs.existsSync(file)));
      release();

      const gone = banner(host, what === "renames" ? "This file is no longer there" : "Moved to the trash");
      await gone.waitFor();
      await running.stop();
      await delay(3000);
      await gone.waitFor();
      assert.equal(times(await textSeen(host.page), words), 1, await textSeen(host.page));
      assert.ok(!fs.existsSync(file), "the file was written back");
      assert.deepEqual([...host.errors, ...ada.errors], []);
    } finally {
      await hub.close();
    }
  });
