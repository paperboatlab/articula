// The window's live texts, one per file however many views show it.
import { liveText } from "./liveText.ts";
import type { Link, LiveText } from "./types.ts";

let connect: ((path: string) => Link) | undefined;
const open = new Map<string, ReturnType<typeof liveText>>();

/** How this window reaches a file's live text: the shared hub's connection, or a test's. */
export function connectWith(next: (path: string) => Link) {
  connect = next;
}

/** The live text of `path` (relative to the hub), opened on first use. */
export function openLive(path: string): LiveText {
  let live = open.get(path);
  if (!live) {
    if (!connect) throw new Error("Only a shared hub has live text");
    live = liveText(path, connect(path));
    open.set(path, live);
  }
  return live;
}

/** The window has the file open no more. */
export function closeLive(path: string) {
  open.get(path)?.close();
  open.delete(path);
}
