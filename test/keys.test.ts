// End to end in a browser (articula#56): the Text view's editor in Vim and Helix. `i` inserts, `:w` saves the
// .mo through Articula's Save, Articula's own shortcuts still go ahead of the mode, and in an example `:w` says it
// is read-only and writes nothing. Needs the built page (npm run build), the built server (npm run build:server),
// omc (paperboat's omc runtime) and a Chrome or Chromium: set CHROME, or have one where Linux keeps it. Skipped
// without any of them.
import assert from "node:assert/strict";
import { spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { launch, skipServer, startServer, stop, tempDir } from "./browser.ts";

const skip = skipServer("keys.test.ts", { omc: true });

const MODEL = "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n";

test("Vim and Helix in the Text view: i inserts, :w saves the .mo, Articula's keys go first, an example says it is read-only (its banner without ?example= too)", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-keys-");
  const work = path.join(tmp, "work"),
    conf = path.join(tmp, "config");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), MODEL);
  // an example where paperboat-examples keeps one (golden.py at the checkout's top): it opens read-only
  const ex = path.join(tmp, "examples", "modelica", "tank");
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(tmp, "examples", "golden.py"), "");
  fs.writeFileSync(path.join(ex, "example.toml"), 'app = "articula"\nname = "Tank"\n');
  fs.writeFileSync(path.join(ex, "Tank.mo"), MODEL);
  // a Paperboat home of its own: the keys chosen here go into settings.json, which every window of that home follows at
  // once, so in the tests' common one a test that types beside this one had its text read as Vim's or Helix's commands
  const real = spawnSync("sh", ["-c", "command -v paperboat"], { encoding: "utf8" }).stdout.trim(),
    cli = path.join(tmp, "paperboat");
  const home = path.join(tmp, "home"),
    settingsFile = path.join(home, "settings.json");
  fs.mkdirSync(path.join(home, "articula"), { recursive: true });
  fs.writeFileSync(path.join(home, "articula", "msl-offer.txt"), "not-now\n"); // no question about the library in the way
  // `paperboat settings set` (paperboat#229) as the CLI does it, the rest the installed one's (omc, the examples), which
  // keeps the common home
  fs.writeFileSync(
    cli,
    `#!/bin/sh
if [ "$*" = "settings --json" ]; then cat ${JSON.stringify(settingsFile)} 2>/dev/null || echo '{}'; exit 0; fi
if [ "$1 $2" = "settings set" ]; then exec node -e '
const fs = require("node:fs"), f = ${JSON.stringify(settingsFile)};
let s = {}; try { s = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
const p = JSON.parse(fs.readFileSync(0, "utf8")), fill = p.$fill; delete p.$fill;
for (const [k, v] of Object.entries(p)) if (!fill || !(k in s)) s[k] = v;   // as the CLI does ($fill: only what is missing)
s.rev = (s.rev || 0) + 1;
fs.writeFileSync(f + ".t", JSON.stringify(s)); fs.renameSync(f + ".t", f); console.log(JSON.stringify(s));'; fi
PAPERBOAT_HOME=${JSON.stringify(process.env.PAPERBOAT_HOME)} exec ${JSON.stringify(real)} "$@"
`,
    { mode: 0o755 },
  );
  const env = {
    ...process.env,
    PAPERBOAT_HOME: home,
    XDG_CONFIG_HOME: conf,
    PAPERBOAT_EXAMPLES_DIR: path.join(tmp, "examples"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
    PAPERBOAT_BIN: cli,
  };

  const servers: ChildProcess[] = [];
  const start = async (target: string, more: Record<string, string> = {}) => {
    const server = await startServer(target, { ...env, ...more });
    servers.push(server.process);
    return server.url;
  };
  let browser: Browser | undefined;
  try {
    browser = await launch();
    const open = async (url: string): Promise<Page> => {
      // the model's Text view
      const page = await (await browser!.newContext()).newPage();
      await page.goto(url);
      await page.getByRole("radio", { name: "Text" }).click({ timeout: 60_000 });
      await page.locator(".stage-text .cm-content").waitFor();
      return page;
    };
    const keymap = () => {
      try {
        return JSON.parse(fs.readFileSync(settingsFile, "utf8"))["editor.keymap"];
      } catch {
        return undefined;
      }
    };
    const choose = async (page: Page, keys: string) => {
      // Settings › Editor › Keys
      await page.keyboard.press("ControlOrMeta+Comma");
      await page.getByRole("dialog").getByText("Editor", { exact: true }).click();
      // the kit's dropdown: a well with the choice and a chevron, opening a menu (a bare <select> read as a text field)
      const well = page.getByRole("dialog").getByRole("button", { name: "Keys", exact: true });
      await well.click();
      await page.getByRole("menuitemcheckbox", { name: new RegExp(`^${keys}`, "i") }).click();
      assert.equal((await well.innerText()).toLowerCase(), keys);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await waitFor(() => keymap() === keys); // settings.json's: every app's and window's
    };
    const status = (page: Page) =>
      page
        .locator(".stage-text .cm-vim-panel")
        .innerText()
        .catch(() => "");
    const first = (page: Page) => page.locator(".stage-text .cm-line").first();
    const saved = () => fs.readFileSync(path.join(work, "Tank.mo"), "utf8");

    const page = await open(await start(path.join(work, "Tank.mo")));
    await choose(page, "vim");
    assert.match(await status(page), /NORMAL/);
    if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-vim.png") });
    // the Edit menu has it too (and so Ctrl K): Editor keys, Vim checked
    await page.getByRole("menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
    assert.equal(
      await page.getByRole("menuitemcheckbox", { name: "Editor keys: Vim" }).getAttribute("aria-checked"),
      "true",
    );
    await page.keyboard.press("Escape");

    // `i` inserts, Escape is NORMAL again, `:w` writes the .mo
    await first(page).click();
    await page.keyboard.press("0");
    await page.keyboard.type("iy");
    assert.match(await status(page), /INSERT/);
    await page.keyboard.press("Escape");
    assert.match(await status(page), /NORMAL/);
    assert.equal(saved(), MODEL);
    await page.keyboard.type(":w");
    await page.keyboard.press("Enter");
    await waitFor(() => saved() === `y${MODEL}`);

    // Articula's keys go ahead of the mode: Ctrl B (Vim's page up) hides Files and library, and shows it again
    const collapsed = () => page.locator(".side-files").evaluate((e) => e.classList.contains("hidden"));
    assert.equal(await collapsed(), false);
    await first(page).click();
    await page.keyboard.press("ControlOrMeta+b");
    await page.waitForFunction(() => document.querySelector(".side-files")?.classList.contains("hidden"), null, {
      timeout: 5000,
    });
    await first(page).click();
    await page.keyboard.press("ControlOrMeta+b");
    await page.waitForFunction(() => !document.querySelector(".side-files")?.classList.contains("hidden"), null, {
      timeout: 5000,
    });
    assert.match(await status(page), /NORMAL/);

    // Helix: its `:w` saves too
    await choose(page, "helix");
    await first(page).click();
    await page.keyboard.press("Home");
    await page.keyboard.type("iz");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":w");
    await page.keyboard.press("Enter");
    await waitFor(() => saved() === `zy${MODEL}`);
    await choose(page, "vim");

    // an example: the mode moves about it, `i` changes nothing, `:w` says why it doesn't save
    const three = await open(await start(path.join(ex, "Tank.mo")));
    assert.match(await status(three), /NORMAL/);
    await first(three).click();
    await three.keyboard.press("0");
    await three.keyboard.type("iz");
    await three.keyboard.press("Escape");
    assert.equal(await first(three).innerText(), "model Tank");
    await three.keyboard.type(":w");
    await three.keyboard.press("Enter");
    await three.getByText("Not saved: the example is read-only").waitFor({ timeout: 5000 });
    assert.equal(fs.readFileSync(path.join(ex, "Tank.mo"), "utf8"), MODEL);

    // started as `paperboat example open` starts it (PAPERBOAT_EXAMPLE, paperboat#91) on a folder no marker names,
    // in a window without ?example=: the banner and its Copy show all the same, and `:w` doesn't save
    const elsewhere = path.join(tmp, "opened-here");
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, "Tank.mo"), MODEL);
    const four = await open(await start(path.join(elsewhere, "Tank.mo"), { PAPERBOAT_EXAMPLE: "modelica/tank" }));
    assert.equal(new URL(four.url()).search, "");
    await four.getByRole("note", { name: "Tank: an example" }).waitFor({ timeout: 10_000 });
    await four.getByRole("button", { name: /Copy to a folder/ }).waitFor();
    await first(four).click();
    await four.keyboard.type(":w");
    await four.keyboard.press("Enter");
    await four.getByText("Not saved: the example is read-only").waitFor({ timeout: 5000 });
    assert.equal(fs.readFileSync(path.join(elsewhere, "Tank.mo"), "utf8"), MODEL);

    // a change made elsewhere (another app, a hand edit) reaches an open window at once: Standard keys again
    await choose(four, "vim");
    await four.locator(".stage-text .cm-vim-panel").waitFor();
    const now = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    fs.writeFileSync(`${settingsFile}.t`, JSON.stringify({ ...now, "editor.keymap": "standard", rev: now.rev + 1 }));
    fs.renameSync(`${settingsFile}.t`, settingsFile);
    await four.locator(".stage-text .cm-vim-panel").waitFor({ state: "detached", timeout: 5000 });
  } finally {
    await browser?.close();
    await Promise.all(servers.map(stop));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

async function waitFor(ok: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}
