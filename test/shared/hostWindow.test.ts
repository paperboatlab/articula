// The host's own window while `paperboat share` shares the hub (#615): it types in the same live text as the guests.
// What was typed goes in as the share starts, stays as it stops or is killed, and a rename loses none of it.
// Needs: the server that finds a share and passes the window on to it, and a real share (share.ts).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { hostAndShare, isLive, needsShare, passesMoved } from "./share.ts";
import { agree, lineAfter, openText, textSeen, type, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;
const times = (text: string, piece: string) => text.split(piece).length - 1;
const read = (file: string) => fs.readFileSync(file, "utf8");

test("what the host had typed goes in as the share starts, and the host types on where they were with two guests", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const host = await hub.open("Pendulum.mo");
    await typeAfter(host.page, "parameter Real l", "// before the share");
    assert.doesNotMatch(read(file), /before the share/); // typed and not saved

    const running = await hub.start();
    assert.ok(await until(() => isLive(host)), "the host's window stays on its own file");
    assert.ok(await until(() => read(file).includes("// before the share")), read(file));
    await type(host.page, " and on"); // no click: the caret is where it was

    const ada = await hub.join(running, "Ada"),
      ben = await hub.join(running, "Ben");
    await openText(ada.page, "Pendulum.mo");
    await openText(ben.page, "Pendulum.mo");
    await lineAfter(ada.page, "Real w");
    await lineAfter(ben.page, "der(w)");
    await Promise.all([
      type(host.page, ", all three"),
      type(ada.page, "// Ada types along"),
      type(ben.page, "// Ben types along"),
    ]);
    await agree([host, ada, ben], file, {
      Host: ["// before the share and on, all three"],
      Ada: ["// Ada types along"],
      Ben: ["// Ben types along"],
    });

    // the host takes back their own words, never a guest's
    for (let i = 0; i < 6; i++) await host.page.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => !read(file).includes("all three")), read(file));
    assert.match(read(file), /Ada types along[\s\S]*Ben types along|Ben types along[\s\S]*Ada types along/);
  } finally {
    await hub.close();
  }
});

test("a share that stops, or is killed, while the host types costs no word: what the file lacks is unsaved", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const first = await hub.start();
    // opened after the share: the word of it comes before the page has drawn
    const host = await hub.open("Pendulum.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");

    /** `words` typed by the host while `share` ends; then all of them are in the view once, and in the file once saved. */
    const through = async (words: string, after: string, end: () => Promise<void>) => {
      await lineAfter(host.page, after);
      const typing = type(host.page, words);
      await delay(400);
      await end();
      await typing;
      assert.ok(await until(async () => !(await isLive(host))), "the window stays on the share's text");
      assert.equal(times(await textSeen(host.page), words), 1, await textSeen(host.page));
      await host.page.keyboard.press("ControlOrMeta+s");
      assert.ok(await until(() => times(read(file), words) === 1), read(file));
      assert.ok(await until(async () => (await textSeen(host.page)) === read(file)), await textSeen(host.page));
    };

    await through("// typed while the share is stopped under it", "parameter Real l", () => first.stop());

    // nor is a key lost, or out of its place, as the next share starts under the typing
    await lineAfter(host.page, "Real w");
    let words = "// typed as the next share starts:";
    const more = async (piece: string) => {
      words += piece;
      await type(host.page, piece);
    };
    await type(host.page, words);
    const starting = hub.start();
    for (let n = 0; n < 600 && !(await isLive(host)); n++) await more(` ${n}`);
    const second = await starting;
    await more(" and on");
    assert.ok(await isLive(host), "the host's window didn't join the next share");
    assert.equal(times(await textSeen(host.page), words), 1, await textSeen(host.page));
    assert.ok(await until(() => times(read(file), words) === 1), read(file));

    await through("// typed while the share is killed under it", "parameter Real g", () => second.kill());
    assert.equal(times(read(file), "stopped under it"), 1);
    assert.deepEqual(host.errors, []);
  } finally {
    await hub.close();
  }
});

// a Paperboat whose share doesn't pass `moved` yet: the window goes the way it always has, through the file
test("a class the host renames while the hub is shared keeps what was typed, and leaves no second file", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    await typeAfter(host.page, "parameter Real l", "// before the rename");

    await host.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
    await host.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = host.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    const renamed = path.join(hub.root, "Rod.mo");
    assert.ok(await until(() => fs.existsSync(renamed)), "not renamed");
    assert.match(read(renamed), /before the rename/);

    await openText(host.page, "Rod.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join the renamed file");
    await typeAfter(host.page, "parameter Real g", "// after the rename");
    const ada = await hub.join(running, "Ada");
    await openText(ada.page, "Rod.mo");
    await agree([host, ada], renamed, { Host: ["// before the rename", "// after the rename"] });
    assert.ok(!fs.existsSync(path.join(hub.root, "Pendulum.mo")), "the old file came back");
  } finally {
    await hub.close();
  }
});

test("a class a guest renames while the host types keeps the host's editor, its caret and its undo", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const ada = await hub.join(running, "Ada");
    await openText(ada.page, "Pendulum.mo");
    await typeAfter(host.page, "parameter Real l", "// the host's words:");
    const editor = await host.page.locator(".stage-text .cm-content").elementHandle();

    await ada.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
    await ada.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = ada.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    // no click from here on: the host types on as the name changes
    const typing = type(host.page, " typed as it is renamed");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await host.page.waitForFunction(() => document.title.includes("Rod"));
    await typing;
    await type(host.page, " and after it");

    const renamed = path.join(hub.root, "Rod.mo");
    const words = "// the host's words: typed as it is renamed and after it";
    assert.ok(await until(() => read(renamed).includes(words)), read(renamed));
    await agree([host, ada], renamed, { Host: [words] });
    assert.ok(await editor!.evaluate((e) => e.isConnected), "the host's editor was made anew");
    assert.ok(!fs.existsSync(path.join(hub.root, "Pendulum.mo")), "the old file came back");
    for (let i = 0; i < 12; i++) await host.page.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => !read(renamed).includes("and after it")), read(renamed));
    assert.match(read(renamed), /model Rod/); // the rename is no step of theirs
    assert.deepEqual(host.errors, []);
  } finally {
    await hub.close();
  }
});

test("a class the host renames goes on in the renamed file for the guests, in the same editor", {
  skip: needsShare(...parts) || (!passesMoved() && "the share passes no `moved` on"),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");
    const ada = await hub.join(running, "Ada");
    await openText(ada.page, "Pendulum.mo");
    await typeAfter(ada.page, "parameter Real l", "// Ada's words:");
    const editor = await ada.page.locator(".stage-text .cm-content").elementHandle();

    await host.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
    await host.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = host.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await ada.page.waitForFunction(() => document.title.includes("Rod"));
    await type(ada.page, " and after the rename");

    const renamed = path.join(hub.root, "Rod.mo");
    const words = "// Ada's words: and after the rename";
    assert.ok(await until(() => read(renamed).includes(words)), read(renamed));
    assert.ok(await until(() => isLive(host)), "the host's window left the live text");
    await agree([host, ada], renamed, { Ada: [words] });
    assert.ok(await editor!.evaluate((e) => e.isConnected), "Ada's editor was made anew");
    assert.ok(!fs.existsSync(path.join(hub.root, "Pendulum.mo")), "the old file came back");
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

test("a share killed after the host went on to a second file: the first has its words, the second one's are asked about", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const file = path.join(hub.root, "Pendulum.mo");
    const other = path.join(hub.root, "Control/Balance.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    await host.page.locator(".file-row", { hasText: "Control" }).click();
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");

    // on to the next file at once: a window leaves a file only once its words are written
    const first = "// typed in the first file";
    await typeAfter(host.page, "parameter Real l", first);
    await openText(host.page, "Balance.mo");
    await host.page.waitForFunction(() => document.title.includes("Balance"));
    assert.equal(times(read(file), first), 1, read(file));
    assert.ok(await until(() => isLive(host)), "the second file isn't live");

    const second = "// typed in the second file";
    running.pause();
    await typeAfter(host.page, "parameter Real kd", second);
    await running.kill();
    await delay(5000); // the window hears that the share is gone
    assert.doesNotMatch(read(other), /second file/);
    assert.equal(times(read(file), first), 1, read(file));

    await host.page.keyboard.press("ControlOrMeta+Comma");
    const settings = host.page.getByRole("dialog", { name: "Settings" });
    await settings.getByText("Hub", { exact: true }).click();
    await settings.getByRole("button", { name: "Close hub" }).click();
    await host.page
      .getByRole("dialog", { name: "Save changes to Balance.mo?" })
      .getByRole("button", { name: "Save", exact: true })
      .click();
    assert.ok(await until(() => times(read(other), second) === 1), read(other));
    assert.equal(times(read(file), first), 1, read(file));
    assert.deepEqual(host.errors, []);
  } finally {
    await hub.close();
  }
});
