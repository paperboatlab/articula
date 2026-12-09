// End to end in a browser (articula#154): a library class's lock tab. The tab bar's own Diagram/Icon/Text switch
// steps aside for the lock tab's (one switch, not two that disagree), the banner's long class path wraps instead of
// running under its keys, and a model picked in Files comes to the front. Needs the built page (npm run build), the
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
