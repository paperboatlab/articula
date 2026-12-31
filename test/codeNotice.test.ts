// A folder whose code runs or writes on this computer (server/src/guard.cpp): one line names where, the model is drawn
// all the same with nothing marked wrong, the line opens the code, and one key allows it, for the folder as it is: a
// change from outside asks again. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) with the MSL and a Chrome or
// Chromium. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("codeNotice.test.ts", { omc: true });

const PACKAGE = `package Greenhouse "A made-up greenhouse"
  function readProbe "The humidity probe"
    output Real y;
    external "C" y = read_probe() annotation(Include = "#include \\"probe.h\\"");
  end readProbe;
end Greenhouse;
`;
const VENT = `within Greenhouse;
model Vent "Opens with the heat"
  parameter Boolean misting = false "Run the mist";
  parameter Real humidity = readProbe();
  Modelica.Blocks.Sources.Sine outside(amplitude = 4, f = 0.1, offset = 22)
    annotation(Placement(transformation(extent = {{-60, -10}, {-40, 10}})));
  Modelica.Blocks.Math.Gain opening(k = 0.05) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
  Modelica.Blocks.Continuous.FirstOrder motor(T = 2)
    annotation(Placement(transformation(extent = {{40, -10}, {60, 10}})));
  Modelica.Blocks.Math.Gain mist(k = 2 * opening.k) if misting
    annotation(Placement(transformation(extent = {{-10, -50}, {10, -30}})));
equation
  connect(outside.y, opening.u) annotation(Line(points = {{-39, 0}, {-12, 0}}, color = {0, 0, 127}));
  connect(opening.y, motor.u) annotation(Line(points = {{11, 0}, {38, 0}}, color = {0, 0, 127}));
  connect(outside.y, mist.u)
    annotation(Line(points = {{-39, 0}, {-30, 0}, {-30, -40}, {-12, -40}}, color = {0, 0, 127}));
  annotation(Diagram(graphics = {
    Rectangle(extent = {{-72, 30}, {72, -60}}, lineColor = {120, 120, 120}),
    Text(extent = {{-40, 46}, {40, 34}}, textString = "Vent loop")}));
end Vent;
`;
const HEADER = "static double read_probe(void) { return 0.6; }\n";

/** The folder with its code, under `tmp`. */
function greenhouse(tmp: string) {
  const pkg = path.join(tmp, "lab", "Greenhouse");
  const header = path.join(pkg, "Resources", "Include", "probe.h");
  fs.mkdirSync(path.dirname(header), { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.mo"), PACKAGE);
  fs.writeFileSync(path.join(pkg, "Vent.mo"), VENT);
  fs.writeFileSync(header, HEADER);
  return { pkg, header };
}

async function shots(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("A folder's code is named in one line, the model drawn with nothing marked wrong, and allowed by one key", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-code-");
  const { pkg, header } = greenhouse(tmp);
  const { page, close } = await startApp(path.join(pkg, "Vent.mo"), tmp);
  try {
    const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
    const notice = page.locator(".code-notice");
    const peek = page.locator(".notch-peek");
    for (const part of ["outside", "opening", "motor", "mist"]) await node(part).waitFor({ timeout: 300_000 });
    await notice.waitFor({ timeout: 120_000 });
    // a second load: what omc says as it starts (no library index without a network) isn't this page's
    await page.reload();
    await node("mist").waitFor({ timeout: 300_000 });
    await notice.waitFor({ timeout: 120_000 });
    assert.equal(await notice.count(), 1);
    const said = await notice.innerText();
    assert.match(said, /This folder has code that can run a program\./);
    assert.match(said, /readProbe in Greenhouse\/package\.mo\. Until you allow it,/);
    await page.locator(".react-flow").getByText("Vent loop").waitFor(); // the class's own drawing
    await peek.getByText("not checked").waitFor({ timeout: 120_000 });
    assert.equal(await page.locator(".notch-peek .notch-key.danger").count(), 0);
    await page.waitForTimeout(2000);
    await shots(page, "code-notice");

    await notice.getByRole("button", { name: "Show code" }).click();
    await page.locator(".cm-content").getByText("function readProbe").waitFor({ timeout: 120_000 });
    await shots(page, "code-notice-shown");
    await page.reload();
    await notice.waitFor({ timeout: 300_000 });
    await node("motor").waitFor({ timeout: 300_000 });

    await notice.getByRole("button", { name: "Allow" }).click();
    await notice.waitFor({ state: "detached", timeout: 120_000 });
    await page.reload();
    await node("motor").waitFor({ timeout: 300_000 });
    await peek.getByText(/balanced|unbalanced|\d/).waitFor({ timeout: 180_000 });
    await page.waitForTimeout(3000); // a refusal would have said so by now
    assert.equal(await notice.count(), 0, "allowed, and remembered");
    await shots(page, "code-allowed");

    // the header changes, as a pull would: asked again at the next reading
    fs.writeFileSync(header, `${HEADER}/* another reading */\n`);
    await page.reload();
    await notice.waitFor({ timeout: 300_000 });
    await node("motor").waitFor();
    assert.match(await notice.innerText(), /The code you allowed has changed\..*changed outside Articula\./s);
    await shots(page, "code-changed");

    // a run allows the code too: what it ran is counted
    await peek.getByText("not checked").waitFor({ timeout: 120_000 });
    await page.keyboard.press("Control+r");
    await peek.getByText("balanced", { exact: true }).waitFor({ timeout: 300_000 });
    await notice.waitFor({ state: "detached", timeout: 120_000 });
  } finally {
    await close();
  }
});

test("Allowed by its key as it was opened, the model is counted at once", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-allowed-");
  const { pkg } = greenhouse(tmp);
  const { page, close } = await startApp(path.join(pkg, "Vent.mo"), tmp);
  try {
    const foot = page.locator(".notch-peek");
    await foot.getByText("not checked").waitFor({ timeout: 300_000 });
    await page.locator(".code-notice").getByRole("button", { name: "Allow" }).click({ timeout: 120_000 });
    await foot.getByText("balanced", { exact: true }).waitFor({ timeout: 180_000 });
  } finally {
    await close();
  }
});
