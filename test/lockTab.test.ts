// End to end in a browser (articula#154): a library class's lock tab. The tab bar's own Diagram/Icon/Text switch
// steps aside for the lock tab's (one switch, not two that disagree), the banner's long class path wraps instead of
// running under its keys, and a model picked in Files comes to the front. With no model open (#910) the lock tab and
// its view stay. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("lockTab.test.ts", { omc: true });

test("a lock tab has one view switch, a banner that wraps, and gives way to a model picked in Files (#154)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-lock-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Tank.mo"),
    "model Tank\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Tank;\n",
  );
  fs.writeFileSync(
    path.join(work, "Pipe.mo"),
    "model Pipe\n  Real q(start = 0, fixed = true);\nequation\n  der(q) = 1;\nend Pipe;\n",
  );
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });

    // Library › a class › Open (read-only): the lock tab
    await page.getByRole("tab", { name: "Library" }).click();
    await page.getByLabel("Search components").fill("Revolute");
    await page.getByRole("button", { name: "More for Revolute" }).first().click({ timeout: 60_000 });
    await page.getByRole("menuitem", { name: "Open (read-only)" }).click();
    const lock = page.locator(".lib-class");
    await lock.waitFor();
    assert.equal(
      await page.getByRole("radio", { name: "Icon" }).count(),
      0,
      "two view switches: the tab bar's and the lock tab's",
    );
    const fits = await lock.locator(".example-banner p").evaluate((p) => p.scrollWidth <= p.clientWidth);
    assert.ok(fits, "the class path runs out of the banner's words, under its keys");

    // a model picked in Files comes to the front
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Pipe", { exact: true }).click();
    await page.getByRole("main", { name: "Pipe" }).waitFor({ timeout: 60_000 });
    await lock.waitFor({ state: "detached", timeout: 30_000 });
    await page.getByRole("radio", { name: "Icon" }).waitFor();
  } finally {
    await close();
  }
});

test("a lock tab and its view stay while no model is open (#910)", { skip, timeout: 240_000 }, async () => {
  const tmp = tempDir("articula-lock-alone-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Tank.mo");
  fs.writeFileSync(file, "model Tank\nend Tank;\n");
  const { page, close } = await startApp(file, tmp);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 120_000 });
    const lock = page.locator(".lib-class");
    const tab = page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name: /Revolute/ });
    const empty = page.getByRole("main", { name: "No model open" });
    const openRevolute = async () => {
      await page.getByRole("tab", { name: "Library" }).click();
      await page.getByLabel("Search components").fill("Revolute");
      await page.getByRole("button", { name: "More for Revolute" }).first().click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Open (read-only)" }).click();
    };
    await openRevolute();
    await lock.waitFor();

    // the only model goes to the trash while the lock tab shows
    await page.getByRole("tab", { name: "Files" }).click();
    await page
      .locator(".side-files")
      .getByRole("treeitem", { name: /\bTank\b/ })
      .press("Delete");
    await empty.waitFor({ timeout: 60_000 });
    await tab.waitFor();
    // the class is there to read and to see, and can be copied from here
    await lock.locator(".cm-line", { hasText: "model Revolute" }).waitFor();
    await lock.getByRole("radio", { name: "Diagram" }).click();
    await lock.locator(".react-flow__node").first().waitFor({ timeout: 60_000 });
    await lock.getByRole("button", { name: "Duplicate…" }).click();
    const copy = page.getByRole("dialog").filter({ hasText: "Revolute" });
    await copy.waitFor();
    await page.keyboard.press("Escape");
    await copy.waitFor({ state: "detached" });

    // closed, the empty start is alone, and a class opened from there is in view
    await lock.getByRole("button", { name: "Close", exact: true }).click();
    await empty.getByText("No model open: pick one in Files").waitFor();
    assert.equal(await page.getByRole("tablist", { name: "Open models" }).count(), 0);
    await openRevolute();
    await lock.waitFor({ timeout: 60_000 });
    await tab.waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
