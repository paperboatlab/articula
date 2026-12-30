// The page's line to Articula's server: articula/0 over its WebSocket. One call is one omc expression; the server checks it
// against its allow-list and answers in order. Status pushes drive the top-bar chip.

import type { BoardNews } from "@paperboatlab/ui/board";
import { heardServer, serverReplaced, watchServer, type ServerHello } from "@paperboatlab/ui/workspace";
import { say } from "../messages.ts";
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

/** An installed Modelica library, with the versions there are of it. */
export type InstalledLibrary = { name: string; versions: string[] };

/** The server's `packages` push: the Modelica libraries a package change added or removed, the package, and where it
 *  started (paperboat's `from`: launcher, terminal, an app). */
export type LibraryChange = {
  added: { name: string; version: string }[];
  removed: { name: string; version: string }[];
  package: { name: string; version: string; was: string } | null;
  from: string;
};

/** The server's `files` push: another page's step in Files, or its new model or copy (#639). `by`: who, "" on the
 *  desktop. `gone`: each file or folder that isn't where it was, and `to` where it is now; without it, in the trash. */
export type FilesNews = { by: string; gone: { file: string; to?: string }[] };

type Reply = {
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  reason?: string;
  msg?: string;
  op?: string;
  workspace?: OpenPlace;
  stage?: string;
  fraction?: number;
  said?: OmcLog[];
  time?: number;
  level?: OmcLog["level"];
  text?: string;
  file?: string;
  line?: number;
  column?: number;
} & Partial<OmcStatus>;
/** Hears the server's {op: "progress"} pushes for a call: its stage, how much of the work, and of a simulation what its
 *  program says since the last one, and the time it has reached. */
type Progress = (stage: string, fraction: number, said?: OmcLog[], time?: number) => void;
type Waiter = {
  op: string;
  /** What it asks for: the op, or the function of an expression (`checkModel`). */
  what: string;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  progress?: Progress;
  /** An export's, by which it is stopped (stopExport). */
  job?: string;
};

/** A shared hub's simulation, one at a time, as each of its pages hears it (server/src/runs.hpp); the desktop has
 *  none. `mine`: this page's person runs it. `seconds`: how long it has gone, only while it does. */
export type SharedRun = {
  n: number;
  model: string;
  /** The model's file: another one may have a model of its name. */
  file?: string;
  stop: number;
  stage: "starting" | "compiling" | "simulating" | "reading" | "done" | "failed" | "cancelled";
  who: { name: string; color: number };
  mine: boolean;
  seconds?: number;
  /** The time it has reached, once it simulates. */
  time?: number;
  error?: string;
  stoppedBy?: { name: string; color: number };
};

/** A run that the server keeps (server/src/kept.hpp): the newest 20 of each model, until the folder is closed, and those that
 *  are pinned, which stay with the folder. */
export type KeptRun = {
  /** Its number, the next of its model. */
  run: number;
  /** When it began, in ms since 1970, and how long it took. */
  at: number;
  ms: number;
  start: number;
  stop: number;
  /** 0: it stopped before its first row, and has nothing to plot. */
  rows: number;
  /** The parameters it had otherwise than the model. */
  over: Record<string, number | boolean>;
  /** What the model's own parameters had in it, by name. */
  values?: Record<string, number | boolean | string>;
  /** Of `over`, those that a person set for this run alone: the others came from its setup. */
  hand?: string[];
  pinned?: boolean;
  /** Which version of the model it ran: another one after an edit, but not after a block was only moved. */
  version?: string;
  failure?: { kind: string; time?: number };
  /** Its results file, where the results service has it: absent until the server has written it. */
  results?: { root: string; path: string };
  /** That file is still to be written: only the window that ran it has its curves meanwhile. */
  writing?: boolean;
  /** Why it has none, and can't be pinned, exported or opened by another window. */
  unwritten?: string;
  /** Who ran it, in a shared hub, and whether that is this page's person. */
  who?: { name: string; color: number };
  mine?: boolean;
};

/** The runs that the server keeps of a model, the oldest first, and the number its next one gets. `model`: its name, as
 *  they go by its file; none without a run. */
export type KeptRuns = { model?: string; runs: KeptRun[]; next: number };

/** Whether a shared run is over. */
export const runEnded = (run: SharedRun) => ["done", "failed", "cancelled"].includes(run.stage);

/** The folder or hub the server has open, as its `workspace` op says it (no root: none, the Start page). */
export type OpenPlace = { kind: string | null; root?: string; name?: string };

/** The server's refusals to evaluate the folder's code: until it is allowed, or for a guest who may not run it. */
const HELD = new Set(["articula.msg.code-not-run", "articula.msg.needs-run"]);

/** `e` is such a refusal: nothing is wrong with the model. */
export const isHeld = (e: unknown) => HELD.has((e as { id?: string } | null)?.id ?? "");

/** `e` says that omc holds another file's class of that name: it has one of each. */
export const isOtherFile = (e: unknown) => (e as { id?: string } | null)?.id === "articula.msg.other-file";

/** The refusals the line above the diagram answers (shell/codeNotice.tsx): held code, and a save nobody asked for over a
 *  file that changed outside. */
const SAID_ABOVE = new Set([...HELD, "articula.msg.changed-outside"]);

/** The ops after which what was held back of the folder's code may no longer be. */
const ALLOWS = new Set(["allow_code", "catch_up", "export", "open", "save", "simulate", "transfer"]);

/** The ops that may switch the open folder or hub. */
const MOVES = new Set(["open", "open_folder", "connect", "close_workspace"]);

/** Whose class an expression edits: the model, and the file this window read it from. */
export type Of = { model: string; from?: string };

/** An op's arguments: anything but `id`, the message's own. */
export type OpArgs = Record<string, unknown> & { id?: never };

/** The two calls the store makes; tests give it a fake. */
export type OmcCalls = Pick<OmcClient, "call" | "op">;

/** A reply that refuses, as an error. `reason`: a refusal undo in Files reads (taken, missing, trash-gone, refused:
 *  paperboat-ui#205); `msg`: its message in the catalogue (src/messages.ts), whose page in the docs a toast's Learn
 *  more opens. */
const refusal = (msg: Reply) =>
  Object.assign(
    new Error(msg.error ?? "omc call failed"),
    msg.reason ? { reason: msg.reason } : {},
    msg.msg ? { id: msg.msg, help: docsUrl(msg.msg) } : {},
  );

/** `calls` for a class that is read over several requests: each that names it names its file as well, as another window
 *  may have its own file's class of that name loaded in between. `other`: the refusal that said so, also one that whoever
 *  asked took for an answer that is missing. */
export function ofFile(omc: OmcCalls, { model, from }: Of): { calls: OmcCalls; other: () => Error | undefined } {
  let other: Error | undefined;
  const heard = <T>(answer: Promise<T>) =>
    answer.catch((e: Error) => {
      if (isOtherFile(e)) other = e;
      throw e;
    });
  return {
    calls: {
      call: (expr) => heard(omc.call(expr, from && expr.includes(model) ? { model, from } : undefined)),
      op: (name, args, progress) =>
        heard(omc.op(name, from && args?.class === model ? { ...args, model, from } : args, progress)),
    },
    other: () => other,
  };
}

/** A request the server can no longer answer. */
const GONE = "Articula's server went away";

export class OmcClient {
  status: OmcStatus = { state: "checking", version: "" };
  /** The socket in use: none while one that was let go is not replaced yet. */
  private ws: WebSocket | undefined;
  /** A shared hub's page, whose socket opens again when it is lost; the desktop's never does. */
  private readonly rejoins: boolean;
  /** Lost and not back yet: nothing is sent. */
  private cut = false;
  /** A shared hub's page: the hub says nothing (hubSilent). */
  private silent = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly lineListeners = new Set<(up: boolean) => void>();
  private readonly url: string;
  private readonly waiting = new Map<number, Waiter>();
  /** Who waits for the line to be quiet (`quiet`). */
  private readonly idle = new Set<() => void>();
  /** Answers asked for before anybody wanted them (`ahead`), each for the first `op` of its name. */
  private readonly early = new Map<string, Promise<unknown>>();
  private next = 1;
  /** Readings of the library that go on (`readLibrary`). */
  private unasked = 0;
  private closing = false;
  /** The root of the folder or hub this window is on ("": the Start page), which every request names: the server reads
   *  and writes nothing for another. Unknown until the server first says which is open. */
  private on: string | undefined;
  /** Switches this window has asked for and not heard of yet. */
  private moving = 0;
  private elsewhere: OpenPlace | null = null;
  private readonly elsewhereListeners = new Set<(open: OpenPlace | null) => void>();
  private open: Promise<void>;

  private readonly onStatus: (status: OmcStatus) => void;
  private logListener: ((message: OmcLog) => void) | undefined;
  private readonly settingsListeners = new Set<(raw: unknown) => void>();
  private readonly codeListeners = new Set<(refused: boolean) => void>();
  /** What was refused while the folder's code was held. Once one of them is done, it isn't held any more. */
  private readonly held = new Set<string>();
  private readonly packageListeners = new Set<(change: LibraryChange) => void>();
  private readonly partsListeners = new Set<() => void>();
  private readonly filesListeners = new Set<(news: FilesNews) => void>();
  private readonly runtimeListeners = new Set<(event: unknown) => void>();
  private readonly runListeners = new Set<(run: SharedRun) => void>();
  private readonly boardListeners = new Set<BoardNews>();
  /** The id of the open hub while `paperboat share` shares it, else null. The server says it as the socket opens and
   *  as it changes, so whoever asks late reads it here. */
  share: string | null = null;
  private readonly shareListeners = new Set<() => void>();
  private readonly keptListeners = new Set<(of: string, kept: KeptRuns) => void>();
  /** The run that goes, for a listener that comes after it was said. */
  private going: SharedRun | undefined;
  /** The engine's last events, for a listener that comes after them: the server says what holds of the engine as the
   *  socket opens (julix#308), before the window that listens has mounted. */
  private runtimeHeard: unknown[] = [];
  private logBuffer: OmcLog[] = [];
  private logHistory: OmcLog[] = [];
  /** Who answers the server's port once this socket ended (the kit's watchServer): another server there, and the
   *  window says so (ServerGone). */
  private stopWatch: (() => void) | undefined;

  constructor(url: string, onStatus: (status: OmcStatus) => void = () => {}, { rejoins = false } = {}) {
    this.onStatus = onStatus;
    this.url = url;
    this.rejoins = rejoins;
    const first = this.dial();
    this.open = new Promise((resolve, reject) => {
      first.addEventListener("open", () => resolve(), { once: true });
      first.addEventListener("error", () => reject(new Error(`no Articula server at ${url}`)), { once: true });
    });
    if (rejoins) globalThis.addEventListener?.("offline", this.drop);
  }

  private dial(): WebSocket {
    const ws = (this.ws = new WebSocket(this.url));
    ws.addEventListener("message", (event) => ws === this.ws && this.receive(String(event.data)));
    ws.addEventListener("close", () => ws === this.ws && this.lost());
    return ws;
  }

  /** The browser lost the network: the socket may not say so for minutes, so it is let go now. */
  private readonly drop = (): void => {
    const ws = this.ws;
    if (!ws) return;
    this.ws = undefined;
    ws.close();
    this.lost();
  };

  private lost(): void {
    for (const w of this.waiting.values()) w.reject(new Error(GONE));
    this.waiting.clear();
    this.settled();
    this.early.clear();
    this.moving = 0;
    if (this.closing) return;
    if (!this.rejoins) {
      // the desktop: the server went (its session stopped): this socket doesn't come back, and another server may take
      // the port
      this.setStatus({ state: "failed", version: this.status.version });
      if (!serverReplaced(this.url)) this.stopWatch = watchServer(this.url);
      return;
    }
    if (serverReplaced(this.url)) return;
    // a shared hub's page lost its line, which is no news of OpenModelica: only the server says that it stopped. No
    // call of this page is on its way either
    if (this.status.state === "checking" && this.status.version) this.setStatus({ ...this.status, state: "ready" });
    if (!this.cut) {
      this.cut = true;
      this.going = undefined;
      for (const fn of this.lineListeners) fn(false);
    }
    this.redial();
  }

  private redial(): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(
      () => (globalThis.navigator?.onLine === false || this.silent ? this.redial() : this.dial()),
      1000,
    );
  }

  /** A shared hub's page: the hub stopped answering (the computer that shares it sleeps or has no network), or answers
   *  again. Nothing closes the socket meanwhile, so it is let go as for a browser that is offline, and dialled at once
   *  when the hub is back. */
  hubSilent(silent: boolean): void {
    if (silent === this.silent) return;
    this.silent = silent;
    if (silent) this.drop();
    else this.tryNow();
  }

  /** The next try at once, somebody asked (the banner's Try now). */
  tryNow(): void {
    if (!this.cut || this.closing) return;
    clearTimeout(this.retry);
    const old = this.ws;
    this.dial();
    old?.close();
  }

  /** The same server again. */
  private back(): void {
    this.cut = false;
    this.open = Promise.resolve();
    // answered after all the server says to a new socket (its status, the run that goes): only then is the line up
    void this.send({ op: "workspace" }).then(
      () => {
        for (const fn of this.lineListeners) fn(true);
      },
      () => {},
    );
  }

  /** Whether the line to the server is lost just now (a shared hub's page, which dials again). */
  get down(): boolean {
    return this.cut;
  }

  /** Resolves once nothing that this window asked for is on its way, with what follows an answer at once. The server
   *  answers one message at a time, so what is asked then holds up at most itself. For what can wait: a search's icons. */
  quiet(): Promise<void> {
    return new Promise((done) => {
      const look = () => setTimeout(() => (this.waiting.size ? this.idle.add(look) : done()));
      look();
    });
  }

  private settled(): void {
    if (this.waiting.size) return;
    const looks = [...this.idle];
    this.idle.clear();
    for (const look of looks) look();
  }

  /** Resolves at once while the line is up, else as it comes back, at the latest after `ms`: the host's change of
   *  somebody's right cuts it for a moment, and what they draw then waits for it. */
  line(ms = 10_000): Promise<void> {
    if (!this.cut) return Promise.resolve();
    return new Promise((done) => {
      const end = () => {
        clearTimeout(timer);
        stop();
        done();
      };
      const stop = this.onLine((up) => up && end());
      const timer = setTimeout(end, ms);
    });
  }

  /** A shared hub's page: `fn` with false as the line to the server is lost, and with true once the same server is
   *  back and has said what goes on; returns stop. */
  onLine(fn: (up: boolean) => void): () => void {
    this.lineListeners.add(fn);
    return () => void this.lineListeners.delete(fn);
  }

  /** `fn` with settings.json as it is, each time it changes; returns stop. */
  onSettings(fn: (raw: unknown) => void): () => void {
    this.settingsListeners.add(fn);
    return () => void this.settingsListeners.delete(fn);
  }

  /** `fn` with true when the server won't evaluate the folder's code, and with false when that may have changed: it
   *  was allowed, run or saved, or the server does again what it refused (a text that didn't parse while somebody typed
   *  it); returns stop. */
  onCode(fn: (refused: boolean) => void): () => void {
    this.codeListeners.add(fn);
    return () => void this.codeListeners.delete(fn);
  }

  /** `fn` with each Modelica library installed, updated or removed anywhere (paperboat#258); returns stop. */
  onPackages(fn: (change: LibraryChange) => void): () => void {
    this.packageListeners.add(fn);
    return () => void this.packageListeners.delete(fn);
  }

  /** `fn` each time the parts of the installed boards are other ones: a toolkit with boards was installed, updated or
   *  removed, and omc has them by now; returns stop. */
  onParts(fn: () => void): () => void {
    this.partsListeners.add(fn);
    return () => void this.partsListeners.delete(fn);
  }

  /** `fn` hears when `share` has changed; returns stop. */
  onShare(fn: () => void): () => void {
    this.shareListeners.add(fn);
    return () => void this.shareListeners.delete(fn);
  }

  /** `fn` with each change of which files the folder or hub has that another page made; returns stop. */
  onFiles(fn: (news: FilesNews) => void): () => void {
    this.filesListeners.add(fn);
    return () => void this.filesListeners.delete(fn);
  }

  /** `fn` with each event of the engine the server passes on (paperboatd's: Podman starting or failed, its machine
   *  missing, a lease run natively; paperboat#663), as paperboatd sent it, those that came before first; returns
   *  stop. */
  onRuntime(fn: (event: unknown) => void): () => void {
    for (const event of this.runtimeHeard) fn(event);
    this.runtimeListeners.add(fn);
    return () => void this.runtimeListeners.delete(fn);
  }

  /** `fn` with each shared run as it goes and as it ends, the one going first; returns stop. */
  onRun(fn: (run: SharedRun) => void): () => void {
    if (this.going) fn(this.going);
    this.runListeners.add(fn);
    return () => void this.runListeners.delete(fn);
  }

  /** `fn` with the runs that the server keeps of a model, each time they change; returns stop. */
  onKept(fn: (of: string, kept: KeptRuns) => void): () => void {
    this.keptListeners.add(fn);
    return () => void this.keptListeners.delete(fn);
  }

  /** `news` with what the server says of the Boards: one changed, or one couldn't be written; returns stop. */
  onBoards(news: BoardNews): () => void {
    this.boardListeners.add(news);
    return () => void this.boardListeners.delete(news);
  }

  /** `fn` with the server's open folder or hub while it isn't this window's (another window switched), and with null
   *  once it is again; returns stop. */
  onElsewhere(fn: (open: OpenPlace | null) => void): () => void {
    fn(this.elsewhere);
    this.elsewhereListeners.add(fn);
    return () => void this.elsewhereListeners.delete(fn);
  }

  /** Another window has another folder or hub open. */
  get away(): boolean {
    return this.elsewhere !== null;
  }

  /** Resolves once this window's own folder or hub is open: at once while it is. */
  home(): Promise<void> {
    if (!this.away) return Promise.resolve();
    return new Promise((done) => {
      const stop = this.onElsewhere((open) => {
        if (open) return;
        stop();
        done();
      });
    });
  }

  /** For work of several requests, which is of the folder or hub the window is on now: `left` once it switched or
   *  another window did, and `calls` that ask nothing from then on, so the other's omc isn't asked about this one's. */
  here(): { left: () => boolean; calls: OmcCalls } {
    const on = this.on;
    const left = () => (on !== undefined && this.on !== on) || this.away;
    const ask = <T>(go: () => Promise<T>) => (left() ? Promise.reject(new Error("the window left its folder")) : go());
    return {
      left,
      calls: {
        call: (expr, of) => ask(() => this.call(expr, of)),
        op: <T>(op: string, args?: OpArgs, progress?: Progress) => ask(() => this.op<T>(op, args, progress)),
      },
    };
  }

  /** This window's folder or hub, for a request over HTTP, as every message names it. */
  get headers(): Record<string, string> {
    return this.on === undefined ? {} : { "x-articula-workspace": encodeURIComponent(this.on) };
  }

  /** Asks `ops` now, ahead of all the page asks as it mounts, and keeps each answer for the first `op` of its name. The
   *  server answers one message at a time, so asked after them, the Files rail would wait for the hub list, omc's start
   *  and the Library's lookups. */
  ahead(...ops: string[]): void {
    for (const op of ops) {
      const answer = this.send({ op });
      answer.catch(() => {}); // said to whoever takes it
      this.early.set(op, answer);
    }
  }

  // omc's answer as text (`true`, `"…"`, `{…}`); rejects with omc's or the server's words. An edit says `of` which
  // class and file, and is refused when omc's class of that name is another file's by now.
  async call(expr: string, of?: Of): Promise<string> {
    return String(await this.send({ op: "omc", expr, ...of }));
  }

  // One of Articula's own articula/0 ops (open, save, icon, set_icon, generate, simulate); `progress`
  // hears the server's {op: "progress"} pushes for this call. `id` is the message's own (the reply is matched by
  // it), so no op takes an argument of that name (articula#236: the trash's entry, an example).
  async op<T = unknown>(op: string, args: OpArgs = {}, progress?: Progress): Promise<T> {
    if ("id" in args) throw new TypeError(`${op}: "id" is the message's own, name the argument`);
    const early = Object.keys(args).length === 0 ? this.early.get(op) : undefined;
    if (early) this.early.delete(op);
    return (await (early ?? this.send({ op, ...args }, progress))) as T;
  }

  private async send(message: Record<string, unknown>, progress?: Progress): Promise<unknown> {
    // the folder or hub as it is when asked: what was read from one is never sent as another's
    const workspace = this.on;
    const op = String(message.op);
    await this.open;
    // not kept for later: nothing is sent behind its asker's back
    if (this.cut) throw new Error(GONE);
    const id = this.next++;
    if (MOVES.has(op)) this.moving++;
    return new Promise((resolve, reject) => {
      const job = typeof message.job === "string" ? message.job : undefined;
      const what = op === "omc" ? String(message.expr).split("(")[0]! : op;
      this.waiting.set(id, { op, what, resolve, reject, progress, job });
      // last: nothing in the message can stand for them
      this.ws!.send(JSON.stringify({ ...message, ...(workspace === undefined ? {} : { workspace }), id }));
    });
  }

  /** The server's open folder or hub, as it just said it. */
  private heard(open: OpenPlace): void {
    const next = this.on === undefined || (open.root ?? "") === this.on ? null : open;
    if (next?.root === this.elsewhere?.root && !next === !this.elsewhere) return;
    this.early.clear(); // another window switched the folder
    this.elsewhere = next;
    for (const fn of this.elsewhereListeners) fn(next);
  }

  /** What a reply says of the window's folder or hub: a switch of its own moves it; a refusal names the open one. */
  private placed(op: string, msg: Reply): void {
    if (MOVES.has(op)) this.moving--;
    if (msg.ok) {
      const result = msg.result as (OpenPlace & { workspace?: OpenPlace }) | undefined;
      const place = op === "open" ? result?.workspace : MOVES.has(op) || op === "workspace" ? result : undefined;
      if (!place || (op === "workspace" && this.on !== undefined)) return;
      const root = place.root ?? "";
      if (this.on !== undefined && this.on !== root) this.early.clear(); // read of the folder just left
      this.on = root;
      this.heard(place);
    } else if (msg.msg === "articula.msg.other-hub" && msg.workspace && !this.moving) this.heard(msg.workspace);
  }

  /**
   * Stop a running simulation (its compile or its executable), aside: this connection waits for the run's reply.
   * `job`: the name of the one that this window asked for, which may still wait behind another. Without it, the run that
   * goes: in a shared hub this person's own, or the run `run`, somebody else's, once they said so.
   */
  async cancel(run?: number, job?: string): Promise<void> {
    await this.aside({ op: "cancel", run, job });
  }

  /**
   * Stop the export that was asked for with this `job`, aside: its own `op` then rejects with export-stopped. One that
   * waits for OpenModelica behind other work answers only once that is through, and is not waited for.
   */
  async stopExport(job: string): Promise<void> {
    await this.aside({ op: "cancel", job });
    await new Promise((done) => setTimeout(done, 1000)); // its answer is on its way: it may have been done just before
    const stopped = say("articula.msg.export-stopped");
    for (const w of this.waiting.values())
      if (w.job === job) w.reject(Object.assign(new Error(stopped.title), { id: stopped.id }));
  }

  /**
   * A file's text as it is on disk. What this window still writes is not waited for: the store does that.
   */
  async readFile(file: string): Promise<string> {
    return (await this.read<{ text: string }>("read_file", { file })).text;
  }

  /** An op that only reads the disk. While omc works on a call it is asked aside: the disk answers at once. */
  async read<T>(op: string, args: OpArgs = {}): Promise<T> {
    const asked = { op, ...args };
    const reply = this.waiting.size ? await this.aside({ ...asked, workspace: this.on }) : undefined;
    // no answer, or a refusal: asked again here, which says why
    return (reply?.ok ? reply.result : await this.send(asked)) as T;
  }

  /** An op that writes or reads the disk alone, asked aside so that it is answered while omc works; undefined where it
   *  wasn't answered or was refused. */
  async beside<T>(op: string, args: OpArgs = {}, within?: number): Promise<T | undefined> {
    const reply = await this.aside({ op, ...args, workspace: this.on }, within);
    return reply?.ok ? (reply.result as T) : undefined;
  }

  /** An op that changes the disk: asked once, and waited for however long it takes, as asking again would say or do
   *  it a second time. While omc works on a call it is asked aside. */
  async once<T>(op: string, args: OpArgs = {}): Promise<T> {
    const asked = { op, ...args };
    if (!this.waiting.size) return (await this.send(asked)) as T;
    const reply = await this.aside({ ...asked, workspace: this.on }, 600_000);
    if (!reply) throw new Error(GONE);
    if (!reply.ok) throw refusal(reply);
    return reply.result as T;
  }

  /**
   * Has omc read a library, where it hasn't yet: the Modelica Standard Library, with the server listing its parts, or
   * another of yours, at `version` or else its newest. Aside, as that takes seconds in which this window asks for other
   * things. What omc says of it meanwhile (that it finds no library) is told in the Console as information, not as an
   * error.
   */
  async readLibrary(library = "Modelica", version?: string): Promise<void> {
    this.unasked++;
    const read =
      library === "Modelica"
        ? { op: "parts", package: library, load: true }
        : { op: "omc", expr: `loadModel(${library}${version ? `, {"${version}"}` : ""})` };
    await this.aside({ ...read, workspace: this.on }, 180_000);
    setTimeout(() => this.unasked--, 500); // its last words come on this connection, maybe after the answer
  }

  /**
   * The Modelica libraries you have installed, each with its versions. Aside: Paperboat starts a container to list them,
   * which takes seconds, and more on a busy computer, in which this window asks for other things (Simulate).
   */
  async installed(): Promise<InstalledLibrary[]> {
    const reply = await this.aside({ op: "packages", action: "status", workspace: this.on }, 180_000);
    if (!reply?.ok) throw new Error(reply?.error ?? GONE);
    return (reply.result as { libraries: InstalledLibrary[] }).libraries;
  }

  /** `message` on a connection of its own, since the server answers one message at a time per connection: its reply,
   *  or undefined with none `within` that many ms. */
  private aside(message: Record<string, unknown>, within = 5000): Promise<Reply | undefined> {
    if (serverReplaced(this.url)) return Promise.resolve(undefined); // another server's port now: nothing of ours there
    return new Promise((resolve) => {
      const side = new WebSocket(this.url);
      const late = setTimeout(() => done(), within);
      const done = (reply?: Reply) => (clearTimeout(late), side.close(), resolve(reply));
      // its server's hello first: the message goes to the server the page came from only
      let asked = false;
      side.onmessage = (event) => {
        const m = JSON.parse(String(event.data)) as Reply & { type?: unknown };
        if (!asked) {
          asked = true;
          if (m.type === "server" && typeof m.id === "string" && !heardServer(this.url, m.id)) return done();
          side.send(JSON.stringify({ ...message, id: 0 }));
          if (m.type === "server") return;
        }
        if (m.id === 0) done(m);
      };
      side.onerror = () => done();
      side.onclose = () => done(); // lost before the answer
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
    clearTimeout(this.retry);
    globalThis.removeEventListener?.("offline", this.drop);
    this.ws?.close();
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
      else if (this.cut) this.back();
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
    if (msg.op === "workspace" && msg.id === undefined) {
      // another window switched; one of this window's own on its way is answered in turn
      if (msg.workspace && !this.moving) this.heard(msg.workspace);
      return;
    }
    if (msg.op === "share" && msg.id === undefined) {
      const { hub = null } = msg as unknown as { hub?: string | null };
      if (hub === this.share) return;
      this.share = hub;
      for (const l of this.shareListeners) l();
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
    if (msg.op === "parts" && msg.id === undefined) {
      for (const l of this.partsListeners) l();
      return;
    }
    if (msg.op === "files" && msg.id === undefined) {
      for (const l of this.filesListeners) l(msg as unknown as FilesNews);
      return;
    }
    if (msg.op === "run" && msg.id === undefined) {
      const run = (msg as unknown as { run: SharedRun }).run;
      this.going = runEnded(run) ? undefined : run;
      for (const l of this.runListeners) l(run);
      return;
    }
    if (msg.op === "runs" && msg.id === undefined) {
      const { file, model, runs, next } = msg as unknown as KeptRuns & { file: string };
      for (const l of this.keptListeners) l(file, { model, runs, next });
      return;
    }
    if (msg.op === "boards" && msg.id === undefined) {
      for (const l of this.boardListeners) l.changed();
      return;
    }
    if (msg.op === "board_write" && msg.id === undefined) {
      const { file, name, error } = msg as unknown as { file: string; name: string; error: string | null };
      for (const l of this.boardListeners) l.write(file, name, error);
      return;
    }
    if (msg.op === "runtime" && msg.id === undefined) {
      // the engine's news (paperboat#663), also each line of the machine being made
      const event = (msg as { event?: unknown }).event;
      // not the lines: they go to the page that asked for the machine, which listens already; nor that Paperboat's list
      // changed: who comes after asks for it
      const said = (event as { event?: unknown } | undefined)?.event;
      if (said !== "machine.progress" && said !== "list.changed")
        this.runtimeHeard = [...this.runtimeHeard.slice(-19), event];
      for (const l of this.runtimeListeners) l(event);
      return;
    }
    if (msg.op === "log" && msg.text !== undefined) {
      const log: OmcLog = {
        level: this.unasked && !msg.file ? "info" : (msg.level ?? "info"), // one with a file is about a model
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
      waiter.progress?.(msg.stage ?? "", msg.fraction ?? 0, msg.said, msg.time);
      return;
    }
    this.waiting.delete(msg.id);
    this.settled();
    this.placed(waiter.op, msg);
    const refused = !msg.ok && SAID_ABOVE.has(msg.msg ?? "");
    if (refused) this.held.add(waiter.what);
    if (refused || (msg.ok && (ALLOWS.has(waiter.op) || this.held.has(waiter.what))))
      for (const fn of this.codeListeners) fn(refused);
    if (msg.ok) waiter.resolve(msg.result ?? "");
    else waiter.reject(refusal(msg));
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
