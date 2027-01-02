// What a guest of a shared hub can't use, in one place: the controls, why each is off, and the server's ops it sends.
// The server refuses those ops whatever the page shows (server/src/shared.cpp's table); test/guest.test.ts holds the
// two together. The menus, Ctrl K and the keys get it through `guestCommands`, the pages through `guestWhy`. And what
// a guest has in place of the host's: the hub's file list from the page's tree, and Save as that replaces no file.
import type { Command, MenuEntry } from "@paperboatlab/ui";
import type { FileEntry } from "@paperboatlab/ui/files";
import { baseName, type RecentEntry } from "@paperboatlab/ui/workspace";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { OmcCalls, OmcClient } from "../omc/omc.ts";
import { inWorkspace, treeRows, type Workspace } from "./workspace.ts";

/** A shared hub's guest, and whether they may run code there. */
export type Guest = { run: boolean };

/** The words, as Julix and Simplicial put them. */
const WHY = {
  // a folder or a hub of one's own choosing: the desktop's, which a shared page isn't
  desktop: "Available in desktop Articula.",
  // the computer that shares the hub: its programs, its libraries and its files outside the hub
  host: "Only on the computer that shares this hub.",
  // the host says for each person whether they may run code, also while they are in
  run: "The host hasn't let you run code in this hub. Ask the host to allow it.",
};
/** The packages page's line over its greyed keys (Simplicial's Toolkits page). */
export const PACKAGES_WHY = "Only the host can install or upgrade libraries.";

/** Each control: [why it is off, ...the server's host and run ops it sends]. A command's id, or the control's own. */
export const CONTROLS: Record<string, [keyof typeof WHY, ...string[]]> = {
  "file.openFolder": ["desktop", "open_folder"],
  "file.connect": ["desktop", "connect", "hubs"], // a browser has no Hubs window: the command isn't there
  "file.closeWorkspace": ["desktop", "close_workspace"],
  "recent.clear": ["host", "recent_forget"],
  "package.make": ["host", "package_make", "package_pack", "package_install_made", "package_install_state"],
  runtimes: ["host", "manage_runtimes"],
  "libraries.change": ["host", "packages", "package_install"], // the packages page's install and upgrade
  "export.folder": ["host", "hub_files"], // the Export dialog's Change…
  "station.serve": ["host", "export", "open_simplicial"], // it answers on the host's own localhost
  "make-machine": ["host", "make_machine"],
  simulate: ["run", "simulate", "runs_remove", "run_pin"], // and the cards of the runs, which have no × and no pin then
  // writing anything out. The Export window itself opens: Station's settings and block are edits of the model
  export: ["run", "transfer"],
  cpp: ["run", "generate"],
};

/** The server's host ops no control sends for a guest: nothing to grey. */
export const UNOFFERED = [
  "allow_code", // the notice has its Allow key only for who may run code (shell/codeNotice.tsx)
  "example_open", // a guest's example is copied into the hub (example_copy), never opened on the host's computer
  "package_plan", // nor is its package offered
  "app_reopen", // nor is an app updated and reopened from a guest's browser
  "app_open", // a guest's list of apps is Articula alone: no "Open in…" on another app's file
  "apps",
  "list", // nor are what Paperboat lists: its rows open another app or install
  "sessions",
  "open_packages", // behind the missing-library notice's Find key and the Make notice, neither of which a guest has
  "package_check",
  "settings_write", // a guest's settings stay in their browser (shell/settings.ts)
  "omc", // its editing calls, and the three below: a guest's edits go by the live text (live/draw.ts)
  "set_graphic",
  "set_diagram",
  "set_icon",
  "put_back",
  "save", // the share writes the live text as it changes
  "prepare_save", // and saves nothing ahead of omc
  "save_prepared",
  "saved_prepared",
  "save_typed",
];

/** Why `id` is off for this window's guest; undefined: it works, as everything does on the desktop. */
export function guestWhy(guest: Guest | undefined, id: string): string | undefined {
  if (!guest) return;
  const off = CONTROLS[id]?.[0];
  if (off && !(off === "run" && guest.run)) return WHY[off];
}

const greyed = (entry: MenuEntry, why: string | undefined): MenuEntry =>
  why ? ({ ...(entry as object), disabled: true, why, run: () => {} } as MenuEntry) : entry;

/** The window's commands as a guest has them: off ones greyed with their reason, their keys doing nothing. */
export function guestCommands(commands: Command[], guest: Guest | undefined): Command[] {
  if (!guest) return commands;
  return commands.map((c) => {
    // an example is a copy in the hub for a guest, and the package one needs is the host's to install
    if (c.id.startsWith("example:"))
      return { ...c, label: c.label.replace(/^Open/, "Copy"), meta: c.meta?.replace(/^installs /, "needs ") };
    const why = guestWhy(guest, c.id);
    // a submenu opens whatever its command says, so its entries are greyed themselves: all, or those that are controls
    const sub = c.sub?.map((e) => (typeof e === "object" && "id" in e ? greyed(e, why ?? guestWhy(guest, e.id)) : e));
    if (!why) return sub ? { ...c, sub } : c;
    return { ...c, ...(sub ? { sub } : {}), enabled: false, why, run: () => {} };
  });
}

/** The recent list a guest sees: files only. The server leaves out what isn't in the hub (shared.cpp's
 *  guest_result); a folder or a hub in it would open nothing for a guest. */
export const guestRecent = (recent: RecentEntry[], guest: Guest | undefined) =>
  guest ? recent.filter((e) => e.kind === "file") : recent;

/** The hub's files for the kit's picker from what Files reads (`tree`), paths in the hub: the host's `hub_files` is
 *  closed to a guest. */
export function treeFiles(workspace: Workspace): FileEntry[] {
  const { root } = workspace;
  const file = (path: string, depth: number): FileEntry => ({
    name: baseName(path),
    path: inWorkspace(path, root),
    kind: "file",
    depth,
  });
  return treeRows(workspace).flatMap((e): FileEntry[] =>
    e.kind === "package"
      ? [
          { name: e.name, path: inWorkspace(e.path, root), kind: "folder", depth: e.depth },
          file(`${e.path}/package.mo`, e.depth + 1),
        ]
      : e.kind === "folder"
        ? [{ name: e.name, path: inWorkspace(e.path, root), kind: "folder", depth: e.depth }]
        : [file(e.path, e.depth)],
  );
}

/** What a picker lists of the hub: the host's walk of its folders, or a guest's tree. The host's files bring when they
 *  were changed and their size (the server's `at`, in seconds, and `size`), which the Open picker says. */
export const hubList = (omc: OmcCalls, root: string, guest: boolean): Promise<FileEntry[]> =>
  guest
    ? omc.op<Workspace>("tree").then(treeFiles)
    : omc
        .op<(FileEntry & { at?: number })[]>("hub_files", { root })
        .then((files) => files.map((f) => (f.at === undefined ? f : { ...f, modifiedAt: f.at * 1000 })));

/** For a guest's Save as picker. The kit's offers Replace where a listed path is the one typed; a listed file's path
 *  here carries a mark no typed one has (its folder reads the same), so nothing is ever offered to be replaced. */
export const unreplaceable = (files: FileEntry[]) =>
  files.map((f) => (f.kind === "file" ? { ...f, path: `${f.path}\0` } : f));

/** `path`, else with -2, -3… before its extension, the first that isn't taken. */
export function freePath(path: string, taken: ReadonlySet<string>): string {
  const [, stem, ext = ""] = /^(.*?)(\.[^./]*)?$/.exec(path)!;
  let free = path;
  for (let n = 2; taken.has(free); n++) free = `${stem}-${n}${ext}`;
  return free;
}

export const GuestContext = createContext<Guest | undefined>(undefined);
export const useIsGuest = () => !!useContext(GuestContext);
/** `guestWhy` of this window. */
export const useGuestWhy = (id: string) => guestWhy(useContext(GuestContext), id);

/** This window's guest: undefined on the desktop. Running code is off until the server has said it is on. The host can
 *  change a person's right while they are in: the share ends their connections, and the window that comes back asks
 *  again. */
export function useGuest(omc: OmcCalls & Partial<Pick<OmcClient, "onLine">>, shared: boolean): Guest | undefined {
  const [run, setRun] = useState(false);
  useEffect(() => {
    if (!shared) return;
    const ask = () =>
      void omc.op<{ shared?: { execute?: boolean } | null }>("about").then(
        (about) => setRun(about.shared?.execute === true),
        () => undefined,
      );
    ask();
    return omc.onLine?.((up) => void (up && ask()));
  }, [omc, shared]);
  return useMemo(() => (shared ? { run } : undefined), [shared, run]);
}
