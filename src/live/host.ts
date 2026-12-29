// This computer's own window while `paperboat share` shares its open hub. The shown file is then the same live text the
// guests type in: the window's server passes its live requests and sockets on to the share (server/src/live_share.hpp).
// This is the page's way to the share, and what goes from the live text to the file's own view when the share ends.
import { connect, FileTextSession, type LiveStream, type Reach, reachBeside } from "@paperboatlab/collab/client";
import { merge3 } from "@paperboatlab/collab/merge";
import { closeLive, heardMoved, openLives } from "./open.ts";
import type { LiveFile, Link } from "./types.ts";

const lines = (text: string) => text.replace(/\r\n?/g, "\n");

/** The share's event stream as one of the server's WebSockets, as the server closes a connection after each answer. Like
 *  an `EventSource` it opens again by itself, and is closed for good when the share lets this window in no more. `opened`
 *  hears of each time it opens: nothing said while it was down is said again. */
export function eventSocket(url: URL, opened?: () => void): LiveStream {
  let state = 0, // an EventSource's: 0 connecting, 1 open, 2 closed
    socket: WebSocket,
    again: ReturnType<typeof setTimeout> | undefined;
  const stream: LiveStream = {
    get readyState() {
      return state;
    },
    onopen: null,
    onmessage: null,
    onerror: null,
    close() {
      state = 2;
      clearTimeout(again);
      socket.close();
    },
  };
  const dial = () => {
    socket = new WebSocket(url);
    socket.onmessage = ({ data }) => {
      if (state === 2) return;
      // the server's word that the share has the stream; an event is JSON
      if (data !== "open") return stream.onmessage?.({ data: String(data) });
      state = 1;
      stream.onopen?.();
      opened?.();
    };
    socket.onclose = ({ code }) => {
      if (state === 2) return;
      state = code === 4401 || code === 4403 ? 2 : 0;
      stream.onerror?.();
      if (state === 0) again = setTimeout(dial, 1000);
    };
  };
  dial();
  return stream;
}

/** The share's live routes for the hub `hub`, passed on by this window's server. */
function shareReach(hub: string, opened: () => void): Reach {
  const base = `live/${hub}/`;
  return {
    ...reachBeside(base),
    events(window) {
      const url = new URL(`${base}events?window=${window}`, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return eventSocket(url, opened);
    },
  };
}

/** A session that knows what the file holds: the share says when it has written. */
export class HostSession extends FileTextSession {
  private file?: string;
  protected put(model: Parameters<FileTextSession["put"]>[0]) {
    super.put(model);
    // not before the join: the two are alike then too, and the text is empty
    if (this.live.version >= 0 && this.live.written === this.live.version) this.file = this.prefix(0);
  }
  /** What the file may hold of this window's, the newest last: what the share said it wrote, what it has taken since,
   *  and that with each change it hasn't said it took, as an answer may have been lost. */
  sent() {
    const since = Array.from({ length: this.live.unconfirmed.length + 1 }, (_, n) => this.prefix(n));
    return [...new Set([this.file ?? since[0]!, ...since])];
  }
}

/** The window's live text of each file, over the share of the hub `hub`. `opened`: an event stream has opened, and what
 *  was said before it is for the window to ask. */
export function hostLink(hub: string, opened: () => void) {
  const reach = shareReach(hub, opened);
  return (path: string): Link => {
    let revoked = () => {};
    const c = connect<HostSession>({
      path,
      reach,
      revoked: () => revoked(),
      event: heardMoved,
      open: (options) => new HostSession(options),
    });
    return {
      session: c.session,
      socket: c.socket,
      close: c.close,
      subscribe: c.subscribe,
      recovery: c.recovery,
      onRevoked: (fn) => {
        revoked = fn;
      },
      resume: c.resume,
      sent: () => c.session.sent(),
    };
  };
}

/** What a live text had that its file's own view takes on: what the file may hold (`HostSession.sent`), and the text as
 *  the window had it. */
export type Carried = { sent: string[]; typed: string };
const carried = new Map<string, Carried>(); // by the file's full path

/** What each live text had as it closed: all there is to show of a file that is gone by then, renamed or trashed before
 *  this window heard of it, or while something unsaved here kept the window from following. */
let closed: { root: string; is: LiveFile["is"]; text: string }[] = [];
/** Whether `file`, a full path, is a name of the live text that closed: its last, or the one before it was moved. */
const named = ({ root, is }: (typeof closed)[number], file: string) =>
  file.startsWith(`${root}/`) && is(file.slice(root.length + 1));
export const closedWith = (file: string) => [...closed].reverse().find((one) => named(one, file))?.text;
/** `file` is there to read: its text is the one that counts. */
export const forgetClosed = (file: string) => void (closed = closed.filter((one) => !named(one, file)));

/** The live text of `path` in the hub at `root` closes. What was typed and may not be in its file stays for the view
 *  that reads that file next. */
export function endLive(root: string, path: string) {
  const live = openLives().find((one) => one.path === path);
  if (live?.status().joined) closed.push({ root, is: live.is, text: live.text() });
  if (live?.unsaved()) carried.set(`${root}/${path}`, { sent: live.sent(), typed: live.text() });
  closeLive(path);
}

/** The share of the hub at `root` ended: all its live texts close. */
export function endShare(root: string) {
  for (const { path } of openLives()) endLive(root, path);
}

/** What `file`'s view has still to take on: it stays until the view says it has it (`tookCarried`). */
export const carriedOf = (file: string) => carried.get(file);
export const tookCarried = (file: string) => void carried.delete(file);

/** The newest of `sent` that `disk` holds, with whatever else came into the file since; the first where it holds none. */
export function inFile(sent: readonly string[], disk: string) {
  const [first, now] = [lines(sent[0]!), lines(disk)];
  const holds = (text: string) => {
    const has = merge3(first, lines(text), now);
    return !has.clashes && has.text === now;
  };
  return [...sent].reverse().find(holds) ?? sent[0]!;
}

/** What the Text view has typed that its file doesn't have, while the file isn't live: the view says. */
export const textHeld: { current?: () => { file?: string; base: string; typed: string } | undefined } = {};

/** Whether the Text view's typing of `file` can go into the text of `live`. It can't where both changed the same lines:
 *  the view then asks which stay. */
export function typingFits(file: string | undefined, live: LiveFile) {
  const held = textHeld.current?.();
  return !held || held.file !== file || !merge3(lines(held.base), lines(held.typed), lines(live.text())).clashes;
}
