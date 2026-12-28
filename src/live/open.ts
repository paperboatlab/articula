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
    live = liveText(path, connect(path));
    live.subscribe(tell);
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

/** What the live writer says was renamed or moved (`live/events`): the live texts go along, then what shows them. */
export function heardMoved(event: Record<string, unknown>) {
  if (event.type !== "moved" || !Array.isArray(event.moved)) return false;
  for (const [from, to] of event.moved as [string, string | null][]) {
    if (to === null) continue;
    moveLive(from, to);
    for (const fn of followers) fn(from, to);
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
  const at = left.indexOf(path);
  if (at >= 0) left.splice(at, 1);
  tell();
}
