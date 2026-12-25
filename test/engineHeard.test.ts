// The server tells a page what holds of the engine as its socket opens (julix#308), before the window has mounted what
// listens: the client keeps what it heard for them, so a late page still says "Starting Podman". The real OmcClient over
// a fake WebSocket that says what the server would.

import assert from "node:assert/strict";
import { test } from "node:test";
import { OmcClient } from "../src/omc/omc.ts";

class FakeSocket extends EventTarget {
  static last: FakeSocket;
  constructor(readonly url: string) {
    super();
    FakeSocket.last = this;
  }
  says(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

const event = (name: string) => ({ op: "runtime", event: { event: name, engine: "podman" } });
const names = (heard: unknown[]) => heard.map((e) => (e as { event: string }).event);

test("an engine event that comes before anything listens reaches each listener, in order, and what follows", () => {
  const omc = new OmcClient("ws://fake");
  FakeSocket.last.says(event("engine.starting"));
  const toasts: unknown[] = [],
    splash: unknown[] = [];
  omc.onRuntime((e) => toasts.push(e));
  omc.onRuntime((e) => splash.push(e));
  assert.deepEqual(names(toasts), ["engine.starting"]);
  assert.deepEqual(names(splash), ["engine.starting"]);
  FakeSocket.last.says(event("engine.started"));
  assert.deepEqual(names(toasts), ["engine.starting", "engine.started"]);
  assert.deepEqual(names(splash), ["engine.starting", "engine.started"]);
  omc.close();
});

test("the lines of a machine being made are not kept, nor that Paperboat's list changed", () => {
  const omc = new OmcClient("ws://fake");
  FakeSocket.last.says(event("engine.machine_missing"));
  for (let i = 0; i < 50; i++) FakeSocket.last.says(event("machine.progress"));
  FakeSocket.last.says({ op: "runtime", event: { event: "list.changed" } }); // who comes later asks for the list
  const heard: unknown[] = [];
  omc.onRuntime((e) => heard.push(e));
  assert.deepEqual(names(heard), ["engine.machine_missing"]);
  omc.close();
});
