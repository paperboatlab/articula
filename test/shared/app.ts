// The Articula behind the front: the installed app's share/gateway.mjs, or a stand-in while this checkout has none.
import "../ownFolders.ts";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http, { type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";

export type Person = {
  session: string;
  actor: string;
  name: string;
  color: number;
  may?: May;
  role?: "host" | "guest";
};
/** What the host lets a person do, as Paperboat says it for each from 0.18.0 on. */
export type May = "edit" | "run";
type Grant = { execute: boolean };
type Authenticate = (req: IncomingMessage) => Person | undefined;
export type Share = { port: number; close(): void; standIn?: true };

/** `mountShared` as paperboat share calls it. ARTICULA_SHARE names another build's gateway.mjs, to try its branch. */
export async function mountArticula(root: string, grant: Grant, authenticate: Authenticate): Promise<Share> {
  const built = path.join(process.cwd(), "share/gateway.mjs");
  // with its source here, an unbuilt one fails to load: never the stand-in in its place
  const has = fs.existsSync(built) || fs.existsSync(path.join(process.cwd(), "share/gateway.ts"));
  const given = process.env.ARTICULA_SHARE ?? (has ? built : undefined);
  if (!given) return standIn(grant, authenticate);
  const share = await import(pathToFileURL(path.resolve(given)).href);
  return share.mountShared(root, grant, authenticate);
}

/** Only what signing in needs: nobody without a session, `live/access`, and a socket that opens. */
async function standIn(grant: Grant, authenticate: Authenticate): Promise<Share> {
  const sockets = new Set<Duplex>();
  const server = http.createServer((req, res) => {
    const person = authenticate(req);
    if (!person) res.writeHead(401).end();
    else if (req.url === "/live/access") {
      const { name, actor, color } = person;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name, actor, color, execute: grant.execute }));
    } else if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Articula stand-in</title>");
    } else res.writeHead(404).end();
  });
  server.on("upgrade", (req, socket) => {
    socket.on("error", () => socket.destroy());
    if (!authenticate(req)) return void socket.destroy();
    const accept = createHash("sha1")
      .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    standIn: true,
    port: (server.address() as AddressInfo).port,
    close() {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      server.close();
    },
  };
}
