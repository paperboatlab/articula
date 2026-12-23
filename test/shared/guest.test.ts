// A guest's window: what only the host's computer can do is greyed and says why, running code too unless the hub was
// shared with --run-code, and what a guest may do works.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";

const DESKTOP = "Available in desktop Articula.";
const HOST = "Only on the computer that shares this hub.";
const RUN = "Running code needs host permission.";

/** Why the menu's item is off, or "" when it works. */
async function off(page: Page, menu: string, item: string) {
  await page.locator(`[data-menu="${menu}"]`).click();
  const entry = page.locator(".menu-item", { hasText: item }).first();
  const why = (await entry.getAttribute("aria-disabled")) ? await entry.getAttribute("title") : "";
  await page.keyboard.press("Escape");
  return why;
}

for (const execute of [false, true])
  test(`a guest ${execute ? "with" : "without"} --run-code sees what only the host can do greyed`, {
    skip: needs("share", "guestRules", "liveRoutes", "liveText"),
    timeout: 180_000,
  }, async () => {
    const tmp = tempDir("articula-shared-guest-");
    const root = furutaLab(tmp);
    let front: Awaited<ReturnType<typeof startFront>> | undefined;
    let browser: Awaited<ReturnType<typeof launch>> | undefined;
    try {
      front = await startFront(root, { execute });
      browser = await launch();
      const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
      await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
      const simulate = page.locator(".run-notch").getByRole("button", { name: "Simulate", exact: true });
      await page.keyboard.press("Control+.");
      await simulate.waitFor();
      // the server says whether code may run a moment after the page is up
      if (execute)
        await page.waitForFunction(() => !document.querySelector(".run-notch [aria-label=Simulate]:disabled"));

      for (const item of ["Open file…", "Open folder…", "Save as…", "Close hub"])
        assert.equal(await off(page, "file", item), DESKTOP, item);
      assert.equal(await off(page, "file", "New model"), "");
      assert.equal(await off(page, "model", "Manage runtimes…"), HOST);
      assert.equal(await off(page, "model", "Check"), "");
      for (const [menu, item] of [
        ["model", "Simulate"],
        ["model", "Export…"],
        ["view", "Causal ODE (C++)"],
      ])
        assert.equal(await off(page, menu, item), execute ? "" : RUN, item);

      // Files' row menu makes no package here
      await page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
      const make = page.getByRole("menuitem", { name: /^Make a package/ });
      assert.deepEqual([await make.getAttribute("aria-disabled"), await make.getAttribute("title")], ["true", HOST]);
      await page.keyboard.press("Escape");

      // the packages page: the list to read, a line, and its keys greyed
      await page.locator('[data-menu="model"]').click();
      await page.locator(".menu-item", { hasText: "Libraries…" }).click();
      await page.getByText("Only the host can install or upgrade libraries.").waitFor();
      await page.locator(".host-only").getByText("Modelica", { exact: true }).first().waitFor();
      assert.equal(await page.getByRole("button", { name: "Upgrade all" }).isDisabled(), true);
      await page.keyboard.press("Escape");

      // the run key, and Ctrl R
      await page.keyboard.press("Control+.");
      await simulate.waitFor();
      assert.equal(await simulate.isDisabled(), !execute);
      if (execute) {
        await page.keyboard.press("Control+r");
        await page
          .getByText(/completed/)
          .first()
          .waitFor();
      } else {
        assert.equal(await simulate.getAttribute("title"), RUN);
        await page.keyboard.press("Control+r");
        await page.waitForTimeout(2000);
        assert.equal(await page.getByRole("button", { name: "Stop", exact: true }).count(), 0, "nothing ran");
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await front?.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
