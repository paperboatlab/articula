// The ways to other files and apps: a deep link's file, Open in Malachite, Show files, Switch app (Alt A),
// the recent list, and a .mo dropped on the Start page.
import type { useToasts } from "@paperboatlab/ui";
import type { FileEntry } from "@paperboatlab/ui/files";
import {
  type AppEntry,
  type AppSession,
  baseName,
  focusFiles,
  openAnywhere,
  openInApp,
  type Opening as OpeningState,
  type RecentEntry,
  recentFor,
  recentMenu,
  type SharedSettings,
  type SwitchItem,
  switchItems,
  when,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type DragEvent, type SetStateAction, useEffect, useRef, useState } from "react";
import type { MessageId, Values } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { toast } from "./docs.ts";
import type { RailTab } from "./Rail.tsx";

export type SwitcherOf = {
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  malachite: boolean;
  omc: OmcClient;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  place: Place | null | undefined;
  recent: RecentEntry[];
  setRail: Dispatch<SetStateAction<RailTab>>;
  setRecent: Dispatch<SetStateAction<RecentEntry[]>>;
  settle: () => Promise<boolean>;
  shared: SharedSettings;
  show: ReturnType<typeof useToasts>["show"];
  stay: (err: unknown, id: MessageId, params?: Values) => void;
  switchPlace: (what: Omit<OpeningState, "error" | "detail"> | null, go: () => Promise<Place | { kind: null }>) => void;
  toggle: (id: string, hide?: boolean) => void;
  went: () => void;
};

export function useSwitcher(o: SwitcherOf) {
  const {
    fail,
    malachite,
    omc,
    openDocument,
    place,
    recent,
    setRail,
    setRecent,
    settle,
    shared,
    show,
    stay,
    switchPlace,
    toggle,
    went,
  } = o;
  // a deep link opens a file (another app's Open in Articula, a morph): ?open=<path in the workspace>, or a whole path
  const deepOpen = useRef(new URLSearchParams(location.search).get("open"));
  useEffect(() => {
    const p = deepOpen.current;
    if (!p || place === undefined) return;
    deepOpen.current = null;
    void openDocument(/^(\/|~|[A-Za-z]:[\\/])/.test(p) || !place ? p : `${place.root}/${p}`);
  }, [place]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the workspace is known
  // Open in Malachite (the well, Settings › Hub): this window morphs into Malachite on the workspace, or a new one opens,
  // as the setting says; never a second window of the CLI's (articula#175)
  const openInMalachite = () =>
    place &&
    void openInApp(
      { app: "malachite", label: "Malachite" },
      () => omc.op<{ url: string }>("hub_open_malachite", { root: place.root }),
      { mode: shared.open, before: settle, path: "" },
    ).then(went, (e) => stay(e, "articula.msg.malachite-not-opened"));
  // the well's Files key (Show files): the rail on Files, shown, its tree focused; Switch app… (Alt A): this
  // workspace's running apps and recent files, a file opening here or in its app (paperboat-ui#129)
  const showFiles = () => {
    setRail("files");
    toggle("l", false);
    focusFiles();
  };
  const [switcher, setSwitcher] = useState<SwitchItem[] | null>(null);
  const [apps, setApps] = useState<AppEntry[]>([]);
  const openSwitcher = () => {
    if (!place) return;
    void Promise.all([
      omc.op<AppSession[]>("sessions").catch(() => []),
      omc.op<(AppEntry & { installed?: unknown })[]>("apps").catch(() => []),
    ]).then(([s, a]) => {
      setApps(a.filter((x) => x.installed));
      setSwitcher(switchItems(s, recent, place.root, "articula"));
    });
  };
  const switchFile = (p: string) =>
    place &&
    void openAnywhere(p, {
      apps,
      self: "articula",
      mode: shared.open,
      here: (x) => void openDocument(`${place.root}/${x}`),
      before: settle,
      openIn: (app, path) => omc.op<{ url: string }>("app_open", { app, root: place.root, path }),
    }).then(went, (e) => stay(e, "articula.msg.open-elsewhere-failed", { name: baseName(p) }));
  /** A recent entry: a folder opens, a hub connects, a file opens (in its folder or hub). A folder that is
   *  gone leaves the list. */
  const openRecent = (e: RecentEntry) => {
    if (e.kind === "file") return void openDocument(e.path);
    const go =
      e.kind === "hub" && e.hub
        ? () => omc.op<Place>("connect", { hub: e.hub })
        : () => omc.op<Place>("open_folder", { path: e.path });
    switchPlace(
      e.kind === "hub" && e.hub ? { name: baseName(e.path), hub: e.hub } : { name: baseName(e.path), path: e.path },
      () =>
        go().catch(async (err: Error) => {
          if (!/^no hub/.test(err.message))
            await omc.op("recent_forget", { kind: e.kind, path: e.path }).catch(() => undefined);
          throw err;
        }),
    );
  };
  const clearRecent = () =>
    void omc.op("recent_forget").then(
      () => setRecent([]),
      (e: Error) => fail(e),
    );
  const recentItems = recentMenu(
    recentFor({ version: 1, recent }, "articula", { hubs: malachite }),
    openRecent,
    clearRecent,
  );
  /** Our picker's preview of a hub file: when it changed, its size (the server's `at`, `size`). */
  const describeFile = (e: FileEntry) => {
    const { at, size } = e as FileEntry & { at?: number; size?: number };
    return (
      <dl className="facts">
        {at !== undefined && (
          <>
            <dt>changed</dt>
            <dd>{when(at, Date.now() / 1000)}</dd>
          </>
        )}
        {size !== undefined && (
          <>
            <dt>size</dt>
            <dd>{size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`}</dd>
          </>
        )}
      </dl>
    );
  };
  /** A .mo dropped on the Start page: its text lands in Articula's own folder (a page gets no real path). */
  const onDrop = (e: DragEvent) => {
    const f = [...e.dataTransfer.files].find((one) => one.name.endsWith(".mo"));
    if (!f) return void show(toast("articula.msg.drop-mo"));
    void f.text().then((text) => openDocument(f.name, text));
  };
  return {
    apps,
    describeFile,
    onDrop,
    openInMalachite,
    openRecent,
    openSwitcher,
    recentItems,
    setSwitcher,
    showFiles,
    switchFile,
    switcher,
  };
}
