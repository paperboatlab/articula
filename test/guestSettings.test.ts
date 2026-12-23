// A shared hub's page keeps what a person picks in their own browser (tracks.md C2): the host's settings.json is
// neither read nor written.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OmcClient } from "../src/omc/omc.ts";
import { guestSettingsIO, settingsIO } from "../src/shell/settings.ts";

const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
});
const at = (pathname: string) =>
  Object.defineProperty(globalThis, "location", { configurable: true, value: { pathname } });

test("a guest's picks are kept in the browser, each write newer, and the move of older copies only fills", async () => {
  storage.clear();
  const io = guestSettingsIO();
  assert.deepEqual(await io.get(), {});
  assert.deepEqual(await io.put({ theme: "dark" }), { theme: "dark", rev: 1 });
  assert.deepEqual(await io.put({ scale: 1.25 }), { theme: "dark", scale: 1.25, rev: 2 });
  assert.deepEqual(await io.put({ theme: "light", "editor.keys": "vim", $fill: true }), {
    theme: "dark",
    scale: 1.25,
    "editor.keys": "vim",
    rev: 3,
  });
  // the next page of this browser has them
  assert.equal(((await guestSettingsIO().get()) as { theme: string }).theme, "dark");
});

test("in a shared hub the page asks the server for no settings; on the desktop it does, as before", async () => {
  const asked: string[] = [];
  const omc = { op: (op: string) => (asked.push(op), Promise.resolve({})) } as unknown as OmcClient;
  at("/h/abc123/");
  const guest = settingsIO(omc, "/");
  await guest.get();
  await guest.put({ theme: "dark" });
  assert.equal(guest.legacy, undefined, "nor the host's articula.toml");
  assert.deepEqual(asked, []);
  at("/");
  await settingsIO(omc, "/").get();
  await settingsIO(omc, "/").put({ theme: "dark" });
  assert.deepEqual(asked, ["settings", "settings_write"]);
});
