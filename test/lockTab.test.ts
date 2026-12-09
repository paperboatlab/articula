// End to end in a browser (articula#154): a library class's lock tab. The tab bar's own Diagram/Icon/Text switch
// steps aside for the lock tab's (one switch, not two that disagree), the banner's long class path wraps instead of
// running under its keys, and a model picked in Files comes to the front. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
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
  throw new Error("lockTab.test.ts: not in a sandbox: npm test runs in one");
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

test("a lock tab has one view switch, a banner that wraps, and gives way to a model picked in Files (#154)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-lock-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Tank.mo"),
    "model Tank\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Tank;\n",
  );
  fs.writeFileSync(
    path.join(work, "Pipe.mo"),
    "model Pipe\n  Real q(start = 0, fixed = true);\nequation\n  der(q) = 1;\nend Pipe;\n",
  );
  let server: ChildProcess | undefined;
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const port = await freePort();
    server = spawn(serverBin, [path.join(work, "Tank.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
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
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });

    // Library › a class › Open (read-only): the lock tab
    await page.getByRole("tab", { name: "Library" }).click();
    await page.getByLabel("Search components").fill("Revolute");
    await page.getByRole("button", { name: "More for Revolute" }).first().click({ timeout: 60_000 });
    await page.getByRole("menuitem", { name: "Open (read-only)" }).click();
    const lock = page.locator(".lib-class");
    await lock.waitFor();
    assert.equal(
      await page.getByRole("radio", { name: "Icon" }).count(),
      0,
      "two view switches: the tab bar's and the lock tab's",
    );
    const fits = await lock.locator(".example-banner p").evaluate((p) => p.scrollWidth <= p.clientWidth);
    assert.ok(fits, "the class path runs out of the banner's words, under its keys");

    // a model picked in Files comes to the front
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Pipe", { exact: true }).click();
    await page.getByRole("main", { name: "Pipe" }).waitFor({ timeout: 60_000 });
    await lock.waitFor({ state: "detached", timeout: 30_000 });
    await page.getByRole("radio", { name: "Icon" }).waitFor();
  } finally {
    await browser.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
