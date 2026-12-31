import "./ownFolders.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http, { type IncomingMessage } from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ChangeSet } from "@codemirror/state";
import WebSocket from "ws";
import { mountShared, type Person } from "../share/gateway.ts";
import { meanwhile } from "./meanwhile.ts";

const skip = process.platform === "win32" && "the stand-in server is a script";
const ada: Person = { session: "s1", actor: "ada", name: "Ada Ågren", color: 2 };

/** A share of one hub over the stand-in server: whoever sends `x-who: ada` is signed in as Ada. */
async function shared(t: TestContext, execute = false, root = "/hubs/Furuta Lab") {
  process.env.ARTICULA_SERVER = path.resolve("test/fixtures/share-server.mjs");
  const sessions = new Map<string, Person>([["ada", ada]]);
  const share = await mountShared(root, { execute }, (req: IncomingMessage) =>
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

// The system can hand the next listener the port that was just let go (on Linux now and then): here it always does
test("the share's own front never takes the port picked for the server", { skip }, async (t) => {
  const { listen, close } = net.Server.prototype;
  let released = 0;
  t.mock.method(net.Server.prototype, "close", function (this: net.Server, done?: () => void) {
    released = (this.address() as AddressInfo | null)?.port ?? released;
    return close.call(this, done);
  });
  t.mock.method(net.Server.prototype, "listen", function (this: net.Server, ...args: unknown[]) {
    if (args[0] === 0 && released) [args[0], released] = [released, 0];
    return listen.apply(this, args as Parameters<typeof listen>);
  });
  const { at } = await shared(t);
  assert.equal((await fetch(`${at}/api/file`, { headers: { "x-who": "ada" } })).status, 200);
});

test("a signed-in person's requests go on with who they are, and with nothing they claim", { skip }, async (t) => {
  const { share, at } = await shared(t);
  const access = await (await fetch(`${at}/access`, { headers: { "x-who": "ada" } })).json();
  assert.deepEqual(access, { name: "Ada Ågren", actor: "ada", color: 2, execute: false });
  assert.deepEqual(await (await fetch(`${at}/live/access`, { headers: { "x-who": "ada" } })).json(), access);
  const reply = await fetch(`${at}/api/file?path=a.mo`, {
    headers: {
      "x-who": "ada",
      "x-articula-shared": "guess",
      "x-articula-person": "host",
      "x-articula-may": "run",
      "x-articula-session": "guess",
      cookie: "pb=1",
    },
  });
  const sent = await reply.json();
  assert.equal(sent.url, "/api/file?path=a.mo");
  assert.equal(sent.root, "/hubs/Furuta Lab");
  assert.equal(sent.run, "0");
  // kept also where the share's one word is no: a newer Paperboat may let a person run code all the same
  assert.match(sent.writes, /writes$/);
  assert.equal(sent.headers["x-articula-may"], "edit");
  assert.equal(sent.headers["x-articula-session"], "s1");
  assert.equal(sent.headers["x-articula-shared"], sent.token);
  assert.equal(sent.headers["x-articula-person"], "ada");
  assert.equal(decodeURIComponent(sent.headers["x-articula-name"]), "Ada Ågren");
  assert.equal(sent.headers["x-articula-color"], "2");
  assert.equal(sent.headers.cookie, undefined);
  assert.equal(sent.headers["x-who"], undefined);
  assert.match(sent.headers.host, /^127\.0\.0\.1:\d+$/);
  // the server's own word that it is writing is taken
  const held = await fetch(sent.hold, {
    method: "POST",
    headers: { "x-articula-shared": sent.token },
    body: '{"held":false}',
  });
  assert.equal(held.status, 200);
  assert.equal(new URL(sent.hold).port, String(share.port));
});

test("an address no URL can be made of is refused, and the share goes on", { skip }, async (t) => {
  const { share, at } = await shared(t);
  const headers = { "x-who": "ada" };
  const asked = (address: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: share.port, path: address, headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.once("error", reject).end();
    });
  for (const address of ["//", "///", "/\\"]) assert.equal(await asked(address), 400, address);
  assert.equal((await fetch(`${at}/access`, { headers })).status, 200);
});

test("the host's permission to run code reaches the server", { skip }, async (t) => {
  const { at } = await shared(t, true);
  const sent = await (await fetch(at, { headers: { "x-who": "ada" } })).json();
  assert.equal(sent.run, "1");
});

test("a run is asked about the sign-in that started it, not another of its person's", { skip }, async (t) => {
  const { sessions, at } = await shared(t);
  sessions.set("laptop", { ...ada, session: "s1", may: "run" });
  sessions.set("phone", { ...ada, session: "s2", may: "run" });
  await fetch(`${at}/access`, { headers: { "x-who": "phone" } });
  const sent = await (await fetch(at, { headers: { "x-who": "laptop" } })).json();
  const may = async (session: string, actor = "ada") => {
    const headers = { "x-articula-shared": sent.token };
    const body = JSON.stringify({ may: actor, session });
    return (await fetch(sent.hold, { method: "POST", headers, body })).status;
  };
  assert.equal(await may("s1"), 200);
  assert.equal(await may("s1", "ben"), 403);
  sessions.delete("laptop"); // signed out there, and still in on the phone
  assert.equal(await may("s1"), 403);
  assert.equal(await may("s2"), 200);
  sessions.set("phone", { ...ada, session: "s2", may: "edit" });
  assert.equal(await may("s2"), 403);
  sessions.delete("phone");
  assert.equal(await may("s2"), 403);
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

// Node keeps a connection for the next request unless told not to, and the server closes it after one: what went out
// on it was lost, and a guest's page now and then got no socket
test("each request and socket has a connection of its own to the server", { skip }, async (t) => {
  const { share, at } = await shared(t);
  for (let i = 0; i < 3; i++) {
    assert.equal((await fetch(`${at}/api/file?path=a.mo`, { headers: { "x-who": "ada" } })).status, 200);
    assert.ok(await upgrade(share.port, "/", { "x-who": "ada" }), "the socket opens");
  }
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

test("a server that is slow to give its first answer is waited for", { skip }, async (t) => {
  process.env.FAKE_SLOW = "6000";
  t.after(() => delete process.env.FAKE_SLOW);
  const { at } = await shared(t);
  assert.equal((await fetch(`${at}/api/file`, { headers: { "x-who": "ada" } })).status, 200);
});

test("a server that never answers ends the start, and says so", { skip }, async (t) => {
  process.env.FAKE_SLOW = "60000";
  process.env.ARTICULA_SERVER = path.resolve("test/fixtures/share-server.mjs");
  t.after(() => delete process.env.FAKE_SLOW);
  await assert.rejects(
    mountShared("/hubs/Furuta Lab", { execute: false }, () => undefined, 1500),
    /didn't answer/,
  );
});

test("a server whose port another program took is started again, and that program is sent nothing", {
  skip,
}, async (t) => {
  // the port the share probes for is taken before the server listens on it, by a program that answers as a shared
  // server does to who has no token
  let reached = 0;
  const held = http.createServer((_req, res) => {
    reached++;
    res.writeHead(403).end();
  });
  held.listen(0, "127.0.0.1");
  await once(held, "listening");
  t.after(() => held.close());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "share-taken-"));
  process.env.ARTICULA_SERVER = path.resolve("test/fixtures/share-server.mjs");
  process.env.FAKE_TAKEN = String((held.address() as AddressInfo).port);
  process.env.FAKE_TAKEN_ONCE = path.join(folder, "first");
  t.after(() => {
    delete process.env.FAKE_TAKEN;
    delete process.env.FAKE_TAKEN_ONCE;
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const share = await mountShared("/hubs/Furuta Lab", { execute: false }, (req: IncomingMessage) =>
    req.headers["x-who"] === "ada" ? ada : undefined,
  );
  t.after(() => share.close());
  assert.equal((await fetch(`http://127.0.0.1:${share.port}/api/file`, { headers: { "x-who": "ada" } })).status, 200);
  assert.equal(reached, 0, "requests sent to the other program");
});

async function until(done: () => boolean) {
  for (let i = 0; i < 200; i++, await delay(10)) if (done()) return;
  assert.fail("nothing came of it");
}

const model = "model Pendulum\r\n  Real phi;\r\nend Pendulum;\r\n";

/** The status a window's event stream is answered with: it is read over a socket, open until the test ends. */
function listen(t: TestContext, at: string, query: string, who: string) {
  const socket = new WebSocket(`${at.replace("http", "ws")}/live/events?${query}`, { headers: { "x-who": who } });
  t.after(() => socket.terminate());
  return new Promise<number>((resolve, reject) => {
    socket.once("message", () => resolve(200));
    socket.once("close", (code) => resolve(code - 4000));
    socket.once("error", reject);
  });
}

/** A hub on disk holding `files`, shared, and Ada with a page open. */
async function typing(t: TestContext, files: Record<string, string>, execute = false) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "share-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries({ ".paperboat/hub.toml": 'id = "h_furuta"\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  const { share, at, sessions } = await shared(t, execute, root);
  const headers = { "x-who": "ada" };
  const window = crypto.randomUUID();
  assert.equal(await listen(t, at, `window=${window}&actor=ada`, "ada"), 200);
  const post = async (route: string, body: Record<string, unknown>) => {
    const reply = await fetch(`${at}/live/${route}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ ...body, window }),
    });
    return { status: reply.status, body: await reply.json() };
  };
  const disk = (name: string) => fs.readFileSync(path.join(root, name), "utf8");
  return { root, share, at, window, post, disk, sessions };
}
/** `words` typed at the top of the model that `join` answered. */
const typed = (join: Record<string, unknown>, words: string) => ({
  ...join,
  batch: words,
  steps: [ChangeSet.of({ from: 0, insert: words }, String(join.text).replace(/\r\n/g, "\n").length).toJSON()],
});

test("what a signed-in person types reaches the model's file, its line ends as they were", { skip }, async (t) => {
  const hub = await typing(t, { "Models/Pendulum.mo": model });
  assert.equal((await fetch(`${hub.at}/live/access`)).status, 401);
  assert.equal((await fetch(`${hub.at}/live/access`, { headers: { "x-who": "ada" } })).status, 200);
  assert.equal(await listen(t, hub.at, `window=${crypto.randomUUID()}&actor=bob`, "ada"), 403);
  // a plain request is never held: it would keep one of the few connections a browser has to the hub
  const held = `${hub.at}/live/events?window=${crypto.randomUUID()}&actor=ada`;
  assert.equal((await fetch(held, { headers: { "x-who": "ada" } })).status, 426);
  const join = await hub.post("join", { path: "Models/Pendulum.mo" });
  assert.equal(join.status, 200);
  assert.equal(join.body.text, model);
  assert.equal((await hub.post("steps", typed(join.body, "// swing\n"))).status, 200);
  assert.match(hub.disk("Models/Pendulum.mo"), /^\/\/ swing\r?\nmodel Pendulum\r\n/);
});

test("a live route takes its words as JSON only", { skip }, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const join = await hub.post("join", { path: "A.mo" });
  const words = JSON.stringify({ ...typed(join.body, "// marker\n"), window: hub.window });
  const steps = (body: BodyInit, type?: string) =>
    fetch(`${hub.at}/live/steps`, {
      method: "POST",
      headers: { "x-who": "ada", ...(type && { "content-type": type }) },
      body,
    });
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"])
    assert.equal((await steps(words, type)).status, 415, type);
  assert.equal((await steps(new TextEncoder().encode(words))).status, 415, "no type said");
  assert.equal(hub.disk("A.mo"), model);
  assert.equal((await steps(words, "Application/JSON; charset=utf-8")).status, 200);
  assert.match(hub.disk("A.mo"), /^\/\/ marker/);
});

test("where guests may run code, the server is told what each write found and left", { skip }, async (t) => {
  const hub = await typing(t, { "Models/Pendulum.mo": model }, true);
  const sent = await (await fetch(hub.at, { headers: { "x-who": "ada" } })).json();
  const join = await hub.post("join", { path: "Models/Pendulum.mo" });
  assert.equal((await hub.post("steps", typed(join.body, "// swing\n"))).status, 200);
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const told = fs.readFileSync(sent.writes, "utf8").trim().split("\n");
  assert.deepEqual(
    told.map((line) => JSON.parse(line)),
    [{ file: "Models/Pendulum.mo", from: digest(model), to: digest(hub.disk("Models/Pendulum.mo")), run: true }],
  );
  hub.share.close();
  assert.equal(fs.existsSync(path.dirname(sent.writes)), false);
});

test("only the hub's own models are live", { skip }, async (t) => {
  const hub = await typing(t, {
    "A.mo": model,
    "notes.md": "a\n",
    ".hidden/B.mo": model,
    "packages/Lib/C.mo": model,
    "other/.paperboat/hub.toml": 'id = "h_other"\n',
    "other/D.mo": model,
  });
  fs.symlinkSync(path.join(hub.root, "A.mo"), path.join(hub.root, "alias.mo"));
  for (const file of ["notes.md", ".hidden/B.mo", "packages/Lib/C.mo", "other/D.mo", "../A.mo"])
    assert.equal((await hub.post("join", { path: file })).status, 403, file);
  for (const file of ["alias.mo", "missing.mo"])
    assert.equal((await hub.post("join", { path: file })).status, 404, file);
});

test("a live model is its own file's text", { skip }, async (t) => {
  const hub = await typing(t, { "Models/A.mo": model, "Other/A.mo": "model Other\nend Other;\n" }),
    beside = `${hub.root}-beside`;
  t.after(() => fs.rmSync(beside, { recursive: true, force: true }));
  fs.cpSync(path.join(hub.root, "Other"), beside, { recursive: true });
  const at = path.join(hub.root, "Models"),
    join = () => hub.post("join", { path: "Models/A.mo" });
  // outside the hub, and another file of the hub: before the model is live, and while it is
  for (const to of [beside, path.join(hub.root, "Other")]) assert.equal((await meanwhile(at, to, join)).status, 404);
  assert.equal((await join()).body.text, model);
  for (const to of [beside, path.join(hub.root, "Other")]) {
    const { status, body } = await meanwhile(at, to, join);
    assert.deepEqual([status, body.text], [409, undefined]);
  }
  assert.equal((await join()).body.text, model);
});

test("while the server writes files nothing is taken, and then it goes on from what is there", { skip }, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const join = await hub.post("join", { path: "A.mo" });
  const sent = await (await fetch(hub.at, { headers: { "x-who": "ada" } })).json();
  const hold = (held: boolean, more: object = {}) =>
    fetch(sent.hold, {
      method: "POST",
      headers: { "x-articula-shared": sent.token },
      body: JSON.stringify({ held, ...more }),
    });
  assert.equal((await hold(true)).status, 200);
  assert.equal((await hold(true)).status, 200);
  // one of two writers is done, and the other still writes
  await hold(false);
  const busy = await hub.post("steps", typed(join.body, "// swing\n"));
  assert.deepEqual([busy.status, busy.body], [409, { busy: true }]);
  assert.equal(hub.disk("A.mo"), model);
  // a name with "true" in it says nothing about holding
  assert.equal((await hold(false, { moved: [["true.mo", "B.mo"]] })).status, 200);
  assert.equal((await hub.post("steps", typed(join.body, "// swing\n"))).status, 200);
  assert.match(hub.disk("A.mo"), /swing/);
});

test("what is typed while the host's own window writes the file stays, and so does what it wrote", {
  skip,
}, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const join = await hub.post("join", { path: "A.mo" });
  // the server of the host's window (FileHold, server/src/write.cpp) has read the file, and will write it
  const own = spawn(process.execPath, [
    "-e",
    `const fs = require("node:fs"), [file, mark] = process.argv.slice(1);
    fs.writeFileSync(mark, "own", { flag: "wx" });
    const text = fs.readFileSync(file, "utf8");
    console.log("read");
    setTimeout(() => {
      fs.writeFileSync(file, text.replace("Real phi;", "Real phi(start = 1);"));
      fs.rmSync(mark);
    }, 300);`,
    path.join(hub.root, "A.mo"),
    path.join(hub.root, ".A.mo.writing"),
  ]);
  await once(own.stdout, "data");
  // the window's change came first: the page puts its words after it, and sends them again
  for (let from = join, sent = 0; sent !== 200; from = await hub.post("join", { path: "A.mo" }))
    sent = (await hub.post("steps", typed(from.body, "// swing\n"))).status;
  if (own.exitCode === null) await once(own, "exit");
  assert.equal(
    hub.disk("A.mo").replace(/\r/g, ""),
    `// swing\n${model.replace("phi", "phi(start = 1)")}`.replace(/\r/g, ""),
  );
  assert.deepEqual(fs.readdirSync(hub.root).sort(), [".paperboat", "A.mo"]);
});

test("a model that can't be held is read, and that nothing was written is said at once", {
  skip: skip || (process.getuid?.() === 0 && "an administrator writes in any folder"),
}, async (t) => {
  const hub = await typing(t, { "Models/A.mo": model });
  const at = { path: "Models/A.mo" };
  const start = performance.now();
  fs.chmodSync(path.join(hub.root, "Models"), 0o555);
  try {
    const join = await hub.post("join", at);
    assert.deepEqual([join.status, join.body.text], [200, model]);
    assert.equal((await hub.post("steps", { ...typed(join.body, "// swing\n"), ...at })).status, 200);
    const now = (await hub.post("join", at)).body;
    assert.deepEqual([now.saved, now.text], [false, `// swing\r\n${model}`]);
    assert.ok(performance.now() - start < 2000);
    assert.equal(hub.disk(at.path), model);
  } finally {
    fs.chmodSync(path.join(hub.root, "Models"), 0o755);
  }
  const { body } = await hub.post("join", at);
  assert.equal((await hub.post("save", { ...body, ...at })).body.saved, true);
  assert.equal(hub.disk(at.path), `// swing\r\n${model}`);
});

test("a hold ends with the server that asked for it", { skip }, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const join = await hub.post("join", { path: "A.mo" });
  const sent = await (await fetch(hub.at, { headers: { "x-who": "ada" } })).json();
  const headers = { "x-articula-shared": sent.token };
  await fetch(sent.hold, { method: "POST", headers, body: '{"held":true}' });
  t.mock.method(console, "error", () => {});
  process.kill(sent.pid);
  let status = 409;
  for (let i = 0; i < 100 && status === 409; i++, await delay(20))
    status = (await hub.post("steps", typed(join.body, "// swing\n"))).status;
  assert.equal(status, 200);
});

test("typing and pointers go over a window's socket, and end with the sign-in", { skip }, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const second = crypto.randomUUID();
  const headers = { "x-who": "ada" };
  assert.equal(await listen(t, hub.at, `window=${second}&actor=ada`, "ada"), 200);
  const join = await hub.post("join", { path: "A.mo" });
  await fetch(`${hub.at}/live/join`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ path: "A.mo", window: second }),
  });
  const open = async (window: string) => {
    const socket = new WebSocket(`${hub.at.replace("http", "ws")}/live/socket?window=${window}`, { headers });
    t.after(() => socket.terminate());
    const heard: { type: string; status?: number; event?: { type: string; canvas?: { model: string } } }[] = [];
    socket.on("message", (data) => heard.push(JSON.parse(String(data))));
    await once(socket, "open");
    return { socket, heard };
  };
  const one = await open(hub.window),
    two = await open(second);
  one.socket.send(
    JSON.stringify({
      type: "request",
      id: "1",
      route: "steps",
      body: { ...typed(join.body, "// swing\n"), window: hub.window },
    }),
  );
  const canvas = { model: "A", view: "diagram", point: [1, 2], selected: ["phi"] };
  await until(() => one.heard.some((m) => m.type === "response" && m.status === 200));
  assert.match(hub.disk("A.mo"), /swing/);
  const { session, epoch } = join.body;
  one.socket.send(JSON.stringify({ type: "presence", body: { path: "A.mo", session, epoch, version: 1, canvas } }));
  await until(() => two.heard.some((m) => m.event?.type === "live-presence" && m.event.canvas?.model === "A"));
  hub.sessions.delete("ada");
  await Promise.all([once(one.socket, "close"), once(two.socket, "close")]);
});

test("a model that can't be written keeps a recovery copy in the hub", { skip }, async (t) => {
  const hub = await typing(t, { "A.mo": model });
  const join = await hub.post("join", { path: "A.mo" });
  fs.chmodSync(path.join(hub.root, "A.mo"), 0o444);
  assert.equal((await hub.post("steps", typed(join.body, "// swing\n"))).status, 200);
  assert.equal(hub.disk("A.mo"), model);
  const kept = path.join(hub.root, ".paperboat/articula/recovery");
  const copies = fs.readdirSync(kept, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".mo"));
  assert.match(fs.readFileSync(path.join(kept, copies[0]), "utf8"), /swing/);
});
