// In a browser (paperboat#259, P7, articula#204): Make a package from these… in Files. Ctrl click two models, then the
// row menu offers the item with "2 files"; the kit's dialog shows each file and what takes it (`package make --dry-run`),
// what it becomes (a Modelica library, the package's module name) and, in a hub, its packages/ first; Make package runs
// `package make`, then `package install --from` it, the session loads the library, and one toast says how it went.
// A name you have a package of already is warned of (the dry run's `installed`), and Add files… offers the folder's
// other .mo files unticked (articula#225).
// PB_SHOTS=<dir> keeps the menu and the dialog in light and dark, against the mockup (make-package-p7-3a9f).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const need = requireFrom(path.join(root, "package.json"));
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));

test("Make a package from these…: two models chosen in Files, made in the hub, installed and loaded", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-make-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/make.page.tsx")],
      outfile: path.join(dir, "page.js"),
      bundle: true,
      format: "iife",
      jsx: "automatic",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      logLevel: "error",
    });
    fs.writeFileSync(
      path.join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
    );
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const row = (name: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });
    const shot = async (name: string) => {
      if (!process.env.PB_SHOTS) return;
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-dark.png`) });
      await page.emulateMedia({ colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
      await page.waitForTimeout(400);
    };

    // Ctrl click two: chosen, nothing opened; the palette hears them
    await row("PumpStation").click({ modifiers: ["Control"] });
    await row("Valve").click({ modifiers: ["Control"] });
    assert.deepEqual(await page.evaluate(() => window.chosen), ["/w/models/PumpStation.mo", "/w/models/Valve.mo"]);
    assert.deepEqual(
      (await calls()).filter((c) => c.startsWith("open")),
      [],
      "a Ctrl click opens nothing",
    );
    await row("Valve").click({ button: "right" });
    const item = page.getByRole("menuitem", { name: /Make a package from these….*2 files/ });
    await item.waitFor();
    await shot("make-menu");
    await item.click();

    // the kit's dialog: each file and what takes it; Where is the hub's packages/
    const dialog = page.locator(".make-package");
    await dialog.getByText("Make a package from 2 files").waitFor();
    await dialog.getByText("From Articula: the models you selected.").waitFor();
    // a name you have a package of already: warned, from where it came, Make still on; another name, no warning
    await page.keyboard.type("control");
    const taken = dialog.locator(".make-taken");
    await taken.waitFor();
    assert.match((await taken.textContent()) ?? "", /A package named control is installed.*from paperboat-index/);
    assert.equal(
      await dialog.getByRole("button", { name: "Make package" }).isEnabled(),
      true,
      "a warning, never a refusal",
    );
    await page.keyboard.press("Control+A");
    await page.keyboard.type("my-tools");
    await dialog.getByText("MyTools").waitFor();
    assert.equal(await taken.count(), 0);
    // Add files…: the folder's other .mo files, unticked (Pipe.mo, Tank.mo); notes.md isn't a model, so not offered
    await dialog.getByRole("button", { name: "Add files…" }).click();
    const pipe = dialog.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "models/Pipe.mo" });
    await pipe.waitFor();
    assert.equal(await pipe.locator("input").isChecked(), false, "added unticked");
    assert.equal(
      await dialog.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "notes.md" }).count(),
      0,
    );
    assert.equal(
      await dialog.getByRole("group", { name: "Files" }).locator(".choice-row").count(),
      4,
      "the two chosen, then Pipe.mo and Tank.mo",
    );
    const text = (await dialog.textContent()) ?? "";
    assert.match(text, /Modelica library · omc/);
    assert.match(text, /2 \.mo/);
    assert.match(text, /models: CC-BY-4\.0; free, always/);
    assert.match(text, /In this hub: Pump study\/packages\/my-tools/);
    await shot("make-dialog");
    await dialog.getByRole("button", { name: "Make package" }).click();

    // made in the hub, installed for you, the library loaded; one toast
    await page.locator(".toast", { hasText: "my-tools 0.2.0 made" }).waitFor(); // the version make's answer says
    assert.match(
      (await page.locator(".toast", { hasText: "my-tools 0.2.0 made" }).textContent()) ?? "",
      /in Pump study\/packages\/my-tools · installed for you · 2 add-ons/,
    );
    assert.equal(await dialog.count(), 0, "the dialog closed");
    const asked = (await calls()).filter((c) => !c.includes("--dry-run"));
    assert.deepEqual(asked, [
      "files /w",
      "make my-tools models/PumpStation.mo models/Valve.mo --license CC-BY-4.0",
      "install --from /hubs/pump-study/packages/my-tools",
      "load MyTools",
    ]);
    await shot("make-made");
    // one model's menu, nothing chosen: the item for it alone
    await page.keyboard.press("Escape");
    await row("Tank").click();
    await row("Tank").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Make a package from these….*1 file/ }).waitFor();
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
