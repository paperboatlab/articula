import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const root = "/w";
const name = "Experiment.md";
const path = `${root}/${name}`;
const note = "Measure the tank's settling time.";

test("cross-app files follow the setting and named app actions open directly", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    for (const [theme, otherFiles] of [
      ["light", undefined],
      ["dark", "preview"],
      ["light", "app"],
    ] as const) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const opens: unknown[] = [];
      await page.addInitScript(() => {
        window.open = (_url, target) => {
          window.name = target ?? "";
          return null;
        };
      });
      await openTank(page, dist, (message) => {
        switch (message.op) {
          case "settings":
          case "settings_write":
            return { version: 1, rev: 1, theme, open: "window", otherFiles };
          case "apps":
            return [
              { name: "articula", label: "Articula", installed: true, opens: ["mo"] },
              { name: "malachite", label: "Malachite", installed: true, opens: ["md"] },
            ];
          case "tree":
            return { ...(reply(message) as object), others: [{ name, path, kind: "file", depth: 0 }] };
          case "app_open":
            opens.push(message);
            return { url: "http://malachite.test/?open=Experiment.md" };
          default:
            return reply(message);
        }
      });
      await page.route("**/api/file?*", (route) => route.fulfill({ body: note }));
      await page.keyboard.press("ControlOrMeta+Comma");
      const settings = page.getByRole("dialog");
      const mode = settings.getByRole("radio", {
        name: otherFiles === "app" ? "Straight to the app" : "Preview first",
      });
      await mode.waitFor({ timeout: 5000 });
      assert.equal(await mode.getAttribute("aria-checked"), "true");
      await page.keyboard.press("Escape");
      await settings.waitFor({ state: "hidden", timeout: 5000 });
      const row = page.getByRole("treeitem", { name });
      const preview = page.locator(".pb-preview");
      const called = () => page.waitForFunction(() => window.name === "Malachite", undefined, { timeout: 5000 });
      await row.click();
      if (otherFiles === "app") {
        await called();
        assert.equal(await preview.count(), 0);
        assert.equal(opens.length, 1);
      } else {
        await preview.getByText(note).waitFor();
        assert.equal(opens.length, 0);
        await page.evaluate(() => document.fonts.ready);
        await shot(page, `file-preview-${theme}`);
        await page.keyboard.press("Escape");
        await preview.waitFor({ state: "hidden" });
        await page.keyboard.press("ControlOrMeta+k");
        const search = page.getByRole("combobox");
        await search.fill(name);
        await search.press("Enter");
        await preview.getByText(note).waitFor();
        await preview.getByRole("button", { name: "Open in Malachite" }).click();
        await preview.waitFor({ state: "hidden" });
        await called();
        assert.equal(opens.length, 1);
      }
      assert.match(JSON.stringify(opens[0]), /"app":"malachite"/);
      assert.match(JSON.stringify(opens[0]), /"path":"Experiment.md"/);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
