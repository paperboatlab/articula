// End to end in a browser (articula#626): parts added before the ones asked for before them have come each get a name and a
// place of their own, from Ctrl K, `/`, a double click in the library, a drop and Ctrl D, and Ctrl Z takes them back. Needs
// the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("partsApart.test.ts", { omc: true });

const TANK = `model Tank
  Modelica.Blocks.Math.Gain G1(k = 1) annotation(Placement(transformation(extent = {{-40, 20}, {-20, 40}})));
end Tank;
`;
const GAIN = "Modelica.Blocks.Math.Gain";

test("parts added one right after the other each have a name and a place of their own (#626)", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-apart-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TANK);
  const { page, close } = await startApp(file, tmp);
  try {
    const nodes = page.locator(".react-flow__node");
    const count = (n: number) =>
      page.waitForFunction((n) => document.querySelectorAll(".react-flow__node").length === n, n, { timeout: 30_000 });
    const first = page.locator('.react-flow__node[data-id="G1"]');
    await first.waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Library" }).click();
    await page.getByPlaceholder("Search components, ports, domains…").fill(GAIN);
    const card = page.locator(".library-card", { has: page.getByTitle(GAIN, { exact: true }) });
    await card.waitFor();
    const canvas = (await page.locator(".react-flow").boundingBox())!;
    const g1 = (await first.boundingBox())!;

    // omc gets the first part only once all of them are asked for
    await page.evaluate(() => {
      const { send } = WebSocket.prototype;
      const held: (() => void)[] = [];
      WebSocket.prototype.send = function (data) {
        if (!String(data).includes("addComponent(")) return send.call(this, data);
        held.push(() => send.call(this, data));
      };
      const go = () => {
        WebSocket.prototype.send = send;
        for (const one of held) one();
      };
      Object.assign(window, { go });
    });
    const search = async (key: string) => {
      await page.locator(".canvas").focus();
      await page.keyboard.press(key);
      const box = page.locator(".search-box").getByRole("combobox");
      await box.fill("Gain");
      await page.getByRole("option", { name: "Gain" }).first().waitFor();
      await page.keyboard.press("Enter");
      await box.waitFor({ state: "detached" });
    };
    const drop = (x: number, y: number) =>
      page.evaluate(
        ([cls, clientX, clientY]) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.setData("application/x-articula-class", cls);
          const on = { bubbles: true, cancelable: true, dataTransfer, clientX, clientY };
          document.querySelector(".react-flow__pane")!.dispatchEvent(new DragEvent("drop", on));
        },
        [GAIN, x, y] as const,
      );
    await first.click({ position: { x: 16, y: 6 } });
    for (let i = 0; i < 2; i++) await page.keyboard.press("ControlOrMeta+d");
    for (let i = 0; i < 2; i++) await card.dblclick();
    for (let i = 0; i < 2; i++) await search("ControlOrMeta+k");
    for (let i = 0; i < 2; i++) await search("/");
    const free = { x: canvas.x + 60, y: canvas.y + canvas.height - 60 };
    for (let i = 0; i < 2; i++) await drop(free.x, free.y);
    await drop(g1.x, g1.y);
    await page.evaluate(() => (window as unknown as { go: () => void }).go());
    await count(12);
    await shot(page, "parts-apart");

    const places = await nodes.evaluateAll((all) => (all as HTMLElement[]).map((n) => n.style.transform));
    assert.equal(new Set(places).size, 12, `each has its place: ${places.join("  ")}`);
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => !document.title.startsWith("● "));
    const names = () => [...fs.readFileSync(file, "utf8").matchAll(/Math\.Gain (\w+)/g)].map((m) => m[1]);
    assert.deepEqual(names().sort(), Array.from({ length: 12 }, (_, i) => `G${i + 1}`).sort());
    // the first of the two drops is where it was dropped
    const boxes = await nodes.evaluateAll((all) => all.map((n) => n.getBoundingClientRect().toJSON()));
    const near = boxes.filter((b) => Math.abs(b.x - free.x) < 30 && Math.abs(b.y - free.y) < 30);
    assert.equal(near.length, 1, JSON.stringify([free, boxes]));

    // those that came close together are one step
    await page.locator(".canvas").focus();
    for (let i = 0; i < 11 && (await nodes.count()) > 1; i++) {
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(700);
    }
    await count(1);
  } finally {
    await close();
  }
});
