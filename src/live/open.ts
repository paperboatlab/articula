// The window's live texts, one per file however many views show it.
import { liveText } from "./liveText.ts";
import type { Link, LiveFile, LiveText } from "./types.ts";

let connect: ((path: string) => Link) | undefined;
const open = new Map<string, ReturnType<typeof liveText>>();
/** Files the window showed and shows no more, oldest first. */
const left: string[] = [];
const heard = new Set<() => void>();
const tell = () => {
  for (const fn of heard) fn();
};
/** How many of those stay connected, with their text history: a browser has few streams to one host. */
const KEPT = 2;

/** How this window reaches a file's live text: the shared hub's connection, or a test's. */
export function connectWith(next: (path: string) => Link) {
  connect = next;
}

function reach(path: string) {
  let live = open.get(path);
  if (!live) {
    if (!connect) throw new Error("Only a shared hub has live text");
    const text = liveText(path, connect(path));
    live = text;
    live.subscribe(tell);
    // deleted for good: the text may hear so over its socket before the event stream says it, and then closes the stream
    live.subscribe(() => {
      const entry = binned.get(text.path);
      if (entry && text.status().gone) heardBinned({ from: null, to: null, entry });
    });
    open.set(path, live);
  }
  return live;
}

/** The live text of `path` (relative to the hub), opened on first use. */
export function openLive(path: string): LiveText {
  return reach(path);
}

/** The window shows the file: its live text, as it was left if it still is connected. */
export function showLive(path: string): LiveFile {
  binned.delete(path); // shown anew: there is a file of this name
  const at = left.indexOf(path);
  const live = reach(path);
  if (at >= 0) {
    left.splice(at, 1);
    live.show();
  }
  return live;
}

/** The window shows another file: what was typed goes out. A file with words still to write is never closed. */
export async function leaveLive(path: string) {
  const live = open.get(path);
  if (!live) return;
  left.push(path);
  await live.part();
  for (const old of left.slice(0, -KEPT)) if (open.get(old)?.written()) closeLive(old);
}

const followers = new Set<(from: string, to: string) => void>();
/** `fn` hears of each file or folder that was renamed or moved while the hub is shared. */
export function watchMoved(fn: (from: string, to: string) => void) {
  followers.add(fn);
  return () => void followers.delete(fn);
}

/** The live texts of the file or folder at `from`, which is at `to` now, go along. Said again, nothing moves. */
export function moveLive(from: string, to: string) {
  for (const [path, live] of [...open]) {
    if (path !== from && !path.startsWith(`${from}/`)) continue;
    const next = to + path.slice(from.length);
    closeLive(next); // one opened under the new name meanwhile has nothing of this window's
    open.delete(path);
    open.set(next, live);
    const at = left.indexOf(path);
    if (at >= 0) left[at] = next;
    live.moved(next);
  }
}

/** The live texts whose file is in the trash, by path: the trash's entry that has it. */
const binned = new Map<string, string>();
export const inTrash = (path: string) => binned.has(path);

/** The file of this live text left the trash, and the text hasn't heard: Paperboat 0.17's share passes nothing of the
 *  host's on, and one that was refused the file asks again only a moment later. The window leaves the copy that waits
 *  there, and joins the file anew. */
export async function rejoinLive(path: string) {
  const live = open.get(path);
  if (!live) return;
  binned.delete(path);
  await live.part();
  live.show();
  // until it takes typing again, as what is typed before that is dropped
  for (let n = 0; live.status().trash !== undefined && n < 40; n++) await new Promise((go) => setTimeout(go, 50));
}

/** A file or folder that went to the trash (`to`: null), came back from it, or was deleted for good (both null), by the
 *  trash's entry; `by`: who did it. */
export type Binned = { from: string | null; to: string | null; entry: string; by?: string };
const bins = new Set<(news: Binned) => void>();
/** `fn` hears of each of those while the hub is shared. */
export function watchBinned(fn: (news: Binned) => void) {
  bins.add(fn);
  return () => void bins.delete(fn);
}

function heardBinned(news: Binned) {
  const { from, to, entry } = news;
  if (from !== null && to === null) {
    for (const path of open.keys()) if (path === from || path.startsWith(`${from}/`)) binned.set(path, entry);
  } else {
    // one that opened while its file was in the trash heard of it by its status alone
    for (const [path, live] of open) if (live.status().trash === entry) binned.set(path, entry);
    for (const [path, was] of [...binned]) {
      if (was !== entry) continue;
      binned.delete(path);
      // back beside what took its name meanwhile: it goes on under the new one
      if (from !== null && to !== null && from !== to) moveLive(path, to + path.slice(from.length));
    }
  }
  for (const fn of bins) fn(news);
}

/** What the live writer says was renamed, moved or put in the trash (`live/events`): the live texts go along, then what
 *  shows them. Each of them hears it, so said again, nothing moves. */
export function heardMoved(event: Record<string, unknown>) {
  if (event.type !== "moved" || !Array.isArray(event.moved)) return false;
  const by = typeof event.by === "string" ? event.by : undefined;
  for (const [from, to, entry] of event.moved as [string | null, string | null, string?][]) {
    if (entry !== undefined) heardBinned({ from, to, entry, by });
    else if (from !== null && to !== null) {
      moveLive(from, to);
      for (const fn of followers) fn(from, to);
    }
  }
  return true;
}

/** Every live text the window has. */
export const openLives = () => [...open.values()];

/** The live texts with something of this window's that isn't in its file yet. */
export const unwritten = () => [...open.values()].filter((live) => live.unsaved());

/** `fn` hears when that may have changed. */
export function watchUnwritten(fn: () => void) {
  heard.add(fn);
  return () => void heard.delete(fn);
}

/** The hub refuses one of the window's live texts: signed out, or shared again since. */
export const refused = () => [...open.values()].some((live) => live.revoked());
/** Signed in again, as `actor`: those texts go on. */
export function resumeLive(actor: string) {
  for (const live of open.values()) live.resume(actor);
}

/** The window has the file open no more. */
export function closeLive(path: string) {
  open.get(path)?.close();
  open.delete(path);
  binned.delete(path);
  const at = left.indexOf(path);
  if (at >= 0) left.splice(at, 1);
  tell();
}
