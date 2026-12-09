import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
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
  throw new Error("check-package.test.ts: not in a sandbox: npm test runs in one");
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

const FURUTA = `package Furuta "Two pendulum models"
  model Pendulum "A pendulum"
    parameter Real L = 1;
    Real phi(start = 0.1, fixed = true);
    Real w(start = 0, fixed = true);
  equation
    der(phi) = w;
    der(w) = -9.81 / L * sin(phi);
  end Pendulum;
  partial model Base "Not a model to check"
    Real x;
  end Base;
  model Rig "Two of them"
    Pendulum a(L = 1);
    Pendulum b(L = 2);
  end Rig;
  package Parts
    model Broken
      Real y;
    equation
      der(y) = z;
    end Broken;
  end Parts;
end Furuta;
`;

test("a one-file package unfolds into its classes, and Check all checks each of them (gap 10)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-checkall-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Furuta.mo"), FURUTA);
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  const shot = async (page: Page, name: string) =>
    process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
  try {
    const port = 30700 + Math.floor(Math.random() * 90);
    server = spawn(
      serverBin,
      [path.join(work, "Furuta.mo"), "--port", String(port), "--app", path.join(root, "dist")],
      { env, stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const tree = page.getByRole("tree", { name: "Workspace" });
    // Furuta.mo unfolds into its classes, Parts.Broken one more in
    await tree.getByText("Broken", { exact: true }).waitFor({ timeout: 180_000 });
    for (const n of ["Pendulum", "Base", "Rig", "Parts"]) await tree.getByText(n, { exact: true }).waitFor();

    // its menu: Check all, three classes (not the partial Base, not the package Parts)
    await tree.getByText("Furuta", { exact: true }).click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Furuta: actions" });
    await menu.waitFor();
    assert.match((await menu.getByRole("menuitem").first().innerText()).replace(/\s+/g, " "), /^Check all 3 classes$/);
    await shot(page, "check-all-menu");
    await menu.getByRole("menuitem", { name: /Check all/ }).click();

    // one card a class, omc's counts, the failing one with its line, the summary first; marks on the rows
    const win = page.getByRole("dialog", { name: "Console" });
    await win.getByText(/Check all in Furuta: 2 of 3 pass/).waitFor({ timeout: 120_000 });
    const text = await win.innerText();
    assert.match(text, /Furuta\.Pendulum: check completed successfully · 2 equations, 2 variables/);
    assert.match(text, /Furuta\.Rig: check completed successfully · 4 equations, 4 variables/);
    assert.match(text, /Furuta\.Parts\.Broken: Variable z not found in scope Broken\./);
    assert.match(text, /Furuta\.mo:21/);
    await shot(page, "check-all-results");
    await page.keyboard.press("Escape");
    const badge = (n: string) =>
      tree
        .locator(".file-row, [role=treeitem]")
        .filter({ has: page.getByText(n, { exact: true }) })
        .locator(".k");
    assert.equal(await badge("Pendulum").first().innerText(), "✓");
    assert.equal(await badge("Broken").first().innerText(), "✗");

    // the bar's Check on the open package checks its classes too (checkModel on a package says nothing: 0 equations)
    await page.keyboard.press("Control+Shift+c");
    await win.getByText(/Check all in Furuta: 2 of 3 pass/).waitFor({ timeout: 120_000 });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Check all on a package folder: its classes by their names, the partial one skipped, counted as checked (gap 10)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-checklib-")));
  const lib = path.join(tmp, "work", "Lib");
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, "package.mo"), "package Lib\nend Lib;\n");
  fs.writeFileSync(path.join(lib, "package.order"), "A\nB\n");
  fs.writeFileSync(
    path.join(lib, "A.mo"),
    "within Lib;\nmodel A\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend A;\n",
  );
  fs.writeFileSync(path.join(lib, "B.mo"), "within Lib;\npartial model B\n  Real y;\nend B;\n");
  // a package nothing of which is open: omc hasn't loaded it
  const away = path.join(tmp, "work", "Away");
  fs.mkdirSync(away);
  fs.writeFileSync(path.join(away, "package.mo"), "package Away\nend Away;\n");
  fs.writeFileSync(
    path.join(away, "X.mo"),
    "within Away;\nmodel X\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend X;\n",
  );
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  try {
    const port = 30700 + Math.floor(Math.random() * 90);
    server = spawn(serverBin, [path.join(lib, "A.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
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
    const tree = page.getByRole("tree", { name: "Workspace" });
    await tree.getByText("B", { exact: true }).waitFor({ timeout: 180_000 });
    await page.waitForTimeout(2000); // the count comes when omc has the package
    await tree.getByText("Lib", { exact: true }).click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Lib: actions" });
    await menu.waitFor();
    assert.match(
      (await menu.getByRole("menuitem").first().innerText()).replace(/\s+/g, " "),
      /^Check all 1 class$/,
      "B is partial: not counted",
    );
    await menu.getByRole("menuitem", { name: /Check all/ }).click();
    const win = page.getByRole("dialog", { name: "Console" });
    await win.getByText(/Check all in Lib: 1 of 1 pass · 1 partial skipped/).waitFor({ timeout: 120_000 });
    assert.match(await win.innerText(), /Lib\.A: check completed successfully · 1 equations, 1 variables/);
    await page.keyboard.press("Escape");
    // a package omc hasn't loaded: no count (it isn't 0), and Check all loads it
    await tree.getByText("Away", { exact: true }).click({ button: "right" });
    const awayMenu = page.getByRole("menu", { name: "Away: actions" });
    await awayMenu.waitFor();
    assert.equal((await awayMenu.getByRole("menuitem").first().innerText()).replace(/\s+/g, " ").trim(), "Check all");
    await awayMenu.getByRole("menuitem", { name: /Check all/ }).click();
    await win.getByText(/Check all in Away: 1 of 1 pass/).waitFor({ timeout: 120_000 });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
