// One person renames a class in Files while another types into a model that uses it: the name changes under their
// fingers, and nothing they type is lost (#631).
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { lineAfter, openText, textSeen, type, until } from "./text.ts";

test("a class renamed by one is renamed in the model another is typing in, and their words stay", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 120_000,
}, async () => {
  const hub = await threeInAHub();
  try {
    const rig = path.join(hub.root, "Rig.mo");
    fs.writeFileSync(rig, "model Rig\n  Pendulum p;\n  Real x;\nequation\n  x = p.q;\nend Rig;\n");
    const [ada, ben] = hub.people;
    await openText(ben.page, "Rig.mo");
    await lineAfter(ben.page, "Real x;");

    await ada.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
    await ada.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = ada.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByText("Renamed along in the models that use it:").waitFor();
    await dialog.getByRole("listitem").filter({ hasText: "Rig" }).waitFor();
    await dialog.getByLabel("New class name").fill("Rod");

    const words = "// Ben writes all the while the class is renamed";
    const typing = type(ben.page, words);
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await ada.page.locator(".toast", { hasText: "Renamed Pendulum to Rod, also in Rig" }).waitFor();
    await typing;

    const want = `model Rig\n  Rod p;\n  Real x;\n  ${words}\nequation\n  x = p.q;\nend Rig;\n`;
    const read = () => fs.readFileSync(rig, "utf8");
    assert.ok(await until(() => read().replace(/\n +\/\//, "\n  //") === want), `the file: ${read()}`);
    assert.ok(await until(async () => (await textSeen(ben.page)) === read()), `Ben sees: ${await textSeen(ben.page)}`);
    assert.ok(fs.existsSync(path.join(hub.root, "Rod.mo")));
  } finally {
    await hub.close();
  }
});

test("a class renamed by one while another types into it: they type on in the same editor, into the new file", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 120_000,
}, async () => {
  const hub = await threeInAHub();
  try {
    const [ada, ben] = hub.people;
    await openText(ben.page, "Pendulum.mo");
    await lineAfter(ben.page, "parameter Real l");
    await type(ben.page, "// Ben's words:");
    const editor = await ben.page.locator(".stage-text .cm-content").elementHandle();

    await ada.page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
    await ada.page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = ada.page.getByRole("dialog", { name: "Rename Pendulum" });
    await dialog.getByLabel("New class name").fill("Rod");
    const typing = type(ben.page, " typed as it is renamed");
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await ben.page.waitForFunction(() => document.title.includes("Rod"));
    await typing;
    await type(ben.page, " and after it");

    const file = path.join(hub.root, "Rod.mo");
    const read = () => fs.readFileSync(file, "utf8");
    const words = "// Ben's words: typed as it is renamed and after it";
    assert.ok(await until(() => read().includes(words)), read());
    assert.ok(await until(async () => (await textSeen(ben.page)) === read()), `Ben sees: ${await textSeen(ben.page)}`);
    assert.ok(await editor!.evaluate((e) => e.isConnected), "the editor was made anew");
    assert.ok(!fs.existsSync(path.join(hub.root, "Pendulum.mo")), "the old file came back");
    assert.deepEqual(ben.errors, []);
  } finally {
    await hub.close();
  }
});
