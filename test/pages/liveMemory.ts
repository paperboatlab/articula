// A shared hub's live text in memory, for tests of src/live and of what draws into it: one ordered session per file, and
// each `window()` a page's connection to it. `await hub.settle()` delivers what is on the way.
import { FileTextSession } from "@paperboatlab/collab/client";
import { type Batch, matchesPosition, OrderedSession } from "@paperboatlab/collab/core";
import { TextPresenceRelay } from "@paperboatlab/collab/presence";
import type { Ask } from "@paperboatlab/collab/session";
import { fileText } from "@paperboatlab/collab/text";
import type { Link } from "../../src/live/types.ts";

type Frame = Record<string, unknown>;

export function memoryHub(files: Record<string, string>) {
  const documents = new Map(
    Object.entries(files).map(([path, text]) => [
      path,
      {
        order: new OrderedSession<unknown>({ workspace: "hub", document: path, session: path, allowed: () => true }),
        state: fileText.read(text),
      },
    ]),
  );
  const windows: { id: string; path: string; event(e: Frame): void; heard: Set<(frame?: Frame) => void> }[] = [];
  const jobs: (() => void)[] = [];
  const hushed = new Set<string>();
  const refused = new Map<string, string>();
  const before = new Map<string, () => Promise<void>>();
  const unjoined = new Map<string, Promise<void>>();

  // the host's own relay of carets and pointers
  const presence = new TextPresenceRelay((scope, event) => say(scope.document, event, scope.window));
  function file(path: string) {
    const found = documents.get(path);
    if (!found) throw new Error(`No file ${path} in the hub`);
    return found;
  }
  function say(path: string, event: Frame, except?: string) {
    for (const w of windows) if (w.path === path && w.id !== except) jobs.push(() => w.event({ path, ...event }));
  }

  return {
    /** The file as the host has it. */
    text: (path: string) => fileText.write(file(path).state),
    /** Every window hears that the file can't be written, and `why`; or, without it, that it is written again. */
    held(path: string, why?: string) {
      say(path, { type: why ? "live-held" : "live-saved", ...file(path).order.position, why });
    },
    /** The file replaced from outside with no steps to follow: every window reads it again. */
    replace(path: string, text: string) {
      const doc = file(path);
      doc.order.reset();
      doc.state = fileText.read(text);
      say(path, { type: "live-resync", ...doc.order.position, text });
    },
    window(path: string, name = "Mira", color = 1): Link {
      const doc = file(path);
      const id = `w${windows.length + 1}`;
      const scope = { workspace: "hub", document: path, actor: id, window: id };
      const ask: Ask = async (route, body) => {
        const at = () => ({ ...doc.order.position });
        if (route === "join") {
          await unjoined.get(path);
          return { status: 200, body: { ...at(), text: fileText.write(doc.state), saved: true } };
        }
        if (route === "save") {
          const first = before.get(path);
          before.delete(path);
          await first?.();
          // as the real host: a save of a version it is past isn't taken
          if (!matchesPosition(doc.order.position, body as Frame)) return { status: 409, body: {} };
        }
        const why = refused.get(path);
        if (route === "save") return { status: 200, body: { ...at(), saved: !why, ...(why ? { why } : {}) } };
        if (route !== "steps") return { status: 200, body: { saved: true, kept: true } };
        if (hushed.has(path)) return new Promise<never>(() => {});
        const request = JSON.parse(JSON.stringify(body)) as Batch<unknown>;
        const result = doc.order.submit(scope, request, (steps) => {
          for (const step of steps) doc.state = fileText.apply(doc.state, fileText.decode(step), "peer");
          return true;
        });
        if (result.kind === "behind") return { status: 409, body: result };
        if (result.kind === "accepted") {
          say(path, { type: "live-steps", ...at(), from: result.from, steps: request.steps }, id);
          say(path, { type: "live-saved", ...at() });
        }
        return { status: 200, body: at() };
      };
      const session = new FileTextSession({
        window: id,
        path,
        text: "",
        ask,
        connected: () => true,
        later: (fn) => jobs.push(fn),
      });
      const heard = new Set<(frame?: Frame) => void>();
      const event = (e: Frame) => {
        if (e.type !== "live-presence") return void session.event(e);
        for (const f of heard) f(e);
      };
      windows.push({ id, path, event, heard });
      session.start();
      return {
        session,
        socket: {
          listenPresence(fn) {
            heard.add(fn);
            return () => void heard.delete(fn);
          },
          publish(data) {
            presence.receive(doc.order, scope, { name, color }, doc.state.editor.doc.length, data);
            return true;
          },
        },
        close() {
          const at = windows.findIndex((w) => w.id === id);
          if (at >= 0) windows.splice(at, 1);
        },
      };
    },
    /** What is typed into `path` from now on gets no answer: it waits in its window. */
    hush: (path: string) => void hushed.add(path),
    /** A join of `path` from now on is answered once `first` is done. */
    holdJoins: (path: string, first: Promise<void>) => void unjoined.set(path, first),
    /** The next save of `path` is answered once `first` is done. */
    beforeSave: (path: string, first: () => Promise<void>) => void before.set(path, first),
    /** A save of `path` from now on fails for `why`; without one it goes through again. */
    refuse(path: string, why?: string) {
      if (why) refused.set(path, why);
      else refused.delete(path);
    },
    /** Delivers every request and event on the way. */
    async settle() {
      for (let i = 0; i < 100; i++) {
        await new Promise((done) => setTimeout(done, 0));
        if (!jobs.length) return;
        for (const job of jobs.splice(0)) job();
      }
      throw new Error("The hub did not settle");
    },
  };
}
