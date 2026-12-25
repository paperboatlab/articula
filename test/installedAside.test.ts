// The list of the installed libraries costs Paperboat a container, seconds on a busy computer, and the server answers
// one message at a time on each connection: the list has a connection of its own, so that Simulate doesn't wait for it.
// The real OmcClient over a fake WebSocket that never answers the list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OmcClient } from "../src/omc/omc.ts";

type Message = { id: number; op: string };

/** As the server does: a connection's messages in turn, one after the other's answer. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  onmessage?: (event: MessageEvent) => void;
  private readonly queue: Message[] = [];
  constructor(readonly url: string) {
    super();
    FakeSocket.all.push(this);
    setTimeout(() => {
      this.dispatchEvent(new Event("open"));
      this.says({ type: "server", id: "a" });
    });
  }
  private says(message: object) {
    const event = new MessageEvent("message", { data: JSON.stringify(message) });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }
  /** Answers what has come, up to a list of the libraries, which `listed` answers. */
  private work() {
    while (this.queue.length && this.queue[0]!.op !== "packages") this.answer({});
  }
  private answer(result: object) {
    this.says({ id: this.queue.shift()!.id, ok: true, result });
  }
  listed(libraries: object[]) {
    if (this.queue[0]?.op !== "packages") return;
    this.answer({ libraries });
    this.work();
  }
  send(text: string) {
    this.queue.push(JSON.parse(text));
    setTimeout(() => this.work());
  }
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

test("a slow list of the installed libraries holds up nothing else the window asks", async () => {
  const omc = new OmcClient("ws://installed");
  await omc.op("workspace");
  const list = omc.installed();
  await new Promise((done) => setTimeout(done, 20));
  const late = new Promise((_, no) => setTimeout(() => no(new Error("Simulate waits for the list")), 1000));
  await Promise.race([omc.op("simulate"), late]);

  const libraries = [{ name: "Pumps", versions: ["1.0.0", "2.0.0"] }];
  for (const socket of FakeSocket.all) socket.listed(libraries);
  assert.deepEqual(await list, libraries);
  omc.close();
});
