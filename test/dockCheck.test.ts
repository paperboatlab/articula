// End to end in a browser (articula#145): the run notch's key follows the last check. An equation edited in the Text
// view says "not checked" until it is saved; the check after the save turns it red on omc's error and marks the line.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import { type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launch, serverEnv, skipServer, startApp, startServer, stop, tempDir } from "./browser.ts";

const skip = skipServer("dockCheck.test.ts", { omc: true });

test(
  "the notch follows a check: red on its error after a save, not checked while the text is edited (#145)",
  { skip, timeout: 240_000 },
  () =>
    walk(
      "Tank",
      "model Tank\n  Real h(start = 1, fixed = true);\n  Real q = 1;\nequation\n  der(h) = q;\nend Tank;\n",
      4,
    ),
);

// a check slower than the lint's pause (a MultiBody model): its mark still comes, after the text's own lint has run
test("a slow check's error is marked in the text too (#145 review)", { skip, timeout: 300_000 }, () =>
  walk(
    "Swing",
    "model Swing\n  extends Modelica.Mechanics.MultiBody.Examples.Elementary.DoublePendulum;\n  Real z(start = 0, fixed = true);\n  Real q = 1;\nequation\n  der(z) = q;\nend Swing;\n",
    5,
  ),
);

/** `name`.mo in the Text view: q made qq on line `at` (0-based) and saved, then fixed and saved again. */
async function walk(name: string, text: string, at: number) {
  const tmp = tempDir("articula-dock-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, `${name}.mo`), text);
  const { page, close } = await startApp(path.join(work, `${name}.mo`), tmp);
  try {
    await page.getByRole("radio", { name: "Text" }).click({ timeout: 120_000 });
    const peek = page.locator(".notch-peek");
    await peek.getByText("balanced").waitFor({ timeout: 60_000 });

    // q made qq: typed, the ✓ no longer holds; saved, the check after it says the error, marked on its line
    const line = page.locator(".stage-text .cm-line").nth(at);
    await line.click();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("q");
    await peek.getByText("not checked").waitFor();
    await page.keyboard.press("ControlOrMeta+s");
    await peek.getByText("1 error").waitFor({ timeout: 60_000 });
    await page.locator(".stage-text .cm-lintRange-error").first().waitFor({ timeout: 10_000 });
    // fixed and saved: balanced again
    await line.click();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ControlOrMeta+s");
    await peek.getByText("balanced").waitFor({ timeout: 60_000 });
  } finally {
    await close();
  }
}

// Revolute's frames (an overdetermined connector) bring the rest: omc counts 795 equations of 804 unknowns, and passes
// it, balanced. One equation short, with no connector or ordinary ones (pins, a OnePort, a block's), omc passes it too,
// and it is under-determined (#144)
test("the notch: an extended Revolute is balanced; a model short of an equation, pins or not, is under-determined (#144)", {
  skip,
  timeout: 480_000,
}, async () => {
  const tmp = tempDir("articula-dock-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "MyRev.mo"),
    "model MyRev\n  extends Modelica.Mechanics.MultiBody.Joints.Revolute;\nend MyRev;\n",
  );
  fs.writeFileSync(
    path.join(work, "Short.mo"),
    "model Short\n  Real y;\n  Real z;\nequation\n  der(y) = z;\nend Short;\n",
  );
  const pins =
    "  Modelica.Electrical.Analog.Interfaces.PositivePin p;\n  Modelica.Electrical.Analog.Interfaces.NegativePin n;\n";
  fs.writeFileSync(
    path.join(work, "PinMiss.mo"),
    `model PinMiss\n${pins}  parameter Real R = 1;\nequation\n  p.v - n.v = R*p.i;\nend PinMiss;\n`,
  );
  fs.writeFileSync(
    path.join(work, "OPMiss.mo"),
    "model OPMiss\n  extends Modelica.Electrical.Analog.Interfaces.OnePort;\n  Real x;\nequation\n  v = 2*i;\nend OPMiss;\n",
  );
  fs.writeFileSync(
    path.join(work, "BMiss.mo"),
    "block BMiss\n  Modelica.Blocks.Interfaces.RealInput u;\n  Modelica.Blocks.Interfaces.RealOutput y;\n  Real z;\nequation\n  y = 2*u;\nend BMiss;\n",
  );
  const browser = await launch();
  const servers: ChildProcess[] = [];
  try {
    const open = async (file: string) => {
      const server = await startServer(path.join(work, file), serverEnv(tmp));
      servers.push(server.process);
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(server.url);
      return page;
    };
    const rev = await open("MyRev.mo");
    await rev.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 180_000 });
    assert.match(
      (await rev.getByLabel("Equation and unknown balance").getAttribute("title")) ?? "",
      /795 \/ 804.*checkModel passed/,
    );
    for (const name of ["Short", "PinMiss", "OPMiss", "BMiss"]) {
      const page = await open(`${name}.mo`);
      await page
        .locator(".notch-peek")
        .getByText(/\d+ errors?/)
        .waitFor({ timeout: 180_000 });
      assert.match(await page.getByLabel("Equation and unknown balance").innerText(), /under-determined by 1/, name);
    }
  } finally {
    await browser.close();
    await Promise.all(servers.map(stop));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
