// End to end in a browser (articula#253): checkModel balances a model whose Resistor has no R (omc assumes 0), but
// the run notch says the parameter needs a value, and says balanced again once R is set. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";

const skip = skipServer("needsValue.test.ts", { omc: true });

test("the notch says a parameter needs a value while a part's R is unset, balanced once it is set", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-needs-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Loop.mo"),
    "model Loop\n  Modelica.Electrical.Analog.Basic.Resistor R1;\n  Modelica.Electrical.Analog.Basic.Ground G;\n  Modelica.Electrical.Analog.Sources.ConstantVoltage V(V = 5);\nequation\n  connect(V.p, R1.p);\n  connect(R1.n, V.n);\n  connect(V.n, G.p);\nend Loop;\n",
  );
  const { page, close } = await startApp(path.join(work, "Loop.mo"), tmp);
  try {
    const peek = page.locator(".notch-peek");
    await peek.getByText("R1.R needs a value").waitFor({ timeout: 120_000 });
    assert.equal(await peek.getByText("balanced").count(), 0, "not called balanced");
    // open (Ctrl .), at a width where the notch drops its inline notes: the balance pill itself says it
    await openNotch(page);
    const pill = page.getByRole("status", { name: "Equation and unknown balance" });
    await pill.getByText("R1.R needs a value").waitFor({ timeout: 10_000 });
    assert.equal(await pill.isVisible(), true);
    // the tip says what counts meanwhile: the Resistor's R(start = 1), not 0
    assert.match((await pill.getAttribute("title"))!, /^No value set: R1\.R counts as 1 · /);
    await page.keyboard.press("ControlOrMeta+.");
    await page.locator('.react-flow__node[data-id="R1"]').click();
    await page.getByRole("dialog", { name: "R1 parameters" }).locator("input").first().fill("100");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await peek.getByText("balanced").waitFor({ timeout: 60_000 });
  } finally {
    await close();
  }
});
