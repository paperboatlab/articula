// The ways to other files and apps: a deep link's file, Open in Malachite, Show files, Switch app (Alt A),
// another app's file (Files, Ctrl K: the kit's preview window, or straight to its app, as Settings says), the recent
// list, and a .mo dropped on the Start page.
import type { useToasts } from "@paperboatlab/ui";
import type { FileEntry } from "@paperboatlab/ui/files";
import { pbrHead } from "@paperboatlab/ui/pbr";
import { useFilePreview } from "@paperboatlab/ui/preview";
import {
  type AppEntry,
  type AppSession,
  baseName,
  focusFiles,
  openInApp,
  type Opening as OpeningState,
  type RecentEntry,
  recentFor,
  recentMenu,
  serverFetch,
  type SharedSettings,
  switchItems,
  when,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type DragEvent, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { MessageId, Values } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { useWorkflow } from "../state/page.tsx";
import { toast } from "./docs.ts";
import type { RailTab } from "./Rail.tsx";
import { inWorkspace } from "./workspace.ts";

/** A file of the workspace as the server serves it to the preview (GET /api/file), by its path in the workspace. */
const fileUrl = (path: string) => `/api/file?path=${encodeURIComponent(path)}`;

const self: AppEntry = { name: "articula", label: "Articula", opens: ["mo"] };
const fullPath = (path: string) => /^(\/|~|[A-Za-z]:[\\/])/.test(path);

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
  const { setSwitcher } = useWorkflow();
  // every app `paperboat app list` knows, `installed` kept (Articula's own too): whose a file is, and whether it is here
  const [appList, setAppList] = useState<AppEntry[] | null>(null);
  const apps = appList ?? [self];
  const root = place?.root;
  const readApps = useCallback(async () => {
    const list = await omc.op<AppEntry[]>("apps").catch(() => []);
    setAppList(list.some((app) => app.name === self.name) ? list : [...list, self]);
  }, [omc]);
  useEffect(() => {
    if (root) void readApps();
  }, [root, readApps]);
  const openSwitcher = () => {
    if (!place) return;
    void Promise.all([omc.op<AppSession[]>("sessions").catch(() => []), readApps()]).then(([s]) =>
      setSwitcher(switchItems(s, recent, place.root, "articula")),
    );
  };
  // another app's file: the kit's window over the stage (Preview first), or its app (Straight to the app); a .mo here
  const preview = useFilePreview({
    apps,
    self: self.name,
    settings: shared,
    here: (path) => void openDocument(fullPath(path) || !root ? path : `${root}/${path}`),
    openIn: (app, path) =>
      omc.op<{ url: string }>("app_open", { app, root: place?.root, path }).then((r) => (went(), r)),
    read: (path, signal) => serverFetch(fileUrl(path), { signal, headers: omc.headers }),
    before: settle,
    originOf: async (path) => {
      const response = await serverFetch(fileUrl(path), { headers: omc.headers });
      if (response.ok) return (await pbrHead(await response.blob()))?.app;
    },
    failed: (e, path) => stay(e, "articula.msg.open-elsewhere-failed", { name: baseName(path) }),
  });
  const waiting = useRef<{ root: string; path: string; how?: { explicit?: boolean } } | null>(null);
  const openFile = preview.open;
  const switchFile = useCallback(
    (p: string, how?: { explicit?: boolean }) => {
      if (!root) return;
      const path = inWorkspace(p, root);
      if (appList) return void openFile(path, how);
      waiting.current = { root, path, how };
    },
    [appList, openFile, root],
  );
  useEffect(() => {
    const request = waiting.current;
    if (!request || !appList) return;
    waiting.current = null;
    if (request.root === root) openFile(request.path, request.how);
  }, [appList, openFile, root]);
  const deepOpen = useRef(new URLSearchParams(location.search).get("open"));
  useEffect(() => {
    const path = deepOpen.current;
    if (!path || place === undefined) return;
    deepOpen.current = null;
    if (!root || /\.mo$/i.test(path)) void openDocument(fullPath(path) || !root ? path : `${root}/${path}`);
    else switchFile(path);
  }, [openDocument, place, root, switchFile]);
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
    preview: preview.window,
    describeFile,
    onDrop,
    openInMalachite,
    openRecent,
    openSwitcher,
    recentItems,
    showFiles,
    switchFile,
  };
}
