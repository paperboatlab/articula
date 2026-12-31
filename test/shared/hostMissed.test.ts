// What the share said while the host window's event stream was down (#615): none of it is said again, so the window asks
// what became of its file when the stream opens.
// Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Page, WebSocketRoute } from "playwright-core";
import type { Someone } from "./people.ts";
import { hostAndShare, isLive, needsShare } from "./share.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;
const read = (file: string) => fs.readFileSync(file, "utf8");
const times = (text: string, words: string) => text.split(words).length - 1;
const banner = (who: Someone, words: string) => who.page.locator(".pb-banner", { hasText: words });

/** The page's event stream, which `cut` closes: the page asks for it again and gets it after `mend`. */
async function stream(page: Page) {
  const open = new Set<WebSocketRoute[]>();
  const line = {
    down: false,
    opened: 0,
    cut() {
      line.down = true;
      for (const ends of open) for (const end of ends) void end.close();
      open.clear();
    },
    mend: () => void (line.down = false),
  };
  await page.routeWebSocket(/\/live\/[^/]+\/events/, (socket) => {
    if (line.down) return void socket.close();
    line.opened++;
    open.add([socket, socket.connectToServer()]);
  });
  // the stream it has opened before it could be watched
  await page.reload();
  await openText(page, "Pendulum.mo");
  return line;
}

/** Another model shows, so that the key doesn't close the one that goes. */
async function showBalance(who: Someone) {
  await who.page.locator(".file-row", { hasText: "Control" }).click();
  await openText(who.page, "Balance.mo");
}

const bin = (who: Someone, name = "Pendulum.mo") =>
  who.page.locator(`.file-row[data-path$="/${name}"]`).press("Delete");

async function openTrash(who: Someone) {
  await who.page.getByRole("button", { name: "More in Files" }).click();
  await who.page.getByRole("menuitem", { name: /Trash \(1\)/ }).click();
  return who.page.locator(".trash-row");
}

async function deleteForever(who: Someone, root: string) {
  await (await openTrash(who)).getByRole("button", { name: "Delete forever" }).click();
  await who.page.getByRole("button", { name: "Delete forever" }).last().click();
  const trash = path.join(root, ".paperboat/trash");
  assert.ok(await until(() => fs.readdirSync(trash).length === 0), `still in the trash: ${fs.readdirSync(trash)}`);
}

/** The hub shared, the host's window on Pendulum.mo with a line of its own in it, its event stream in hand, and Ada on
 *  Balance. */
async function joined() {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    const line = await stream(host.page);
    await host.page.locator(".file-row", { hasText: "Control" }).click();
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const words = "// typed before it went";
    await typeAfter(host.page, "parameter Real l", words);
    assert.ok(await until(() => read(file).includes(words)));
    const ada = await hub.join(running, "Ada");
    await showBalance(ada);
    return { hub, file, running, host, line, ada, words };
  } catch (e) {
    await hub.close();
    throw e;
  }
}
type Scene = Awaited<ReturnType<typeof joined>>;

/** The text stays on the screen and nothing is written back. */
async function stays({ file, host, words }: Scene) {
  await delay(3000);
  assert.ok((await textSeen(host.page)).includes(words), "the text left the screen");
  assert.ok(!fs.existsSync(file), "the file was written back");
}

/** Restore brings it back once, and typing goes on into it. */
async function restores({ file, host, ada, words }: Scene) {
  const gone = banner(host, "Moved to the trash");
  await gone.getByRole("button", { name: "Restore" }).click();
  assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
  await gone.waitFor({ state: "detached" });
  const after = "// typed after it came back";
  await typeAfter(host.page, "parameter Real g", after);
  assert.ok(await until(() => read(file).includes(after)), read(file));
  assert.equal(times(read(file), words), 1);
  assert.deepEqual([...host.errors, ...ada.errors], []);
}

const scenario = (name: string, run: (scene: Scene) => Promise<void>) =>
  test(name, { skip: needsShare(...parts), timeout: 240_000 }, async () => {
    const scene = await joined();
    try {
      await run(scene);
    } finally {
      await scene.hub.close();
    }
  });

scenario("a model a guest trashes while the host's stream is down is said to be in the trash", async (scene) => {
  const { file, host, line, ada } = scene;
  line.cut();
  await bin(ada);
  assert.ok(await until(() => !fs.existsSync(file)), "the file is in the trash");
  line.mend();
  await banner(host, "Moved to the trash").waitFor();
  await stays(scene);
  await restores(scene);
});

scenario("a trashed model restored while the host's stream is down goes on", async (scene) => {
  const { file, host, line, ada, words } = scene;
  await bin(ada);
  await banner(host, "Moved to the trash").waitFor();
  line.cut();
  await (await openTrash(ada)).getByRole("button", { name: "Restore" }).click();
  assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
  line.mend();
  await banner(host, "Moved to the trash").waitFor({ state: "detached" });
  const after = "// typed after it came back";
  await typeAfter(host.page, "parameter Real g", after);
  assert.ok(await until(() => read(file).includes(after)), read(file));
  assert.equal(times(read(file), words), 1);
  assert.deepEqual([...host.errors, ...ada.errors], []);
});

scenario("a trashed model deleted for good while the host's stream is down has nothing to restore", async (scene) => {
  const { hub, host, line, ada } = scene;
  await bin(ada);
  await banner(host, "Moved to the trash").waitFor();
  line.cut();
  await deleteForever(ada, hub.root);
  line.mend();
  const gone = banner(host, "This file is no longer there");
  await gone.waitFor();
  assert.equal(await gone.getByRole("button", { name: "Restore" }).count(), 0);
  await stays(scene);
  assert.deepEqual([...host.errors, ...ada.errors], []);
});

scenario("a model trashed and deleted for good while the host's stream is down is said to be gone", async (scene) => {
  const { hub, file, host, line, ada } = scene;
  line.cut();
  await bin(ada);
  assert.ok(await until(() => !fs.existsSync(file)), "the file is in the trash");
  await deleteForever(ada, hub.root);
  line.mend();
  const gone = banner(host, "This file is no longer there");
  await gone.waitFor();
  assert.equal(await gone.getByRole("button", { name: "Restore" }).count(), 0);
  await stays(scene);
  assert.deepEqual([...host.errors, ...ada.errors], []);
});

scenario("a model renamed and then trashed while the host's stream is down is said to be gone", async (scene) => {
  const { hub, host, line, ada } = scene;
  line.cut();
  await openText(ada.page, "Pendulum.mo");
  await ada.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
  await ada.page.getByRole("menuitem", { name: /Rename/ }).click();
  const dialog = ada.page.getByRole("dialog", { name: "Rename Pendulum" });
  await dialog.getByLabel("New class name").fill("Rod");
  await dialog.getByRole("button", { name: "Rename", exact: true }).click();
  const renamed = path.join(hub.root, "Rod.mo");
  assert.ok(await until(() => fs.existsSync(renamed)), "it wasn't renamed");
  await openText(ada.page, "Balance.mo"); // its folder is open already
  await bin(ada, "Rod.mo");
  assert.ok(await until(() => !fs.existsSync(renamed)), "the file is in the trash");
  line.mend();
  // the window can't know the new name, and says what it knows
  await banner(host, "This file is no longer there").waitFor();
  await stays(scene);
  assert.ok(!fs.existsSync(renamed));
  assert.deepEqual([...host.errors, ...ada.errors], []);
});

test("a model trashed before the host window's stream was open is said to be in the trash", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    const ada = await hub.join(running, "Ada");
    await showBalance(ada);
    const line = await stream(host.page);
    // the window shows the model, and its stream is down before it has joined
    line.cut();
    await host.page.reload();
    await openText(host.page, "Pendulum.mo");
    await delay(2000);
    await bin(ada);
    assert.ok(await until(() => !fs.existsSync(file)), "the file is in the trash");
    line.mend();
    const gone = banner(host, "Moved to the trash");
    await gone.waitFor();
    // longer than a window that hasn't joined asks before it gives up
    await delay(12_000);
    await gone.getByRole("button", { name: "Restore" }).click();
    assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
    await gone.waitFor({ state: "detached" });
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const after = "// typed after it came back";
    await typeAfter(host.page, "parameter Real g", after);
    assert.ok(await until(() => read(file).includes(after)), read(file));
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});
