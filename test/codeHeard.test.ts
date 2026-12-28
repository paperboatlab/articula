// When a page asks again whether the folder's code is held (src/shell/codeNotice.tsx). In a shared hub a text is saved as it
// is typed, so for a moment it doesn't parse and its code can't be checked: the line that says so has to go once the server
// evaluates it again. The real OmcClient over a fake WebSocket that answers as the test says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OmcClient } from "../src/omc/omc.ts";

let answers: (message: { expr?: string; op: string }) => object = () => ({ ok: true });
class FakeSocket extends EventTarget {
  onmessage?: (event: MessageEvent) => void;
  constructor(readonly url: string) {
    super();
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
  send(text: string) {
    const message = JSON.parse(text);
    setTimeout(() => this.says({ id: message.id, ...answers(message) }));
  }
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

test("code that couldn't be checked is asked about again once the server evaluates it", async () => {
  const omc = new OmcClient("ws://held");
  await omc.op("workspace");
  const heard: boolean[] = [];
  omc.onCode((refused) => heard.push(refused));
  await omc.call("getModelInstance(Rig)");
  assert.deepEqual(heard, [], "nothing was refused");

  answers = () => ({ ok: false, msg: "articula.msg.code-not-run", error: "not done" });
  await assert.rejects(omc.call("getModelInstance(Rig)"));
  assert.deepEqual(heard, [true]);
  answers = () => ({ ok: true });
  await omc.call("getComponents(Rig)"); // answered while code is held too
  assert.deepEqual(heard, [true]);
  await omc.call("getModelInstance(Rig)");
  assert.deepEqual(heard, [true, false]);
  omc.close();
});
