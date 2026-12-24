// End to end in a browser (paperboat-ui#655): Ctrl Z twice in a row on the diagram, the second before omc has made the
// first, takes back two steps, and Ctrl Shift Z brings both again, one by one. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("quickUndo.test.ts", { omc: true });

const TANK = `model Tank
  Modelica.Blocks.Math.Gain g(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

test("Ctrl Z twice in a row takes back two steps, and redo has both", { skip, timeout: 180_000 }, async () => {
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
  } finally {
    await close();
  }
});
