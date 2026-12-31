// In a browser (paperboat#259, P7, articula#204): a model's uses() as the kit's NeedsNotice at the top of the bay. A row
// per library with its one install; Install loads the library and the file is checked again, so a met row ticks; a
// refusal says the resolver's words, Details the whole; Install all; × hides it until the file opens again. PB_SHOTS=<dir>
// keeps it in light and dark, against the mockup (needs-notice-p7-3a9f). Needs a Chrome or Chromium (set CHROME).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, skipPage } from "./browser.ts";

test("a model's needs: the notice, an install that loads, a refusal and its Details, hidden until it opens again", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-needs-"));
  const browser = await launch();
  try {
    const url = await buildPage("needs", dir);
    const page = await browser.newPage({ viewport: { width: 1060, height: 560 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const notice = page.locator(".needs-notice");
    const rowOf = (name: string) => page.locator(`.needs-row[data-need="${name}"]`);
    const shots = process.env.PB_SHOTS;
    const shot = async (name: string) => {
      if (!shots) return;
      await page.screenshot({ path: path.join(shots, `articula-${name}.png`) });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shots, `articula-${name}-dark.png`) });
      await page.emulateMedia({ colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
      await page.waitForTimeout(400);
    };

    // opened: its uses() asked of package check, omc's loaded Modelica with it
    await notice.waitFor();
    assert.deepEqual(await calls(), [
      "uses PumpStation",
      "check Modelica 4.0.0 have 4.0.0, Buildings 10.0.0, IBPSA 3.0.0",
    ]);
    assert.equal(await notice.getAttribute("aria-label"), "PumpStation.mo uses 2 libraries you don't have.");
    assert.match(
      (await notice.textContent()) ?? "",
      /Read from its uses\(\) annotation\. The model opens; it checks once they are loaded\./,
    );
    assert.match(
      (await rowOf("Modelica").textContent()) ?? "",
      /Modelica 4\.0\.0.*Modelica library.*loaded \(comes with omc\)/,
    );
    assert.match((await rowOf("Buildings").textContent()) ?? "", /isn't installed: package buildings 10\.0\.0 has it/);
    assert.match((await rowOf("IBPSA").textContent()) ?? "", /you have 2\.1\.0, older: package ibpsa 3\.0\.1 fits/);
    await rowOf("IBPSA").getByRole("button", { name: "Update ibpsa to 3.0.1" }).waitFor();
    await shot("needs");

    // refused: the resolver's words on the row, and Details has all of it
    await rowOf("IBPSA").getByRole("button", { name: "Update ibpsa to 3.0.1" }).click();
    await page.locator('.needs-row[data-need="IBPSA"].failed').waitFor();
    assert.match(
      (await rowOf("IBPSA").textContent()) ?? "",
      /can't be installed · IBPSA 3\.0\.1 needs Modelica 4\.1; you have 4\.0\.0 \(loose\) · nothing was changed/,
    );
    await shot("needs-refused");
    await rowOf("IBPSA").getByRole("button", { name: "Details" }).click();
    assert.deepEqual(await calls(), [
      "install ibpsa@3.0.1",
      "details checking ibpsa against your packages (modelica)… | paperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1 | you have 4.0.0 (loose)",
    ]);

    // installed: the library is loaded into the session, the row ticks, then the file is checked again and it goes
    await rowOf("Buildings").getByRole("button", { name: "Install buildings 10.0.0" }).click();
    await page.waitForFunction(() =>
      document.querySelector('.needs-row[data-need="Buildings"]')?.textContent?.includes("installed 10.0.0 · loaded"),
    );
    await shot("needs-installed");
    // checked again: Buildings is met now, and shows only beside the unmet IBPSA, with no key
    await page.waitForFunction(
      () => document.querySelector('.needs-row[data-need="Buildings"]')?.textContent?.includes("you have 10.0.0"),
      undefined,
      { timeout: 5000 },
    );
    assert.equal(await rowOf("Buildings").getByRole("button").count(), 0);
    assert.equal(await notice.getAttribute("aria-label"), "PumpStation.mo uses IBPSA 3.0.0, which you don't have.");
    assert.match(
      (await rowOf("IBPSA").textContent()) ?? "",
      /nothing was changed/,
      "the refusal stays said while the need is unmet",
    );
    assert.deepEqual(await calls(), [
      "install buildings@10.0.0",
      "load Buildings",
      "uses PumpStation",
      "check Modelica 4.0.0 have 4.0.0, Buildings 10.0.0, IBPSA 3.0.0",
    ]);

    // × hides it; the tab closed and the file opened again: checked again, and shown
    await notice.getByRole("button", { name: /Hide/ }).click();
    await notice.waitFor({ state: "detached" });
    await page.evaluate(() => window.closeTab());
    await page.waitForTimeout(200); // closed: rendered before it opens again
    await page.evaluate(() => window.openTab());
    await notice.waitFor();
    assert.deepEqual(
      (await calls()).filter((c) => c.startsWith("uses")),
      ["uses PumpStation"],
    );
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a library that no Paperboat package brings is offered from the OpenModelica index, and installed from there", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-needs-"));
  const browser = await launch();
  try {
    const url = await buildPage("needs", dir);
    const page = await browser.newPage({ viewport: { width: 1060, height: 560 } });
    await page.goto(`${url}#index`);
    const row = page.locator('.needs-row[data-need="VehicleInterfaces"]');
    await row.getByRole("button", { name: "Install VehicleInterfaces 2.0.1" }).waitFor();
    assert.match((await row.textContent()) ?? "", /isn't installed: the OpenModelica index has 2\.0\.1/);
    await page.evaluate(() => window.calls.splice(0));
    await row.getByRole("button", { name: "Install VehicleInterfaces 2.0.1" }).click();
    await page.locator(".needs-notice").waitFor({ state: "detached", timeout: 30_000 });
    assert.deepEqual(await page.evaluate(() => window.calls.slice(0, 2)), [
      "add VehicleInterfaces@2.0.1",
      "load VehicleInterfaces",
    ]);
  } finally {
    await browser.close();
  }
});

test("a shared hub's guest is told the host has to install what the session hasn't, with no key, and asks no check", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-needs-"));
  const browser = await launch();
  try {
    const url = await buildPage("needs", dir);
    const page = await browser.newPage({ viewport: { width: 1060, height: 560 } });
    await page.goto(`${url}#guest`);
    const notice = page.locator(".needs-notice");
    await notice.waitFor();
    assert.equal(await notice.getAttribute("aria-label"), "PumpStation.mo uses 2 libraries you don't have.");
    assert.equal(await notice.getByText("isn't installed. The host has to install it.").count(), 2);
    assert.equal(await notice.getByRole("button", { name: /^(Install|Update|Find in Packages)/ }).count(), 0);
    assert.deepEqual(await page.evaluate(() => window.calls), ["uses PumpStation"]);
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-guest-${theme}.png`) });
      }
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an install that would update Articula says to close it, and its one key opens the Launcher on Apps", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-needs-"));
  const browser = await launch();
  try {
    const url = await buildPage("needs", dir);
    const page = await browser.newPage({ viewport: { width: 1060, height: 560 } });
    await page.goto(`${url}#newer`);
    const row = page.locator('.needs-row[data-need="Buildings"]');
    await row.getByRole("button", { name: "Install buildings 10.0.0" }).click();
    const dialog = page.getByRole("dialog", { name: "Update Articula first" });
    await dialog.waitFor();
    assert.match(
      (await dialog.textContent()) ?? "",
      /buildings 10\.0\.0 needs a newer Articula\. Close Articula, then update it in the Launcher\./,
    );
    if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-offer.png") });
    await page.evaluate(() => window.calls.splice(0));
    await dialog.getByRole("button", { name: "Open Launcher" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => window.calls), ["launcher apps"]);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
