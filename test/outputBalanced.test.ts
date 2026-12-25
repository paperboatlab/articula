// End to end in a browser (articula#275): an output set by an equation of the model's own (`y = h`) is not called
// "isn't wired to anything" in Simulate once the notch says balanced, though no Check has run since the model opened. And
// what the notch says of a model with an equation too many.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("outputBalanced.test.ts", { omc: true });

test("the first Simulate after opening a balanced model does not call its output unwired", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-outbal-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Out.mo"),
    "model Out\n  Real h(start = 1, fixed = true);\n  Modelica.Blocks.Interfaces.RealOutput y;\nequation\n  der(h) = -h;\n  y = h;\nend Out;\n",
  );
  const { page, close } = await startApp(path.join(work, "Out.mo"), tmp);
  try {
    // the badge says balanced on its own count; no Check is pressed
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 120_000 });
    await page.getByText("Simulate (", { exact: false }).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    assert.equal(await page.getByText("isn't wired to anything").count(), 0, "no warning on a balanced model");
  } finally {
    await close();
  }
});

test("the open key says that a model with an equation too many is unbalanced, beside the canvas's keys", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-overbal-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Tank.mo"),
    "model Tank\n  Real h(start = 1, fixed = true);\n  Real q;\nequation\n  der(h) = -q;\n  q = 0.1*h;\n  q = 0.3*h;\nend Tank;\n",
  );
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    await page.locator(".notch-peek").getByText("1 error").waitFor({ timeout: 120_000 });
    await page.locator(".notch").hover();
    const says = page.locator(".notch-full .run-balance");
    await says.waitFor({ timeout: 30_000 }); // seen, and not dropped for want of room
    assert.match(await says.innerText(), /^unbalanced · 3 \/ 2/);
  } finally {
    await close();
  }
});
