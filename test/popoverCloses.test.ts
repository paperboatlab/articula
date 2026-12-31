// End to end in a browser: how a part's popover closes (paperboat-ui#818). Escape closes the list of variables to bind
// to first and only then the popover, and what is typed with an SI prefix is written when Escape or a press elsewhere
// takes the popover away. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's
// omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("popoverCloses.test.ts", { omc: true });

const RIG = `model Rig
  parameter Real gain = 2;
  Modelica.Blocks.Continuous.Integrator integrator annotation(Placement(transformation(extent = {{0, -10}, {20, 10}})));
end Rig;
`;

test("a popover closes its list first on Escape, and keeps what was typed as it goes", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-popover-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, port, close } = await startApp(file, tmp);
  const omc = omcFrom(page, port);
  try {
    const node = page.locator('.react-flow__node[data-id="integrator"]');
    await node.waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const popover = page.locator(".studio-popover");
    const open = async () => {
      if (!(await popover.count())) await node.click();
      await popover.waitFor();
    };

    await open();
    await popover.getByTitle("Bind k to a variable").click();
    const list = popover.locator(".studio-bind-pick");
    await list.waitFor();
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    assert.equal(await popover.count(), 1, "the first Escape closes only the list");
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });

    for (const [typed, away] of [
      ["2k", () => page.keyboard.press("Escape")],
      ["3k", () => page.locator(".react-flow__pane").click({ position: { x: 20, y: 200 } })],
    ] as const) {
      await open();
      await popover.getByLabel("integrator.k", { exact: true }).fill(typed);
      await away();
      await popover.waitFor({ state: "detached" });
      const value = String(Number(typed.slice(0, -1)) * 1000);
      let got = "";
      for (let i = 0; i < 100 && got !== value; i++) {
        await page.waitForTimeout(100);
        got = JSON.parse(await omc("getComponentModifierValue(Rig, integrator.k)")) as string;
      }
      assert.equal(got, value, typed);
    }
  } finally {
    await close();
  }
});
