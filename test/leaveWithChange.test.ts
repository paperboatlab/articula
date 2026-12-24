// End to end in a browser (articula#612): a change of the diagram that omc hasn't made yet, as another file comes, goes into
// its own file, and the other files stay as they were, byte for byte. By a tab, a row of Files, a new class, the closing of
// its tab and another folder; also one made while the next file is read, and an undo. And the window asks before it
// closes. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime)
// and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("leaveWithChange.test.ts", { omc: true });

const PARTS = ["tab", "row", "read", "made", "closed", "window", "folder"];
const line = (part: string, x: number) =>
  `  Modelica.Blocks.Math.Gain ${part}(k=1)  annotation (Placement(transformation(extent={{${x},-10},{${x + 20},10}})));\n`;
/** As omc wouldn't lay it out: a file that omc has written is another one. */
const model = (name: string, parts: string[]) =>
  `within ;\nmodel ${name} "by hand"\n${parts.map((part) => line(part, 30 * PARTS.indexOf(part) - 100)).join("")}end ${name};\n`;

/** Holds back what the page sends from the next message like `first` on, for `ms`. */
const hold = (page: Page, first: string, ms: number) =>
  page.evaluate(
    ([first, ms]) => {
      const { send } = WebSocket.prototype;
      let held: (() => void)[] | null = null;
      WebSocket.prototype.send = function (data) {
        if (!held && !String(data).includes(first)) return send.call(this, data);
        if (!held)
          setTimeout(() => {
            WebSocket.prototype.send = send;
            for (const go of held!) go();
          }, ms);
        (held ??= []).push(() => send.call(this, data));
      };
    },
    [first, ms] as const,
  );

test("a change made right before another file comes is in its own file, and no other is written (#612)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-leave-");
  const others = ["work/Tank", "work/Wheel", "work/Valve", "work/Gear", "beta/Rotor", "beta/Stator"];
  const pump = path.join(tmp, "work/Pump.mo");
  for (const dir of ["work", "beta"]) fs.mkdirSync(path.join(tmp, dir));
  for (const file of others) fs.writeFileSync(path.join(tmp, `${file}.mo`), model(path.basename(file), ["tab"]));
  fs.writeFileSync(pump, model("Pump", PARTS));
  const { page, close } = await startApp(path.join(tmp, "work/Tank.mo"), tmp);
  try {
    const row = (name: string) => page.locator(`.file-row[data-path$="/${name}.mo"]`);
    const tab = (name: string) => page.locator("[role=tab]", { hasText: name }).first();
    const part = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    const titled = async (title: string, what = "") => {
      for (let i = 0; i < 80 && (await page.title()) !== `${title} · Articula`; i++) await page.waitForTimeout(250);
      assert.equal(await page.title(), `${title} · Articula`, what);
    };
    const remove = async (name: string) => {
      await part(name).click();
      await page.keyboard.press("Delete");
    };
    const command = async (words: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type(words);
      await page.waitForTimeout(300);
      await page.keyboard.press("Enter");
    };
    const left = [...PARTS];
    /** Deletes the part `way` of Pump, whose edit omc gets late, and leaves Pump meanwhile. */
    const leave = async (way: string, by: () => Promise<unknown>, title: string) => {
      await hold(page, `deleteComponent(${way}`, 2000);
      await remove(way);
      left.splice(left.indexOf(way), 1);
      await by();
      await titled(title, way);
      assert.equal(fs.readFileSync(pump, "utf8"), model("Pump", left), `${way}: the change is in its own file`);
    };
    const back = async (from: () => Promise<unknown> = () => tab("Pump").click()) => {
      await from();
      await titled("Pump.mo");
      await part("folder").waitFor();
      const shown = await page.locator(".react-flow__node").evaluateAll((all) => all.map((n) => n.dataset.id));
      assert.deepEqual(shown.sort(), [...left].sort(), "the diagram has what the file has");
    };

    await part("tab").waitFor({ timeout: 120_000 });
    await back(() => row("Pump").dblclick()); // to stay as a tab
    await leave("tab", () => tab("Tank").click(), "Tank.mo");
    await back();
    await leave("row", () => row("Wheel").dblclick(), "Wheel.mo");
    await back();

    // a change made while the next file is being read
    await hold(page, '"op":"open"', 2000);
    await row("Valve").dblclick();
    await leave("read", () => Promise.resolve(), "Valve.mo");
    await back();

    await leave(
      "made",
      async () => {
        await command("New class");
        await page.getByRole("dialog", { name: "New class" }).getByLabel("name", { exact: true }).fill("Made");
        await page.keyboard.press("Enter");
      },
      "Made.mo",
    );
    await back();
    await leave("closed", () => tab("Pump").click({ button: "middle" }), "Valve.mo"); // its neighbour
    await back(() => row("Pump").dblclick());

    // of two files asked for, the last one comes, also when the first is read later
    await hold(page, '"op":"open"', 1000);
    await row("Gear").click();
    await tab("Tank").click();
    await page.waitForTimeout(3000);
    await titled("Tank.mo", "the last one");
    await back();

    // the window asks before it closes, and the change is saved after it stays
    const asked = page.waitForEvent("dialog", { timeout: 1500 });
    await hold(page, "deleteComponent(window", 2000);
    await remove("window");
    left.splice(left.indexOf("window"), 1);
    void page.close({ runBeforeUnload: true });
    await (await asked).dismiss();
    await titled("● Pump.mo");

    // another folder: it asks
    await page.evaluate(
      (to) => {
        const none = async () => null;
        const shell = { pickFolder: async () => to, pickFile: none, pickSave: none, reveal() {} };
        Object.assign(window, { paperboatShell: shell });
      },
      path.join(tmp, "beta"),
    );
    await page.keyboard.press("ControlOrMeta+s");
    await titled("Pump.mo");
    await hold(page, "deleteComponent(folder", 2000);
    await remove("folder");
    await command("Open folder");
    await page
      .getByRole("dialog", { name: /Pump\.mo/ })
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await row("Rotor").waitFor({ timeout: 60_000 });
    assert.equal(fs.readFileSync(pump, "utf8"), model("Pump", []), "another folder: the change is in its own file");
    for (const file of others)
      assert.equal(fs.readFileSync(path.join(tmp, `${file}.mo`), "utf8"), model(path.basename(file), ["tab"]), file);

    // an undo, right before one goes: back, the diagram has it
    await row("Rotor").dblclick();
    await titled("Rotor.mo");
    await row("Stator").dblclick();
    await titled("Stator.mo");
    await page.waitForTimeout(700); // the canvas settles into one step
    await remove("tab");
    await titled("● Stator.mo");
    await page.waitForTimeout(700);
    await hold(page, '"op":"put_back"', 1000);
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await tab("Rotor").click();
    await titled("Rotor.mo");
    await tab("Stator").click();
    await titled("Stator.mo");
    await part("tab").waitFor({ timeout: 5000 });
    for (const file of ["beta/Rotor", "beta/Stator"])
      assert.equal(fs.readFileSync(path.join(tmp, `${file}.mo`), "utf8"), model(path.basename(file), ["tab"]), file);
  } finally {
    await close();
  }
});
