// What was said while a guest's connection was down (#615): none of it is said again, so their page asks what became of
// the shown file when the connection is back.
// Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Someone } from "./people.ts";
import { hostAndShare, needsShare } from "./share.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;
const banner = (who: Someone, words: string) => who.page.locator(".pb-banner", { hasText: words });
const row = (who: Someone, name: string) => who.page.locator(`.file-row[data-path$="/${name}"]`);
const bin = (who: Someone) => row(who, "Pendulum.mo").press("Delete");

async function openTrash(who: Someone) {
  await who.page.getByRole("button", { name: "More in Files" }).click();
  await who.page.getByRole("menuitem", { name: /Trash \(1\)/ }).click();
  return who.page.locator(".trash-row");
}

/** The hub shared, Ada on Pendulum.mo and Ben on Balance, in its folder. `away` is what Ben does while Ada's
 *  connection is down. */
async function guests(away: (ben: Someone, root: string) => Promise<void>) {
  const hub = await hostAndShare();
  try {
    const running = await hub.start();
    const ada = await hub.join(running, "Ada");
    const ben = await hub.join(running, "Ben");
    await ben.page.locator(".file-row", { hasText: "Control" }).click();
    await openText(ben.page, "Balance.mo");
    await openText(ada.page, "Pendulum.mo");
    await ada.page.context().setOffline(true);
    await banner(ada, "No connection").waitFor();
    await away(ben, hub.root);
    await ada.page.context().setOffline(false);
    return { hub, file: path.join(hub.root, "Pendulum.mo"), ada, ben };
  } catch (e) {
    await hub.close();
    throw e;
  }
}

/** Ada's page says `words` of its file, still shows the text, and nothing puts the file back. */
async function said(ada: Someone, words: string, file: string) {
  await banner(ada, words).waitFor();
  await delay(3000);
  assert.ok((await textSeen(ada.page)).includes("model Pendulum"), "the text left the screen");
  assert.ok(!fs.existsSync(file), "the file was written back");
  await banner(ada, words).waitFor();
}

test("a model trashed while a guest's connection is down is said to be in the trash, and can be restored", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await bin(ben);
    assert.ok(await until(() => !fs.existsSync(path.join(root, "Pendulum.mo"))), "the file is in the trash");
  });
  try {
    await said(ada, "Moved to the trash", file);
    await banner(ada, "Moved to the trash").getByRole("button", { name: "Restore" }).click();
    assert.ok(await until(() => fs.existsSync(file)), "it didn't come back");
    await banner(ada, "Moved to the trash").waitFor({ state: "detached" });
    const after = "// Ada goes on";
    await typeAfter(ada.page, "parameter Real g", after);
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes(after)), fs.readFileSync(file, "utf8"));
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await hub.close();
  }
});

test("a model renamed while a guest's connection is down is said to be gone", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await row(ben, "Pendulum.mo").click({ button: "right" });
    await ben.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = ben.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    assert.ok(await until(() => fs.existsSync(path.join(root, "Rod.mo"))), "it wasn't renamed");
  });
  try {
    // the page can't know the new name, and says what it knows; Files has it
    await said(ada, "This file is no longer there", file);
    await row(ada, "Rod.mo").waitFor();
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await hub.close();
  }
});

test("a model deleted for good while a guest's connection is down is said to be gone", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await bin(ben);
    assert.ok(await until(() => !fs.existsSync(path.join(root, "Pendulum.mo"))), "the file is in the trash");
    await (await openTrash(ben)).getByRole("button", { name: "Delete forever" }).click();
    await ben.page.getByRole("button", { name: "Delete forever" }).last().click();
    const trash = path.join(root, ".paperboat/trash");
    assert.ok(await until(() => fs.readdirSync(trash).length === 0), "still in the trash");
  });
  try {
    await said(ada, "This file is no longer there", file);
    assert.equal(await banner(ada, "This file is no longer there").getByRole("button", { name: "Restore" }).count(), 0);
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await hub.close();
  }
});
