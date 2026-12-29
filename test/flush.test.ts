// A pick the page hasn't written yet when it goes (a morph, a close) is flushed as it goes, a keepalive POST /api/settings
// (paperboat-ui#131's SettingsIO.flush); the server writes it through the CLI. A stand-in CLI whose first write hangs,
// then fails: only the flush can get the pick into settings.json. It writes the file beside and renames it into place, as
// the CLI does: the test reads it meanwhile, and must never find it half written.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launch, skipServer, startServer, stop, tempDir } from "./browser.ts";

const skip = skipServer("flush.test.ts");

test("a pick not yet written when the page goes reaches settings.json through the flush", {
  skip,
  timeout: 60_000,
}, async () => {
  const tmp = tempDir("articula-flush-");
  const home = path.join(tmp, "home"),
    file = path.join(home, "settings.json"),
    cli = path.join(tmp, "paperboat"),
    first = path.join(tmp, "first");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(tmp, "work"));
  fs.writeFileSync(file, JSON.stringify({ version: 1, rev: 1, theme: "light" }));
  fs.writeFileSync(
    cli,
    `#!/usr/bin/env node
const fs = require("node:fs"), f = ${JSON.stringify(file)};
if (process.argv[2] !== "settings") { console.log("[]"); process.exit(0); }
if (process.argv[3] !== "set") { console.log(fs.readFileSync(f, "utf8")); process.exit(0); }
const p = JSON.parse(fs.readFileSync(0, "utf8"));
if (!fs.existsSync(${JSON.stringify(first)})) { fs.writeFileSync(${JSON.stringify(first)}, ""); setTimeout(() => process.exit(1), 4000); return; }
const s = JSON.parse(fs.readFileSync(f, "utf8")); Object.assign(s, p); s.rev++;
fs.writeFileSync(f + ".t", JSON.stringify(s)); fs.renameSync(f + ".t", f); console.log(JSON.stringify(s));
`,
    { mode: 0o755 },
  );
  const { port, process: server } = await startServer(
    path.join(tmp, "work"),
    { ...process.env, PAPERBOAT_HOME: home, PAPERBOAT_BIN: cli, XDG_CONFIG_HOME: path.join(tmp, "config") },
    { quiet: true },
  );
  const browser = await launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`http://localhost:${port}/`);
    await page.locator(".bar").waitFor();
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByRole("dialog").getByRole("radio", { name: /Dark/ }).click();
    await new Promise((r) => setTimeout(r, 300)); // its write is out, and hangs
    await page.goto("about:blank"); // the page goes: the flush
    const deadline = Date.now() + 9000; // after the hung write fails (its connection's ops go in turn)
    while (JSON.parse(fs.readFileSync(file, "utf8")).theme !== "dark" && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).theme, "dark");
  } finally {
    await browser.close();
    await stop(server);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
