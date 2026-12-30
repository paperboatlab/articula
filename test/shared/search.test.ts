// A guest's Ctrl K: each part with its own icon, and the highlighted part's drawing, as on the host's computer.
// Needs: the app shared (share/), the server's guest rules, the live routes, and the Modelica Standard Library, whose
// parts the search lists: a window that has it reads it, so CI installs it only after the other scenarios and runs this
// file then (.github/workflows/ci.yml).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";

const list = spawnSync("paperboat", ["list"], { encoding: "utf8" }).stdout ?? "";
const library = /^modelica-standard-library\s+package\s+installed\b/m.test(list);

test("a guest's search shows each part's icon, and the highlighted part's drawing", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText") || (!library && "no Modelica Standard Library"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-guest-search-");
  const root = furutaLab(tmp);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root);
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
    await page.getByRole("main", { name: "Pendulum" }).waitFor();
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("resistor");
    const resistor = page.locator('[id="pb-search-Modelica.Electrical.Analog.Basic.Resistor"]');
    await resistor.locator(".part-mark .icon-art").waitFor({ timeout: 60_000 });
    await resistor.hover();
    const drawing = page.locator(".search-help-drawing .part-drawing");
    await drawing.locator(".icon-art").waitFor();
    assert.deepEqual(await drawing.locator(".part-port").allTextContents(), ["p", "n"]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
