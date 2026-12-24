// End to end in a browser (articula#607): Ctrl Z in the moment a tab brings another file's diagram takes nothing of the
// file before into it: neither once that one is saved, when the page has the new model and hasn't drawn it, nor as the new
// diagram is drawn. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("undoOwnModel.test.ts", { omc: true });

const model = (name: string, k: number, more: string) => `within ;
model ${name} "by hand"
  Modelica.Blocks.Math.Gain g(k=${k})  annotation (Placement(transformation(extent={{-10,-10},{10,10}})));
  Modelica.Blocks.Math.Gain ${more}  annotation (Placement(transformation(extent={{30,-10},{50,10}})));
end ${name};
`;

test("Ctrl Z just as another file's diagram comes changes nothing in it (#607)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-own-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const [tank, pump] = [path.join(work, "Tank.mo"), path.join(work, "Pump.mo")];
  fs.writeFileSync(tank, model("Tank", 1, "h"));
  fs.writeFileSync(pump, model("Pump", 2, "p"));
  const { page, close } = await startApp(tank, tmp);
  try {
    const titled = (title: string) =>
      page.waitForFunction((t) => document.title === t, `${title} · Articula`, { timeout: 60_000 });
    const tab = (name: string) => page.locator("[role=tab]", { hasText: name }).first();
    const part = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);

    await part("h").waitFor({ timeout: 120_000 });
    await page.locator('.file-row[data-path$="/work/Pump.mo"]').dblclick(); // to stay as a tab
    await part("p").waitFor({ timeout: 60_000 });
    const set = async (k: string) => {
      await part("g").click();
      await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill(k);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await titled("● Pump.mo");
      await page.waitForTimeout(1000);
    };
    await set("5");

    // Pump isn't saved as the tab is clicked: it is saved first, and Tank comes with the server's answer
    for (const [moment, k] of [
      ["saved", "6"],
      ["drawn", "7"],
    ] as const) {
      await set(k);
      await page.evaluate((moment) => {
        const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
        if (moment === "drawn") {
          const seen = new MutationObserver(() => {
            if (!document.querySelector('main.panel.stage[aria-label="Tank"]')) return;
            seen.disconnect();
            press();
          });
          return seen.observe(document.body, { attributes: true, childList: true, subtree: true });
        }
        const { send } = WebSocket.prototype;
        WebSocket.prototype.send = function (data) {
          const asked = JSON.parse(String(data));
          const answer = (e: MessageEvent) => {
            if (JSON.parse(String(e.data)).id !== asked.id) return;
            this.removeEventListener("message", answer);
            press(); // the page's own listener has run, and what it left to do at once
          };
          if (asked.op === "save") {
            WebSocket.prototype.send = send;
            this.addEventListener("message", answer);
          }
          send.call(this, data);
        };
      }, moment);
      await tab("Tank").click();
      await part("h").waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2000);
      assert.equal(await page.title(), "Tank.mo · Articula", `${moment}: nothing changed`);
      assert.deepEqual([await part("h").count(), await part("p").count()], [1, 0], `${moment}: its own parts`);
      await tab("Pump").click(); // Tank is saved on the way, if anything changed in it
      await part("p").waitFor({ timeout: 60_000 });
      await page.waitForTimeout(1000);
      assert.equal(fs.readFileSync(tank, "utf8"), model("Tank", 1, "h"), `${moment}: the file is as it was`);
    }
    assert.match(fs.readFileSync(pump, "utf8"), /g\(k ?= ?7\)/, "and the other has its own");
  } finally {
    await close();
  }
});
