// Space in the Files panel (julix#142; the kit's FileTree, paperboat-ui#403): plain Space chooses the row with the focus
// and lets it go again, Enter opens it, and Space in the model's text or in a text field is still a space. The built page
// (npm run build) against tank.ts's stand-in for the server, with a second model Notes beside Tank.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { reply } from "./tank.ts";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

test("Files: Space chooses the focused row, Enter opens it; Space in the model's text and in a field types a space", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const opened: string[] = [];
    await page.route("http://articula.test/**", (r) => {
      const p = new URL(r.request().url()).pathname,
        f = path.join(dist, p === "/" ? "index.html" : p);
      return fs.existsSync(f)
        ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] ?? "application/octet-stream" })
        : r.fulfill({ status: 404 });
    });
    await page.routeWebSocket("ws://articula.test/", (ws) => {
      ws.send(JSON.stringify({ op: "status", state: "ready", version: "1.27.1", mode: "runtime" }));
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw)) as { id: number; op: string; expr?: string; path?: string; file?: string };
        if (m.op === "open") opened.push(m.path ?? m.file ?? "");
        const result =
          m.op === "open"
            ? { file: "/w/Tank.mo", model: "Tank" }
            : m.op === "tree"
              ? {
                  root: "/w",
                  entries: [
                    { name: "Notes", path: "/w/Notes.mo", kind: "class", classKind: "model", depth: 0 },
                    { name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 },
                  ],
                }
              : reply(m);
        if (m.id) ws.send(JSON.stringify({ id: m.id, ok: true, result }));
      });
    });
    await page.goto("http://articula.test/");
    await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 30_000 });
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${n}$`) });
    const selected = (n: string) => row(n).getAttribute("aria-selected");
    await row("Notes").waitFor({ timeout: 10_000 });
    assert.equal(await selected("Notes"), "false");
    opened.length = 0;

    await row("Notes").focus();
    await page.keyboard.press("Space");
    assert.equal(await selected("Notes"), "true", "Space chooses the row with the focus");
    assert.deepEqual(opened, [], "it opens nothing");
    await page.keyboard.press("Space");
    assert.equal(await selected("Notes"), "false", "Space again lets it go");
    await page.keyboard.press("Enter");
    await expectOpened(opened);

    // in the model's text, Space is a space
    await page.getByRole("radio", { name: "Text" }).click();
    const text = page.locator(".stage-text .cm-content");
    await text.waitFor({ timeout: 10_000 });
    await text.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.type("a b");
    assert.match((await text.textContent()) ?? "", /^a b/);

    // in a text field, too: Rename… asks for the name in one
    await row("Notes").focus();
    await page.keyboard.press("F2");
    const field = page.getByRole("dialog").getByRole("textbox").first();
    await field.waitFor({ timeout: 5000 });
    await field.fill("");
    await page.keyboard.type("two words");
    assert.equal(await field.inputValue(), "two words");
  } finally {
    await browser.close();
  }
});

async function expectOpened(opened: string[]) {
  for (let i = 0; i < 50 && !opened.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(
    opened.some((p) => /Notes/.test(p)),
    `Enter opens it: ${JSON.stringify(opened)}`,
  );
}
