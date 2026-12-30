// End to end in a browser (articula#624, #625): what an edit, its undo and its redo leave in the file, with a save
// between them or not, is that edit and no other byte. The model is written by hand, with Unix and with Windows line
// ends. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and
// a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { openVariable, skipServer, startApp, tempDir, tickInExport } from "./browser.ts";

const skip = skipServer("ownText.test.ts", { omc: true });

const DRIVE = `within ;
model Drive   "A drive"
  parameter Real mass = 0.1; // both
  parameter Real g=9.81,  h = 2 "two of them"; /* the height */
  Modelica.Blocks.Math.Gain a(k=2)  annotation (Placement(transformation(extent={{-70,10},{-50,30}}))); // the first
  Modelica.Blocks.Math.Gain b(k=mass)
    annotation (Placement(transformation(extent={{-10,10},{10,30}})));


equation
  a.u = mass*time;   // by hand
  connect(a.y,  b.u) annotation (Line(points={{-49,20},{-12,20}}));
end Drive;
`;

async function until(what: string, right: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 80; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

/** Each edit, and what the file has then for what it had. */
type Case = { what: string; act: (page: Page) => Promise<unknown>; now: (text: string) => string };
const swap = (from: string, to: string) => (text: string) => {
  assert.ok(text.includes(from), from);
  return text.replaceAll(from, to);
};
const type = async (page: Page, label: string, words: string) => {
  await openVariable(page, label.replace(/^(Value|Name) of /, ""));
  await page.getByLabel(label, { exact: true }).fill(words);
  await page.keyboard.press("Enter");
};
const node = (page: Page, part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
/** Picks a part, once the popover of the one picked before is gone: it lies over its neighbours. */
const pick = async (page: Page, part: string) => {
  await page.keyboard.press("Escape");
  await page.locator(".studio-popover").waitFor({ state: "detached" });
  await node(page, part).click({ position: { x: 16, y: 6 } });
};
const VALUE: Case = {
  what: "a value",
  act: (page) => type(page, "Value of mass", "0.5"),
  now: swap("mass = 0.1", "mass = 0.5"),
};
const NAME: Case = {
  what: "a name",
  act: (page) => type(page, "Name of mass", "load"),
  now: swap("mass", "load"),
};
const MOVE: Case = {
  what: "a move",
  act: async (page) => {
    await pick(page, "a");
    await page.keyboard.press("r");
  },
  now: swap(
    "transformation(extent={{-70,10},{-50,30}})",
    "transformation(extent={{-10,-10},{10,10}}, origin = {-60, 20}, rotation = 270.0)",
  ),
};
const DELETE: Case = {
  what: "a Delete",
  act: async (page) => {
    await pick(page, "b");
    await page.keyboard.press("Delete");
  },
  now: (text) =>
    text.replace(/ {2}Modelica\.Blocks\.Math\.Gain b[^;]*;\r?\n/, "").replace(/ {2}connect[^;]*;\r?\n/, ""),
};
const ADDED: Case = {
  what: "a part added",
  act: async (page) => {
    await pick(page, "a");
    await page.keyboard.press("ControlOrMeta+d");
  },
  now: (text) => {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const b = "{{-10,10},{10,30}})));";
    assert.ok(text.includes(b));
    return text.replace(b, `${b}${eol}  Modelica.Blocks.Math.Gain G1 PLACED;`);
  },
};
/** `mass` made private, which Export station does and saves. */
const madePrivate = (text: string) => {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const line = `  parameter Real mass = 0.1; // both${eol}`;
  return swap(line, "")(text).replace(`equation${eol}`, `protected${eol}${line}equation${eol}`);
};

for (const eol of ["\n", "\r\n"])
  test(`an edit, its undo and its redo change no other byte, saved between or not, with ${JSON.stringify(eol)} (#624)`, {
    skip,
    timeout: 280_000,
  }, async () => {
    const tmp = tempDir("articula-own-");
    const file = path.join(tmp, "work", "Drive.mo");
    fs.mkdirSync(path.dirname(file));
    const was = DRIVE.replaceAll("\n", eol);
    fs.writeFileSync(file, was);
    const { page, url, close } = await startApp(file, tmp, { go: false });
    const asked = new Set<unknown>(); // what the page asked the server for and has no answer to
    page.on("websocket", (w) => {
      if (/\/events\b/.test(w.url())) return; // an event stream is read over a socket too: its text is no answer
      w.on("framesent", (f) => void asked.add(JSON.parse(String(f.payload)).id));
      w.on("framereceived", (f) => {
        const { id, ok } = JSON.parse(String(f.payload));
        if (ok !== undefined) asked.delete(id);
      });
    });
    await page.goto(url);
    const wrong: string[] = [];
    try {
      await node(page, "a").waitFor({ timeout: 120_000 });
      await page.keyboard.press("Alt+v");
      await openVariable(page, "mass");
      await page.waitForTimeout(1500); // the first layout settles
      const marked = async () => (await page.title()).startsWith("●");
      // the mark comes before the model is read again: a value is typed over the one that shows then. And the canvas
      // settles into one undo step
      const settled = async () => {
        for (let quiet = 0; quiet < 9; quiet = asked.size ? 0 : quiet + 1) await page.waitForTimeout(100);
      };
      const press = async (key: string, unsaved = true) => {
        await page.locator(".canvas").focus();
        await page.keyboard.press(`ControlOrMeta+${key}`);
        await until(`${key}: ${unsaved ? "unsaved" : "saved"}`, async () => (await marked()) === unsaved);
        await settled();
      };
      // a part's new place is where the canvas put it
      const plain = (text: string) =>
        text.replace(/(Gain G1)\(k = 2\)\s+annotation\s*\(\s*Placement\(.*?\)\)\);/s, "$1 PLACED;");
      const saved = async (what: string, right: string) => {
        await press("s", false);
        const text = fs.readFileSync(file, "utf8");
        if (plain(text) !== right) wrong.push(`${what}:\n${text}`);
        return text;
      };
      const make = async (one: Case) => {
        await one.act(page);
        await until(one.what, marked);
        await settled();
      };
      for (const one of [VALUE, NAME, MOVE, DELETE, ADDED]) {
        const now = one.now(was);
        await make(one);
        await press("z", false);
        await press("Shift+z");
        const first = await saved(`${one.what}, redone`, now);
        await press("z");
        await saved(`${one.what}, saved and undone`, was);
        await press("Shift+z");
        assert.equal(await saved(`${one.what}, redone after that`, now), first, "the same text again");
        await press("z");
        await saved(`${one.what}, undone once more`, was);
      }
      const hidden = madePrivate(was);
      await tickInExport(page, "mass", () =>
        until("made private", () => plain(fs.readFileSync(file, "utf8")) === hidden),
      );
      await settled();
      await press("z");
      await saved("made private, undone", was);
      await press("Shift+z");
      await saved("made private, redone", hidden);
      await press("z");
      await saved("made private, undone once more", was);
      // the value typed back: nothing to save, and Ctrl Z has the other one again
      await make(VALUE);
      await type(page, "Value of mass", "0.1");
      await until("typed back", async () => !(await marked()));
      await settled();
      await press("z");
      await saved("typed back and undone", VALUE.now(was));
      await press("z");
      await saved("and undone", was);
      // two in one save, taken back one by one
      await make(VALUE);
      await make(MOVE);
      await saved("two", MOVE.now(VALUE.now(was)));
      await make(DELETE);
      await press("z", false);
      await press("z");
      await saved("the second taken back", VALUE.now(was));
      await press("z");
      await saved("both taken back", was);
      assert.deepEqual(wrong, []);
    } finally {
      if (wrong.length) console.log(wrong.join("\n----\n"));
      await close();
    }
  });
