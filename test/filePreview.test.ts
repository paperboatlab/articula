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
      // Library card dimensions must not override the kit's theme and app illustrations.
      const pictures = settings.locator('[role="radio"] svg.thumb');
      assert.equal(await pictures.count(), 7);
      for (const picture of await pictures.all()) {
        const size = await picture.evaluate((svg) => {
          const { width, height } = svg.getBoundingClientRect();
          return [width, height];
        });
        assert.deepEqual(size, [112, 77]);
      }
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

test("a results file goes to the app that wrote it, which Paperboat says", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const asked: { path: string | null; folder: string | undefined }[] = [];
    let read = 0;
    await openTank(page, dist, (message) => {
      switch (message.op) {
        case "apps":
          return [
            { name: "articula", label: "Articula", installed: true, opens: ["mo"], views: ["pbr"] },
            { name: "simplicial", label: "Simplicial", installed: true, opens: ["psf"], views: ["pbr"] },
          ];
        case "tree":
          return {
            ...(reply(message) as object),
            others: [{ name: "swing.pbr", path: `${root}/swing.pbr`, kind: "file", depth: 0 }],
          };
        default:
          return reply(message);
      }
    });
    await page.route("**/api/file?*", (route) => {
      read++;
      return route.fulfill({ body: "PK" });
    });
    // the folder's results service, which the server passes a request on to
    await page.route("**/__paperboat/pbr/head?*", (route) => {
      const request = route.request();
      asked.push({
        path: new URL(request.url()).searchParams.get("path"),
        folder: request.headers()["x-articula-workspace"],
      });
      return route.fulfill({ json: { path: "swing.pbr", kind: "results", origin: { app: "simplicial" } } });
    });
    await page.getByRole("treeitem", { name: "swing.pbr" }).click();
    await page.locator(".pb-preview").getByRole("button", { name: "Open in Simplicial" }).waitFor({ timeout: 5000 });
    assert.deepEqual(asked, [{ path: "swing.pbr", folder: encodeURIComponent(root) }]);
    assert.ok(read <= 1, "the page reads the file for its preview at most, never for its app");
  } finally {
    await browser.close();
  }
});

test("Delete on a read-only filename containing # never deletes the matching class", { skip: skipBuilt }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const deletes: unknown[] = [];
    await openTank(page, dist, (message) => {
      if (message.op === "tree")
        return {
          root,
          entries: ["Tank", "Spare"].map((name) => ({
            name,
            path: `${root}/${name}.mo`,
            kind: "class",
            classKind: "model",
            depth: 0,
          })),
          others: [{ name: "Spare.mo#note.md", path: "/w/Spare.mo#note.md", kind: "file", depth: 0 }],
        };
      if (message.op === "delete_class") deletes.push(message);
      return reply(message);
    });
    const row = (name: string) => page.getByRole("treeitem", { name, exact: true });
    await row("Spare.mo#note.md").press("Delete", { timeout: 5000 });
    assert.deepEqual(deletes, []);
    await page
      .getByRole("treeitem")
      .filter({ hasText: /Spare$/ })
      .press("Delete", { timeout: 5000 });
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    assert.equal(deletes.length, 1);
    assert.match(JSON.stringify(deletes), /Spare\.mo/);
  } finally {
    await browser.close();
  }
});
