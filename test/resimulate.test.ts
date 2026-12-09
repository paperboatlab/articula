// End to end in a browser (articula#100): the run notch and the Console window. At rest the notch says how many errors
// the model has; open (Ctrl .), it fixes them (two behind their key, then one inline); it says balanced; Simulate runs from
// it, its ring turning (still with reduced motion); the Console key opens the kit's window with Log and Messages, its badge
// the errors in them. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) with the MSL and a Chrome or Chromium: set CHROME, or have one where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { freePort } from "./port.ts";
import { openNotch } from "./notch-open.ts";
import type { Browser, Page } from "playwright-core";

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
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0)
  throw new Error("resimulate.test.ts: not in a sandbox: npm test runs in one");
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

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("Re-simulate (#109): a parameter changed after a run, the notch's key, the built model again with -override, the run before dashed", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-resim-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Decay.mo"), MODEL);
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  const shot = async (page: Page, name: string) =>
    process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
  try {
    const port = await freePort();
    server = spawn(serverBin, [path.join(work, "Decay.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const peek = page.locator(".notch-peek"),
      full = page.locator(".notch-full");
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    // no run yet: no parameters to change
    assert.equal(await page.getByRole("button", { name: /^k/ }).count(), 0);

    await openNotch(page);
    await full.getByRole("button", { name: "Simulate", exact: true }).click();
    await page.waitForFunction(() => /completed/.test(document.querySelector(".sim-status")?.textContent ?? ""), null, {
      timeout: 300_000,
    });
    assert.equal(await full.getByRole("button", { name: "Re-simulate" }).count(), 0, "nothing changed yet");

    // the Parameters group heads the list; k opens to its field
    const params = page.getByRole("region", { name: "Parameters" });
    await params.locator(".var-row-head", { hasText: "k" }).click();
    await page.getByRole("textbox", { name: "k", exact: true }).fill("1");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "Re-simulate · 1 changed",
      null,
      { timeout: 10_000 },
    );
    assert.match(
      await params.locator(".var-row.live").innerText(),
      /2\s*1/,
      "the shown run's 2 struck through, then 1",
    );
    await shot(page, "resimulate-changed");

    // Re-simulate: no rebuild, the model's k stays 2, the run before dashed in the plot
    await openNotch(page);
    await full.getByRole("button", { name: "Re-simulate" }).click();
    await page.waitForFunction(
      () =>
        /completed/.test(document.querySelector(".sim-status")?.textContent ?? "") &&
        !document.querySelector(".notch-peek")?.textContent?.startsWith("Re-simulate"),
      null,
      { timeout: 120_000 },
    );
    await page
      .getByText(/Re-simulated Decay/)
      .first()
      .waitFor();
    await page
      .getByText(/no rebuild/)
      .first()
      .waitFor();
    assert.match(fs.readFileSync(path.join(work, "Decay.mo"), "utf8"), /k = 2/);
    await page.locator(".sim-plot").getByText("x · the run before").waitFor();
    assert.equal(await full.getByRole("button", { name: "Re-simulate" }).count(), 0, "the shown run has the change");
    await shot(page, "resimulate-done");

    // Keep in model writes it; Revert drops a change
    await params.locator(".var-row-head", { hasText: "k" }).click();
    await page.getByRole("button", { name: "Keep in model" }).click();
    // the model's k is 1 now: the row is no longer this run's only
    await page.waitForFunction(
      () => {
        const r = [...document.querySelectorAll(".var-row")].find(
          (e) => e.querySelector(".var-row-name b")?.textContent === "k",
        );
        return (
          !!r &&
          !/this run only/.test(r.textContent ?? "") &&
          /1$/.test(r.querySelector(".var-row-value")?.textContent ?? "")
        );
      },
      null,
      { timeout: 60_000 },
    );
    const field = page.getByRole("textbox", { name: "k", exact: true });
    if (!(await field.isVisible())) await params.locator(".var-row-head", { hasText: "k" }).click();
    // the model changed since its build: a change now waits for Simulate, which builds it again with it
    await field.fill("5");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    assert.equal(await peek.innerText(), "balanced", "no Re-simulate on a stale build");
    await openNotch(page);
    await full.getByRole("button", { name: "Simulate", exact: true }).click();
    await full.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await full.getByRole("button", { name: "Simulate", exact: true }).waitFor({ timeout: 300_000 });
    assert.match(await page.locator(".sim-status").innerText(), /completed/);
    // built again: Re-simulate is back for the next change, and Revert drops it
    if (!(await field.isVisible())) await params.locator(".var-row-head", { hasText: "k" }).click();
    await field.fill("6");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "Re-simulate · 1 changed",
      null,
      { timeout: 10_000 },
    );
    await openNotch(page); // the notch opened on the change; hovering holds it
    await full.getByRole("button", { name: "Revert" }).click();
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 10_000,
    });

    // an equation edited and saved since the build: Re-simulate isn't offered, and Simulate runs the new equation
    if (!(await field.isVisible())) await params.locator(".var-row-head", { hasText: "k" }).click();
    await field.fill("7");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "Re-simulate · 1 changed",
      null,
      { timeout: 10_000 },
    );
    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".stage-text .cm-content").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(MODEL.replace("k = 2", "k = 1").replace("-k * x", "-k * x / 10"));
    await page.locator(".stage-text").getByRole("button", { name: "Save" }).click();
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 60_000,
    });
    assert.match(fs.readFileSync(path.join(work, "Decay.mo"), "utf8"), /-k \* x \/ 10/);
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator(".notch-peek").hover();
    assert.equal(await full.getByRole("button", { name: "Re-simulate" }).count(), 0, "a stale build: no Re-simulate");
    await full.getByRole("button", { name: "Simulate", exact: true }).click();
    await full.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await full.getByRole("button", { name: "Simulate", exact: true }).waitFor({ timeout: 300_000 });
    const x = Number(await page.locator(".vars-list .var", { hasText: /^x/ }).first().locator(".vv").innerText());
    assert.ok(Math.abs(x - Math.exp(-0.7)) < 0.01, `x(1) = ${x}: the new equation with k = 7, not the old one`);
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
