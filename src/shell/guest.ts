// What a guest of a shared hub can't use, in one place: the controls, why each is off, and the server's ops it sends.
// The server refuses those ops whatever the page shows (server/src/shared.cpp's table); test/guest.test.ts holds the
// two together. The menus, Ctrl K and the keys get it through `guestCommands`, the pages through `guestWhy`.
import type { Command, MenuEntry } from "@paperboatlab/ui";
import type { RecentEntry } from "@paperboatlab/ui/workspace";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { OmcCalls } from "../omc/omc.ts";

/** A shared hub's guest, and whether the hub was shared with --run-code. */
export type Guest = { run: boolean };

/** The words, as Julix and Simplicial put them. */
const WHY = {
  // a folder or a hub of one's own choosing: the desktop's, which a shared page isn't
  desktop: "Available in desktop Articula.",
  // the computer that shares the hub: its programs, its libraries and its files outside the hub
  host: "Only on the computer that shares this hub.",
  // allowed once the hub is shared with --run-code
  run: "Running code needs host permission.",
};
/** The packages page's line over its greyed keys (Simplicial's Toolkits page). */
export const PACKAGES_WHY = "Only the host can install or upgrade libraries.";

/** Each control: [why it is off, ...the server's host and run ops it sends]. A command's id, or the control's own. */
export const CONTROLS: Record<string, [keyof typeof WHY, ...string[]]> = {
  "file.open": ["desktop", "hub_files"],
  "file.openFolder": ["desktop", "open_folder"],
  "file.saveAs": ["desktop", "hub_files"],
  "file.connect": ["desktop", "connect", "hubs"], // a browser has no Hubs window: the command isn't there
  "file.closeWorkspace": ["desktop", "close_workspace"],
  "recent.clear": ["host", "recent_forget"],
  example: ["host", "example_open", "package_plan", "package_install"], // every `example:<id>`
  "import-as": ["host", "hub_files"], // the dialog lists the files it reads with hub_files
  "package.make": ["host", "package_make", "package_pack", "package_install_made", "package_install_state"],
  runtimes: ["host", "manage_runtimes"],
  "libraries.change": ["host", "packages", "package_install"], // the packages page's install and upgrade
  "export.folder": ["host", "hub_files"], // the Export dialog's Change…
  "station.serve": ["host", "export", "open_simplicial"], // it answers on the host's own localhost
  "make-machine": ["host", "make_machine"],
  simulate: ["run", "simulate"],
  "file.export": ["run", "transfer"], // Export…, and every Export station…
  "export-as": ["run", "transfer"],
  cpp: ["run", "generate"],
};

/** The server's host ops no control sends for a guest: nothing to grey. */
export const UNOFFERED = [
  "allow_code", // the notice has its Allow key only for who may run code (shell/codeNotice.tsx)
  "app_open", // a guest's list of apps is Articula alone: no "Open in…" on another app's file
  "apps",
  "sessions",
  "open_packages", // behind the missing-library and Make notices, which a guest never gets
  "package_check",
  "settings_write", // a guest's settings stay in their browser (shell/settings.ts)
];

/** Why `id` is off for this window's guest; undefined: it works, as everything does on the desktop. */
export function guestWhy(guest: Guest | undefined, id: string): string | undefined {
  if (!guest) return;
  const off = CONTROLS[id.startsWith("example:") ? "example" : id]?.[0];
  if (off && !(off === "run" && guest.run)) return WHY[off];
}

const greyed = (entry: MenuEntry, why: string | undefined): MenuEntry =>
  why ? ({ ...(entry as object), disabled: true, why, run: () => {} } as MenuEntry) : entry;

/** The window's commands as a guest has them: off ones greyed with their reason, their keys doing nothing. */
export function guestCommands(commands: Command[], guest: Guest | undefined): Command[] {
  if (!guest) return commands;
  return commands.map((c) => {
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

export const GuestContext = createContext<Guest | undefined>(undefined);
/** `guestWhy` of this window. */
export const useGuestWhy = (id: string) => guestWhy(useContext(GuestContext), id);

/** This window's guest: undefined on the desktop. Running code is off until the server has said it is on. */
export function useGuest(omc: OmcCalls, shared: boolean): Guest | undefined {
  const [run, setRun] = useState(false);
  useEffect(() => {
    if (!shared) return;
    void omc.op<{ shared?: { execute?: boolean } | null }>("about").then(
      (about) => setRun(about.shared?.execute === true),
      () => undefined,
    );
  }, [omc, shared]);
  return useMemo(() => (shared ? { run } : undefined), [shared, run]);
}
