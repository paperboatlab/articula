// The host's own window on a model's diagram and runs while `paperboat share` shares the hub and a guest types in the
// same model's text (#615). Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import { acrossIcon } from "../browser.ts";
import { ended } from "../run-cards.ts";
import { bare, drag, graphic, move, node } from "./diagram.ts";
import { hostAndShare, isLive, needsShare } from "./share.ts";
import { lineAfter, openText, textSeen, type, typeAfter, until } from "./text.ts";

const parts = ["share", "guestRules", "liveRoutes", "liveText"] as const;

const LAB: Record<string, string> = {
  "Lab/package.mo": `package Lab "The arm's drive"
  connector In = input Real;
  connector Out = output Real;
end Lab;
`,
  "Lab/Amp.mo": `within Lab;
block Amp "A gain"
  parameter Real k = 1 "Gain";
  In u annotation(Placement(transformation(origin = {-100, 0}, extent = {{-10, -10}, {10, 10}})));
  Out y annotation(Placement(transformation(origin = {100, 0}, extent = {{-10, -10}, {10, 10}})));
equation
  y = k*u;
  annotation(Icon(graphics = {Rectangle(extent = {{-100, 100}, {100, -100}})}));
end Amp;
`,
  "Lab/Rig.mo": `within Lab;
model Rig "Three gains"
  // by hand
  Amp a(k=2)  annotation (Placement(transformation(extent={{-70,10},{-50,30}}))); // the first
  Amp b annotation (Placement(transformation(extent={{-10,10},{10,30}})));
  Amp c annotation (Placement(transformation(extent={{50,10},{70,30}})));

equation
  a.u = time;
  connect(a.y, b.u);
end Rig;
`,
};

/** `file`'s row, its folder opened first where it is closed. */
async function row(page: Page, folder: string, file: string) {
  const found = page.locator(`.file-row[data-path$="/${file}"]`);
  await page.locator(".file-row").first().waitFor();
  if (!(await found.count())) await page.locator(".file-row", { hasText: folder }).first().click();
  await found.click();
}

/** The hub shared, the host's window on the diagram of Rig and Ada on its text. */
async function onRig() {
  const hub = await hostAndShare();
  try {
    for (const [name, text] of Object.entries(LAB)) {
      fs.mkdirSync(path.dirname(path.join(hub.root, name)), { recursive: true });
      fs.writeFileSync(path.join(hub.root, name), text);
    }
    const file = path.join(hub.root, "Lab/Rig.mo");
    const running = await hub.start();
    const host = await hub.open("Pendulum.mo");
    await row(host.page, "Lab", "Lab/Rig.mo");
    await host.page.getByRole("radio", { name: "Diagram" }).click();
    await node(host.page, "c").waitFor();
    await host.page.locator('.react-flow__edge[data-id="a.y|b.u"]').waitFor({ state: "attached" });
    await host.page.waitForTimeout(500); // the view is fitted to the model once
    const ada = await hub.join(running, "Ada");
    await row(ada.page, "Lab", "Lab/Rig.mo");
    await ada.page.getByRole("radio", { name: "Text" }).click();
    await ada.page.locator(".stage-text .cm-line", { hasText: "by hand" }).waitFor();
    return { hub, host, ada, file, disk: () => fs.readFileSync(file, "utf8") };
  } catch (e) {
    await hub.close();
    throw e;
  }
}

test("the host draws while a guest types in the model's text: both stay, and Ctrl Z takes back the host's own", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, host, ada, disk } = await onRig();
  try {
    const before = disk();
    const words = "da types this while the host moves a part about and sets a value of another one";
    await typeAfter(ada.page, "// by hand", "// A");
    const typing = type(ada.page, words);
    await move(host.page, "c", 60);
    await node(host.page, "a").click({ position: { x: 16, y: 6 } });
    await host.page.getByRole("dialog", { name: "a parameters" }).locator("input").first().fill("7");
    await host.page.keyboard.press("Enter");
    await typing;
    const moved = /Amp c annotation \(Placement\(transformation\(extent=\{\{50,-\d+\}/;
    assert.ok(await until(() => moved.test(disk()) && /Amp a\(k=7\)/.test(disk()) && disk().includes(words)), disk());
    assert.ok(await until(async () => (await textSeen(ada.page)) === disk()), await textSeen(ada.page));

    await bare(host.page);
    await host.page.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => /Amp a\(k=2\)/.test(disk())), disk());
    await host.page.keyboard.press("ControlOrMeta+z");
    const typed = before.replace("// by hand\n", (line) => `${line}${/ {2}\/\/ A.*\n/.exec(disk())![0]}`);
    assert.ok(await until(() => disk() === typed), disk());
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

test("a text the host types on the diagram stays while a guest types in the model's text", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, host, ada, disk } = await onRig();
  try {
    await graphic(host.page, "Text on the diagram");
    const text = host.page.locator(".react-flow__node-drawing");
    await text.waitFor();
    assert.ok(await until(() => /Text\(extent/.test(disk())), disk());
    const box = (await text.boundingBox())!;
    await host.page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const field = host.page.getByRole("textbox", { name: "Text on the diagram" });
    await field.fill("The val");
    await typeAfter(ada.page, "// by hand", "// Ada meanwhile");
    assert.ok(await until(() => disk().includes("// Ada meanwhile")), disk());
    await delay(1500); // the host's window reads it
    assert.equal(await field.inputValue(), "The val");
    await field.press("End");
    await field.pressSequentially("ve");
    await field.press("Enter");
    assert.ok(await until(() => /textString = "The valve"/.test(disk())), disk());
    assert.match(disk(), /\/\/ Ada meanwhile/);
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

test("an icon the host draws and saves while a guest types in the same class: both stay", {
  skip: needsShare(...parts),
  timeout: 240_000,
}, async () => {
  const { hub, host, ada } = await onRig();
  try {
    const file = path.join(hub.root, "Lab/Amp.mo");
    const disk = () => fs.readFileSync(file, "utf8");
    await row(host.page, "Lab", "Lab/Amp.mo");
    await host.page.getByRole("radio", { name: "Icon", exact: true }).click();
    const stage = host.page.locator(".icon-stage");
    await stage.locator("rect:not(.icon-port)").first().waitFor();
    await row(ada.page, "Lab", "Lab/Amp.mo");
    await ada.page.locator(".stage-text .cm-line", { hasText: "parameter Real k" }).waitFor();
    await typeAfter(ada.page, "parameter Real k", "// Ada on the gain");

    const box = (await stage.boundingBox())!;
    const at = (x: number, y: number) => ({
      x: box.x + box.width * acrossIcon(x),
      y: box.y + (box.height * y) / 100,
    });
    await host.page.getByRole("button", { name: "rect", exact: true }).first().click();
    await drag(host.page, at(20, 20), at(60, 40));
    await host.page.getByRole("button", { name: "select", exact: true }).first().click();
    await host.page
      .getByRole("button", { name: /^Saved?$/ })
      .first()
      .click();
    const drawn = /Rectangle\(extent = \{\{-60, 20\}, \{20, 60\}\}/;
    assert.ok(await until(() => drawn.test(disk())), disk());
    assert.match(disk(), /\/\/ Ada on the gain/);
    assert.ok(await until(async () => (await textSeen(ada.page)) === disk()), await textSeen(ada.page));
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});

test("a share that starts while the host simulates lets the run end, and the next run reads what a guest typed", {
  skip: needsShare(...parts),
  timeout: 300_000,
}, async () => {
  const hub = await hostAndShare();
  try {
    const host = await hub.open("Pendulum.mo");
    const simulate = () => host.page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
    await simulate();
    await host.page.getByRole("button", { name: "Stop", exact: true }).first().waitFor();
    const running = await hub.start();
    await ended(host.page, 1, 120_000);
    assert.ok(await until(() => isLive(host)), "the host's window didn't join");

    const ada = await hub.join(running, "Ada");
    await openText(ada.page, "Pendulum.mo");
    const file = path.join(hub.root, "Pendulum.mo");
    await lineAfter(ada.page, "der(w)");
    await type(ada.page, '  assert(time < 0, "Ada was here")');
    await ada.page.keyboard.type(";");
    // at once, before the host's window has had its moment to read the file
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes('"Ada was here");')));
    await simulate();
    // the run itself fails with what she typed: its card says so (the editor shows her words before any run does)
    const failed = (words: string) => host.page.locator(".stop-card", { hasText: words });
    await ended(host.page, 2, 120_000);
    await failed("Ada was here").waitFor();
    // and what the host has typed this very moment
    await host.page.locator(".stage-text .cm-line", { hasText: "Ada was here" }).click();
    await host.page.keyboard.press("End");
    for (let n = 0; n < 3; n++) await host.page.keyboard.press("ArrowLeft");
    await host.page.keyboard.type(", so was the host");
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes('so was the host");')));
    await simulate();
    await ended(host.page, 3, 120_000);
    await failed("Ada was here, so was the host").waitFor();
    // and an export has what she types now
    await lineAfter(ada.page, "der(w)");
    await type(ada.page, '  assert(time >= 0, "before the export")');
    await ada.page.keyboard.type(";");
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes('"before the export");')));
    await host.page.keyboard.press("ControlOrMeta+e");
    const dialog = host.page.getByRole("dialog", { name: "Export" });
    await dialog.getByRole("option", { name: /^Flat model/ }).click();
    await dialog
      .getByRole("button", { name: /^Export\b/ })
      .last()
      .click();
    const flat = path.join(hub.root, "out/Pendulum.flat.mo");
    assert.ok(await until(() => fs.existsSync(flat), 60_000), "no flat model was written");
    assert.match(fs.readFileSync(flat, "utf8"), /so was the host/);
    assert.match(fs.readFileSync(flat, "utf8"), /before the export/);
    assert.deepEqual([...host.errors, ...ada.errors], []);
  } finally {
    await hub.close();
  }
});
