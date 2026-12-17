// Several rows dragged together in Files (the kit's FileTree, paperboat-ui#480, calls onMove once for each): the
// classes move one after another as one step, with one toast, and one Ctrl Z brings each back to its own package. A
// package among them stays, as when it is dragged alone. The built page (npm run build) against tank.ts's stand-in
// for the server, which keeps the tree as the moves leave it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { reply } from "./tank.ts";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

test("Files: rows dragged together move as one step, and one Undo brings each back", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const files = new Set(["/w/Notes.mo", "/w/Sub/Pipe.mo", "/w/Tank.mo"]);
    const packages = ["/w/Dest", "/w/Sub"];
    const name = (file: string) => file.slice(file.lastIndexOf("/") + 1).replace(/\.mo$/, "");
    const entries = () =>
      [...packages, ...files].sort().map((p) => ({
        name: name(p),
        path: p,
        kind: packages.includes(p) ? "package" : "class",
        classKind: packages.includes(p) ? "package" : "model",
        depth: p.split("/").length - 3,
      }));
    const moves: string[] = [];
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
        const m = JSON.parse(String(raw)) as {
          id: number;
          op: string;
          path?: string;
          file?: string;
          targetDir?: string;
        };
        let result: unknown;
        if (m.op === "tree") result = { root: "/w", entries: entries() };
        else if (m.op === "open") {
          const file = m.path ?? m.file ?? "/w/Tank.mo";
          result = { file, model: name(file) };
        } else if (m.op === "move_class") {
          const to = `${m.targetDir}/${name(m.file!)}.mo`;
          moves.push(`${m.file} > ${to}`);
          files.delete(m.file!);
          files.add(to);
          result = { file: to, model: name(to) };
        } else result = reply(m);
        if (m.id) ws.send(JSON.stringify({ id: m.id, ok: true, result }));
      });
    });
    await page.goto("http://articula.test/");
    const row = (p: string) => page.locator(`.file-row[data-path="${p}"]`);
    await row("/w/Notes.mo").waitFor({ timeout: 30_000 });
    if (!(await row("/w/Sub/Pipe.mo").isVisible())) await row("/w/Sub").click();

    await row("/w/Notes.mo").click();
    await row("/w/Sub/Pipe.mo").click({ modifiers: ["ControlOrMeta"] });
    await row("/w/Sub/Pipe.mo").dragTo(row("/w/Dest"));
    const toasts = page.locator(".toast", { hasText: "move of" });
    await page.locator(".toast", { hasText: "move of 2 items" }).waitFor({ timeout: 10_000 });
    assert.equal(await toasts.count(), 1, "one toast for the drag");
    assert.deepEqual(moves.sort(), ["/w/Notes.mo > /w/Dest/Notes.mo", "/w/Sub/Pipe.mo > /w/Dest/Pipe.mo"]);

    moves.length = 0;
    await page.locator(".toast", { hasText: "move of 2 items" }).getByRole("button", { name: "Undo" }).click();
    await page.locator(".toast", { hasText: "Undone: move of 2 items" }).waitFor({ timeout: 10_000 });
    assert.deepEqual(moves.sort(), ["/w/Dest/Notes.mo > /w/Notes.mo", "/w/Dest/Pipe.mo > /w/Sub/Pipe.mo"]);
  } finally {
    await browser.close();
  }
});
