// In a browser (articula#213, paperboat-ui#205): the Text view keeps a file's undo while another file shows, and
// after a class rename; a file moved to the trash and back starts afresh. Needs a Chrome or Chromium (set CHROME,
// or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const need = requireFrom(path.join(root, "package.json")); // not bundled: esbuild and playwright-core at run time
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));

test("the Text view keeps each file's undo across files and a rename; trashed and back, it starts afresh", {
  skip: !chrome && "no Chrome (set CHROME)",
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-tundo-"));
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    await (need("esbuild") as typeof import("esbuild")).build({
      entryPoints: [path.join(root, "test/pages/textUndo.page.tsx")],
      outfile: path.join(dir, "page.js"),
      bundle: true,
      format: "iife",
      jsx: "automatic",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      logLevel: "error",
    });
    fs.writeFileSync(
      path.join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
    );
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(dir, "page.html")).href);
    const code = page.locator(".cm-content");
    const text = () => code.innerText();
    const until = async (f: () => Promise<boolean>, what: string) => {
      for (let i = 0; i < 100 && !(await f()); i++) await page.waitForTimeout(50);
      assert.ok(
        await f(),
        `${what}: timed out; the text is ${JSON.stringify(await text())}; errors: ${errors.join(" | ")}; stage: ${await page.locator("section.stage-text").getAttribute("aria-label")}; ${await page
          .locator(".code-editor")
          .innerHTML()
          .then((h) => h.slice(0, 200))}`,
      );
    };
    const typeAtEnd = async (s: string) => {
      await code.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(s);
    };

    // type in A, show B, back to A: Ctrl Z takes the typing back, Ctrl Shift Z does it again
    await until(async () => (await text()).includes("model A"), "step 1");
    await typeAtEnd("// one");
    await page.getByRole("button", { name: "Save" }).click();
    await until(async () => (await page.evaluate(() => window.disk["/w/A.mo"])).includes("// one"), "saved");
    await page.evaluate(() => window.show("/w/B.mo"));
    await until(async () => (await text()).includes("model B"), "step 2");
    await page.evaluate(() => window.show("/w/A.mo"));
    await until(async () => (await text()).includes("model A"), "step 3");
    await code.click();
    await page.keyboard.press("Control+z");
    await until(async () => !(await text()).includes("// one"), "step 4");
    await page.keyboard.press("Control+Shift+z");
    await until(async () => (await text()).includes("// one"), "step 5");

    // renamed (A → C): its steps go with it
    await page.evaluate(() => window.renamed("/w/A.mo", "/w/C.mo"));
    await until(
      async () => (await page.evaluate(() => !!window.disk["/w/C.mo"])) && (await text()).includes("model A"),
      "step 6",
    );
    await code.click();
    await page.keyboard.press("Control+z");
    await until(async () => !(await text()).includes("// one"), "step 7");

    // trashed, then restored with the same text: no steps of before
    await typeAtEnd("// two");
    await page.evaluate(() => window.trashed("/w/C.mo"));
    await until(async () => (await text()).includes("model B"), "step 8");
    await page.evaluate(() => window.show("/w/C.mo"));
    await until(async () => (await text()).includes("model A"), "step 9");
    const fresh = await text();
    await code.click();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    assert.equal(await text(), fresh, "nothing to undo: it starts afresh");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
