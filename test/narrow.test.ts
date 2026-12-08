// In a browser, a model open: the stage keeps its width in a narrow window (the kit's usePanelFit). The built page
// (npm run build) talks to a stand-in for the server (Playwright's routes: the page's files from dist/, and on the
// WebSocket the replies an open of a small model Tank gets), so it needs neither omc nor the server; QA checks it
// with a real model. With Files and Simulate open, at 1280 px nothing changes; at 879, 720 and 480 px they fold to
// their slim bars so the stage keeps 420 px (or all the room left once both are slim bars), and no panel covers
// another. A folded panel opened again lies over the stage without squeezing it; a click in the stage folds it
// again. Wide again, the layout is the one the user had. Needs a Chrome or Chromium (set CHROME, or have one where
// Linux keeps it); skipped without it or dist/. PB_SHOTS=<dir> saves the screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import path from "node:path";
import { test } from "node:test";

const root = process.cwd();   // scripts/test.ts runs the bundle from the checkout
const need = requireFrom(path.join(root, "package.json"));   // not bundled: playwright-core at run time
const chrome = [process.env.CHROME, "/usr/bin/google-chrome", "/usr/lib64/chromium-browser/chromium-browser", "/usr/lib/chromium/chromium", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const dist = path.join(root, "dist");
const skip = !fs.existsSync(path.join(dist, "index.html")) ? "no dist/ (npm run build)" : !chrome && "no Chrome (set CHROME)";

const MAIN = 420;   // the stage's minimum (App.tsx STAGE_MIN)
const TANK = "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml" };

/** The server's reply to a request, as it answers for a folder /w holding Tank.mo with Tank open (articula/0). */
function reply(m: { op: string; expr?: string }): unknown {
  const omc = m.op === "omc" ? m.expr ?? "" : null;
  if (omc !== null) {
    if (/^getClassRestriction/.test(omc)) return '"model"';
    if (/Count\(/.test(omc)) return "0";
    if (/^getErrorString/.test(omc)) return '""';
    if (/^checkModel/.test(omc)) return '"Check of Tank completed successfully.\nClass Tank has 1 equation(s) and 1 variable(s).\n1 of these are trivial equation(s)."';
    return "{}";   // no parts, no wires, no parameters; getModelInstance's {} makes it read them call by call
  }
  switch (m.op) {
    case "open": return { file: "/w/Tank.mo", model: "Tank" };
    case "workspace": return { kind: "folder", root: "/w", name: "w" };
    case "tree": return { root: "/w", entries: [{ name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 }] };
    case "read_file": return { text: TANK };
    case "parse_text": return { messages: [] };
    case "instantiate_model": return { text: TANK.replace("model", "class").replace("start = 1", "start = 1.0"), messages: [] };
    case "trash_list": return { list: [], keep: null };
    case "recent": return { version: 1, recent: [] };
    case "config": return { text: null };
    case "uses": case "examples": return [];
    case "git": case "hubs": return null;
    default: return {};   // settings, icon, …
  }
}

type Box = { name: string; x: number; y: number; w: number; h: number };
/** Cards side by side that overlap: one starts before the one to its right ends. */
const overlaps = (row: Box[]) => row.flatMap((a) => row.filter((b) => a !== b && a.x < b.x && a.x + a.w > b.x + 0.5).map((b) => `${a.name} over ${b.name}`));

test("a narrow window with a model open: Files and Simulate fold so the stage keeps its width; nothing changes at 1280 px", { skip, timeout: 120_000 }, async () => {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("http://articula.test/**", (r) => {
      const p = new URL(r.request().url()).pathname, f = path.join(dist, p === "/" ? "index.html" : p);
      return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] ?? "application/octet-stream" }) : r.fulfill({ status: 404 });
    });
    await page.routeWebSocket("ws://articula.test/", (ws) => {
      ws.send(JSON.stringify({ op: "status", state: "ready", version: "1.27.1", mode: "runtime" }));
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw)) as { id: number; op: string; expr?: string };
        if (m.id) ws.send(JSON.stringify({ id: m.id, ok: true, result: reply(m) }));
      });
    });
    await page.goto("http://articula.test/");
    await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 30_000 });
    const settle = () => page.waitForTimeout(900);   // the panels' slide
    const shot = async (name: string) => { if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) }); };
    const size = async (width: number) => { await page.setViewportSize({ width, height: 800 }); await settle(); };
    const box = (sel: string) => page.locator(sel).first().evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.getAttribute("aria-label") ?? e.className, x: r.x, y: r.y, w: r.width, h: r.height };
    }) as Promise<Box>;
    const cards = async () => ({ files: await box(".panel.side-files"), bay: await box(".mid.bay"), stage: await box("main.panel.stage"), simulate: await box(".panel.simside") });
    const slim = (b: Box) => b.w <= 40;

    await settle();
    for (const width of [1280, 879, 720, 480]) {
      await size(width);
      await shot(`open-${width}`);
      const c = await cards();
      if (width === 1280) assert.ok(!slim(c.files) && !slim(c.simulate), `at 1280 Files and Simulate docked as before (${JSON.stringify(c)})`);
      assert.ok(c.stage.w >= MAIN - 0.5 || (slim(c.files) && slim(c.simulate)), `at ${width} the stage keeps ${MAIN} px, or Files and Simulate are slim bars (${JSON.stringify(c)})`);
      assert.deepEqual(overlaps([c.files, c.bay, c.simulate]), [], `at ${width} no panel covers another`);
      assert.ok(c.simulate.x + c.simulate.w <= width + 0.5, `at ${width} Simulate ends inside the window`);
    }

    // 720: Simulate opened again lies over the stage, which keeps its width; a click in the stage folds it again
    await size(720);
    const was = await cards();
    assert.ok(slim(was.simulate), "at 720 Simulate is folded");
    await page.getByRole("button", { name: "Show Simulate" }).click();
    await settle();
    const over = await box(".panel.simside > .panel-inner"), now = await cards();
    assert.ok(over.w >= 400 && over.x < now.stage.x + now.stage.w, `Simulate's card lies over the stage (${JSON.stringify(over)})`);
    assert.equal(now.stage.w, was.stage.w, "the stage isn't squeezed");
    await shot("overlay-720");
    await page.mouse.click(now.stage.x + 20, now.stage.y + now.stage.h / 2);
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "a click in the stage folds it again");


    // Esc folds an overlay, the diagram's canvas on screen (its keys took every Esc: QA K2)
    await size(720);
    await page.getByRole("button", { name: "Show Simulate" }).click();
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 1, "Simulate lies over the stage");
    await page.keyboard.press("Escape");
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "Esc folds it, the canvas on screen");

    // The Variables sheet is in the fit (QA A1): it lies over Simulate while Simulate is docked; once Simulate folds
    // it folds too, rather than cover the stage and Simulate's slim bar, and opened again it is a look over the stage
    await size(1280);
    await page.getByRole("button", { name: "Show Variables" }).click();
    await settle();
    const sheetBox = () => box(".panel.studio-sheet");
    // what is at a point: Simulate's slim bar must be hit there, not the sheet
    const hits = (b: Box, sel: string) => page.evaluate(([x, y, s]) => !!document.elementFromPoint(x as number, y as number)?.closest(s as string), [b.x + b.w / 2, b.y + b.h / 2, sel]);
    for (const width of [1280, 1152, 1024, 800, 640, 480]) {
      await size(width);
      await shot(`sheet-${width}`);
      const c = await cards(), sh = await sheetBox();
      assert.ok(sh.x >= c.stage.x + c.stage.w - 0.5, `at ${width} the sheet doesn't cover the stage (sheet ${JSON.stringify(sh)}, stage ${JSON.stringify(c.stage)})`);
      assert.ok(c.stage.w >= MAIN - 0.5 || (slim(c.files) && slim(c.simulate) && slim(sh)), `at ${width} the stage keeps ${MAIN} px or every side panel is a slim bar`);
      if (slim(c.simulate)) assert.ok(await hits(c.simulate, ".panel.simside"), `at ${width} Simulate's slim bar can be clicked`);
    }
    // 800: the sheet folded; opened again it lies over the stage, leaving some of it, and Esc folds it
    await size(800);
    assert.ok(slim(await sheetBox()), "at 800 the sheet is folded");
    await page.getByRole("button", { name: "Show Variables" }).click();
    await settle();
    const c = await cards();
    const look = await box(".panel.studio-sheet > .panel-inner");
    assert.equal(await page.locator(".panel.overlay").count(), 1, "the sheet lies over the stage");
    assert.ok(look.x >= c.stage.x + 40, `some of the stage still shows (${JSON.stringify(look)})`);
    await shot("sheet-look-800");
    await page.keyboard.press("Escape");
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "Esc folds the sheet");
    await size(1280);
    assert.ok(!slim(await sheetBox()), "wide again, the sheet open as the user left it");
    await page.getByRole("button", { name: "Hide Variables" }).click();
    await settle();

    // wide again: the layout the user had
    await size(1280);
    const wide = await cards();
    assert.ok(!slim(wide.files) && !slim(wide.simulate), "wide again, Files and Simulate docked");
    // a widened Simulate (520 px) opened at 560 px leaves some of the stage showing, and inside the window: a click
    // there folds it (it covered the whole stage, its left edge past the window at 480)
    await page.evaluate(() => localStorage.setItem("articula.simWidth", "520"));
    await page.reload();
    await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 30_000 });
    for (const width of [560, 480]) {
      await size(width);
      await page.getByRole("button", { name: "Show Simulate" }).click();
      await settle();
      const c = await cards();
      const card = await box(".panel.simside > .panel-inner");
      await shot(`wide-simulate-${width}`);
      assert.ok(card.x >= 0, `at ${width} Simulate's card inside the window (${JSON.stringify(card)})`);
      assert.ok(card.x >= c.stage.x + 40, `at ${width} some of the stage still shows (card ${JSON.stringify(card)}, stage ${JSON.stringify(c.stage)})`);
      await page.mouse.click(c.stage.x + 20, c.stage.y + c.stage.h / 2);
      await settle();
      assert.equal(await page.locator(".panel.overlay").count(), 0, `at ${width} a click in the stage folds it`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
