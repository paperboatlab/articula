// A shared hub's live text in memory, for tests of src/live and of what draws into it: one ordered session per file, and
// each `window()` a page's connection to it. `await hub.settle()` delivers what is on the way.
import { type ChangeSet, Transaction } from "@codemirror/state";
import { type Code, type CodeChange, code } from "@paperboatlab/collab/code";
import { type Batch, OrderedSession } from "@paperboatlab/collab/core";
import { type Adapter, type Ask, DocumentSession } from "@paperboatlab/collab/session";
import type { Link } from "../../src/live/types.ts";

type FileText = Code & { delta?: ChangeSet };
const plain = code();
/** collab's code text, saying which of the others' changes made it (`delta`), as its file text does. */
const applyBatch = (state: FileText, ops: readonly CodeChange[], origin: "local" | "peer") =>
  ops.reduce<FileText>((next, op) => apply(next, op, origin), { ...state, delta: undefined });
const adapter: Adapter<FileText, CodeChange> = { ...plain, apply, applyBatch };
function apply(state: FileText, op: CodeChange, origin: "local" | "peer"): FileText {
  const next = plain.apply(state, op, origin);
  if (origin !== "peer") return { ...next, delta: undefined };
  const changes = op instanceof Transaction ? op.changes : op;
  return { ...next, delta: state.delta ? state.delta.compose(changes) : changes };
}

type Frame = Record<string, unknown>;

export function memoryHub(files: Record<string, string>) {
  const documents = new Map(
    Object.entries(files).map(([path, text]) => [
      path,
      {
        order: new OrderedSession<unknown>({ workspace: "hub", document: path, session: path, allowed: () => true }),
        state: adapter.read(text),
      },
    ]),
  );
  const windows: { id: string; path: string; event(e: Frame): void; heard: Set<(frame?: Frame) => void> }[] = [];
  const jobs: (() => void)[] = [];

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
    text: (path: string) => adapter.write(file(path).state),
    /** The file replaced from outside with no steps to follow: every window reads it again. */
    replace(path: string, text: string) {
      const doc = file(path);
      doc.order.reset();
      doc.state = adapter.read(text);
      say(path, { type: "live-resync", ...doc.order.position, text });
    },
    window(path: string, name = "Mira", color = 1): Link {
      const doc = file(path);
      const id = `w${windows.length + 1}`;
      const scope = { workspace: "hub", document: path, actor: id, window: id };
      const ask: Ask = async (route, body) => {
        const at = () => ({ ...doc.order.position });
        if (route === "join") return { status: 200, body: { ...at(), text: adapter.write(doc.state), saved: true } };
        if (route === "save") return { status: 200, body: { ...at(), saved: true } };
        if (route !== "steps") return { status: 200, body: { saved: true, kept: true } };
        const request = JSON.parse(JSON.stringify(body)) as Batch<unknown>;
        const result = doc.order.submit(scope, request, (steps) => {
          doc.state = applyBatch(
            doc.state,
            steps.map((s) => adapter.decode(s)),
            "peer",
          );
          return true;
        });
        if (result.kind === "behind") return { status: 409, body: result };
        if (result.kind === "accepted") {
          say(path, { type: "live-steps", ...at(), from: result.from, steps: request.steps }, id);
          say(path, { type: "live-saved", ...at() });
        }
        return { status: 200, body: at() };
      };
      const session = new DocumentSession(
        { window: id, path, text: "", ask, connected: () => true, later: (fn) => jobs.push(fn) },
        adapter,
      );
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
            say(path, { ...data, type: "live-presence", by: id, name, color }, id);
            return true;
          },
        },
        close() {
          const at = windows.findIndex((w) => w.id === id);
          if (at >= 0) windows.splice(at, 1);
        },
      };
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
