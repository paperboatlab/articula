#!/usr/bin/env node
// A stand-in for articula-server in shared mode: it answers 403 without the token, else says what it was sent. As the
// real one, it answers one request on a connection and says nothing of closing it: what comes on it next is lost.
// FAKE_UNGUARDED=1: a server from before shared mode, which answers anybody.
// FAKE_SLOW=<ms>: it listens at once and answers only that much later, as on a busy computer.
// FAKE_TAKEN=<port> FAKE_TAKEN_ONCE=<file>: the first start listens on <port>, which another program holds, and ends as
// the real server does when its port was taken; a later start listens where it is told.
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";

const told = Number(process.argv[process.argv.indexOf("--port") + 1]);
const once = process.env.FAKE_TAKEN_ONCE;
const port = once && !fs.existsSync(once) ? Number(process.env.FAKE_TAKEN) : told;
if (port !== told) fs.writeFileSync(once, "");
const guarded = (req) =>
  process.env.FAKE_UNGUARDED === "1" || req.headers["x-articula-shared"] === process.env.ARTICULA_SHARED_TOKEN;
const said = (req) => ({
  pid: process.pid,
  root: process.argv[2],
  run: process.env.ARTICULA_SHARED_RUN,
  hold: process.env.ARTICULA_HOLD_URL,
  writes: process.env.ARTICULA_LIVE_WRITES,
  token: process.env.ARTICULA_SHARED_TOKEN,
  url: req.url,
  headers: req.headers,
});

const ready = Date.now() + Number(process.env.FAKE_SLOW ?? 0);
const used = new WeakSet();
const gone = (socket) => used.has(socket) || (used.add(socket), false);
const server = http.createServer(async (req, res) => {
  if (gone(req.socket)) return req.socket.destroy();
  await new Promise((done) => setTimeout(done, ready - Date.now()));
  if (!guarded(req)) return res.writeHead(403).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(said(req)));
});
server.on("upgrade", (req, socket) => {
  if (gone(socket)) return socket.destroy();
  if (!guarded(req)) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const accept = createHash("sha1")
    .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.write(`${JSON.stringify(said(req))}\n`);
  socket.on("data", (chunk) => socket.write(chunk));
  socket.on("error", () => socket.destroy());
});
// as the real one says it, once it holds the port
server.listen(port, "127.0.0.1", () => console.log(`Articula server (articula/0) on ws://localhost:${port}`));
process.stdin.resume().on("end", () => process.exit(0));
