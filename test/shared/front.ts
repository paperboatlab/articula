// A stand-in for `paperboat share` in front of Articula: the kit's sign-in page, one session per person, and
// requests and upgrades forwarded with what paperboat's gateway gives an app (its apps/share/src/gateway.ts, as for
// Julix): the same headers both ways, so nothing passes here that the real one would drop.
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { people } from "@paperboatlab/collab/presence";
import { sendSignInPage } from "@paperboatlab/ui/sign-in-server";
import { type May, mountArticula, type Person } from "./app.ts";

const hub = "furuta";
const base = `/h/${hub}`;
const app = `${base}/articula`;
const cookie = `pb_${hub}`;
const host = "127.0.0.1";

export interface Front {
  origin: string;
  /** Articula's address for the hub's people. */
  url: string;
  /** This run's developer code. */
  code: string;
  /** The host says what `name` may do, while they are in: what they have open ends at once, as paperboat's gateway ends
   *  it, and for `away` ms nothing of theirs gets through. */
  say(name: string, may: May, away?: number): void;
  /** `by` takes `name` out of the hub: what they have open ends, and what they ask from then on is answered with who
   *  did it, as paperboat's gateway answers (0.18). */
  takeOut(name: string, by: string): void;
  /** Articula's own port behind the front, and the headers the gateway gives a request of `name`'s: for a test that
   *  speaks to it directly. */
  behind(name: string): { port: number; headers: Record<string, string> };
  close(): Promise<void>;
}

const pick = (headers: IncomingHttpHeaders, keys: string[]) =>
  Object.fromEntries(keys.flatMap((key) => (headers[key] === undefined ? [] : [[key, headers[key]]])));

/** Someone signed in: `ends` closes what they have open through the front, `windows` is the file each of theirs shows,
 *  `back` the time until which nothing of theirs gets through. */
type Signed = Person & {
  ends: Set<() => void>;
  windows: Map<string, { path: string | null; seen: number }>;
  back?: number;
};

/** Resolves when the server has answered a question only omc can, whatever the answer. `headers` are a signed-in
 *  person's, as the gateway gives them. */
async function omcAnswers(port: number, headers: Record<string, string>) {
  // Node's WebSocket takes headers, which its type (the browser's) doesn't know
  const socket = new WebSocket(`ws://${host}:${port}/`, { headers } as never);
  let timer: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("omc has not answered in 45 s")), 45_000);
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, op: "omc", expr: "getVersion()" }));
      socket.onmessage = (e) => {
        if (JSON.parse(String(e.data)).id === 1) resolve();
      };
      socket.onclose = () => reject(new Error("Articula's server closed the socket before omc answered"));
    });
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}

/** The hub `root` shared as "Furuta Lab". Only in a sandbox: the app reads this computer's Paperboat data. `execute` is
 *  the share's one word for everybody; `may` what each person may, as a newer Paperboat says it (else it says nothing);
 *  `sharer` the name of who the share takes for the one who shares. */
export async function startFront(
  root: string,
  { execute = false, port = 0, may = (_name: string): May | undefined => undefined, sharer = "" } = {},
): Promise<Front> {
  if (spawnSync(path.join(process.cwd(), "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0)
    throw new Error("not in a sandbox: run scripts/test-shared.sh");
  const token = randomBytes(32).toString("hex");
  const code = [...randomBytes(25)].map((b) => (b % 36).toString(36)).join("");
  // by the cookie each holds
  const sessions = new Map<string, Signed>();
  const takenOut = new Map<string, string>(); // by the cookie they held: who did it
  let colors = 0;

  const share = await mountArticula(root, { execute }, (req) => {
    const id = req.headers["x-paperboat-session-id"];
    if (req.headers["x-paperboat-gateway"] !== token || req.headers["x-paperboat-hub-id"] !== hub) return;
    for (const { session, actor, name, color, may } of sessions.values())
      if (session === id) return { session, actor, name, color, may, role: name === sharer ? "host" : "guest" };
  });
  const open = await fetch(`http://${host}:${share.port}/access`, { redirect: "manual" });
  await open.body?.cancel();
  if (open.status !== 401) {
    share.close();
    throw new Error(`Articula must require shared hub sign-in, and answered ${open.status}`);
  }

  // the server starts omc as soon as it is up, and a computer's first start takes longer than a page waits for its
  // answers: nobody signs in until omc has answered
  if (!share.standIn) {
    const id = randomBytes(32).toString("hex");
    sessions.set(id, { session: id, actor: id, name: "Harness", color: 1, ends: new Set(), windows: new Map() });
    try {
      await omcAnswers(share.port, {
        "X-Paperboat-Gateway": token,
        "X-Paperboat-Hub-Id": hub,
        "X-Paperboat-Session-Id": id,
      });
    } catch (e) {
      share.close();
      throw e;
    } finally {
      sessions.delete(id);
    }
  }

  const server = http.createServer();
  server.listen(port, host);
  await once(server, "listening");
  const at = `${host}:${(server.address() as AddressInfo).port}`;
  const origin = `http://${at}`;

  const sessionOf = (req: IncomingMessage) => {
    const key =
      req.headers.cookie
        ?.split(/;\s*/)
        .find((c) => c.startsWith(`${cookie}=`))
        ?.slice(cookie.length + 1) ?? "";
    return { key, person: sessions.get(key) };
  };
  function signOut(key: string) {
    const person = sessions.get(key);
    sessions.delete(key);
    for (const end of person?.ends ?? []) end();
  }
  const signInPage = (res: ServerResponse, next: string, codeError?: string) =>
    sendSignInPage(res, {
      headers: { "referrer-policy": "same-origin" },
      hubName: "Furuta Lab",
      action: `${base}/auth/sign-in`,
      next,
      codeError,
    });
  const toApp = (next: string | null) => (next?.startsWith(`${app}/`) ? next : `${app}/`);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const read = req.method === "GET" || req.method === "HEAD";
    if (req.headers.host !== at || ((req.headers.origin !== undefined || !read) && req.headers.origin !== origin))
      return void res.writeHead(403).end();
    const url = new URL(req.url ?? "/", origin);
    const { key, person } = sessionOf(req);
    const setCookie = (value: string) =>
      res.setHeader("Set-Cookie", `${cookie}=${value}; HttpOnly; SameSite=Lax; Path=${base}/`);
    if (url.pathname === `${base}/auth/sign-in` && req.method === "POST") {
      let body = "";
      for await (const part of req) body += part;
      const form = new URLSearchParams(body);
      const name = form.get("name")?.trim();
      if (!name || form.get("code")?.trim() !== code)
        return signInPage(res, toApp(form.get("next")), "Check your developer code.");
      signOut(key);
      const fresh = randomBytes(32).toString("hex");
      const [session, actor] = [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")];
      const color = 1 + (colors++ % 5);
      sessions.set(fresh, { session, actor, name, color, may: may(name), ends: new Set(), windows: new Map() });
      setCookie(fresh);
      return void res.writeHead(303, { location: toApp(form.get("next")) }).end();
    }
    if (url.pathname === `${base}/auth/sign-out` && req.method === "POST") {
      signOut(key);
      setCookie("; Max-Age=0");
      return void res.writeHead(303, { location: `${base}/auth/sign-in` }).end();
    }
    if (!person) {
      const by = takenOut.get(key);
      if (by !== undefined)
        return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ gone: { by } }));
      if (!read || !req.headers.accept?.includes("text/html")) return void res.writeHead(401).end();
      return signInPage(res, toApp(url.pathname + url.search));
    }
    if ((person.back ?? 0) > Date.now()) return void res.destroy();
    // where each window is, and who else is in the hub
    if (url.pathname === `${base}/auth/workspace` && req.method === "POST") {
      let body = "";
      for await (const part of req) body += part;
      const form = new URLSearchParams(body);
      const [id, document] = [form.get("window") ?? "", form.get("path") || null];
      const now = Date.now();
      if (form.has("leave")) person.windows.delete(id);
      else person.windows.set(id, { path: document, seen: now });
      const all = [...sessions.values()];
      const others = people(
        { actor: person.actor, document },
        all.flatMap(({ actor, name, windows }) =>
          [...windows.values()].map(({ path, seen }) => ({
            ...{ actor, name, documents: [path] },
            ...{ online: now - seen <= 12_000, lostAt: seen + 12_000 },
          })),
        ),
        () => true,
      );
      const color = (actor: string) => all.find((p) => p.actor === actor)!.color;
      const apps = [{ name: "articula", label: "Articula", opens: ["mo", "fmu"] }];
      const seen = others.map((p) => ({ ...p, color: color(p.actor) }));
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ id: hub, name: "Furuta Lab", apps, scripts: [], people: seen }));
    }
    if (url.pathname === app) return void res.writeHead(303, { location: `${app}/${url.search}` }).end();
    if (!url.pathname.startsWith(`${app}/`)) return void res.writeHead(404).end();
    const upstream = http.request(
      {
        host,
        port: share.port,
        method: req.method,
        path: url.pathname.slice(app.length) + url.search,
        headers: {
          ...pick(req.headers, [
            "content-type",
            "content-length",
            "accept",
            "range",
            "x-paperboat-page",
            "x-paperboat-server",
            "if-none-match",
          ]),
          "X-Paperboat-Gateway": token,
          "X-Paperboat-Hub-Id": hub,
          "X-Paperboat-Hub-Name": encodeURIComponent("Furuta Lab"),
          "X-Paperboat-Base": app,
          "X-Paperboat-Hub-Base": base,
          "X-Paperboat-Session-Id": person.session,
          "X-Paperboat-Person-Id": person.actor,
          "X-Paperboat-Person-Name": encodeURIComponent(person.name),
          "X-Paperboat-Person-Color": String(person.color),
          Origin: `http://${host}:${share.port}`,
        },
      },
      (reply) => {
        res.writeHead(
          reply.statusCode ?? 502,
          pick(reply.headers, [
            "content-type",
            "content-length",
            "content-encoding",
            "content-range",
            "content-disposition",
            "content-security-policy",
            "x-paperboat-msg",
            "x-paperboat-server",
            "x-frame-options",
          ]),
        );
        reply.on("error", () => res.destroy()).pipe(res);
      },
    );
    const end = () => {
      upstream.destroy();
      res.destroy();
    };
    person.ends.add(end);
    res.once("close", () => {
      person.ends.delete(end);
      upstream.destroy();
    });
    upstream.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    req.pipe(upstream);
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    const { person } = sessionOf(req);
    const inApp = req.url?.startsWith(`${app}/`) ? req.url.slice(app.length) : "";
    // the server's ops, the live socket, and the event streams, which are read over sockets
    const forwarded =
      inApp === "/" ||
      /^\/live\/socket\?window=[a-f0-9-]{36}$/.test(inApp) ||
      /^\/(live\/events|__paperboat\/pbr\/events)\?/.test(inApp);
    if (!person || !forwarded || req.headers.host !== at || req.headers.origin !== origin) return void socket.destroy();
    if ((person.back ?? 0) > Date.now()) return void socket.destroy();
    const upstream = http.request({
      host,
      port: share.port,
      path: inApp,
      headers: {
        ...pick(req.headers, ["sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol"]),
        Connection: "Upgrade",
        Upgrade: "websocket",
        Origin: `http://${host}:${share.port}`,
        "X-Paperboat-Gateway": token,
        "X-Paperboat-Hub-Id": hub,
        "X-Paperboat-Session-Id": person.session,
      },
    });
    const end = () => {
      person.ends.delete(end);
      socket.destroy();
      upstream.destroy();
    };
    person.ends.add(end);
    socket.once("close", end);
    upstream.once("upgrade", (reply, up, extra) => {
      if (socket.destroyed) return void up.destroy();
      socket.once("close", () => up.destroy());
      up.once("close", end).on("error", end);
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${reply.headers["sec-websocket-accept"]}\r\n\r\n`,
      );
      if (extra.length) socket.write(extra);
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    upstream.once("error", end).once("response", end).end();
  }

  server.on("request", (req, res) => void handle(req, res).catch(() => res.destroy()));
  server.on("upgrade", upgrade);
  const named = (name: string) => [...sessions.values()].filter((p) => p.name === name);
  return {
    origin,
    url: `${origin}${app}/`,
    code,
    say(name, may, away = 0) {
      for (const person of named(name)) {
        person.may = may;
        person.back = Date.now() + away;
        for (const end of [...person.ends]) end();
      }
    },
    takeOut(name, by) {
      for (const [key, person] of sessions)
        if (person.name === name) {
          takenOut.set(key, by);
          signOut(key);
        }
    },
    behind(name) {
      const [person] = named(name);
      const headers = {
        "X-Paperboat-Gateway": token,
        "X-Paperboat-Hub-Id": hub,
        "X-Paperboat-Session-Id": person!.session,
      };
      return { port: share.port, headers };
    },
    async close() {
      for (const key of [...sessions.keys()]) signOut(key);
      server.closeAllConnections();
      server.close();
      share.close();
    },
  };
}
