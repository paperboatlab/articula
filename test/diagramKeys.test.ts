// In a browser: the diagram's keys are off while the diagram isn't in front. The built page (npm run build) against
// tank.ts's stand-in for the server, with one part in Tank. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const INSTANCE = { name: "Tank", elements: [{ $kind: "component", name: "valve", type: "Tank.Valve" }] };

test("R, F, Backspace and Delete in the Text view leave the hidden diagram's picked part alone", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const asked: string[] = [];
    await openTank(page, dist, (m) => {
      asked.push(m.expr ?? m.op);
      return m.expr === "getModelInstance(Tank)" ? JSON.stringify(JSON.stringify(INSTANCE)) : reply(m);
    });
    /** What the keys ask of the model. */
    const press = async () => {
      // the focus is nowhere, as when the text in front takes no typing while another file opens
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.waitForTimeout(500);
      asked.length = 0;
      for (const key of ["r", "f", "Backspace", "Delete"]) await page.keyboard.press(key);
      await page.waitForTimeout(1000);
      return asked.filter((e) => /^(updateComponent|deleteComponent|addComponent|setComponent)/.test(e));
    };
    await page.locator('.react-flow__node[data-id="valve"]').click();
    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".stage-text").waitFor();
    assert.deepEqual(await press(), [], "in Text");
    await page.getByRole("radio", { name: "Diagram" }).click();
    assert.notDeepEqual(await press(), [], `on the diagram: ${asked.join("\n")}`);
  } finally {
    await browser.close();
  }
});
