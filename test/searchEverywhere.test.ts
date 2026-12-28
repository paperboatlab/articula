// Ctrl K's rows from everywhere: what is not installed, with what a click does; an app that is installed; a single
// setting; the guide's pages. Paperboat's list is asked once, and again when the server says that it changed. With a
// Paperboat that has no list the search is what it was. On a shared hub nothing installs and nothing of the host's is
// named. The built page (npm run build) against tank.ts's stand-in for the server. Needs a Chrome or Chromium; skipped
// without it or dist/.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const row = (id: string, more: object = {}) => ({
  id,
  kind: id.split(":")[0],
  label: id.slice(id.indexOf(":") + 1),
  description: "",
  alias: [],
  installed: false,
  from: "built-in",
  ...more,
});
const LIST = [
  row("app:articula", { label: "Articula", installed: true }),
  row("app:malachite", { label: "Malachite", description: "Notes.", alias: ["notebook"], installed: true }),
  row("app:julix", { label: "Julix", description: "Scripts.", alias: ["julia"] }),
  row("package:control", { description: "Control blocks.", package: "control" }),
  row("block:control/kalman", { label: "Kalman filter", alias: ["observer"], package: "control" }),
  row("example:malachite/tank-lab", { label: "Tank lab", app: "malachite", package: "tank-tools" }),
];
const PLAN = {
  dry_run: true,
  ok: true,
  package: { name: "control", version: "0.3.1" },
  addons: [{ kind: "toolkit", name: "control", state: "install", handler: { label: "Simplicial toolkit" } }],
};
type Asked = { id: number; op: string; [key: string]: unknown };

async function search(page: Page, text: string) {
  if (!(await page.locator(".search input").count())) await page.keyboard.press("ControlOrMeta+k");
  await page.locator(".search input").fill(text);
  await page.waitForTimeout(100);
  return page.locator(".search-row").allTextContents();
}
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 10_000) {
  for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 50)))
    assert.ok(Date.now() < end, `waited for ${what}`);
}

test("Ctrl K lists what is not installed, other apps, single settings and the guide, and installs a package", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const asked: Asked[] = [];
    const ops = (op: string) => asked.filter((m) => m.op === op).map(({ id: _, op: __, workspace: ___, ...m }) => m);
    let list = LIST,
      server: WebSocketRoute | undefined;
    await openTank(
      page,
      dist,
      (m) => {
        asked.push(m as Asked);
        if (m.op === "list") return list;
        if (m.op === "package_plan") return PLAN;
        if (m.op === "package_install") {
          list = LIST.map((r) => ("package" in r && r.package === "control" ? { ...r, installed: true } : r));
          return { job: 1 };
        }
        if (m.op === "package_install_state") return { state: "done", line: "", error: "" };
        if (m.op === "app_open") return { url: "http://articula.test/index.html?other" };
        return reply(m);
      },
      "",
      (ws) => (server ??= ws), // the page's own: an install asks on another
    );
    await until("the list", () => ops("list").length === 1);

    assert.match((await search(page, "notebook")).join("\n"), /Malachite/);
    assert.match((await search(page, "julia")).join("\n"), /Julix/);
    await page.locator(".search-row").filter({ hasText: "Julix" }).hover();
    await page.locator(".search-help").getByText("Opens Paperboat, where you install it").waitFor();
    assert.match((await search(page, "keep running")).join("\n"), /General/);
    assert.match((await search(page, "getting started")).join("\n"), /Getting started/);
    assert.equal(ops("list").length, 1, "asked once: not on a key, nor when the search opens");

    // a block of a package: Articula has no use for it, so it is the package that is offered
    assert.match((await search(page, "kalman"))[0], /Kalman filter.*package control/);
    await page.locator(".search-help").getByText("Installs the package control").waitFor();
    await page.keyboard.press("Enter");
    const offer = page.getByRole("dialog").filter({ hasText: "control 0.3.1" });
    await offer.getByRole("button", { name: "Install", exact: true }).click();
    await offer.waitFor({ state: "detached" });
    assert.deepEqual(ops("package_install"), [{ package: "control", version: "0.3.1" }]);
    await until("the list asked for again, as this page installed", () => ops("list").length === 2);
    assert.ok(!(await search(page, "kalman")).some((r) => r.includes("Kalman")), "it is here now");

    // the server says that the list changed
    list = LIST;
    server!.send(JSON.stringify({ op: "runtime", event: { event: "list.changed" } }));
    await until("the list asked for once more", () => ops("list").length === 3);
    await until("the block again", async () => (await search(page, "kalman")).some((r) => r.includes("Kalman")));

    // an app that is not installed: the Launcher's Apps page
    await search(page, "julix");
    await page.locator(".search-row").filter({ hasText: "Julix" }).first().click();
    await until("the Launcher", () => ops("open_packages").length === 1);
    assert.deepEqual(ops("open_packages"), [{ page: "apps" }]);

    // another app, on this folder
    await search(page, "malachite");
    await page.locator(".search-row").filter({ hasText: "Malachite" }).first().click();
    await until("the app asked for", () => ops("app_open").length === 1);
    assert.deepEqual(ops("app_open"), [{ app: "malachite", root: "/w" }]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("with a Paperboat that has no list, the search is what it was", { skip: skipBuilt, timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    let lists = 0;
    await openTank(page, dist, (m) => (m.op === "list" ? (lists++, null) : reply(m)));
    await until("the list asked for", () => lists > 0);
    assert.match((await search(page, "resistor")).join("\n"), /Resistor/);
    await search(page, "install");
    assert.equal(await page.getByText("Not installed", { exact: true }).count(), 0);
    assert.equal(await page.locator(".toast").count(), 0, "nothing is said of it");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

// a guest may edit a hub, and only look at a shared example: neither installs, nor finds what the host has. At the
// computer's own address, as `paperboat share` serves it (a page that is not secure can make no ids)
for (const access of ["edit", "look"] as const)
  test(`a guest who may ${access === "edit" ? "edit" : "only look"} finds nothing to install and nothing of the host's`, {
    skip: skipBuilt,
    timeout: 60_000,
  }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      const place = {
        kind: "hub",
        root: "/w",
        name: "w",
        hub: "h_w",
        ...(access === "look" ? { example: { id: "modelica/01-decay", name: "Decay", exports: "/x" } } : {}),
      };
      const asked = new Set<string>();
      await page.route("http://127.0.0.1/**", (r) => {
        const p = new URL(r.request().url()).pathname;
        // a share that told more than it must would still get no row
        if (p === "/h/abc/api/launcher/list") return r.fulfill({ json: { rows: LIST } });
        const f = path.join(dist, p.replace("/h/abc/articula/", "") || "index.html");
        const type = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" }[path.extname(f)];
        return fs.existsSync(f)
          ? r.fulfill({ body: fs.readFileSync(f), contentType: type ?? "application/octet-stream" })
          : r.fulfill({ status: 404 });
      });
      await page.routeWebSocket("ws://127.0.0.1/h/abc/articula/", (ws) => {
        ws.send(JSON.stringify({ op: "status", state: "ready", version: "1.27.1", mode: "runtime" }));
        ws.onMessage((raw) => {
          const m = JSON.parse(String(raw)) as Asked;
          if (!m.id) return;
          asked.add(m.op);
          const result =
            m.op === "workspace"
              ? place
              : m.op === "about"
                ? { paperboat: null, shared: { execute: false } }
                : m.op === "list"
                  ? LIST
                  : reply(m);
          ws.send(JSON.stringify({ id: m.id, ok: true, result }));
        });
      });
      await page.goto("http://127.0.0.1/h/abc/articula/");
      await page.getByRole("button", { name: "Hub: w · sign out", exact: true }).waitFor();
      for (const word of ["kalman", "control", "julix", "malachite", "tank lab", "install"]) {
        const found = await search(page, word);
        assert.ok(!found.some((r) => /Kalman|package control|Julix|Tank lab/.test(r)), `${word}: ${found}`);
        assert.equal(await page.getByText("Not installed", { exact: true }).count(), 0, word);
        assert.equal(await page.getByText("Apps", { exact: true }).count(), 0, word);
      }
      // what is a guest's as well: a setting, a page of the guide
      assert.match((await search(page, "getting started")).join("\n"), /Getting started/);
      assert.match((await search(page, "text size")).join("\n"), /Interface scale/);
      for (const op of ["list", "package_plan", "package_install", "app_open", "open_packages"])
        assert.ok(!asked.has(op), `${op} is the host's`);
    } finally {
      await browser.close();
    }
  });
