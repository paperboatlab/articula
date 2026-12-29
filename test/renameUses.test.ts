// End to end in a browser (articula#631): renaming a class in Files renames it in the models that use it. The dialog
// names them, those that can't be changed apart; one Ctrl Z in Files takes the whole rename back. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without. PB_SHOTS=<dir> keeps the dialog in light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("renameUses.test.ts", { omc: true });

async function shots(page: Page, name: string) {
  if (!process.env.PB_SHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("a class renamed in Files is renamed in the models that use it, and Ctrl Z takes all of it back (#631)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-uses-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(path.join(work, "Rig"), { recursive: true });
  const at = "annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})))";
  const before: Record<string, string> = {
    "package.mo": `within ;\npackage Rig "A cooling rig"\nend Rig;\n`,
    "package.order": "Pump\nCoolingLoop\nPlant\nTests\nReference\n",
    "Pump.mo": `within Rig;\nmodel Pump "A pump"\n  parameter Real N = 1500 "Speed";\nend Pump;\n`,
    "CoolingLoop.mo": `within Rig;\nmodel CoolingLoop\n  Pump p(N = 900) ${at}; // the Pump of the loop\nend CoolingLoop;\n`,
    "Plant.mo": "within Rig;\nmodel Plant\n  extends Pump;\nend Plant;\n",
    "Tests.mo": "within Rig;\nmodel Tests\n  import Rig.Pump;\n  Pump p;\nend Tests;\n",
    "Reference.mo": "within Rig;\nmodel Reference\n  Rig.Pump p;\nend Reference;\n",
  };
  for (const [name, text] of Object.entries(before)) fs.writeFileSync(path.join(work, "Rig", name), text);
  fs.chmodSync(path.join(work, "Rig/Reference.mo"), 0o444);
  const renamed = (name: string) => name.replace("Pump.mo", "Impeller.mo");
  const after: Record<string, string> = Object.fromEntries(
    Object.entries(before).map(([name, text]) => [
      renamed(name),
      name === "Reference.mo"
        ? text
        : text
            .replace(/\bPump p\b/g, "Impeller p")
            .replace(/(model|end|extends) Pump\b/g, "$1 Impeller")
            .replace("Rig.Pump;", "Rig.Impeller;")
            .replace("Pump\nCoolingLoop", "Impeller\nCoolingLoop"),
    ]),
  );
  const disk = () =>
    Object.fromEntries(
      fs
        .readdirSync(path.join(work, "Rig"))
        .filter((f) => !f.startsWith("."))
        .map((f) => [f, fs.readFileSync(path.join(work, "Rig", f), "utf8")]),
    );
  const sorted = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).sort());
  const is = async (page: Page, want: Record<string, string>) => {
    for (let i = 0; i < 200 && JSON.stringify(sorted(disk())) !== JSON.stringify(sorted(want)); i++)
      await page.waitForTimeout(100);
    assert.deepEqual(sorted(disk()), sorted(want));
  };

  const { page, close } = await startApp(work, tmp, { context: { viewport: { width: 1200, height: 800 } } });
  try {
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/Rig/${name}"]`);
    await page.locator(`[role=treeitem][data-path$="/work/Rig"]`).focus({ timeout: 120_000 });
    await page.keyboard.press("ArrowRight");
    const line = (words: string) => page.locator(".stage-text .cm-line", { hasText: words });
    await row("Plant.mo").click();
    await page.getByRole("radio", { name: "Text" }).click();
    await line("extends Pump;").waitFor({ timeout: 120_000 });
    await row("CoolingLoop.mo").click();
    await line("Pump p(N = 900)").waitFor({ timeout: 120_000 });

    await row("Pump.mo").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Rename/ }).click();
    const dialog = page.getByRole("dialog", { name: "Rename Pump" });
    await dialog.getByText("Renamed along in the models that use it:").waitFor({ timeout: 60_000 });
    const listed = () => dialog.getByRole("listitem").allInnerTexts();
    // each with the mark that Files gives it
    assert.deepEqual(
      (await listed()).map((t) => t.trim().split(/\s+/)),
      ["CoolingLoop", "Plant", "Tests", "Reference"].map((name) => ["M", name]),
    );
    await dialog.getByText("Not changed, because the file is read-only:").waitFor();
    await dialog.getByLabel("New class name").fill("Impeller");
    await shots(page, "rename-uses");
    // the Enter that takes an input method's spelling is the word's: nothing is renamed by it
    await dialog.getByLabel("New class name").dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await page.waitForTimeout(500);
    assert.equal(await dialog.count(), 1);
    await dialog.getByRole("button", { name: "Rename", exact: true }).click();
    await page
      .locator(".toast", { hasText: "Renamed Pump to Impeller, also in CoolingLoop, Plant and Tests" })
      .waitFor({ timeout: 60_000 });
    await is(page, after);
    // the shown model, and one that was open before, say the new name
    await line("Impeller p(N = 900)").waitFor({ timeout: 60_000 });
    await shots(page, "rename-uses-done");
    await row("Plant.mo").click();
    await line("extends Impeller;").waitFor({ timeout: 60_000 });

    // one Ctrl Z in Files takes it all back, Ctrl Shift Z does it again
    await row("Impeller.mo").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await is(page, before);
    // the files are back before the window has followed them; till it says so, there is no step to redo
    await page.locator(".toast", { hasText: "Undone: rename of Pump" }).waitFor({ timeout: 60_000 });
    await row("Pump.mo").focus();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await is(page, after);
  } finally {
    await close();
  }
});
