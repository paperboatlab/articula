// End to end in a browser (articula#415): a page that is loaded again, or closed, while a long simulation runs. The
// server ends that run, as nobody can see or stop it any more, so the new page gets its model at once and can run it.
// Needs the built page (npm run build), the built server (npm run build:server), omc with the MSL and a Chrome or
// Chromium. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { ended } from "./run-cards.ts";

const skip = skipServer("runEndsWithPage.test.ts", { omc: true });

// tick by tick until 1e9 s: for far longer than a test waits
const MODEL = (stop: string) => `model Slow
  Real x(start = 1, fixed = true);
  discrete Integer n(start = 0, fixed = true);
equation
  der(x) = -x;
  when sample(0, 0.01) then
    n = pre(n) + 1;
  end when;
  annotation(experiment(StopTime = ${stop}));
end Slow;
`;

const says = (page: Page, where: string, what: RegExp, timeout: number) =>
  page.waitForFunction(
    ([where, what]) => new RegExp(what).test(document.querySelector(where)?.textContent ?? ""),
    [where, what.source] as const,
    { timeout },
  );

test("a run ends when its page is loaded again or closed, and the new page works at once", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-run-page-");
  const work = path.join(tmp, "work"),
    file = path.join(work, "Slow.mo");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL("1e9"));
  const { page, url, close } = await startApp(file, tmp);
  try {
    await says(page, ".notch-peek", /^balanced$/, 180_000);
    const run = async (page: Page) => {
      await page.keyboard.press("Control+r");
      await says(page, ".run-list .pb-picture-card", /simulating…| of /, 180_000);
    };
    await run(page);
    await shot(page, "run-before-reload");
    await page.reload();
    await says(page, ".notch-peek", /^balanced$/, 60_000);

    await run(page);
    const next = await page.context().newPage();
    await page.close();
    await next.goto(url);
    await says(next, ".notch-peek", /^balanced$/, 60_000);
    await shot(next, "run-after-close");

    // and it runs: the model with an end a second away
    fs.writeFileSync(file, MODEL("1"));
    await next.reload();
    await says(next, ".notch-peek", /^balanced$/, 60_000);
    await next.keyboard.press("Control+r");
    await ended(next, 1, 180_000);
    assert.equal(await next.locator(".toast.error").count(), 0);
  } finally {
    await close();
  }
});
