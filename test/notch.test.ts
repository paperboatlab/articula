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
  throw new Error("notch.test.ts: not in a sandbox: npm test runs in one");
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

const SIMULATE = ".notch-full .run-sim .key",
  MORE = '.notch-full button[aria-label^="More: Export"]'; // ⋯, a kit MenuKey
const at = (x: number) => `annotation(Placement(transformation(origin = {${x}, 0}, extent = {{-10, -10}, {10, 10}})))`;
// r2.n and r3.n are left unconnected: legal (their current is zero), so two hints, not errors (#147), each fixed by a Ground
const MODEL = `model Divider
  Modelica.Electrical.Analog.Sources.ConstantVoltage v(V = 1) ${at(-60)};
  Modelica.Electrical.Analog.Basic.Resistor r1(R = 1) ${at(-20)};
  Modelica.Electrical.Analog.Basic.Resistor r2(R = 1) ${at(20)};
  Modelica.Electrical.Analog.Basic.Resistor r3(R = 1) ${at(60)};
  Modelica.Electrical.Analog.Basic.Ground g ${at(-60).replace("{-60, 0}", "{-60, -40}")};
equation
  connect(v.p, r1.p);
  connect(r1.n, v.n);
  connect(v.n, g.p);
  connect(r2.p, r1.n);
  connect(r3.p, r1.n);
end Divider;
`;

test("the run notch: errors and their Fix, balanced, Ctrl ., Simulate's ring (still with reduced motion); the Console key and window", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-notch-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Divider.mo"), MODEL);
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
    server = spawn(
      serverBin,
      [path.join(work, "Divider.mo"), "--port", String(port), "--app", path.join(root, "dist")],
      { env, stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const peek = page.locator(".notch-peek");
    const opened = () => page.evaluate(() => !!document.querySelector(".notch[data-open]"));
    // the pointer leaves and Esc closes it (focus in it holds it open, as the kit's notch does)
    const away = async () => {
      await page.mouse.move(2, 400);
      if (await opened()) await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".notch[data-open]"), null, { timeout: 10_000 });
    };

    // at rest: balanced, the two unconnected pins a hint, not in the danger tone; the old card and the bar's Simulate are gone
    await page.waitForFunction(
      () =>
        document.querySelector(".notch-peek")?.textContent === "balanced" &&
        !!document.querySelector(".run-errors.hint"),
      null,
      { timeout: 180_000 },
    );
    assert.equal(await page.locator(".notch-peek .notch-key.danger").count(), 0);
    assert.equal(await page.locator(".studio-dock").count(), 0);
    assert.equal(await page.locator("header.bar").getByRole("button", { name: "Simulate" }).count(), 0);
    await shot(page, "notch-errors");
    // what fits its room (articula#100): at 1440 the errors' key says what they are; at 960 Simulate, the key and ⋯ stay whole
    const inside = (sel: string) =>
      page.evaluate((sel) => {
        const f = document.querySelector(".notch-full")!.getBoundingClientRect(),
          e = document.querySelector(sel);
        const r = e?.getBoundingClientRect();
        return !!r && r.width > 0 && r.left >= f.left - 1 && r.right <= f.right + 1;
      }, sel);
    const whole = async (...sels: string[]) => {
      for (const sel of sels)
        assert.ok(await inside(sel), `${sel} whole in the notch at ${page.viewportSize()!.width}`);
    };
    const size = async (width: number, height: number) => {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(500);
    };
    await whole(SIMULATE, ".run-errors", MORE);
    assert.match(await page.locator(".run-errors").innerText(), /2 unconnected/);
    await size(960, 600);
    await whole(SIMULATE, ".run-errors", MORE);
    await size(1440, 900);

    // Ctrl . opens it and closes it again
    await page.mouse.move(2, 400);
    await page.keyboard.press("Control+.");
    await page.waitForFunction(() => !!document.querySelector(".notch[data-open]"));
    await page.keyboard.press("Control+.");
    await page.waitForFunction(() => !document.querySelector(".notch[data-open]"));

    // two errors: behind their key, each with its Fix; one: inline, with its Fix
    await peek.hover(); // hovering opens it, as a focus or its key does
    await page.waitForFunction(() => !!document.querySelector(".notch[data-open]"));
    await page.getByRole("button", { name: "2 unconnected: Fix them" }).click();
    const list = page.getByRole("group", { name: "Unconnected connectors" });
    assert.deepEqual(
      (await list.locator(".run-err").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
      ["r2.n unconnected Fix: Ground", "r3.n unconnected Fix: Ground"],
    );
    await shot(page, "notch-errors-list");
    await list.getByRole("button", { name: "Fix: Ground" }).first().click();
    await page.waitForFunction(() => !!document.querySelector(".notch-full .run-err.one.hint"), null, {
      timeout: 60_000,
    });
    assert.ok(await opened(), "it stays open while the pointer is in it");
    const inline = page.locator(".notch-full .run-err.one");
    await inline.getByRole("button", { name: "Fix: Ground" }).click();
    await page.waitForFunction(() => !document.querySelector(".notch-full .run-err"), null, { timeout: 60_000 });
    assert.equal(
      await page.locator('.react-flow__node[data-id="G1"], .react-flow__node[data-id="G2"]').count(),
      2,
      "a Ground on the diagram for each",
    );
    await page.waitForFunction(
      () => /^\d+ \/ \d+$/.test(document.querySelector(".notch-full .run-balance")?.textContent ?? ""),
      null,
      { timeout: 60_000 },
    );
    await away();
    await shot(page, "notch-balanced");
    // balanced, at 1440 the solver's summary shows; at 960 ⋯ is whole and has the station's items
    await whole(SIMULATE, ".run-solver", ".run-balance", MORE);
    await size(960, 600);
    await whole(SIMULATE, MORE);
    await page.keyboard.press("Control+.");
    await page.locator(MORE).click();
    await page.getByRole("menuitem", { name: /^Export station/ }).waitFor();
    await page.getByRole("menuitem", { name: /^Start in Simplicial/ }).waitFor();
    await shot(page, "notch-960-more");
    await page.keyboard.press("Escape");
    await away();
    await size(1440, 900);

    // Simulate from the notch: it opens on the run, Stop takes Simulate's place, the ring turns and the time counts
    await page.keyboard.press("Control+.");
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    await page.locator(".notch-full").getByRole("button", { name: "Stop", exact: true }).waitFor();
    await page.waitForFunction(() => /^\d+\.\d s$/.test(document.querySelector(".notch-peek")?.textContent ?? ""));
    const spin = () =>
      page.evaluate(() => {
        const r = document.querySelector(".notch-peek .notch-key.spin .notch-ring");
        return r ? getComputedStyle(r).animationName : null;
      });
    assert.equal(await spin(), "notch-spin");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await spin(), "none", "still with reduced motion");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await shot(page, "notch-simulating");
    await page
      .locator(".notch-full")
      .getByRole("button", { name: "Simulate", exact: true })
      .waitFor({ timeout: 300_000 });
    assert.match(await page.locator(".sim-status").innerText(), /completed/);
    await away();

    // the Console: the bar's key (its badge the errors in it) opens the kit's window with Log and Messages; Esc closes it
    const key = page.getByRole("button", { name: "Console (Ctrl `)" });
    await key.click();
    const win = page.getByRole("dialog", { name: "Console" });
    await win.waitFor();
    assert.deepEqual(
      (await win.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\d+$/, "").trim()),
      ["Log", "Messages"],
    );
    const logErrors = await win.locator(".log-error").count();
    await win.getByRole("button", { name: "Copy all" }).waitFor();
    await win.getByRole("tab", { name: /Messages/ }).click();
    await win.getByRole("button", { name: "Check model" }).waitFor();
    const badge = Number(
      await key
        .locator(".badge")
        .innerText()
        .catch(() => "0"),
    );
    const msgErrors = Number((await win.locator(".lbl").innerText()).match(/^(\d+) error/)?.[1] ?? 0);
    assert.equal(badge, logErrors + msgErrors, "the badge counts the errors in Log and Messages");
    await shot(page, "console");
    await page.keyboard.press("Escape");
    await win.waitFor({ state: "detached" });
    await page.keyboard.press("Control+Backquote");
    await win.waitFor();
    await key.click();
    await win.waitFor({ state: "detached" });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
