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
  throw new Error("text-errors.test.ts: not in a sandbox: npm test runs in one");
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

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const TANK = `model Tank "A tank filled at a constant rate"
  parameter Real A = 2 "Area";
  Modelica.Blocks.Sources.Constant q(k = 1) ${at(-40)};
  Real h(start = 0, fixed = true) "Level";
equation
  der(h) = q.y / A;
end Tank;
`;

test("the Text view marks a parse error where it is and in Messages; the diagram keeps the last model that parsed (gap 09)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-text-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), TANK);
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
    server = spawn(serverBin, [path.join(work, "Tank.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/`);
    const q = page.locator('.react-flow__node[data-id="q"]');
    await q.waitFor({ timeout: 180_000 });

    // line 6 loses its ;
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.getByRole("textbox", { name: "Modelica source editor" });
    await editor.waitFor();
    await editor.click();
    await page.keyboard.press("Control+Home");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    // marked on a pause, before any Save: a dot in the gutter and the line underlined
    await page.locator(".cm-lint-marker-error").waitFor({ timeout: 30_000 });
    assert.ok(await page.locator(".cm-lintRange-error").count());
    // Simulate waits for a text that parses, and the run key says why
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "text doesn't parse",
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("Control+.");
    const sim = page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true });
    assert.equal(await sim.isDisabled(), true);
    assert.match((await sim.getAttribute("title"))!, /The text doesn't parse: Simulate waits for it/);
    await page.keyboard.press("Control+.");
    await editor.click();
    await shot(page, "text-error");

    // Save: the error in Messages, its source the line; the diagram keeps the model that parsed
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+Backquote");
    const win = page.getByRole("dialog", { name: "Console" });
    await win.waitFor();
    await win.getByRole("tab", { name: /Messages/ }).click();
    await win
      .getByText(/SEMICOLON/)
      .first()
      .waitFor({ timeout: 30_000 });
    assert.match(await win.innerText(), /Tank\.mo:7/);
    await shot(page, "text-error-messages");
    await page.keyboard.press("Escape");
    assert.match(
      await page.locator(".code-error").innerText(),
      /^Saved, but omc can't read it \(.*SEMICOLON.*\): see the mark in the text\. The diagram keeps the last version that parsed\.$/,
    );
    await page.getByRole("radio", { name: "Diagram" }).click();
    await q.waitFor({ timeout: 30_000 });

    // the tip's quick fix: Add ; and the marks go, from the text and from Messages
    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".cm-lintRange-error").hover();
    await page.getByRole("button", { name: "Add ;" }).click();
    await page.locator(".cm-lint-marker-error").waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent !== "text doesn't parse",
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("Control+Backquote");
    await win.getByRole("tab", { name: /Messages/ }).click();
    await page.waitForFunction(
      () => !/SEMICOLON/.test(document.querySelector('[role="dialog"][aria-label="Console"]')?.textContent ?? ""),
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
