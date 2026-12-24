// End to end in a browser: Ctrl Z on the diagram while omc still works. Twice in a row, the second before omc has made the
// first, it takes back two steps, and Ctrl Shift Z brings both again, one by one (paperboat-ui#655). Before a change shows
// it takes back that change alone (paperboat-ui#654). One that the server refuses isn't counted (paperboat-ui#656). Needs
// the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("quickUndo.test.ts", { omc: true });

const TANK = `model Tank
  Modelica.Blocks.Math.Gain g(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

test("Ctrl Z while omc works: twice in a row, before a change shows, and refused", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-quick-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TANK);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = page.locator('.react-flow__node[data-id="g"]');
    const value = page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true });
    /** The dialog's value is `k`, and stays it: an undo that comes after it would change it again. */
    const shows = async (k: string) => {
      await page.waitForFunction(
        (k) => document.querySelector<HTMLInputElement>('[role=dialog] input[aria-label="g.k"]')?.value === k,
        k,
        { timeout: 20_000 },
      );
      await page.waitForTimeout(700);
      if ((await value.inputValue()) !== k) throw new Error(`g.k is ${await value.inputValue()}, not ${k}`);
    };
    await node.waitFor({ timeout: 120_000 });
    await node.click();
    await shows("1");
    for (const k of ["7", "8", "9"]) {
      await value.fill(k);
      await page.keyboard.press("Enter");
      await shows(k);
    }
    await page.locator(".canvas").focus();
    const press = async (...keys: string[]) => {
      for (const key of keys) await page.keyboard.press(`ControlOrMeta+${key}`);
    };
    await press("z", "z");
    await shows("7");
    await press("Shift+z");
    await shows("8");
    await press("Shift+z");
    await shows("9");

    // before the change shows
    const set = async (k: string) => {
      await value.fill(k);
      await page.keyboard.press("Enter");
      await page.locator(".canvas").focus();
    };
    await set("4");
    await press("z");
    await shows("9");
    await press("Shift+z");
    await shows("4");

    // refused: the server is asked for something it doesn't do
    await page.evaluate(() => {
      const { send } = WebSocket.prototype;
      Object.assign(window, { allow: () => Object.assign(WebSocket.prototype, { send }) });
      WebSocket.prototype.send = function (data) {
        const m = JSON.parse(String(data));
        const edit = m.op === "put_back" || (m.op === "omc" && /^(set|update|delete|add)/.test(m.expr));
        send.call(this, edit ? JSON.stringify({ id: m.id, op: "omc", expr: "refused()" }) : data);
      };
    });
    await press("z", "z");
    await shows("4");
    await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
    await set("2");
    await shows("2");
    for (const k of ["4", "9", "8"]) {
      await press("z");
      await shows(k);
    }
  } finally {
    await close();
  }
});
