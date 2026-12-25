// The live text of a shared hub's models, under live/: what @paperboatlab/collab serves, with Articula's rules for which
// files it takes and how it writes them. This is the only writer of live text; the server only reads it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import { LIMIT, liveFile } from "@paperboatlab/collab/file";
import { hubPath } from "@paperboatlab/collab/hub";
import { serveLive } from "@paperboatlab/collab/serve";
import type { LiveRoute } from "@paperboatlab/collab/session";
import { readWithin, writeNew, writeWhole } from "@paperboatlab/ui/write-server";
import { WebSocketServer } from "ws";
import { type Hold, held } from "./held.ts";

export type Person = { session: string; actor: string; name: string; color: number };

/** How long holds stand if the server never says it has finished. */
const HOLD_MS = 120_000;

const digestOf = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const hashOf = (text: string) => digestOf(text).slice(0, 32);

/** A write of the live text, as the server is told of it: the file from the hub's folder, and what it held before and
 *  holds after, by digest. */
export type Wrote = { file: string; from: string; to: string };

/** Where a model of the hub that may be edited live is: a .mo file of the hub's own. */
function model(root: string, file: string) {
  if (!file.endsWith(".mo")) throw new Error(`Not a model: ${file}`);
  return hubPath(root, file);
}

/** The same, and there as a plain file, reached through no link. */
function present(root: string, file: string) {
  const at = model(root, file);
  const stat = fs.statSync(at);
  if (fs.realpathSync(at) !== at || !stat.isFile() || stat.size > LIMIT) throw new Error(`Not shared: ${file}`);
  return at;
}

/** A path as this system tells files apart: a Mac's and Windows's disks take `A` and `a` for one name. */
const named = (file: string) => {
  const name = file.normalize("NFC");
  return process.platform === "linux" ? name : name.toLowerCase();
};

/** What it holds: it is opened beneath the hub, and is the file at this path, not one a link leads to. */
function bytesOf(root: string, file: string) {
  const check = (is: string) => {
    if (named(is) !== named(file)) throw new Error(`Not shared: ${file}`);
  };
  return readWithin(root, present(root, file), { check });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

async function json(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * LIMIT) throw new Error("Too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function liveModels(
  root: string,
  execute: boolean,
  authenticate: (req: IncomingMessage) => Person | undefined,
  /** Told of each write just before it is made. */
  wrote?: (write: Wrote) => void,
) {
  // the server's ops that are writing files now: nothing here is read or written until the last is done
  let holds = 0,
    givenUp: NodeJS.Timeout | undefined;
  function release() {
    clearTimeout(givenUp);
    holds = 0;
  }
  const live = serveLive<Person>({
    workspace: root,
    may(_who, file) {
      try {
        return !!model(root, file);
      } catch {
        return false;
      }
    },
    open(file, allowed, emit) {
      const abs = model(root, file);
      let hold: Hold | undefined; // while a request is served
      const document = liveFile({
        workspace: root,
        path: file,
        read: () => bytesOf(root, file).toString("utf8"),
        write(text, unchanged) {
          const at = present(root, file);
          const check = () => {
            hold?.keep();
            unchanged();
            // before the file changes, so that whoever reads it after has been told
            const name = path.relative(fs.realpathSync(root), at).split(path.sep).join("/");
            wrote?.({ file: name, from: digestOf(bytesOf(root, file)), to: digestOf(text) });
            if (!hold?.stands()) throw new Error(`Not held: ${file}`);
          };
          writeWhole(at, text, { within: root, check });
        },
        keep(text) {
          const copy = path.join(root, ".paperboat/articula/recovery", hashOf(file), `${hashOf(text)}.mo`);
          try {
            writeNew(copy, text, { within: root });
          } catch {
            // kept before, or not at all: what is there says which
          }
          try {
            // a plain file of this very text, reached through no link
            return fs.realpathSync(copy) === copy && fs.readFileSync(copy, "utf8") === text;
          } catch {
            return false;
          }
        },
        allowed,
        emit,
      });
      return {
        ...document,
        handle: (scope, route, body) =>
          holds && !(route === "leave" && !body.flush)
            ? { status: 409, body: { busy: true } }
            : // the host's own window writes the file too: neither takes back what the other wrote
              held(abs, (now) => {
                hold = now;
                return document.handle(scope, route, body);
              }),
        refresh: () => {
          if (!holds) document.refresh();
        },
      };
    },
    sockets: new WebSocketServer({ noServer: true, maxPayload: 1 << 20 }),
  });
  const who = (person: Person) => ({ name: person.name, actor: person.actor, color: person.color, execute });

  return {
    /** Who `person` is, as the gateway and a page ask it. */
    who,
    /** The server is about to write files, or has: each `true` has its `false`. */
    hold(on: boolean) {
      holds = on ? holds + 1 : Math.max(0, holds - 1);
      clearTimeout(givenUp);
      if (holds) givenUp = setTimeout(release, HOLD_MS).unref();
    },
    /** The server is gone: it writes nothing any more. */
    release,
    /** A signed-in person's request under live/. */
    async request(req: IncomingMessage, res: ServerResponse, url: URL, person: Person) {
      const access = () => {
        const now = authenticate(req);
        return now?.session === person.session ? now : undefined;
      };
      const route = url.pathname.slice("/live/".length);
      if (req.method === "GET" && route === "access") return send(res, 200, who(person));
      if (req.method === "GET" && route === "events") {
        if (url.searchParams.get("actor") !== person.actor) return send(res, 403, {});
        return void live.events(res, url.searchParams.get("window") ?? "", access);
      }
      if (req.method !== "POST" || !/^(join|steps|save|keep|leave|here)$/.test(route)) return send(res, 404, {});
      try {
        const body = await json(req);
        const window = live.window(body.window, access);
        const answer = "refused" in window ? window.refused : window.post(route as LiveRoute, body);
        return send(res, answer.status, answer.body);
      } catch {
        return send(res, 400, {});
      }
    },
    /** `live/socket?window=`, of someone signed in. */
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL, person: Person) {
      live.upgrade(req, socket, head, url.searchParams.get("window") ?? "", person);
    },
    close() {
      release();
      live.close();
    },
  };
}
