// Browser test for one-key "Update and open" (--reopen) across Articula's useExamples and useModelNeeds:
// - dry-run returning `ends` + working=true -> "Update and open", reopen sentence, working warning, and ends line
// - older Paperboat (no `ends` / error) -> falls back to "Open Launcher"
// - guest in a shared hub -> no reopen/launcher/install key and never asks app_reopen or package_plan
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, chrome, need, skipPage } from "./browser.ts";
const chromium = (need("playwright-core") as typeof import("playwright-core")).chromium;

test("useExamples and useModelNeeds: Update and open with working warning, old-CLI fallback, and no key for guests", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "art-reopen-"));
  const context = await chromium.launchPersistentContext(path.join(dir, "p"), {
    executablePath: chrome,
  });
  try {
    const page = await context.newPage();
    const url = await buildPage("reopen", dir);
    const dialog = page.locator(".dialog");

    // 1. Example offer with --reopen and working=true
    await page.goto(url);
    await page.evaluate(() => window.setReopenState({ mode: "reopen", working: true }));
    await page.getByRole("button", { name: "Open example" }).click();
    await dialog.waitFor();
    const exText = (await dialog.textContent()) ?? "";
    assert.match(exText, /Articula saves your work, closes, updates and opens again where you were\./);
    assert.match(
      exText,
      /Articula is still working\. Closing now stops it; what it is doing or hasn't saved is lost\./,
    );
    assert.match(exText, /2 people are in Lab; what runs there ends\./);
    await dialog.getByRole("button", { name: "Update and open", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const exCalls = await page.evaluate(() => window.reopenCalls);
    assert.ok(exCalls.some((c) => c.op === "app_reopen" && (c.args as { dry?: boolean }).dry === true));
    assert.ok(
      exCalls.some((c) => c.op === "app_reopen" && (c.args as { example?: string }).example === "modelica/01-decay"),
    );

    // 2. Example offer with older Paperboat -> falls back to Open Launcher
    await page.evaluate(() => window.setReopenState({ mode: "old", working: false }));
    await page.getByRole("button", { name: "Open example" }).click();
    await dialog.waitFor();
    assert.doesNotMatch((await dialog.textContent()) ?? "", /is still working/);
    await dialog.getByRole("button", { name: "Open Launcher", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok((await page.evaluate(() => window.reopenCalls)).some((c) => c.op === "open_packages"));

    // 3. Model needs offer with --reopen and working=true
    await page.evaluate(() => window.setReopenState({ mode: "reopen", working: true }));
    await page.getByRole("button", { name: /Install buildings/ }).click();
    await dialog.waitFor();
    const needText = (await dialog.textContent()) ?? "";
    assert.match(needText, /Articula saves your work, closes, updates and opens again where you were\./);
    assert.match(
      needText,
      /Articula is still working\. Closing now stops it; what it is doing or hasn't saved is lost\./,
    );
    assert.match(needText, /2 people are in Lab; what runs there ends\./);
    await dialog.getByRole("button", { name: "Update and open", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const needCalls = await page.evaluate(() => window.reopenCalls);
    assert.ok(needCalls.some((c) => c.op === "package_plan" && (c.args as { reopen?: boolean }).reopen === true));
    assert.ok(needCalls.some((c) => c.op === "package_install" && (c.args as { reopen?: boolean }).reopen === true));

    // 4. Model needs offer with older Paperboat (no ends) -> falls back to Open Launcher
    await page.evaluate(() => window.setReopenState({ mode: "old", working: false }));
    await page.getByRole("button", { name: /Install buildings/ }).click();
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Open Launcher", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok((await page.evaluate(() => window.reopenCalls)).some((c) => c.op === "open_packages"));

    // 5. Guest in a shared hub -> no reopen/launcher/install key and never asks app_reopen or package_plan
    await page.goto(`${url}?guest=1`);
    await page.evaluate(() => window.setReopenState({ mode: "reopen", working: true, guest: true }));
    await page.getByRole("button", { name: "Open example" }).click();
    await dialog.waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: /Update and open|Install and open|Open Launcher/ }).count(),
      0,
    );
    const guestCalls = await page.evaluate(() => window.reopenCalls);
    assert.ok(!guestCalls.some((c) => c.op === "app_reopen" || c.op === "package_plan"));
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
