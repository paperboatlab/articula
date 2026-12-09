// End to end in a browser: a model the Files tree doesn't list, as a hub keeps them (pedal/ToneFilter.mo, a plain
// folder), opened by ?open= as Malachite's Open in Articula does. It exports as any model (its kind is its own, not
// its row's), and the empty tree points to it. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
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
  throw new Error("unlisted.test.ts: not in a sandbox: npm test runs in one");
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
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-unlisted-")));
  const work = path.join(tmp, "hub");
  fs.mkdirSync(path.join(work, "pedal"), { recursive: true });
  fs.writeFileSync(path.join(work, "pedal", "ToneFilter.mo"), TONE);
  let server: ChildProcess | undefined;
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const port = await freePort();
    server = spawn(serverBin, [work, "--port", String(port), "--app", path.join(root, "dist")], {
      env: {
        ...process.env,
        XDG_CONFIG_HOME: path.join(tmp, "config"),
        ARTICULA_WORKSPACE: path.join(tmp, "articula"),
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/?open=pedal/ToneFilter.mo`);
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 180_000 });
    // ⋯: the station's items on, not "only a model or a block can be exported"
    await page.keyboard.press("Control+.");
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
    await browser.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
