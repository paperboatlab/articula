// Reveal in Files from a tab's menu (the owner's report of 2026-12-09): in a narrow window, with the Files panel folded
// and the package holding the model shut, the panel opens, the package opens down to the model, its row is chosen and
// in view. The built page (npm run build) against tank.ts's stand-in for the server, with Tank in a package folder Rig.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { reply } from "./tank.ts";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

test("Reveal in Files from a tab opens the folded panel and the shut package, and goes to the model", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
        const m = JSON.parse(String(raw)) as { id: number; op: string; expr?: string };
        const result =
          m.op === "open"
            ? { file: "/w/Rig/Tank.mo", model: "Tank" }
            : m.op === "tree"
              ? {
                  root: "/w",
                  entries: [
                    { name: "Rig", path: "/w/Rig", kind: "package", depth: 0 },
                    { name: "Tank", path: "/w/Rig/Tank.mo", kind: "class", classKind: "model", depth: 1 },
                    { name: "Notes", path: "/w/Notes.mo", kind: "class", classKind: "model", depth: 0 },
                  ],
                }
              : reply(m);
        if (m.id) ws.send(JSON.stringify({ id: m.id, ok: true, result }));
      });
    });
    await page.goto("http://articula.test/");
    await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 30_000 });
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${n}$`) });
    await row("Rig").waitFor({ timeout: 10_000 });
    if (await row("Tank").isVisible()) await row("Rig").click(); // shut the package holding Tank
    assert.equal(await row("Tank").count(), 0);
    await page.setViewportSize({ width: 600, height: 800 }); // Files folds to its slim bar
    await page.waitForTimeout(900);
    assert.ok(!(await row("Rig").isVisible()), "the Files panel is folded");
    if (process.env.PB_SHOTS)
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-reveal-folded.png") });

    await page.getByRole("tab", { name: /Tank/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reveal in Files" }).click();
    await page.waitForTimeout(900);
    if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-reveal.png") });
    const tank = row("Tank");
    await tank.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await tank.getAttribute("aria-selected"), "true");
    const box = (await tank.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= 800 && box.x >= 0 && box.x + box.width <= 600, "in view");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-path")), "/w/Rig/Tank.mo");
  } finally {
    await browser.close();
  }
});
