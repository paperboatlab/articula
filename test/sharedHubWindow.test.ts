// A shared hub's page, at its own address: the hub's key opens the hub window the page draws itself, with what the hub
// holds (the gateway's overview) and Sign out, and no Close hub. The built page (npm run build) against tank.ts's
// stand-in for the server, at the computer's own address as `paperboat share` serves it (a page that is not secure can make
// no ids). Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { dist, launch, skipBuilt } from "./browser.ts";
import { reply } from "./tank.ts";

const HUB = { kind: "hub", root: "/w", name: "w", hub: "h_w" };
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };

test("a shared hub's page: its hub window shows what the hub holds, and signs out", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const signOuts: string[] = [];
    await page.route("http://127.0.0.1/**", (r) => {
      const p = new URL(r.request().url()).pathname;
      if (p === "/h/abc/api/launcher/overview")
        return r.fulfill({ json: { holds: { notes: 4, runs: 2, models: 7, files: 9, bytes: 1024 }, recent: [] } });
      if (p === "/h/abc/auth/sign-out") {
        signOuts.push(r.request().method());
        return r.fulfill({ body: "<p>signed out</p>", contentType: "text/html" });
      }
      const f = path.join(dist, p.replace("/h/abc/articula/", "") || "index.html");
      return fs.existsSync(f)
        ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] ?? "application/octet-stream" })
        : r.fulfill({ status: 404 });
    });
    await page.routeWebSocket("ws://127.0.0.1/h/abc/articula/", (ws) => {
      ws.send(JSON.stringify({ op: "status", state: "ready", version: "1.27.1", mode: "runtime" }));
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw)) as { id: number; op: string };
        if (!m.id) return;
        ws.send(JSON.stringify({ id: m.id, ok: true, result: m.op === "workspace" ? HUB : reply(m) }));
      });
    });
    await page.goto("http://127.0.0.1/h/abc/articula/");
    await page.getByRole("button", { name: "Hub: w · sign out", exact: true }).click();
    const win = page.getByRole("dialog", { name: "Hub" });
    await win.getByText("models").first().waitFor();
    assert.equal(await win.getByRole("button", { name: "Close hub" }).count(), 0);
    await win.getByRole("button", { name: "Sign out" }).click();
    await page.getByText("signed out").waitFor();
    assert.deepEqual(signOuts, ["POST"]);
  } finally {
    await browser.close();
  }
});
