// A shared hub's page opens its socket again, to the same server only; what was asked fails and isn't sent twice. The
// real OmcClient over a fake WebSocket; three people against a real server are in test/shared/rejoin.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OmcClient } from "../src/omc/omc.ts";

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  readonly sent: { id: number; op: string }[] = [];
  constructor(readonly url: string) {
    super();
    FakeSocket.all.push(this);
    setTimeout(() => this.dispatchEvent(new Event("open")));
  }
  says(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const hello = (id: string) => ({ type: "server", id });

async function shared(url: string) {
  FakeSocket.all = [];
  const said: string[] = [];
  const omc = new OmcClient(url, (s) => said.push(s.state), { rejoins: true });
  const line: boolean[] = [];
  omc.onLine((up) => line.push(up));
  FakeSocket.all[0]!.says(hello("a"));
  const asked = omc.op("tree");
  asked.catch(() => {});
  await wait();
  FakeSocket.all[0]!.close();
  await assert.rejects(asked, /Articula's server went away/);
  assert.ok(!said.includes("failed"), "only the server says that OpenModelica stopped");
  return { omc, line };
}

test("back on the same server: nothing is sent while down or sent again, and the line is up once it has answered", async () => {
  const { omc, line } = await shared("ws://rejoin/same");
  await assert.rejects(omc.op("save"), /went away/);
  assert.deepEqual(line, [false]);
  omc.tryNow(); // the banner's key: at once, not at the next try
  const [, again] = FakeSocket.all;
  again!.says(hello("a"));
  await wait();
  assert.deepEqual(
    again!.sent.map((m) => m.op),
    ["workspace"],
  );
  assert.deepEqual(line, [false], "not before the server has said what goes on");
  again!.says({ id: again!.sent[0]!.id, ok: true, result: {} });
  await wait();
  assert.deepEqual(line, [false, true]);
  omc.close();
});

test("another server on the port: nothing is sent to it, and it isn't asked again", async () => {
  const { omc, line } = await shared("ws://rejoin/other");
  await wait(1200);
  FakeSocket.all[1]!.says(hello("b"));
  await wait(1200);
  assert.equal(FakeSocket.all.length, 2);
  assert.deepEqual(FakeSocket.all[1]!.sent, []);
  assert.deepEqual(line, [false]);
  await assert.rejects(omc.op("tree"), /went away/);
});
