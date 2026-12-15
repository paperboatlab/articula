// End to end in a browser: a model the Files tree doesn't list, as a hub keeps them (pedal/ToneFilter.mo, a plain
// folder), opened by ?open= as Malachite's Open in Articula does. It exports as any model (its kind is its own, not
// its row's), and the empty tree points to it. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("unlisted.test.ts", { omc: true });

const TONE = `model ToneFilter
  parameter Real tone_hz = 800;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real x(start = 0, fixed = true);
equation
  der(x) = 2*3.14159*tone_hz*(u - x);
  y = x;
end ToneFilter;
`;

test("a model in a hub's plain folder, opened by ?open=: Export station and Start in Simplicial are on; Files points to it", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-unlisted-");
  const work = path.join(tmp, "hub");
  fs.mkdirSync(path.join(work, "pedal"), { recursive: true });
  fs.writeFileSync(path.join(work, "pedal", "ToneFilter.mo"), TONE);
  const { page, port, close } = await startApp(work, tmp, { go: false });
  try {
    await page.goto(`http://127.0.0.1:${port}/?open=pedal/ToneFilter.mo`);
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 180_000 });
    // ⋯: the station's items on, not "only a model or a block can be exported"
    await page.keyboard.press("ControlOrMeta+.");
    await page.locator('.notch-full button[aria-label^="More: Export"]').click();
    for (const name of [/^Export station/, /^Start in Simplicial/]) {
      const item = page.getByRole("menuitem", { name });
      await item.waitFor();
      assert.notEqual(await item.getAttribute("aria-disabled"), "true", `${name} on`);
    }
    assert.doesNotMatch(
      await page.getByRole("menu", { name: "Station and check" }).innerText(),
      /only a model or a block/,
    );
    // the tree has no row for it, and says where it is
    assert.match(
      await page.getByRole("tree", { name: "Workspace" }).locator("xpath=..").innerText(),
      /In its folders: pedal\/ToneFilter\.mo/,
    );
  } finally {
    await close();
  }
});
