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
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0) throw new Error("plotting.test.ts: not in a sandbox: npm test runs in one");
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

test("Plotting (#119): plot tabs, an x–y plot, the runs as chips, CSV", { skip, timeout: 600_000 }, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-plots-")));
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
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const full = page.locator(".notch-full"), plot = page.locator(".sim-plot"), bar = page.getByRole("toolbar", { name: "Plots" });
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, { timeout: 180_000 });
    const simulate = async (rerun = false) => {
      await page.locator(".notch-peek").hover();
      await full.getByRole("button", { name: rerun ? "Re-simulate" : "Simulate", exact: true }).click();
      await full.getByRole("button", { name: "Simulate", exact: true }).waitFor({ timeout: 300_000 });
      await page.waitForFunction(() => /completed/.test(document.querySelector(".sim-status")?.textContent ?? ""), null, { timeout: 300_000 });
    };
    await simulate();
    assert.equal(await page.getByRole("group", { name: "Runs" }).count(), 0, "one run: no chips");
    // a second run with k = 1: two chips, both shown (other overrides), the first dashed
    await page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "k" }).click();
    await page.getByRole("textbox", { name: "k", exact: true }).fill("1");
    await page.keyboard.press("Enter");
    await simulate(true);
    const chips = page.getByRole("group", { name: "Runs" }).getByRole("button");
    assert.deepEqual(await chips.allInnerTexts(), ["run 1", "run 2 · k=1"]);
    await plot.getByText("x · the run before").waitFor();

    // Plot 2: x–y of x against der(x), a curve per run
    await bar.getByRole("button", { name: "New plot" }).click();
    await bar.getByRole("radio", { name: "x–y" }).click();
    await page.getByText("Check two variables below").waitFor();
    // x by a check (the first check is x), y by its picker
    await page.locator('.vars-list .var[title="x"] input').check();
    const axes = page.getByRole("group", { name: "x and y" });
    await axes.getByRole("button", { name: "y", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: /^der\(x\)/ }).click();
    assert.equal(await axes.getByRole("button", { name: "x", exact: true }).innerText(), "x");
    await plot.getByText("run 2 · k=1").waitFor();
    await plot.getByText("run 1", { exact: true }).waitFor();
    assert.deepEqual((await bar.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()), ["Plot 1", "Plot 2 x–y"]);
    await shot(page, "plots-xy");
    // a chip hides its run in every plot
    await chips.first().click();
    assert.equal(await chips.first().getAttribute("aria-pressed"), "false");
    await page.waitForFunction(() => !/run 1(?! ·)/.test(document.querySelector(".sim-plot")?.textContent?.replace("run 2", "") ?? ""));

    // CSV: the shown run's x and der(x)
    const [download] = await Promise.all([page.waitForEvent("download"), bar.getByRole("button", { name: "CSV" }).click()]);
    const csv = fs.readFileSync(await download.path(), "utf8");
    assert.equal(download.suggestedFilename(), "Decay-plot2.csv");
    assert.equal(csv.split("\n")[0], "x (run 2 · k=1),der(x) (run 2 · k=1)");
    // back on Plot 1, the time plot, and kept for the model
    await bar.getByRole("tab", { name: /Plot 1/ }).click();
    await plot.getByText("x", { exact: true }).waitFor();
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, { timeout: 180_000 });
    assert.equal(await page.getByRole("toolbar", { name: "Plots" }).getByRole("tab").count(), 2, "the plots are kept for the model");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
