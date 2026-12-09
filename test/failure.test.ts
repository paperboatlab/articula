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
  throw new Error("failure.test.ts: not in a sandbox: npm test runs in one");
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

/** A failed run's toast stays until dismissed, over the Simulate card's foot: dismissed, so it covers no row. */
async function dismissToasts(page: Page) {
  for (const key of await page.locator(".toasts").getByRole("button", { name: "Dismiss" }).all()) await key.click();
}

const MODEL = `model Tank "A tank that overflows at t = 0.6 s"
  parameter Real q = 1 "Inflow";
  parameter Real hmax = 0.6 "The rim";
  Real h(start = 0, fixed = true) "Level";
equation
  der(h) = q;
  assert(h < hmax, "the tank overflowed: h went past hmax");
end Tank;
`;

test("A run that stops (#124): a message card with when, why and the line, not omc's raw log; plot to the stop, the notch says it", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-stop-")));
  const work = path.join(tmp, "work"),
    file = path.join(work, "Tank.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL);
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
    server = spawn(serverBin, [file, "--port", String(port), "--app", path.join(root, "dist")], {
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
    const full = page.locator(".notch-full");
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    await openNotch(page);
    await full.getByRole("button", { name: "Simulate", exact: true }).click();
    const card = page.locator(".stop-card");
    await card.waitFor({ timeout: 300_000 });

    // one card: when, the assert's own words, the line; no raw log on the page, in the toast or the run row
    assert.match(
      await card.locator(".msg-text").innerText(),
      /^Simulation stopped at t = 0\.6 s: the tank overflowed: h went past hmax$/,
    );
    assert.equal(await card.locator(".msg-source").innerText(), "Tank.mo:7:3");
    assert.equal(await page.locator(".sim-status").innerText(), "stopped at 0.6 s");
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "Stopped at 0.6 s", null, {
      timeout: 30_000,
    });
    assert.ok(await page.locator(".notch-peek .notch-key.danger").count(), "the notch's key in the danger tone");
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /LOG_ASSERT|Simulation execution failed/,
      "omc's log only behind Show the log",
    );
    await shot(page, "stopped");

    // the partial result, plotted with the condition's variable to the stop
    await card.getByRole("button", { name: "Plot h to 0.6 s" }).click();
    await page.locator(".sim-plot").getByText("h", { exact: true }).waitFor();
    // the log, folded
    await card.getByRole("button", { name: /^Show the log/ }).click();
    assert.match(await card.locator(".stop-log").innerText(), /LOG_ASSERT/);
    // it's in Messages too, and its line opens the Text view
    await page.getByRole("button", { name: "Console (Ctrl `)" }).click();
    const win = page.getByRole("dialog", { name: "Console" });
    await win.getByRole("tab", { name: /Messages/ }).click();
    assert.match(await win.locator(".msg-text").first().innerText(), /Simulation stopped at t = 0\.6 s/);
    await page.keyboard.press("Escape");
    await card.getByRole("button", { name: "Open line 7" }).click();
    await page.locator(".stage-text .cm-content").waitFor();

    // a lower rim (Re-simulate) stops sooner, and its line still opens: the rerun's log has the container's paths
    await page.getByRole("radio", { name: "Diagram" }).click();
    await card.getByRole("button", { name: /^Hide the log/ }).click();
    await page.getByRole("radio", { name: "Plots" }).click(); // the source's room for the list
    await dismissToasts(page);
    await page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "hmax" }).click();
    await page.getByRole("textbox", { name: "hmax", exact: true }).fill("0.3");
    await page.keyboard.press("Enter");
    await openNotch(page);
    await full.getByRole("button", { name: "Re-simulate" }).click();
    await page.waitForFunction(() => document.querySelector(".sim-status")?.textContent === "stopped at 0.3 s", null, {
      timeout: 120_000,
    });
    assert.equal(await card.locator(".msg-source").innerText(), "Tank.mo:7:3");
    await card.getByRole("button", { name: "Open line 7" }).click();
    await page.waitForFunction(
      () => /assert\(h < hmax/.test(document.querySelector(".stage-text .cm-activeLine")?.textContent ?? ""),
      null,
      { timeout: 30_000 },
    );
    assert.doesNotMatch(await page.locator("body").innerText(), /Permission denied|\/work\/project/);

    // a higher rim (Re-simulate): it runs to its end, the card and the stopped key go
    await page.getByRole("radio", { name: "Diagram" }).click();
    const hmax = page.getByRole("textbox", { name: "hmax", exact: true });
    await dismissToasts(page);
    if (!(await hmax.isVisible()))
      await page.getByRole("region", { name: "Parameters" }).locator(".var-row-head", { hasText: "hmax" }).click();
    await hmax.fill("2");
    await page.keyboard.press("Enter");
    await openNotch(page); // it may have opened on the change already
    await full.getByRole("button", { name: "Re-simulate" }).click();
    await page.waitForFunction(() => /completed/.test(document.querySelector(".sim-status")?.textContent ?? ""), null, {
      timeout: 120_000,
    });
    assert.equal(await card.count(), 0);
    await page.mouse.move(2, 400);
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 60_000,
    });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("A run that stops in another file of the package (#126 review): its line opens that file, at the line", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-stop2-")));
  const pkg = path.join(tmp, "work", "Plant");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.mo"), "package Plant\nend Plant;\n");
  fs.writeFileSync(path.join(pkg, "package.order"), "Main\nTank\n");
  fs.writeFileSync(path.join(pkg, "Main.mo"), "within Plant;\nmodel Main\n  Tank tank;\nend Main;\n");
  fs.writeFileSync(path.join(pkg, "Tank.mo"), "within Plant;\n" + MODEL);
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  try {
    const port = await freePort();
    server = spawn(serverBin, [path.join(pkg, "Main.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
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
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    const card = page.locator(".stop-card");
    await card.waitFor({ timeout: 300_000 });
    assert.equal(await card.locator(".msg-source").innerText(), "Tank.mo:8:3", "the line is Tank.mo's, not Main's");
    await card.getByRole("button", { name: "Open line 8" }).click();
    // Tank's tab, its text, the assert's line selected
    await page.waitForFunction(
      () => /assert\(h < hmax/.test(document.querySelector(".stage-text .cm-content")?.textContent ?? ""),
      null,
      { timeout: 60_000 },
    );
    await page.waitForFunction(
      () => /assert\(h < hmax/.test(document.querySelector(".stage-text .cm-activeLine")?.textContent ?? ""),
      null,
      { timeout: 10_000 },
    );
    assert.match(
      await page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { selected: true }).innerText(),
      /Tank/,
    );
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("A run that stops in a library's file (Open line): the file opens read-only in the lock tab, at its line", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-stop3-")));
  const work = path.join(tmp, "work"),
    file = path.join(work, "Lim.mo");
  fs.mkdirSync(work);
  // a Limiter's own check, at initialization, in the MSL's Blocks/Nonlinear.mo
  fs.writeFileSync(
    file,
    "model Lim\n  Modelica.Blocks.Nonlinear.Limiter limiter(uMax = 1, uMin = 2);\n  Modelica.Blocks.Sources.Sine sine;\nequation\n  connect(sine.y, limiter.u);\nend Lim;\n",
  );
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  try {
    const port = await freePort();
    server = spawn(serverBin, [file, "--port", String(port), "--app", path.join(root, "dist")], {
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
    await page.locator('.react-flow__node[data-id="limiter"]').waitFor({ timeout: 180_000 });
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    const card = page.locator(".stop-card");
    await card.waitFor({ timeout: 300_000 });
    assert.match(
      await card.locator(".msg-text").innerText(),
      /^Initialization failed: Limiter: Limits must be consistent/,
    );
    assert.match(await card.locator(".msg-source").innerText(), /^Modelica [^/]+\/Blocks\/Nonlinear\.mo:19:9$/);
    await dismissToasts(page);
    await card.getByRole("button", { name: "Open line 19" }).click();
    // the lock tab, the file's own text, its line 19 selected: the Limiter's assert
    await page
      .getByRole("tablist", { name: "Open models" })
      .getByRole("tab", { name: /Nonlinear/ })
      .waitFor();
    assert.match(
      await page.locator(".lib-class .example-banner").innerText(),
      /Blocks\/Nonlinear\.mo:19: a library file, read-only/,
    );
    await page.waitForFunction(
      () => /assert\(uMax >= uMin/.test(document.querySelector(".lib-class .cm-activeLine")?.textContent ?? ""),
      null,
      { timeout: 30_000 },
    );
    assert.equal(await page.locator(".lib-class .cm-content").getAttribute("contenteditable"), "false", "read-only");
    if (process.env.PB_SHOTS)
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-stop-library-line.png") });
    // Ctrl S there: nothing of the user's to save, and the clean model isn't written again (it lost its final newline)
    const before = fs.readFileSync(file, "utf8");
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(2000);
    assert.equal(fs.readFileSync(file, "utf8"), before, "the user's model is untouched, byte for byte");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
