import assert from "node:assert/strict";
import http, { type IncomingMessage } from "node:http";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { mountShared, type Person } from "../share/gateway.ts";

const skip = process.platform === "win32" && "the stand-in server is a script";
const ada: Person = { session: "s1", actor: "ada", name: "Ada Ågren", color: 2 };

/** A share of one hub over the stand-in server: whoever sends `x-who: ada` is signed in as Ada. */
async function shared(t: TestContext, execute = false) {
  process.env.ARTICULA_SERVER = path.resolve("test/fixtures/share-server.mjs");
  const sessions = new Map<string, Person>([["ada", ada]]);
  const share = await mountShared("/hubs/Furuta Lab", { execute }, (req: IncomingMessage) =>
    sessions.get(String(req.headers["x-who"])),
  );
  t.after(() => share.close());
  return { share, sessions, at: `http://127.0.0.1:${share.port}` };
}
function upgrade(port: number, url: string, headers: Record<string, string>) {
  return new Promise<{ first: string; closed: Promise<void> } | undefined>((resolve) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: url,
      headers: {
        ...headers,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
      },
    });
    req.once("upgrade", (_reply, socket, head) => {
      const closed = new Promise<void>((done) => socket.once("close", () => done()));
      socket.on("error", () => {});
      if (head.length) resolve({ first: String(head), closed });
      else socket.once("data", (chunk) => resolve({ first: String(chunk), closed }));
    });
    req.once("error", () => resolve(undefined));
    req.once("response", () => resolve(undefined));
    req.end();
  });
}

test("nobody reaches anything without a session", { skip }, async (t) => {
  const { share, at } = await shared(t);
  for (const url of ["/access", "/", "/main.js", "/api/file?path=a.mo"])
    assert.equal((await fetch(at + url)).status, 401, url);
  assert.equal(await upgrade(share.port, "/", {}), undefined);
  assert.equal((await fetch(`${at}/_hold`, { method: "POST", headers: { "x-who": "ada" } })).status, 403);
});

test("a signed-in person's requests go on with who they are, and with nothing they claim", { skip }, async (t) => {
  const { share, at } = await shared(t);
  const access = await (await fetch(`${at}/access`, { headers: { "x-who": "ada" } })).json();
  assert.deepEqual(access, { name: "Ada Ågren", actor: "ada", color: 2, execute: false });
  assert.deepEqual(await (await fetch(`${at}/live/access`, { headers: { "x-who": "ada" } })).json(), access);
  const reply = await fetch(`${at}/api/file?path=a.mo`, {
    headers: { "x-who": "ada", "x-articula-shared": "guess", "x-articula-person": "host", cookie: "pb=1" },
  });
  const sent = await reply.json();
  assert.equal(sent.url, "/api/file?path=a.mo");
  assert.equal(sent.root, "/hubs/Furuta Lab");
  assert.equal(sent.run, "0");
  assert.equal(sent.headers["x-articula-shared"], sent.token);
  assert.equal(sent.headers["x-articula-person"], "ada");
  assert.equal(decodeURIComponent(sent.headers["x-articula-name"]), "Ada Ågren");
  assert.equal(sent.headers["x-articula-color"], "2");
  assert.equal(sent.headers.cookie, undefined);
  assert.equal(sent.headers["x-who"], undefined);
  assert.match(sent.headers.host, /^127\.0\.0\.1:\d+$/);
  // the server's own word that it is writing is taken
  const held = await fetch(sent.hold, { method: "POST", headers: { "x-articula-shared": sent.token } });
  assert.equal(held.status, 200);
  assert.equal(new URL(sent.hold).port, String(share.port));
});

test("the host's permission to run code reaches the server", { skip }, async (t) => {
  const { at } = await shared(t, true);
  const sent = await (await fetch(at, { headers: { "x-who": "ada" } })).json();
  assert.equal(sent.run, "1");
});

test("the socket is passed on, and closed when the person is signed out", { skip }, async (t) => {
  const { share, sessions } = await shared(t);
  assert.equal(await upgrade(share.port, "/elsewhere", { "x-who": "ada" }), undefined);
  const socket = await upgrade(share.port, "/", { "x-who": "ada" });
  assert.ok(socket);
  assert.equal(JSON.parse(socket.first).headers["x-articula-person"], "ada");
  sessions.delete("ada");
  await Promise.race([socket.closed, delay(4000).then(() => assert.fail("still open"))]);
});

test("closing the share ends the server", { skip }, async (t) => {
  const { share, at } = await shared(t);
  const { pid } = await (await fetch(at, { headers: { "x-who": "ada" } })).json();
  share.close();
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await delay(20);
  }
  assert.fail("the server is still running");
});

test("a server with no rules for guests is never shared", { skip }, async (t) => {
  process.env.FAKE_UNGUARDED = "1";
  t.after(() => delete process.env.FAKE_UNGUARDED);
  await assert.rejects(shared(t), /no rules for guests/);
});
