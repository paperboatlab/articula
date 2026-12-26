// This window in a shared hub: the shown model's file as live text, over the hub's `live/` routes. The desktop's window
// does none of this and asks nothing.
import { connect } from "@paperboatlab/collab/client";
import type { HubData } from "@paperboatlab/ui/hub";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { OmcCalls } from "../omc/omc.ts";
import { connectWith, leaveLive, refused, resumeLive, showLive, unwritten } from "./open.ts";
import type { LiveFile } from "./types.ts";

/** The shared hub's own address (`/h/<id>/`) on a page of it; undefined on the desktop. */
const hubAddress = (pathname: string) => /^\/h\/[\w-]+\//.exec(pathname)?.[0];
export const inSharedHub = (pathname: string) => hubAddress(pathname) !== undefined;

/** What a shared page's own hub window has, from the Paperboat that shares it: what the hub holds, and Sign out (the
 *  browser asks first while something typed isn't written). Undefined on the desktop. */
export function sharedPage(pathname: string) {
  const hub = hubAddress(pathname);
  if (!hub) return;
  return {
    hubData: async (): Promise<HubData> => {
      const r = await fetch(`${hub}api/launcher/overview`);
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      return r.json();
    },
    signOut: () => {
      const form = document.createElement("form");
      form.method = "post";
      form.action = `${hub}auth/sign-out`;
      document.body.append(form);
      form.submit();
    },
  };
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

/** Connects the window's live texts as the person signed in, and says where the hub is. */
async function reach(omc: OmcCalls) {
  await askWho();
  const { root } = await omc.op<{ root?: string }>("workspace");
  connectWith((path) => {
    let revoked = () => {};
    const c = connect({ path, base: "live/", actor, revoked: () => revoked() });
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
    };
  });
  return root ?? "";
}

/** What a page says once the hub lets it in no more. */
export const ENDED = "Access ended. Copy what you need, then sign in again.";

/** Writes each file that has something of this window's to write; rejects with why one isn't written. */
export async function saveUnwritten() {
  for (const live of unwritten()) {
    const { saved, movedOn, why } = await live.save();
    // moved on: the hub has this window's words, and somebody's newer ones are on their way to the file
    if (!saved && !movedOn) throw new Error(live.revoked() ? ENDED : (why ?? "the shared hub doesn't answer"));
    // words the file couldn't take are in this window alone
    if (live.recovery.size) throw new Error("Not saved: what you typed is still here");
  }
}

/** Whether the hub lets this page in no more: signed out, or shared again since. The live text of the shown file hears of
 *  it; while the line to the server is lost (`cut`) the page asks for itself, as it may show no such file. */
export function useAccessEnded(live: LiveFile | "wait" | "outside" | undefined, cut: boolean) {
  const file = typeof live === "object" ? live : undefined;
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

/** The live text of the shown model's `file`: undefined on the desktop, "wait" until the hub answers, "outside" for
 *  a file that has none. `saved` is called a moment after the host has written a change. */
export function useLiveFile(
  omc: OmcCalls,
  file: string | undefined,
  saved: () => void,
): LiveFile | "wait" | "outside" | undefined {
  const shared = inSharedHub(globalThis.location?.pathname ?? "");
  const [root, setRoot] = useState<string>();
  const [live, setLive] = useState<LiveFile>();
  useEffect(() => {
    if (!shared) return;
    let done = false,
      again: number | undefined;
    const ask = () =>
      void reach(omc).then(
        (at) => {
          if (!done) setRoot(at);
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
  }, [omc, shared]);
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
  const path = root !== undefined && file ? inHub(root, file) : undefined;
  useEffect(() => {
    if (path === undefined) return;
    setLive(showLive(path));
    return () => void leaveLive(path);
  }, [path]);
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
  if (!shared || !file) return undefined;
  if (root === undefined) return "wait";
  if (path === undefined) return "outside";
  return live?.path === path ? live : "wait";
}
