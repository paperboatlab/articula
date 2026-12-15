// The browser tests find a Chrome on macOS as on Linux (#264): CHROME first, else the apps where each system keeps one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findChrome } from "./browser.ts";

const only = (want: string) => (p: string) => p === want;

test("a Chrome is found where macOS keeps one, or where CHROME says (#264)", () => {
  const app = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  assert.equal(findChrome({}, only(app), "/Users/u"), app);
  const chromium = "/Applications/Chromium.app/Contents/MacOS/Chromium";
  assert.equal(findChrome({}, only(chromium), "/Users/u"), chromium);
  const own = "/Users/u/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  assert.equal(findChrome({}, only(own), "/Users/u"), own);
  assert.equal(
    findChrome({ CHROME: "/opt/c" }, (p) => p === "/opt/c" || p === app, "/Users/u"),
    "/opt/c",
  );
  assert.equal(findChrome({}, only("/usr/bin/chromium"), "/home/u"), "/usr/bin/chromium");
  assert.equal(
    findChrome({}, () => false, "/Users/u"),
    undefined,
  );
});
