// End to end in a browser (articula#145): the run notch's key follows the last check. An equation edited in the Text
// view says "not checked" until it is saved; the check after the save turns it red on omc's error and marks the line.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { freePort } from "./port.ts";

const root = process.cwd();
const { chromium } = requireFrom(path.join(root, "package.json"))(
  "playwright-core",
) as typeof import("playwright-core");
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));
const serverBin = path.join(root, "server/build/articula-server");
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0)
  throw new Error("dockCheck.test.ts: not in a sandbox: npm test runs in one");
const omc = spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");
const skip =
  process.platform !== "linux"
    ? "Linux only"
    : !fs.existsSync(path.join(root, "dist/main.js"))
      ? "no dist/ (npm run build)"
      : !fs.existsSync(serverBin)
        ? "no server (npm run build:server)"
        : !omc
          ? "no omc (paperboat's omc runtime)"
          : !chrome && "no Chrome (set CHROME)";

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
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-dock-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, `${name}.mo`), text);
  let server: ChildProcess | undefined;
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const port = await freePort();
    server = spawn(
      serverBin,
      [path.join(work, `${name}.mo`), "--port", String(port), "--app", path.join(root, "dist")],
      {
        env: {
          ...process.env,
          XDG_CONFIG_HOME: path.join(tmp, "config"),
          ARTICULA_WORKSPACE: path.join(tmp, "articula"),
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/`);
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
    await page.keyboard.press("Control+s");
    await peek.getByText("1 error").waitFor({ timeout: 60_000 });
    await page.locator(".stage-text .cm-lintRange-error").first().waitFor({ timeout: 10_000 });
    // fixed and saved: balanced again
    await line.click();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+s");
    await peek.getByText("balanced").waitFor({ timeout: 60_000 });
  } finally {
    await browser.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Revolute's frames (an overdetermined connector) bring the rest: omc counts 795 equations of 804 unknowns, and passes
// it, balanced. One equation short, with no connector or ordinary ones (pins, a OnePort, a block's), omc passes it too,
// and it is under-determined (#144)
test("the notch: an extended Revolute is balanced; a model short of an equation, pins or not, is under-determined (#144)", {
  skip,
  timeout: 480_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-dock-")));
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
  const browser = await chromium.launch({ executablePath: chrome });
  const servers: ChildProcess[] = [];
  try {
    const open = async (file: string) => {
      const port = await freePort();
      const server = spawn(
        serverBin,
        [path.join(work, file), "--port", String(port), "--app", path.join(root, "dist")],
        {
          env: {
            ...process.env,
            XDG_CONFIG_HOME: path.join(tmp, "config"),
            ARTICULA_WORKSPACE: path.join(tmp, "articula"),
          },
          stdio: ["ignore", "pipe", "inherit"],
        },
      );
      servers.push(server);
      await new Promise<void>((ok, no) => {
        server.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
        server.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
      });
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(`http://127.0.0.1:${port}/`);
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
    for (const s of servers) s.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
