// Exercise Articula's app adapters through the kit's real ExampleOffer in Chromium.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, chrome, need, skipPage } from "./browser.ts";
const chromium = (need("playwright-core") as typeof import("playwright-core")).chromium;

declare global {
  interface Window {
    exampleCalls: { op: string; args?: unknown }[];
    exampleToasts: { id: string; detail?: string; title?: string; state?: string }[];
    exampleFailures: { id?: string; message: string }[];
    failInstall: number;
    failOpen: number;
  }
}
const count = (calls: { op: string }[], op: string) => calls.filter((call) => call.op === op).length;

test("example offer cancels safely and installs once before opening in its destination", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eo-"));
  const context = await chromium.launchPersistentContext(path.join(dir, "p"), {
    executablePath: chrome,
    headless: false,
  });
  try {
    const page = await context.newPage();
    await page.goto(await buildPage("exampleOffer", dir));
    await page.getByRole("button", { name: "Offer example" }).click();
    const dialog = page.getByRole("dialog", { name: "Open 01 First-order decay?" });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    let calls = await page.evaluate(() => window.exampleCalls);
    assert.equal(count(calls, "package_install"), 0, "Cancel before acceptance does not install");
    assert.equal(count(calls, "example_open"), 0, "Cancel before acceptance does not open");

    await page.getByRole("button", { name: "Offer example" }).click();
    const accept = dialog.getByRole("button", { name: "Install and open" });
    await accept.waitFor();
    await accept.evaluate((element) => {
      const button = element as HTMLButtonElement;
      button.click();
      button.click();
    });
    const installing = dialog.getByRole("button", { name: "Installing…" });
    await installing.waitFor();
    assert.equal(await installing.isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "Cancel" }).isDisabled(), true);
    await page.waitForFunction(() => window.exampleCalls.some((call) => call.op === "example_open"));
    const opening = dialog.getByRole("button", { name: "Opening…" });
    await opening.waitFor();
    assert.equal(await opening.isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "Cancel" }).isDisabled(), true);
    await dialog.waitFor({ state: "detached" });

    calls = await page.evaluate(() => window.exampleCalls);
    assert.equal(count(calls, "package_install"), 1, "rapid repeat acceptance starts only one install");
    assert.equal(count(calls, "example_open"), 1, "install completion starts only one open");
    assert.deepEqual(
      calls.find((call) => call.op === "example_open")?.args as { example: string; to: string } | undefined,
      { example: "modelica/01-decay", to: "/workspace" },
      "the app's selected destination is retained",
    );
    const toasts = await page.evaluate(() => window.exampleToasts);
    assert.ok(
      toasts.some((toast) => toast.detail?.includes("download complete")),
      "job progress is reported",
    );
    assert.ok(
      toasts.some((toast) => toast.title?.includes("installed")),
      "install completion is reported",
    );
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("install and open failures stay retryable; open retry does not reinstall", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "er-"));
  const context = await chromium.launchPersistentContext(path.join(dir, "p"), {
    executablePath: chrome,
    headless: false,
  });
  try {
    const page = await context.newPage();
    await page.goto(await buildPage("exampleOffer", dir));
    await page.evaluate(() => {
      window.failInstall = 1;
      window.failOpen = 1;
    });
    await page.getByRole("button", { name: "Offer example" }).click();
    const dialog = page.getByRole("dialog", { name: "Open 01 First-order decay?" });
    await dialog.getByRole("button", { name: "Install and open" }).click();
    const alert = page.getByRole("alert");
    await alert.waitFor();
    assert.match((await alert.textContent()) ?? "", /Install failed: simulated install failure/);
    assert.equal(await dialog.getByRole("button", { name: "Install and open" }).isDisabled(), false);
    assert.equal(count(await page.evaluate(() => window.exampleCalls), "example_open"), 0);

    await dialog.getByRole("button", { name: "Install and open" }).click();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[role="alert"]')].some((el) =>
        el.textContent?.includes("Installed, but the example could not open: simulated open failure"),
      ),
    );
    assert.match(
      (await alert.textContent()) ?? "",
      /Installed, but the example could not open: simulated open failure/,
    );
    const retry = dialog.getByRole("button", { name: "Open example" });
    await retry.waitFor();
    await retry.evaluate((element) => {
      const button = element as HTMLButtonElement;
      button.click();
      button.click();
    });
    await dialog.waitFor({ state: "detached" });

    const calls = await page.evaluate(() => window.exampleCalls);
    assert.equal(count(calls, "package_install"), 2, "the install retry runs once; open retry does not reinstall");
    assert.equal(count(calls, "example_open"), 2, "a rapid duplicate open retry is ignored");
    const opens = calls.filter((call) => call.op === "example_open");
    assert.ok(opens.every((call) => (call.args as { to?: string }).to === "/workspace"));
    const failures = await page.evaluate(() => window.exampleFailures);
    assert.deepEqual(
      failures.map((failure) => failure.id),
      ["articula.msg.example-not-opened"],
      "the app keeps its normal open failure notification",
    );
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
