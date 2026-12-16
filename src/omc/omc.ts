// The page's line to Articula's server: articula/0 over its WebSocket. One call is one omc expression; the server checks it
// against its allow-list and answers in order. Status pushes drive the top-bar chip.

import { heardServer, serverReplaced, watchServer, type ServerHello } from "@paperboatlab/ui/workspace";
import { docsUrl } from "../shell/docs.ts";

export type OmcState = "ready" | "checking" | "failed";
/** `mode`: how omc runs, native | podman | docker (#2); "" before it starts. `error`: why omc failed, in paperboatd's
 *  words (the server's, #268); none when the server itself went away. */
export type OmcStatus = { state: OmcState; version: string; mode?: string; error?: string };

/** One message omc streamed to the Console: the same shape the server's message cards use. */
export type OmcLog = {
  level: "error" | "warning" | "info";
  text: string;
  file?: string;
  line?: number;
  column?: number;
};

/** The server's `packages` push: the Modelica libraries a package change added or removed, the package, and where it
 *  started (paperboat's `from`: launcher, terminal, an app). */
export type LibraryChange = {
  added: { name: string; version: string }[];
  removed: { name: string; version: string }[];
  package: { name: string; version: string; was: string } | null;
  from: string;
};

type Reply = {
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  reason?: string;
  msg?: string;
  op?: string;
  stage?: string;
  fraction?: number;
  level?: OmcLog["level"];
  text?: string;
  file?: string;
  line?: number;
  column?: number;
} & Partial<OmcStatus>;
type Waiter = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  progress?: (stage: string, fraction: number) => void;
};

/** An op's arguments: anything but `id`, the message's own. */
export type OpArgs = Record<string, unknown> & { id?: never };

/** The two calls the store makes; tests give it a fake. */
export type OmcCalls = Pick<OmcClient, "call" | "op">;

export class OmcClient {
  status: OmcStatus = { state: "checking", version: "" };
  private readonly ws: WebSocket;
  private readonly url: string;
  private readonly waiting = new Map<number, Waiter>();
  private next = 1;
  private closing = false;
  private readonly open: Promise<void>;

  private readonly onStatus: (status: OmcStatus) => void;
  private logListener: ((message: OmcLog) => void) | undefined;
  private readonly settingsListeners = new Set<(raw: unknown) => void>();
  private readonly packageListeners = new Set<(change: LibraryChange) => void>();
  private readonly runtimeListeners = new Set<(event: unknown) => void>();
  /** The engine's last events, for a listener that comes after them: the server says what holds of the engine as the
   *  socket opens (julix#308), before the window that listens has mounted. */
  private runtimeHeard: unknown[] = [];
  private logBuffer: OmcLog[] = [];
  private logHistory: OmcLog[] = [];
  /** Who answers the server's port once this socket ended (the kit's watchServer): another server there, and the
   *  window says so (ServerGone). */
  private stopWatch: (() => void) | undefined;

  constructor(url: string, onStatus: (status: OmcStatus) => void = () => {}) {
    this.onStatus = onStatus;
    this.url = url;
    this.ws = new WebSocket(url);
    this.open = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener("error", () => reject(new Error(`no Articula server at ${url}`)), { once: true });
    });
    this.ws.addEventListener("message", (event) => this.receive(String(event.data)));
    this.ws.addEventListener("close", () => {
      for (const w of this.waiting.values()) w.reject(new Error("Articula's server went away"));
      this.waiting.clear();
      if (!this.closing) this.setStatus({ state: "failed", version: this.status.version });
      // the server went (its session stopped): this socket doesn't come back, and another server may take the port
      if (!this.closing && !serverReplaced(url)) this.stopWatch = watchServer(url);
    });
  }

  /** `fn` with settings.json as it is, each time it changes; returns stop. */
  onSettings(fn: (raw: unknown) => void): () => void {
    this.settingsListeners.add(fn);
    return () => void this.settingsListeners.delete(fn);
  }

  /** `fn` with each Modelica library installed, updated or removed anywhere (paperboat#258); returns stop. */
  onPackages(fn: (change: LibraryChange) => void): () => void {
    this.packageListeners.add(fn);
    return () => void this.packageListeners.delete(fn);
  }

  /** `fn` with each event of the engine the server passes on (paperboatd's: Podman starting or failed, its machine
   *  missing, a lease run natively; paperboat#663), as paperboatd sent it, those that came before first; returns
   *  stop. */
  onRuntime(fn: (event: unknown) => void): () => void {
    for (const event of this.runtimeHeard) fn(event);
    this.runtimeListeners.add(fn);
    return () => void this.runtimeListeners.delete(fn);
  }

  // omc's answer as text (`true`, `"…"`, `{…}`); rejects with omc's or the server's words.
  async call(expr: string): Promise<string> {
    return String(await this.send({ op: "omc", expr }));
  }

  // One of Articula's own articula/0 ops (open, save, icon, set_icon, generate, simulate); `progress`
  // hears the server's {op: "progress"} pushes for this call. `id` is the message's own (the reply is matched by
  // it), so no op takes an argument of that name (articula#236: the trash's entry, an example).
  async op<T = unknown>(
    op: string,
    args: OpArgs = {},
    progress?: (stage: string, fraction: number) => void,
  ): Promise<T> {
    if ("id" in args) throw new TypeError(`${op}: "id" is the message's own, name the argument`);
    return (await this.send({ op, ...args }, progress)) as T;
  }

  private async send(message: Record<string, unknown>, progress?: Waiter["progress"]): Promise<unknown> {
    await this.open;
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, progress });
      this.ws.send(JSON.stringify({ ...message, id })); // last: nothing in the message can stand for it
    });
  }

  /**
   * Stop a running simulation (its compile or its executable). It goes on a connection of its
   * own: this one waits for the run's reply, and the server answers one message at a time per connection.
   */
  cancel(): Promise<void> {
    if (serverReplaced(this.url)) return Promise.resolve(); // another server's port now: nothing of ours to stop
    return new Promise((resolve) => {
      const side = new WebSocket(this.url);
      const done = () => (side.close(), resolve());
      // its server's hello first: the cancel goes to the server the page came from only
      let asked = false;
      side.onmessage = (event) => {
        const m = JSON.parse(String(event.data)) as { id?: unknown; type?: unknown };
        if (!asked) {
          asked = true;
          if (m.type === "server" && typeof m.id === "string" && !heardServer(this.url, m.id)) return done();
          side.send(JSON.stringify({ id: 0, op: "cancel" }));
          if (m.type === "server") return;
        }
        if (m.id === 0) done();
      };
      side.onerror = done;
      setTimeout(done, 5000);
    });
  }

  /** omc's drained messages, streamed by the server as they happen. */
  onLog(fn: (message: OmcLog) => void): void {
    this.logListener = fn;
    for (const message of this.logBuffer) fn(message);
    this.logBuffer = [];
  }

  /** The last 200 messages, for the splash's Show log (the Console has them all). */
  history(): OmcLog[] {
    return this.logHistory;
  }

  close(): void {
    this.closing = true;
    this.stopWatch?.();
    this.ws.close();
  }

  private receive(text: string): void {
    let msg: Reply;
    try {
      msg = JSON.parse(text) as Reply;
    } catch {
      return;
    }
    const hello = msg as unknown as Partial<ServerHello>;
    if (hello.type === "server") {
      // who the server is, first (the kit's ServerHello)
      if (typeof hello.id === "string" && !heardServer(this.url, hello.id)) this.close();
      return;
    }
    if (msg.op === "status" && msg.state) {
      this.setStatus({
        state: msg.state,
        version: msg.version ?? "",
        mode: msg.mode ?? "",
        ...(msg.state === "failed" && msg.error ? { error: msg.error } : {}),
      });
      return;
    }
    if (msg.op === "settings" && msg.id === undefined) {
      // settings.json changed (any app, the Launcher, a hand edit)
      for (const l of this.settingsListeners) l((msg as { settings?: unknown }).settings);
      return;
    }
    if (msg.op === "packages" && msg.id === undefined) {
      // a library installed or removed anywhere (paperboat#258)
      for (const l of this.packageListeners) l(msg as unknown as LibraryChange);
      return;
    }
    if (msg.op === "runtime" && msg.id === undefined) {
      // the engine's news (paperboat#663), also each line of the machine being made
      const event = (msg as { event?: unknown }).event;
      // not the lines: they go to the page that asked for the machine, which listens already
      if ((event as { event?: unknown } | undefined)?.event !== "machine.progress")
        this.runtimeHeard = [...this.runtimeHeard.slice(-19), event];
      for (const l of this.runtimeListeners) l(event);
      return;
    }
    if (msg.op === "log" && msg.text !== undefined) {
      const log: OmcLog = {
        level: msg.level ?? "info",
        text: msg.text,
        ...(msg.file ? { file: msg.file } : {}),
        ...(msg.line !== undefined ? { line: msg.line } : {}),
        ...(msg.column !== undefined ? { column: msg.column } : {}),
      };
      this.logHistory = [...this.logHistory.slice(-199), log];
      if (this.logListener) this.logListener(log);
      else if (this.logBuffer.length < 500) this.logBuffer.push(log); // before the panel subscribes
      return;
    }
    const waiter = msg.id === undefined ? undefined : this.waiting.get(msg.id);
    if (!waiter || msg.id === undefined) return;
    if (msg.op === "progress") {
      waiter.progress?.(msg.stage ?? "", msg.fraction ?? 0);
      return;
    }
    this.waiting.delete(msg.id);
    if (msg.ok) waiter.resolve(msg.result ?? "");
    // `reason`: a refusal undo in Files reads (taken, missing, trash-gone, refused: paperboat-ui#205); `msg`: its
    // message in the catalogue (src/messages.ts), whose page in the docs a toast's Learn more opens
    else
      waiter.reject(
        Object.assign(
          new Error(msg.error ?? "omc call failed"),
          msg.reason ? { reason: msg.reason } : {},
          msg.msg ? { id: msg.msg, help: docsUrl(msg.msg) } : {},
        ),
      );
  }

  // Every omc call flips the server's state to checking and back: say "checking" only for a call that
  // lasts, so a page load's hundreds of quick calls don't redraw the window twice each.
  private pending: ReturnType<typeof setTimeout> | undefined;
  private shown = "";
  private setStatus(status: OmcStatus): void {
    this.status = status;
    clearTimeout(this.pending);
    const say = () => {
      const key = `${status.state}|${status.version}|${status.mode ?? ""}|${status.error ?? ""}`;
      if (key !== this.shown) (this.shown = key), this.onStatus(status);
    };
    if (status.state === "checking" && this.shown) this.pending = setTimeout(say, 400);
    else say();
  }
}

// The top bar's chip: `omc 1.27.0 · ready`.
export function chip(status: OmcStatus): string {
  const version = /\d+\.\d+\.\d+/.exec(status.version)?.[0];
  // a container says so: `omc 1.27.1 · ready · podman`
  const where = status.mode && status.mode !== "native" ? ` · ${status.mode}` : "";
  return `omc${version ? ` ${version}` : ""} · ${status.state}${where}`;
}
