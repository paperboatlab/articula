// A window whose server stopped, and another took its port (QA of paperboat 0.5.0, U2): another session's Articula,
// another Paperboat home's. The page's socket ends and doesn't come back, but the page went on POSTing its settings,
// and Stop its cancel, to whatever held the port. Now the server says who it is first on each socket ({type: "server",
// id}, the kit's ServerHello) and on every answer (X-Paperboat-Server): the window hears another id on its port and
// says Articula stopped (the kit's ServerGone), and a request naming the server it came from is refused there (409).
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRequire as requireFrom } from "node:module";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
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

test("a window whose server stopped says so once another holds its port, and asks it nothing", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-gone-")));
  const port = 30780 + Math.floor(Math.random() * 9);
  // a home: its settings.json, and a stand-in CLI that keeps every write it is asked for
  const home = (name: string) => {
    const dir = path.join(tmp, name),
      file = path.join(dir, "settings.json"),
      cli = path.join(dir, "paperboat");
    fs.mkdirSync(path.join(dir, "work"), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, rev: 1, theme: "light" }));
    fs.writeFileSync(
      cli,
      `#!/usr/bin/env node
const fs = require("node:fs"), f = ${JSON.stringify(file)};
if (process.argv[2] !== "settings") { console.log("[]"); process.exit(0); }
if (process.argv[3] !== "set") { console.log(fs.readFileSync(f, "utf8")); process.exit(0); }
const s = JSON.parse(fs.readFileSync(f, "utf8")); Object.assign(s, JSON.parse(fs.readFileSync(0, "utf8"))); s.rev++;
fs.writeFileSync(f, JSON.stringify(s)); console.log(JSON.stringify(s));
`,
      { mode: 0o755 },
    );
    return { dir, file, cli };
  };
  const start = (h: ReturnType<typeof home>) => {
    const server: ChildProcess = spawn(
      serverBin,
      [path.join(h.dir, "work"), "--port", String(port), "--app", path.join(root, "dist")],
      {
        env: {
          ...process.env,
          PAPERBOAT_HOME: h.dir,
          PAPERBOAT_BIN: h.cli,
          XDG_CONFIG_HOME: path.join(h.dir, "config"),
        },
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    return {
      server,
      up: new Promise<void>((ok) =>
        server.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok()),
      ),
    };
  };
  const u = home("u"),
    f = home("f");
  const kids: ChildProcess[] = [];
  const first = start(u);
  kids.push(first.server);
  await first.up;
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`http://localhost:${port}/`);
    await page.locator(".bar").waitFor();
    const other = await (await browser.newContext()).newPage(); // a second window of u's, to Reload
    await other.goto(`http://localhost:${port}/`);
    await other.locator(".bar").waitFor();
    assert.equal(await page.locator(".dialog").count(), 0, "nothing said while its own server is there");
    const said = await page.evaluate(async () => (await fetch("/")).headers.get("X-Paperboat-Server"));
    assert.ok(said, "the server says who it is");

    // u's session stops: its server ends, the window stays; another home's Articula takes the port
    first.server.kill();
    await new Promise((r) => first.server.once("exit", r));
    const second = start(f);
    kids.push(second.server);
    await second.up;
    await page.getByRole("heading", { name: "Articula stopped" }).waitFor({ timeout: 20_000 });
    assert.ok(await page.getByRole("button", { name: "Reload" }).isVisible());
    // what the page would send its server, f's refuses: the server it came from is named
    const status = await page.evaluate(
      async (id) =>
        (
          await fetch("/api/settings", {
            method: "POST",
            headers: { "X-Paperboat-Server": id! },
            body: JSON.stringify({ theme: "dark" }),
          })
        ).status,
      said,
    );
    assert.equal(status, 409);
    await page.goto("about:blank"); // the page goes: no flush reaches f's server
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(JSON.parse(fs.readFileSync(f.file, "utf8")).rev, 1, "f's settings were never written");

    // Reload in the other window: Articula again from what holds the port now, f's, and it carries on with it
    await other.getByRole("heading", { name: "Articula stopped" }).waitFor({ timeout: 20_000 });
    await other.getByRole("button", { name: "Reload" }).click();
    await other.locator(".bar").waitFor();
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(await other.locator(".dialog").count(), 0, "nothing said: the window is f's now");
    const now = await other.evaluate(async () => (await fetch("/")).headers.get("X-Paperboat-Server"));
    assert.ok(now && now !== said, "the reloaded window is on f's server");
  } finally {
    await browser.close();
    for (const k of kids) k.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
