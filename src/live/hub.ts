// This window in a shared hub: the shown model's file as live text. A guest's page reaches it over the hub's `live/`
// routes; this computer's own window, while `paperboat share` shares the open hub, over that share (host.ts). Else the
// window does none of this and asks nothing.
import { connect, reachBeside } from "@paperboatlab/collab/client";
import { goneBy, hubGoneWords } from "@paperboatlab/ui/gone-words";
import { eventSocket, sharedHubPage } from "@paperboatlab/ui/workspace";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OmcCalls, OmcClient } from "../omc/omc.ts";
import { DrawnSession } from "./drawnSession.ts";
import { endLive, endShare, hostLink } from "./host.ts";
import { closeLive, connectWith, heardMoved, leaveLive, refused, resumeLive, showLive, unwritten } from "./open.ts";
import type { LiveFile } from "./types.ts";

/** The shared hub's own address (`/h/<id>/`) on a page of it; undefined on the desktop. */
const hubAddress = (pathname: string) => /^\/h\/[\w-]+\//.exec(pathname)?.[0];
export const inSharedHub = (pathname: string) => hubAddress(pathname) !== undefined;

/** What a shared page has from the Paperboat that shares it: what the hub holds, and Sign out, also as the File menu's
 *  command (the browser asks first while something typed isn't written). Undefined on the desktop. */
export function sharedPage(pathname: string) {
  const hub = hubAddress(pathname);
  return hub ? sharedHubPage(hub) : undefined;
}

/** `file`, as the server names it, relative to the hub at `root`; undefined: it has no live text. */
export function inHub(root: string, file: string) {
  if (!file.startsWith(`${root}/`)) return;
  const path = file.slice(root.length + 1);
  if (!path.split("/").some((part) => part.startsWith("."))) return path;
}

/** The person signed in, as the hub knows them: another sign-in may make a new one. */
let actor = "";
async function askWho() {
  const response = await fetch("live/access");
  if (!response.ok) throw new Error(`live/access answered ${response.status}`);
  ({ actor } = (await response.json()) as { actor: string });
}

/** A text was refused as `was`. Somebody may have signed in again since, in another tab, and this one come back before
 *  the text heard of it: then the texts go on at once. The same sign-in refused stays refused. */
async function signedInAnew(was: string) {
  try {
    await askWho();
  } catch {
    return; // signed out still
  }
  if (actor !== was) resumeLive(actor);
}

/** A guest's page's live text of `path`, as the person signed in. */
function guestLink(path: string) {
  let revoked = () => {};
  /** Who this text asks the hub as. */
  let as = actor;
  const c = connect<DrawnSession>({
    path,
    open: (options) => new DrawnSession(options),
    reach: {
      ...reachBeside("live/"),
      // the event stream over a socket: it holds none of the six connections a browser has to the hub's address
      events: (window, who) =>
        eventSocket(`live/events?${new URLSearchParams({ ...(who && { actor: who }), window })}`),
    },
    actor,
    revoked: () => {
      revoked();
      void signedInAnew(as);
    },
    event: heardMoved,
  });
  return {
    session: c.session,
    socket: c.socket,
    close: c.close,
    subscribe: c.subscribe,
    recovery: c.recovery,
    onRevoked: (fn: () => void) => {
      revoked = fn;
    },
    resume: (next: string) => {
      as = next;
      c.resume(next);
    },
  };
}

/** Connects the window's live texts and says where the hub is. `share`: the hub this computer shares, for its own
 *  window; null: a guest's page. `opened`: see `hostLink`. */
async function reach(omc: OmcCalls, share: string | null, opened: () => void) {
  if (share === null) await askWho();
  const { root } = await omc.op<{ root?: string }>("workspace");
  connectWith(share === null ? guestLink : hostLink(share, opened));
  return root ?? "";
}

/** What a page says once the hub lets it in no more. */
export const ENDED = "Access ended. Copy what you need, then sign in again.";
let takenBy: string | undefined; // who took this guest out of the hub
/** The same, in the kit's words for somebody who was taken out: signing in again doesn't bring them back. */
export const endedWords = () => (takenBy === undefined ? ENDED : `${hubGoneWords(takenBy)[0]} Copy what you need.`);

/** Writes each file that has something of this window's to write; rejects with why one isn't written. */
export async function saveUnwritten() {
  for (const live of unwritten()) {
    const { saved, movedOn, why, trash } = await live.save();
    // moved on: the hub has this window's words, and somebody's newer ones are on their way to the file. In the trash:
    // they wait there with the file
    if (!saved && !movedOn && trash === undefined)
      throw new Error(live.revoked() ? endedWords() : (why ?? "the shared hub doesn't answer"));
    // words the file couldn't take are in this window alone
    if (live.recovery.size) throw new Error("Not saved: what you typed is still here");
  }
}

/** Whether the hub lets this page in no more: signed out, or shared again since. The live text of the shown file hears of
 *  it; while the line to the server is lost (`cut`) the page asks for itself, as it may show no such file. */
export function useAccessEnded(live: LiveFile | "wait" | "outside" | undefined, cut: boolean) {
  // this computer's own window is let in as long as the share runs
  const file = typeof live === "object" && inSharedHub(globalThis.location?.pathname ?? "") ? live : undefined;
  const heard = useCallback((fn: () => void) => file?.subscribe(fn) ?? (() => {}), [file]);
  const revoked = useSyncExternalStore(heard, () => !!file?.revoked());
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (!cut) return;
    let done = false,
      again: number | undefined;
    const ask = async () => {
      const response = await fetch("live/access").catch(() => undefined); // no answer: the hub is out of reach
      if (done) return;
      if (response?.status === 401 || response?.status === 403) setOut(true);
      else again = window.setTimeout(ask, 2000);
    };
    void ask();
    return () => {
      done = true;
      window.clearTimeout(again);
      setOut(false);
    };
  }, [cut]);
  return revoked || out;
}

/** Who took this guest out of the hub: the share says so once the page is let in no more (Paperboat 0.18). null:
 *  nobody did; undefined: not asked, or not answered yet. */
export function useTakenOutBy(ended: boolean) {
  const [by, setBy] = useState<string | null>();
  useEffect(() => {
    if (!ended) return;
    let done = false;
    const ask = async () => {
      const response = await fetch("live/access");
      const who = goneBy(response.status, await response.json().catch(() => undefined));
      if (done) return;
      takenBy = who;
      setBy(who ?? null);
    };
    ask().catch(() => done || setBy(null)); // out of reach: what is said of it stays "Access ended"
    return () => {
      done = true;
      takenBy = undefined;
      setBy(undefined);
    };
  }, [ended]);
  return by;
}

/** The live text of the shown model's `file`. A guest's page: "wait" until the hub answers, "outside" for a file that
 *  has none. This computer's own window: undefined, but while the hub is shared and the file's live text has taken
 *  over, which it does once `settled` says that nothing here is left unsaved; it never waits. `saved` is called a moment
 *  after a change is written. `gone`: the file isn't in its place. */
export function useLiveFile(
  omc: OmcCalls & Partial<Pick<OmcClient, "share" | "onShare">>,
  file: string | undefined,
  saved: () => void,
  settled: (live: LiveFile) => Promise<boolean>,
  gone: boolean,
): LiveFile | "wait" | "outside" | undefined {
  const shared = inSharedHub(globalThis.location?.pathname ?? "");
  const hear = useCallback((fn: () => void) => omc.onShare?.(fn) ?? (() => {}), [omc]);
  const read = () => (shared ? null : (omc.share ?? null));
  const share = useSyncExternalStore(hear, read, read);
  const on = shared || share !== null;
  const [at, setAt] = useState<{ root: string; share: string | null }>();
  const root = at && at.share === share ? at.root : undefined;
  const [live, setLive] = useState<LiveFile>();
  const [over, setOver] = useState<LiveFile>(); // on this computer's window: the live text that has taken over
  useEffect(() => {
    if (!on) return;
    let done = false,
      again: number | undefined;
    const ask = () =>
      void reach(omc, share, () => savedNow.current()).then(
        (found) => {
          if (!done) setAt({ root: found, share });
        },
        () => {
          if (!done) again = window.setTimeout(ask, 2000);
        },
      );
    ask();
    return () => {
      done = true;
      window.clearTimeout(again);
    };
  }, [omc, on, share]);
  // signed in again in another tab: back in this one, its texts go on with what was typed
  useEffect(() => {
    if (!shared) return;
    const back = () => {
      if (document.visibilityState !== "visible" || !refused()) return;
      void askWho().then(
        () => resumeLive(actor),
        () => {}, // still signed out
      );
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [shared]);
  const savedNow = useRef(saved);
  savedNow.current = saved;
  // the share ended, or the folder is another: ahead of the effect below, which would leave each file as if it went on
  useEffect(() => {
    if (share === null || root === undefined) return;
    return () => {
      endShare(root);
      setLive(undefined);
      setOver(undefined);
      savedNow.current(); // the file may be gone, and the word of that with it
    };
  }, [share, root]);
  const path = root !== undefined && file ? inHub(root, file) : undefined;
  useEffect(() => {
    if (path === undefined) return;
    setLive(showLive(path));
    return () => void leaveLive(path);
  }, [path]);
  // a text that gave up while its file was gone, before it had joined, asks no more: the file back, it is opened anew
  const wasGone = useRef(false);
  useEffect(() => {
    const back = wasGone.current && !gone;
    wasGone.current = gone;
    if (!back || share === null || path === undefined || !live?.is(path) || !live.status().off) return;
    closeLive(path);
    setLive(showLive(path));
  }, [gone, share, path, live]);
  const settling = useRef(settled);
  settling.current = settled;
  useEffect(() => {
    if (share === null || !live) return;
    let done = false,
      again: number | undefined,
      wait = 500;
    const take = async () => {
      const s = live.status();
      // a save that keeps failing isn't asked for twice a second
      const failed = () => ((wait = Math.min(wait * 2, 10_000)), false);
      const ready = s.joined && !s.off && !s.gone && (await settling.current(live).catch(failed));
      if (done) return;
      if (ready) setOver(live);
      else again = window.setTimeout(take, wait);
    };
    void take();
    return () => {
      done = true;
      window.clearTimeout(again);
    };
  }, [share, live]);
  // a file the share gives up on is this window's to read and save again
  useEffect(() => {
    if (share === null || !over || root === undefined) return;
    return over.subscribe(() => {
      const s = over.status();
      if (!s.off && !s.gone && !over.revoked()) return;
      endLive(root, over.path);
      // the window may show another file by now, whose text goes on
      setLive((shown) => (shown === over ? undefined : shown));
      setOver(undefined);
      saved();
    });
  }, [share, over, root, saved]);
  useEffect(() => {
    if (!live) return;
    let seen = live.text(),
      timer: number | undefined;
    const off = live.subscribe(() => {
      if (live.status().head !== "saved" || live.text() === seen) return;
      seen = live.text();
      window.clearTimeout(timer);
      timer = window.setTimeout(saved, 300);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [live, saved]);
  if (!shared) return share !== null && over && path !== undefined && over.is(path) ? over : undefined;
  if (!file) return undefined;
  if (root === undefined) return "wait";
  if (path === undefined) return "outside";
  return live?.is(path) ? live : "wait";
}
