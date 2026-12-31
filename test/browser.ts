// What the browser tests share: the Chrome to drive, why a test is skipped here, a page from test/pages/ built to
// open from a file, and Articula's own server started on a model with a browser open on it.
// A browser test needs a Chrome or Chromium (set CHROME, or have one where Linux or macOS keeps it); one on the server also
// needs the built page (npm run build) and server (npm run build:server), and most need omc (paperboat's omc runtime).
// Skipped without them.
import "./ownFolders.ts";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach } from "node:test";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContextOptions, LaunchOptions, Locator, Page } from "playwright-core";
import { freePort } from "./port.ts";

/** The checkout: scripts/test.ts runs the bundles from it. */
export const root = process.cwd();
/** A package of the checkout's, loaded at run time: esbuild and playwright-core are not bundled. */
export const need = requireFrom(path.join(root, "package.json"));
export const dist = path.join(root, "dist");
export const serverBin = path.join(root, "server/build/articula-server");

// The browser itself, not a wrapper script that outlives close() (Fedora's /usr/bin/chromium-browser): CHROME, else
// where Linux keeps one, else a macOS app in /Applications or the user's own ~/Applications (by the user database:
// in a sandbox HOME is the sandbox's).
export function findChrome(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = fs.existsSync,
  home = os.userInfo().homedir,
) {
  const apps = ["Google Chrome", "Chromium", "Google Chrome for Testing"].map((n) => `${n}.app/Contents/MacOS/${n}`);
  return [
    env.CHROME,
    "/usr/bin/google-chrome",
    "/usr/lib64/chromium-browser/chromium-browser",
    "/usr/lib/chromium/chromium",
    "/usr/bin/chromium",
    ...apps.map((a) => path.join("/Applications", a)),
    ...apps.map((a) => path.join(home, "Applications", a)),
  ].find((p) => p && exists(p));
}
export const chrome = findChrome();

/** The Chrome to drive (`chrome`), with Playwright's options. */
export const launch = (o: LaunchOptions = {}) =>
  (need("playwright-core") as typeof import("playwright-core")).chromium.launch({ executablePath: chrome, ...o });

/** Why a test of a page from test/pages/ can't run here, or false when it can: the `skip` option of `test`. */
export const skipPage = !chrome && "no Chrome (set CHROME)";

/** Why a test of the built page without its server (tank.ts stands in, or its CSS alone) can't run here, or false. */
export const skipBuilt = !fs.existsSync(path.join(dist, "index.html")) ? "no dist/ (npm run build)" : skipPage;

/** Why a test on the built page and server can't run here (`omc`: and omc too), or false when it can. `omc` also
 *  refuses to run outside a sandbox: such a test leases omc from paperboatd, which must be the sandbox's own.
 *  With ARTICULA_SERVER_STRICT (CI's job for these tests) what is missing fails the file, so none is left out unseen. */
export function skipServer(file: string, { omc = false } = {}): string | false {
  if (omc) {
    // paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
    if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0)
      throw new Error(`${file}: not in a sandbox: npm test runs in one`);
  }
  const lacks = !fs.existsSync(path.join(dist, "main.js"))
    ? "no dist/ (npm run build)"
    : !fs.existsSync(serverBin)
      ? "no server (npm run build:server)"
      : omc && !hasOmc()
        ? "no omc (paperboat's omc runtime)"
        : !chrome && "no Chrome (set CHROME)";
  if (lacks && process.env.ARTICULA_SERVER_STRICT) throw new Error(`${file}: ${lacks}`);
  return lacks;
}

export const hasOmc = () => spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");

/** A new empty folder under the system's temporary folder, by its real path (the server compares real paths). */
export const tempDir = (prefix: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

/** Saves a screenshot as articula-<name>.png in $PB_SHOTS, when it is set. */
export const shot = async (page: Page, name: string) =>
  process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });

/** Builds test/pages/<name>.page.tsx into `dir` as a page that opens from a file; returns its file:// URL. */
export async function buildPage(name: string, dir: string): Promise<string> {
  await (need("esbuild") as typeof import("esbuild")).build({
    entryPoints: [path.join(root, `test/pages/${name}.page.tsx`)],
    outfile: path.join(dir, "page.js"),
    bundle: true,
    format: "iife", // a classic script: file:// loads no module
    jsx: "automatic",
    loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
    logLevel: "error",
  });
  fs.writeFileSync(
    path.join(dir, "page.html"),
    '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script>',
  );
  return pathToFileURL(path.join(dir, "page.html")).href;
}

export interface Server {
  port: number;
  /** http://127.0.0.1:<port>/ */
  url: string;
  process: ChildProcess;
}

/** articula-server on `target` (a file or folder) with the built page, once it says it serves articula/0. `env` is
 *  its whole environment; `port` is a free one unless given; `quiet` drops what it prints on stderr. */
export async function startServer(
  target: string,
  env: NodeJS.ProcessEnv,
  { port, quiet = false }: { port?: number; quiet?: boolean } = {},
): Promise<Server> {
  port ??= await freePort();
  const server = spawn(serverBin, [target, "--port", String(port), "--app", dist], {
    env,
    stdio: ["ignore", "pipe", quiet ? "ignore" : "inherit"],
  });
  await new Promise<void>((ok, no) => {
    server.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
    server.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
  });
  return { port, url: `http://127.0.0.1:${port}/`, process: server };
}

/** Ends a server and waits until it has ended: until then it writes in the folder that the test deletes. */
export async function stop(server: ChildProcess) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const ended = once(server, "exit");
  server.kill();
  const stuck = setTimeout(() => server.kill("SIGKILL"), 10_000);
  await ended;
  clearTimeout(stuck);
}

/** The environment of a server in a test's folder `tmp`: its own XDG_CONFIG_HOME and ARTICULA_WORKSPACE there. */
export const serverEnv = (tmp: string, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...process.env,
  XDG_CONFIG_HOME: path.join(tmp, "config"),
  ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  ...more,
});

export interface App extends Server {
  browser: Browser;
  /** A window on the server, 1440 × 900 unless `context` says otherwise, at its page unless `go` is false. */
  page: Page;
  /** Closes the browser, stops the server and deletes `tmp`. */
  close(): Promise<void>;
}

// With PB_FAILED=<dir> (CI's job for the tests on the server) the windows of a test that fails are kept there, as they were
// when it closed them: <test>-<n>.png, and beside each what it asked the server and heard back: <test>-<n>.txt, where a
// window that waited in vain shows what for.
const keepFailed = process.env.PB_FAILED;
let lastSeen: { picture: Buffer; said: string[] }[] = [];
const heard = new WeakMap<Page, () => string[]>();
/** What `page` asks the server and hears: the requests with no answer yet, then the last lines, without the server's
 *  pushes of its status and omc's log, which would crowd out all else in a long wait. */
function listen(page: Page) {
  const lines: string[] = [],
    waiting = new Map<string, string>();
  heard.set(page, () => ["no answer yet:", ...waiting.values(), "", ...lines]);
  const note = (line: string) => {
    lines.push(line);
    if (lines.length > 300) lines.shift();
  };
  let sockets = 0;
  page.on("websocket", (ws) => {
    const at = sockets++;
    const frame = (way: ">" | "<", text: string) => {
      const { id, op, ok, type } = JSON.parse(text);
      if (op === "status" || type === "log") return;
      const line = `${(performance.now() / 1000).toFixed(2)} ${at} ${way} ${text.slice(0, 200)}`;
      if (way === ">") waiting.set(`${at} ${id}`, line);
      else if (ok !== undefined) waiting.delete(`${at} ${id}`);
      note(line);
    };
    ws.on("framesent", ({ payload }) => frame(">", String(payload)));
    ws.on("framereceived", ({ payload }) => frame("<", String(payload)));
  });
  page.on("pageerror", (e) => note(`thrown: ${e.message}`));
}
if (keepFailed)
  afterEach((t) => {
    const { name, passed } = t as { name: string; passed?: boolean };
    const seen = lastSeen;
    lastSeen = [];
    if (passed) return;
    fs.mkdirSync(keepFailed, { recursive: true });
    const file = name.replace(/[^\w]+/g, "-").slice(0, 80);
    for (const [i, { picture, said }] of seen.entries()) {
      fs.writeFileSync(path.join(keepFailed, `${file}-${i + 1}.png`), picture);
      fs.writeFileSync(path.join(keepFailed, `${file}-${i + 1}.txt`), said.join("\n"));
    }
  });

/** The server on `target` in the folder `tmp` (serverEnv plus `env`) and a browser open on it. Close it in a
 *  `finally`: it also deletes `tmp` when the start fails. */
export async function startApp(
  target: string,
  tmp: string,
  {
    env = {},
    context = {},
    go = true,
  }: { env?: NodeJS.ProcessEnv; context?: BrowserContextOptions; go?: boolean } = {},
): Promise<App> {
  let server: Server | undefined, browser: Browser | undefined;
  const close = async () => {
    if (keepFailed)
      for (const page of browser?.contexts().flatMap((c) => c.pages()) ?? [])
        await page.screenshot({ timeout: 5000 }).then(
          (picture) => lastSeen.push({ picture, said: heard.get(page)?.() ?? [] }),
          () => undefined, // a window that is gone
        );
    await browser?.close();
    if (server) await stop(server.process);
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    server = await startServer(target, serverEnv(tmp, env));
    browser = await launch();
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...context })).newPage();
    if (keepFailed) listen(page);
    if (go) await page.goto(server.url);
    return { ...server, browser, page, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** One request sent from `page` to the server on `port`, on a WebSocket of its own: its result. With no answer in three
 *  minutes it fails, so the test ends and stops what it started: a test that times out does neither. */
export const opFrom =
  (page: Page, port: number) =>
  <T = unknown>(op: string, more: Record<string, unknown>): Promise<T> =>
    page.evaluate(
      ({ port, request }) =>
        new Promise<unknown>((ok, no) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}`);
          const late = setTimeout(() => {
            ws.close();
            no(new Error(`no answer to ${JSON.stringify(request)} in three minutes`));
          }, 180_000);
          ws.onopen = () => ws.send(JSON.stringify({ id: 1, ...request }));
          ws.onmessage = (m) => {
            const r = JSON.parse(String(m.data));
            // a run says how far it is under its own id before it answers
            if (r.id === 1 && r.ok !== undefined) {
              clearTimeout(late);
              ws.close();
              if (r.ok) ok(r.result);
              else no(new Error(r.error));
            }
          };
        }),
      { port, request: { op, ...more } },
    ) as Promise<T>;

/** One omc expression sent from `page` to the server on `port`: its answer. */
export const omcFrom = (page: Page, port: number) => (expr: string) => opFrom(page, port)<string>("omc", { expr });

/** The whole text of the editor whose `.cm-content` `at` finds. CodeMirror draws only the lines near what is in view,
 *  and more of them once it has measured, so the lines the page shows are not the text: for comparing it, or saying what
 *  isn't in it. Read from the view CodeMirror keeps on its element, as its `EditorView.findFromDOM` does. */
export const editorText = (at: Locator) =>
  at.evaluate((content) => {
    type Held = { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } };
    return (content as unknown as Held).cmTile.root.view.state.doc.toString();
  });

/** A place across the grid of an icon, 0 to 100, as a part of the Icon view's width, on a plate of one cell: the drawing
 *  has 40 of the 48 pixels there, in the middle. Down the plate it has all of them. */
export const acrossIcon = (x: number) => (4 + 0.4 * x) / 48;

/** Ctrl as the page shows it: ⌘ on a Mac (paperboat-ui's describe, articula#265). */
export const CTRL = process.platform === "darwin" ? "⌘" : "Ctrl";

/** A parameter ticked or unticked in Export station, the only place for it: the tick is an edit at once, and Export
 *  station saves the model. `written` says when that is so; the station, which nobody here wants, is stopped. */
export async function tickInExport(page: Page, name: string, written: () => Promise<unknown>) {
  await page.keyboard.press("ControlOrMeta+e");
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("option", { name: /^Station/ }).click();
  await dialog.getByRole("checkbox", { name, exact: true }).click();
  await dialog.getByRole("button", { name: "Export station" }).click();
  await written();
  const stop = dialog.getByRole("button", { name: "Stop" });
  if (await stop.isVisible()) await stop.click().catch(() => undefined); // it may have ended meanwhile
  await stop.waitFor({ state: "hidden", timeout: 180_000 });
  if (await dialog.isVisible()) await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

/** Variables' row of a parameter, opened where it isn't: its name, its value and its × show. */
export async function openVariable(page: Page, name: string) {
  const field = page.getByLabel(`Value of ${name}`, { exact: true });
  if (await field.isVisible()) return;
  await page.locator(".modelvars .var-row-head", { has: page.getByText(name, { exact: true }) }).click();
  await field.waitFor();
}
