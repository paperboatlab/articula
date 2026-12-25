// The ways to other files and apps: a deep link's file, Show files, Switch app (Alt A),
// another app's file (Files, Ctrl K: the kit's preview window, or straight to its app, as Settings says), the recent
// list, and a .mo dropped on the Start page.
import { formatBytes, type useToasts } from "@paperboatlab/ui";
import type { FileEntry } from "@paperboatlab/ui/files";
import { useFilePreview } from "@paperboatlab/ui/preview";
import {
  type AppEntry,
  type AppSession,
  baseName,
  focusFiles,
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
import { resultsService } from "./results.ts";
import { inWorkspace, openingFile, type Workspace } from "./workspace.ts";

/** A file of the workspace as the server serves it to the preview (GET /api/file), by its path in the workspace. */
const fileUrl = (path: string) => `api/file?path=${encodeURIComponent(path)}`;

const self: AppEntry = { name: "articula", label: "Articula", opens: ["mo"] };
const fullPath = (path: string) => /^(\/|~|[A-Za-z]:[\\/])/.test(path);

export type SwitcherOf = {
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  /** The folder's tree, as the Files rail has it; null until it is read. */
  listing: Workspace | null;
  malachite: boolean;
  omc: OmcClient;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  /** A document was asked for, by the person or for them: nothing is opened on the window's own after that. */
  asked: { readonly current: boolean };
  place: Place | null | undefined;
  /** The store's start is over, and whether it left a model open. */
  ready: boolean;
  shown: boolean;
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
    asked,
    fail,
    listing,
    malachite,
    omc,
    openDocument,
    place,
    ready,
    shown,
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
  // the well's name (Show files): the rail on Files, shown, its tree focused; Switch app… (Alt A): this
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
    // a results file opens in the app that wrote it
    originOf:
      apps.length > 1
        ? (path) =>
            resultsService(omc)
              .head(path)
              .then((r) => r.origin.app)
        : undefined,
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
  // A folder opened with nothing named (an example's window, Paperboat's, a link's) shows a model at once, not "No
  // model open". Looked for once, as the page starts: a model that is closed later stays closed.
  const starting = useRef(true);
  const named = useRef(deepOpen.current !== null);
  useEffect(() => {
    if (!starting.current || !ready || place === undefined || (place && listing?.root !== place.root)) return;
    starting.current = false;
    const tree = listing;
    if (!place || !tree || shown || named.current || asked.current) return;
    const example = tree.others?.some((one) => one.depth === 0 && one.name === "example.toml");
    const manifest = example
      ? serverFetch(fileUrl("example.toml"), { headers: omc.headers }).then((r) => (r.ok ? r.text() : ""))
      : Promise.resolve("");
    void manifest
      .catch(() => "")
      .then((text) => {
        const file = openingFile(tree, text);
        // asked again: a person may have picked a file while the manifest was on its way
        if (file && !asked.current) return openDocument(file);
      });
  }, [ready, place, listing, shown, omc, openDocument, asked]);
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
            <dd>{formatBytes(size)}</dd>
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
    openRecent,
    openSwitcher,
    recentItems,
    showFiles,
    switchFile,
  };
}
