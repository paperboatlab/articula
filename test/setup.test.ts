// End to end in a browser (articula#100): the run notch and the Console window. At rest the notch says how many errors
// the model has; open (Ctrl .), it fixes them (two behind their key, then one inline); it says balanced; Simulate runs from
// it, its ring turning (still with reduced motion); the Console key opens the kit's window with Log and Messages, its badge
// the errors in them. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) with the MSL and a Chrome or Chromium: set CHROME, or have one where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Browser, Page } from "playwright-core";

const root = process.cwd();   // scripts/test.ts runs the bundle from the checkout
const { chromium } = requireFrom(path.join(root, "package.json"))("playwright-core") as typeof import("playwright-core");
const chrome = [process.env.CHROME, "/usr/bin/google-chrome", "/usr/lib64/chromium-browser/chromium-browser", "/usr/lib/chromium/chromium", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const serverBin = path.join(root, "server/build/articula-server");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0) throw new Error("setup.test.ts: not in a sandbox: npm test runs in one");
const omc = spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");
const skip = process.platform !== "linux" ? "Linux only"
  : !fs.existsSync(path.join(root, "dist/main.js")) ? "no dist/ (npm run build)"
  : !fs.existsSync(serverBin) ? "no server (npm run build:server)"
  : !omc ? "no omc (paperboat's omc runtime)"
  : !chrome && "no Chrome (set CHROME)";

/** A port no one listens on now: the OS's pick, not a range other test runs on this machine share. */
const freePort = () => new Promise<number>((ok, no) => {
  const srv = net.createServer().once("error", no).listen(0, "127.0.0.1", () => {
    const { port } = srv.address() as net.AddressInfo;
    srv.close(() => ok(port));
  });
});

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("Simulation setup (#111): Output and Simulation flags beside the solver, kept in the model and read back when it opens", { skip, timeout: 600_000 }, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-setup-")));
  const work = path.join(tmp, "work"), file = path.join(work, "Decay.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(tmp, "config"), ARTICULA_WORKSPACE: path.join(tmp, "articula") };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  const shot = async (page: Page, name: string) => process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
  try {
    const port = await freePort();
    server = spawn(serverBin, [file, "--port", String(port), "--app", path.join(root, "dist")], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const open = async () => {
      await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, { timeout: 180_000 });
      await page.keyboard.press("Control+.");
      await page.locator(".notch-full .run-solver").click();
      const dlg = page.getByRole("dialog", { name: "Simulation setup" });
      await dlg.waitFor();
      return dlg;
    };
    await page.goto(`http://127.0.0.1:${port}/`);
    let dlg = await open();
    assert.deepEqual(await dlg.getByRole("tab").allInnerTexts(), ["General", "Output", "Simulation flags"]);
    assert.equal(await dlg.getByRole("switch", { name: "Keep in the model" }).getAttribute("aria-checked"), "false", "a model without them: this browser's");
    await dlg.getByRole("tab", { name: "Output" }).click();
    await dlg.getByRole("switch", { name: "Protected variables" }).waitFor();
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    await dlg.getByRole("switch", { name: "Initialization" }).click();
    await dlg.getByRole("textbox", { name: "Override" }).fill("k=1");
    await dlg.getByRole("switch", { name: "Keep in the model" }).click();
    assert.match(await dlg.locator(".setup-ann").innerText(), /experiment\(StartTime=0, StopTime=1, Tolerance=1e-6, Interval=0\.002\),\s*__OpenModelica_simulationFlags\(s="dassl", lv="LOG_INIT", override="k=1"\)/);
    await shot(page, "setup-flags");
    await dlg.getByRole("button", { name: "Done" }).click();
    await dlg.waitFor({ state: "detached" });

    // written into the model (an edit, so the model is unsaved), and Save writes the file
    await page.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Save\b/ }).first().click();
    await (async () => { for (let i = 0; i < 100 && !/experiment\(/.test(fs.readFileSync(file, "utf8")); i++) await new Promise((r) => setTimeout(r, 100)); })();
    const saved = fs.readFileSync(file, "utf8");
    assert.match(saved, /experiment\(StartTime = 0, StopTime = 1, Tolerance = 1e-0?6, Interval = 0\.002\)/);
    assert.match(saved, /__OpenModelica_simulationFlags\(s = "dassl", lv = "LOG_INIT", override = "k=1"\)/);

    // the run takes the setup's override: x(1) = e^-1, not e^-2
    await page.keyboard.press("Control+.");
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    await page.waitForFunction(() => /completed/.test(document.querySelector(".sim-status")?.textContent ?? ""), null, { timeout: 300_000 });
    const x = Number(await page.locator(".vars-list .var", { hasText: /^x/ }).first().locator(".vv").innerText());
    assert.ok(Math.abs(x - Math.exp(-1)) < 0.01, `x(1) = ${x}`);

    // a new window reads it back from the model
    await page.reload();
    dlg = await open();
    assert.equal(await dlg.getByRole("switch", { name: "Keep in the model" }).getAttribute("aria-checked"), "true");
    await dlg.getByRole("tab", { name: "Simulation flags" }).click();
    assert.equal(await dlg.getByRole("switch", { name: "Initialization" }).getAttribute("aria-checked"), "true");
    assert.equal(await dlg.getByRole("textbox", { name: "Override" }).inputValue(), "k=1");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
