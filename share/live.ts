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
import { socketOnly } from "@paperboatlab/ui/app-server";
import { readWithin, writeNew, writeWhole } from "@paperboatlab/ui/write-server";
import { WebSocketServer } from "ws";

/** `may`: what the host lets this person do, from a Paperboat that says it for each person (0.18.0 on). `role`: whether
 *  they are the one who shares. */
export type Person = {
  session: string;
  actor: string;
  name: string;
  color: number;
  may?: "edit" | "run";
  role?: "host" | "guest";
};

/** How long holds stand if the server never says it has finished. */
const HOLD_MS = 120_000;

const digestOf = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const hashOf = (text: string) => digestOf(text).slice(0, 32);

/** A write of the live text, as the server is told of it: the file from the hub's folder, what it held before and holds
 *  after, by digest, and whether all that was typed into it is from people who may run code. */
export type Wrote = { file: string; from: string; to: string; run: boolean };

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

/** Whether a request says its body is JSON, in any letter case and with or without parameters. */
const saysJson = (req: IncomingMessage) =>
  req.headers["content-type"]?.split(";")[0].trim().toLowerCase() === "application/json";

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
  /** Whether this person may run code. */
  mayRun: (person: Person) => boolean,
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
  // who may run code, by session: collab asks `may` with the person as it hands their request to a file
  const runs = new Map<string, boolean>();
  const live = serveLive<Person>({
    workspace: root,
    may(who, file) {
      runs.set(who.session, mayRun(who));
      try {
        return !!model(root, file);
      } catch {
        return false;
      }
    },
    open(opened, allowed, emit) {
      let file = opened,
        abs = model(root, file);
      // whether the text holds what somebody who may only edit typed and the file doesn't have yet
      let theirs = false;
      const document = liveFile({
        workspace: root,
        path: file,
        file: abs, // the host's own window writes it too: neither takes back what the other wrote
        read: () => bytesOf(root, file).toString("utf8"),
        write(text, unchanged) {
          const at = present(root, file);
          const check = () => {
            unchanged();
            // before the file changes, so that whoever reads it after has been told
            const name = path.relative(fs.realpathSync(root), at).split(path.sep).join("/");
            wrote?.({ file: name, from: digestOf(bytesOf(root, file)), to: digestOf(text), run: !theirs });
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
        moved(to: string) {
          file = to;
          abs = path.resolve(root, to); // whether it may be shared there is asked as it is read
          document.moved(to, abs);
        },
        handle: (scope, route, body) => {
          if (holds && !(route === "leave" && !body.flush)) return { status: 409, body: { busy: true } };
          const [was, version] = [theirs, document.head().version];
          if (route === "steps" && !runs.get(scope.actor)) theirs = true;
          const answer = document.handle(scope, route, body);
          if (document.head().saved) theirs = false;
          else if (document.head().version === version) theirs = was; // nothing of theirs was taken
          return answer;
        },
        refresh: () => {
          if (holds) return;
          document.refresh();
          if (document.head().saved) theirs = false;
        },
      };
    },
    sockets: new WebSocketServer({ noServer: true, maxPayload: 1 << 20 }),
  });
  /** Whether `file` is a name the hub's own files have, there now or not. */
  const ours = (file: unknown) => {
    try {
      return typeof file === "string" && !!hubPath(root, file);
    } catch {
      return false;
    }
  };
  /** What the server did to files, each path from the hub's root: `[from, to]` renamed or moved; with the trash's entry,
   *  `[from, null, entry]` went to the trash, `[from, to, entry]` came back from it and `[null, null, entry]` was deleted
   *  for good. `by`: who did that. Every window hears of each, so that one on such a file can follow it. */
  function moved(list: unknown, by?: unknown) {
    if (!Array.isArray(list)) return;
    const named = (file: unknown) => file === null || ours(file);
    const said = list.filter(
      (item): item is [string | null, string | null, string?] =>
        Array.isArray(item) &&
        named(item[0]) &&
        named(item[1]) &&
        (item.length === 2 ? item[0] !== null : item.length === 3 && typeof item[2] === "string" && !!item[2]),
    );
    // its live copy goes along, with what is typed into it and its history; in the trash it waits
    for (const [from, to, entry] of said) {
      if (entry === undefined) to !== null && live.moved(from!, to);
      else if (to !== null) live.restored(entry, to);
      else if (from !== null) live.trashed(from, entry);
      else live.deleted(entry);
    }
    if (said.length) live.tell(() => ({ type: "moved", moved: said, ...(typeof by === "string" && by && { by }) }));
  }
  const who = (person: Person) => ({
    name: person.name,
    actor: person.actor,
    color: person.color,
    execute: mayRun(person),
  });

  return {
    /** Who `person` is, as the gateway and a page ask it. */
    who,
    moved,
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
        if (socketOnly(res)) return;
        return void live.events(res, url.searchParams.get("window") ?? "", access);
      }
      // the host's own window renames and trashes by its own server, which says so here
      if (req.method === "POST" && route === "moved") {
        if (person.role !== "host") return send(res, 403, {});
        if (!saysJson(req)) return send(res, 415, {});
        try {
          moved((await json(req)).moved, person.name);
        } catch {
          return send(res, 400, {});
        }
        return send(res, 200, {});
      }
      if (req.method !== "POST" || !/^(join|steps|save|keep|leave|here)$/.test(route)) return send(res, 404, {});
      if (!saysJson(req)) return send(res, 415, {});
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
