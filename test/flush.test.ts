// A pick the page hasn't written yet when it goes (a morph, a close) is flushed as it goes, a keepalive POST /api/settings
// (paperboat-ui#131's SettingsIO.flush); the server writes it through the CLI. A stand-in CLI whose first write hangs,
// then fails: only the flush can get the pick into settings.json.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRequire as requireFrom } from "node:module";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
// from the checkout's node_modules at run time (scripts/test.ts bundles this file; playwright-core won't bundle)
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
const skip =
  process.platform !== "linux"
    ? "Linux only"
    : !fs.existsSync(path.join(root, "dist/main.js"))
      ? "no dist/ (npm run build)"
      : !fs.existsSync(serverBin)
        ? "no server (npm run build:server)"
        : !chrome && "no Chrome (set CHROME)";

test("a pick not yet written when the page goes reaches settings.json through the flush", {
  skip,
  timeout: 60_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-flush-")));
  const home = path.join(tmp, "home"),
    file = path.join(home, "settings.json"),
    cli = path.join(tmp, "paperboat"),
    first = path.join(tmp, "first");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(tmp, "work"));
  fs.writeFileSync(file, JSON.stringify({ version: 1, rev: 1, theme: "light" }));
  fs.writeFileSync(
    cli,
    `#!/usr/bin/env node
const fs = require("node:fs"), f = ${JSON.stringify(file)};
if (process.argv[2] !== "settings") { console.log("[]"); process.exit(0); }
if (process.argv[3] !== "set") { console.log(fs.readFileSync(f, "utf8")); process.exit(0); }
const p = JSON.parse(fs.readFileSync(0, "utf8"));
if (!fs.existsSync(${JSON.stringify(first)})) { fs.writeFileSync(${JSON.stringify(first)}, ""); setTimeout(() => process.exit(1), 4000); return; }
const s = JSON.parse(fs.readFileSync(f, "utf8")); Object.assign(s, p); s.rev++;
fs.writeFileSync(f, JSON.stringify(s)); console.log(JSON.stringify(s));
`,
    { mode: 0o755 },
  );
  const port = 30790 + Math.floor(Math.random() * 9);
  const server: ChildProcess = spawn(
    serverBin,
    [path.join(tmp, "work"), "--port", String(port), "--app", path.join(root, "dist")],
    {
      env: { ...process.env, PAPERBOAT_HOME: home, PAPERBOAT_BIN: cli, XDG_CONFIG_HOME: path.join(tmp, "config") },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  await new Promise<void>((ok) =>
    server.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok()),
  );
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`http://localhost:${port}/`);
    await page.locator(".bar").waitFor();
    await page.keyboard.press("Control+Comma");
    await page.getByRole("dialog").getByRole("radio", { name: /Dark/ }).click();
    await new Promise((r) => setTimeout(r, 300)); // its write is out, and hangs
    await page.goto("about:blank"); // the page goes: the flush
    const deadline = Date.now() + 9000; // after the hung write fails (its connection's ops go in turn)
    while (JSON.parse(fs.readFileSync(file, "utf8")).theme !== "dark" && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).theme, "dark");
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
