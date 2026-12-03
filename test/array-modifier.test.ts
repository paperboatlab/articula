import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { freePort } from "./port.ts";
import type { Browser } from "playwright-core";

const root = process.cwd();   // scripts/test.ts runs the bundle from the checkout
const { chromium } = requireFrom(path.join(root, "package.json"))("playwright-core") as typeof import("playwright-core");
const chrome = [process.env.CHROME, "/usr/bin/google-chrome", "/usr/lib64/chromium-browser/chromium-browser", "/usr/lib/chromium/chromium", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const serverBin = path.join(root, "server/build/articula-server");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0) throw new Error("array-modifier.test.ts: not in a sandbox: npm test runs in one");
const omc = spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");
const skip = process.platform !== "linux" ? "Linux only"
  : !fs.existsSync(path.join(root, "dist/main.js")) ? "no dist/ (npm run build)"
  : !fs.existsSync(serverBin) ? "no server (npm run build:server)"
  : !omc ? "no omc (paperboat's omc runtime)"
  : !chrome && "no Chrome (set CHROME)";

const at = (x: number, y = 0) => `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
// a call inside an array's modifier (max), with the expression elements around it
const MODEL = `model Chain
  parameter Real R0 = 10;
  Modelica.Electrical.Analog.Basic.Resistor R[3](R = {R0, max(2*R0, 3), 22}) ${at(0)};
  Modelica.Electrical.Analog.Basic.Ground g ${at(0, -40)};
equation
  connect(R[1].p, g.p);
  connect(R[3].n, g.p);
end Chain;
`;

test("a call inside an array's modifier, R = {R0, max(2*R0, 3), 22}, opens: no blank page", { skip, timeout: 600_000 }, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-arraycall-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Chain.mo"), MODEL);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(tmp, "config"), ARTICULA_WORKSPACE: path.join(tmp, "articula") };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  try {
    const port = await freePort();
    server = spawn(serverBin, [path.join(work, "Chain.mo"), "--port", String(port), "--app", path.join(root, "dist")], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('.react-flow__node[data-id="R"]').waitFor({ timeout: 180_000 });
    await page.waitForTimeout(3000);  // the views that read the model (the flat model, the source) have drawn
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('.react-flow__node[data-id="R"]').count(), 1, "the diagram is there");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
