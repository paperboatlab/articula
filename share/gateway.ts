// What `paperboat share` loads to share a hub in Articula (built as share/gateway.mjs). It runs articula-server as a
// child in shared mode and is the port the share gateway reaches: a signed-in person's requests go on to the child with
// who they are, and nobody else's go anywhere.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { eventUpgrade } from "@paperboatlab/ui/app-server";
import { liveModels, type Person } from "./live.ts";

export const sharesTheHub = true;

export type { Person };
export type Grant = { execute: boolean };
type Authenticate = (req: IncomingMessage) => Person | undefined;

/** The request headers that go on to the server: what the gateway lets through, and no other. */
const PASSED = ["content-type", "content-length", "accept", "range", "if-none-match", "x-paperboat-page"];
const ALSO_PASSED = ["x-paperboat-server", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol"];
const app = () => path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
/** How long the server has to start and give its first answer: a slow or busy computer takes its time. */
const START_MS = 30_000;

/** The server `bin/articula` would run. */
function serverBinary() {
  const name = process.platform === "win32" ? "articula-server.exe" : "articula-server";
  const places = [process.env.ARTICULA_SERVER, path.join(app(), "server/build", name), path.join(app(), "bin", name)];
  const found = places.find((file) => file && fs.existsSync(file));
  if (!found) throw new Error("Articula's server isn't built.");
  return found;
}

async function freePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

/** Waits for the server to say that it listens on `port`, which it does once it holds it (server.cpp). Until then,
 *  whatever answers there is another program's, and is sent nothing. */
async function listening(child: ChildProcess, port: number, until: number) {
  let said = "";
  const hear = (text: Buffer) => {
    said += text;
  };
  child.stdout?.on("data", hear);
  try {
    while (!said.includes(`ws://localhost:${port}`)) {
      if (Date.now() >= until || !running(child)) throw new Error("Articula's server didn't start.");
      await delay(20);
    }
  } finally {
    child.stdout?.off("data", hear);
  }
}

/** The status of the server's first answer, to a request without the token: asked until the start's time is up. */
async function bareStatus(child: ChildProcess, port: number, until: number) {
  while (Date.now() < until && running(child)) {
    try {
      const signal = AbortSignal.timeout(until - Date.now());
      const bare = await fetch(`http://127.0.0.1:${port}/api/file`, { signal });
      await bare.body?.cancel();
      return bare.status;
    } catch {
      await delay(50);
    }
  }
  throw new Error("Articula's server didn't answer. Stop sharing and share again.");
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export async function mountShared(root: string, grant: Grant, authenticate: Authenticate, startMs = START_MS) {
  const token = randomBytes(32).toString("hex");
  const server = serverBinary();
  // whether this person may run code: their own right, where Paperboat says it, else the share's one word for everybody
  const mayRun = (person: Person) => (person.may ? person.may === "run" : grant.execute === true);
  /** What a person has open here, closed when they are signed out or their right changes. */
  const open = new Set<{ req: IncomingMessage; session: string; run: boolean; close: () => void }>();
  /** The headers of each session's last request: what the server's `may` is asked about. */
  const asked = new Map<string, IncomingMessage>();
  const signedIn = (req: IncomingMessage) => {
    const person = authenticate(req);
    if (person) asked.set(person.session, { headers: req.headers } as IncomingMessage);
    return person;
  };
  /** Whether the sign-in a run was asked with still stands, and its person may run code. */
  const stillRuns = (actor: string, session: string) => {
    const theirs = asked.get(session);
    const now = theirs && authenticate(theirs);
    return now?.session === session && now.actor === actor && mayRun(now);
  };
  // what the live text writes: what was allowed stays so through the typing of those who may run code
  const told = fs.mkdtempSync(path.join(os.tmpdir(), "articula-live-"));
  const writes = path.join(told, "writes");
  const models = liveModels(root, mayRun, authenticate, (write) => {
    try {
      fs.appendFileSync(writes, `${JSON.stringify(write)}\n`);
    } catch {
      // not told: the code asks to be allowed again
    }
  });
  const front = http.createServer();
  front.listen(0, "127.0.0.1");
  await once(front, "listening");
  const frontPort = (front.address() as AddressInfo).port;
  // picked once the front has its own: the system can hand out a port just let go again, and a front on the server's
  // would leave this waiting for an answer from itself
  let port = 0;
  let child!: ChildProcess;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(signedOut);
    for (const held of open) held.close();
    models.close();
    front.closeAllConnections();
    front.close();
    child.stdin?.end();
    child.kill();
    fs.rmSync(told, { recursive: true, force: true });
  }
  // whoever was signed out is let go, and whoever's right changed: what they have open was opened under the other one
  const signedOut = setInterval(() => {
    for (const held of open) {
      const now = authenticate(held.req);
      if (now?.session !== held.session || mayRun(now) !== held.run) held.close();
    }
  }, 1000);
  signedOut.unref();
  // another program can take the port between the probe and the server's listen: the server then ends at once, and is
  // started again on another port, three times at most. One that is up and answers otherwise is not started again.
  for (let again = 0; ; again++) {
    port = await freePort();
    child = spawn(server, [root, "--port", String(port), "--app", path.join(app(), "dist")], {
      env: {
        ...process.env,
        ARTICULA_SHARED_TOKEN: token,
        ARTICULA_SHARED_RUN: grant.execute === true ? "1" : "0",
        ARTICULA_HOLD_URL: `http://127.0.0.1:${frontPort}/_hold`,
        ARTICULA_LIVE_WRITES: writes,
      },
      // the server ends when this pipe closes, however this process ends
      stdio: ["pipe", "pipe", "inherit"],
    });
    child.on("error", () => {});
    child.stdout?.pipe(process.stdout, { end: false });
    const until = Date.now() + startMs;
    try {
      await listening(child, port, until);
      // a server from before shared mode would give every guest the host's Articula
      if ((await bareStatus(child, port, until)) !== 403)
        throw new Error("Articula's server has no rules for guests. Update Articula.");
      break;
    } catch (error) {
      if (again === 2 || running(child)) {
        close();
        throw error;
      }
    }
  }
  child.once("exit", () => {
    models.release();
    if (!closed) console.error("Articula's server stopped. Stop sharing and share again.");
  });

  const forwarded = (req: IncomingMessage, person: Person) => {
    const headers: http.OutgoingHttpHeaders = {};
    for (const name of [...PASSED, ...ALSO_PASSED]) if (req.headers[name]) headers[name] = req.headers[name];
    // the gateway has checked the browser's Host and Origin; the server takes its own only
    headers.host = `127.0.0.1:${port}`;
    if (req.headers.origin) headers.origin = `http://127.0.0.1:${port}`;
    headers["x-articula-shared"] = token;
    headers["x-articula-person"] = person.actor;
    headers["x-articula-name"] = encodeURIComponent(person.name);
    headers["x-articula-color"] = String(person.color);
    headers["x-articula-may"] = mayRun(person) ? "run" : "edit";
    headers["x-articula-session"] = person.session;
    return headers;
  };
  const isServer = (req: IncomingMessage) => {
    const given = Buffer.from(String(req.headers["x-articula-shared"] ?? ""));
    return given.length === token.length && timingSafeEqual(given, Buffer.from(token));
  };

  front.on("request", (req: IncomingMessage, res: ServerResponse) => {
    // the server says when it writes files itself: `{"held": true}` before, false after. As a run's turn comes, and
    // while it goes, it asks whether whoever started it may still run code: `{"may": <id>, "session": <sign-in>}`
    if (req.url === "/_hold") {
      if (!isServer(req)) {
        req.resume();
        return send(res, 403, {});
      }
      let said = "";
      req.setEncoding("utf8").on("data", (chunk) => (said += chunk));
      return void req.on("end", () => {
        try {
          const { held, may, session, moved, by } = JSON.parse(said);
          if (typeof may === "string") return send(res, stillRuns(may, session) ? 200 : 403, {});
          models.hold(held === true);
          models.moved(moved, by); // after: what it writes from here on is at the new names
        } catch {
          return send(res, 400, {});
        }
        send(res, 200, {});
      });
    }
    const person = signedIn(req);
    if (!person) {
      // to Paperboat, which asks as nobody: this share decides by each person's right
      res.setHeader("x-paperboat-rights", "1");
      return send(res, 401, {});
    }
    // the gateway asks `access` of every app, a shared hub's page its `live/access`
    if (req.url === "/access") return send(res, 200, models.who(person));
    // no URL can be made of some addresses (`//`): thrown here, that would end the share for everybody
    const url = URL.parse(req.url ?? "/", "http://share");
    if (!url) return send(res, 400, {});
    if (url.pathname.startsWith("/live/")) return void models.request(req, res, url, person);
    // a connection of its own (here and for a socket): the server closes each after one answer without saying so, and
    // what Node's agent kept for the next would be lost on it
    const up = http.request(
      { agent: false, host: "127.0.0.1", port, method: req.method, path: req.url, headers: forwarded(req, person) },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.on("error", () => res.destroy()).pipe(res);
      },
    );
    const held = { req, session: person.session, run: mayRun(person), close: () => res.destroy() };
    open.add(held);
    res.once("close", () => {
      open.delete(held);
      up.destroy();
    });
    up.on("error", () => (res.headersSent ? res.destroy() : send(res, 502, {})));
    req.pipe(up);
  });

  front.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const person = signedIn(req);
    if (person && req.url?.startsWith("/live/socket?"))
      return models.upgrade(req, socket, head, new URL(req.url, "http://share"), person);
    // an event stream of the hub's live routes: what a request for it is asked, the socket is asked
    if (person && req.url?.startsWith("/live/events?"))
      return eventUpgrade(
        req,
        socket,
        head,
        (asked, res) => void models.request(asked, res, new URL(asked.url ?? "/", "http://share"), person),
      );
    // the server's sockets: its ops at `/`, and the results service's event stream
    if (!person || (req.url !== "/" && !req.url?.startsWith("/__paperboat/pbr/events?"))) return socket.destroy();
    const up = http.request({
      agent: false,
      host: "127.0.0.1",
      port,
      path: req.url,
      headers: { ...forwarded(req, person), connection: "Upgrade", upgrade: "websocket" },
    });
    const held = { req, session: person.session, run: mayRun(person), close: () => socket.destroy() };
    open.add(held);
    socket.once("close", () => {
      open.delete(held);
      up.destroy();
    });
    up.once("upgrade", (reply, server, extra) => {
      if (socket.destroyed) return server.destroy();
      socket.once("close", () => server.destroy());
      server.on("error", () => socket.destroy()).once("close", () => socket.destroy());
      const lines = ["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade"];
      for (const name of ["sec-websocket-accept", "sec-websocket-protocol"])
        if (reply.headers[name]) lines.push(`${name}: ${reply.headers[name]}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (extra.length) socket.write(extra);
      if (head.length) server.write(head);
      socket.pipe(server).pipe(socket);
    });
    up.once("response", () => socket.destroy()).once("error", () => socket.destroy());
    up.end();
  });

  return { port: frontPort, close };
}
