// articula#268: omc that can't start (macOS QA, 2026-12-15: no podman, docker's daemon stopped, no omc) left the window on
// "OpenModelica didn't start · the Articula server went away", and Show log said "omc has said nothing yet", while the
// server was up and paperboatd had said why. The server's failed status now carries paperboatd's words: the real
// OmcClient over a fake WebSocket hears them, the splash says them, and Show log lists them. "went away" stays for a
// server that did go.

import assert from "node:assert/strict";
import { test } from "node:test";
import { OmcClient, type OmcStatus } from "../src/omc/omc.ts";
import { openingLog, openingWords } from "../src/shell/Opening.tsx";

const WHY =
  "paperboatd: no backend can run omc@1.27.1: podman: podman is not installed; docker: docker info failed; native: omc is not on PATH;";

class FakeSocket extends EventTarget {
  constructor(readonly url: string) {
    super();
    setTimeout(() => {
      this.dispatchEvent(new Event("open"));
      // the server's status as the page connects: omc failed, and why
      const status = { op: "status", state: "failed", version: "", mode: "", error: WHY };
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(status) }));
    });
  }
  send() {}
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

test("omc that can't start: the splash and Show log say paperboatd's words, not that the server went away", async () => {
  const heard = await new Promise<OmcStatus>((resolve) => {
    const client = new OmcClient("ws://articula.test/", (s) => s.state === "failed" && resolve(s));
    setTimeout(() => client.close(), 1000);
  });
  assert.equal(heard.error, WHY);
  assert.deepEqual(openingWords(heard, { step: "omc" }, ""), { say: "OpenModelica didn't start", detail: WHY });
  // Show log: omc said nothing, so the cause is the one line
  assert.deepEqual(openingLog([], heard, ""), [{ level: "error", text: WHY }]);
  // after what omc did say, once
  const said = [{ level: "info" as const, text: "starting" }];
  assert.deepEqual(openingLog(said, heard, ""), [...said, { level: "error", text: WHY }]);
  assert.deepEqual(openingLog([{ level: "error", text: WHY }], heard, ""), [{ level: "error", text: WHY }]);
  // an open's own error (#69) is the cause too
  assert.deepEqual(openingLog([], { state: "checking", version: "" }, "omc exited at start"), [
    { level: "error", text: "omc exited at start" },
  ]);
  // nothing failed: nothing added
  assert.deepEqual(openingLog([], { state: "checking", version: "" }, ""), []);
});

test("a server that did go away still says so", () => {
  // the socket closed: the client's failed status has no error
  assert.deepEqual(openingWords({ state: "failed", version: "" }, { step: "omc" }, ""), {
    say: "OpenModelica didn't start",
    detail: "the Articula server went away",
  });
  assert.deepEqual(openingLog([], { state: "failed", version: "" }, ""), []);
});
