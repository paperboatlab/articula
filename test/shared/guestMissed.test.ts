// What was said while a guest's connection was down (#615): none of it is said again, so their page asks what became of
// the shown file when the connection is back.
// The stand-in front ends the connections for real: the browser's offline mode leaves an open event stream and socket, which
// then deliver some of what was said "while away", now and then.
// Needs: what rejoin.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { needs } from "./needs.ts";
import type { Someone } from "./people.ts";
import { threeInAHub } from "./room.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");
const banner = (who: Someone, words: string) => who.page.locator(".pb-banner", { hasText: words });
const row = (who: Someone, name: string) => who.page.locator(`.file-row[data-path$="/${name}"]`);
const bin = (who: Someone) => row(who, "Pendulum.mo").press("Delete");

async function openTrash(who: Someone) {
  await who.page.getByRole("button", { name: "More in Files" }).click();
  await who.page.getByRole("menuitem", { name: /Trash \(1\)/ }).click();
  return who.page.locator(".trash-row");
}

/** The hub shared, Ada on Pendulum.mo and Ben on Balance, in its folder. `away` is what Ben does while Ada's
 *  connection is down. It ends once Ben's window shows it done: the server says it as the step ends, later than the
 *  disk has it, and Ada back before that would still be told. */
async function guests(away: (ben: Someone, root: string) => Promise<void>) {
  const hub = await threeInAHub();
  try {
    const [ada, ben] = hub.people;
    await ben.page.locator(".file-row", { hasText: "Control" }).click();
    await openText(ben.page, "Balance.mo");
    await openText(ada.page, "Pendulum.mo");
    hub.front.say("Ada", "edit", 600_000); // her connections end, and none is taken until she is let back
    await banner(ada, "No connection").waitFor();
    await away(ben, hub.root);
    hub.front.say("Ada", "edit", 0);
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
  skip,
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await bin(ben);
    await row(ben, "Pendulum.mo").waitFor({ state: "detached" });
    assert.ok(!fs.existsSync(path.join(root, "Pendulum.mo")), "the file isn't in the trash");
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
  skip,
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await row(ben, "Pendulum.mo").click({ button: "right" });
    await ben.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = ben.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await row(ben, "Rod.mo").waitFor();
    assert.ok(fs.existsSync(path.join(root, "Rod.mo")), "it wasn't renamed");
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
  skip,
  timeout: 240_000,
}, async () => {
  const { hub, file, ada, ben } = await guests(async (ben, root) => {
    await bin(ben);
    await row(ben, "Pendulum.mo").waitFor({ state: "detached" });
    await (await openTrash(ben)).getByRole("button", { name: "Delete forever" }).click();
    await ben.page.getByRole("button", { name: "Delete forever" }).last().click();
    await ben.page.locator(".trash-row").waitFor({ state: "detached" });
    assert.equal(fs.readdirSync(path.join(root, ".paperboat/trash")).length, 0, "still in the trash");
  });
  try {
    await said(ada, "This file is no longer there", file);
    assert.equal(await banner(ada, "This file is no longer there").getByRole("button", { name: "Restore" }).count(), 0);
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await hub.close();
  }
});
