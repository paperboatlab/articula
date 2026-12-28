// A shared hub's page keeps what a person picks in their own browser (tracks.md C2), where the hub's page and its
// other apps find it: the host's settings.json is neither read nor written.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OmcClient } from "../src/omc/omc.ts";
import { settingsIO } from "../src/shell/settings.ts";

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

test("in a shared hub the page asks the server for no settings; on the desktop it does, as before", async () => {
  const asked: string[] = [];
  const omc = { op: (op: string) => (asked.push(op), Promise.resolve({})) } as unknown as OmcClient;
  at("/h/abc123/");
  const guest = settingsIO(omc, "/");
  await guest.get();
  await guest.put({ theme: "dark" });
  assert.equal(JSON.parse(storage.get("paperboat.settings")!).theme, "dark", "one place for every app of the hub");
  assert.equal(guest.legacy, undefined, "nor the host's articula.toml");
  assert.deepEqual(asked, []);
  at("/");
  await settingsIO(omc, "/").get();
  await settingsIO(omc, "/").put({ theme: "dark" });
  assert.deepEqual(asked, ["settings", "settings_write"]);
});
