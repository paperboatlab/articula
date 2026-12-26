// The window's bar: the mark, the menus, the workspace's well and the keys at its right end.
/** The cards the Panels key shows and hides, with their keys. */
export const PANELS: { side: Side; name: string; keys: string }[] = [
  { side: "l", name: "Files and library", keys: "Ctrl B" },
  { side: "r", name: "Simulate", keys: "Ctrl Alt B" },
];
/** The window as the Panels key sketches it: files, the model, Simulate. */
const LAYOUT: Record<string, PaneRect> = { l: [4, 4, 12, 36], m: [18, 4, 26, 36], r: [46, 4, 14, 36] };
import {
  AppMark,
  type Command,
  MenuBar,
  type MenuEntry,
  type Message,
  messageCounts,
  type PaneRect,
  type usePanelFit,
  type useToasts,
} from "@paperboatlab/ui";
import {
  HubPeople,
  type Opening as OpeningState,
  type SharedHub,
  type useOpening,
  type Workspace as Place,
  WorkspaceWell,
} from "@paperboatlab/ui/workspace";
import type { RefObject } from "react";
import { sharedPage } from "../live/hub.ts";
import type { StudioModel } from "../model/types.ts";
import type { OmcStatus } from "../omc/omc.ts";
import { BarKeys } from "./BarKeys.tsx";
import type { Side } from "./commands.ts";
import { MENUS } from "./menus.ts";
import type { AppHub } from "./place.tsx";

export type TopBarProps = {
  bar: (bar: HTMLElement | null) => void;
  board?: { on: boolean; onToggle: () => void };
  checking: boolean;
  closePlace: () => void;
  commands: Command[];
  conKey: RefObject<HTMLButtonElement | null>;
  fileOpening: OpeningState | null;
  fit: ReturnType<typeof usePanelFit>;
  home: string | undefined;
  hubs: AppHub[] | null;
  /** Before the Launcher takes this window to another hub: unsaved work is asked about, then `go`. */
  leave: (go: () => void) => void;
  live: boolean;
  messages: Message[];
  model: StudioModel | undefined;
  notes: ReturnType<typeof useToasts>;
  opener: ReturnType<typeof useOpening>;
  /** Opens a file of the shared hub, by its path in it. */
  openInHub: (path: string) => void;
  pickFolder: () => void;
  place: Place | null | undefined;
  recentItems: MenuEntry[];
  runCheck: (quiet?: boolean) => Promise<unknown>;
  running: boolean;
  /** The shared hub this page is of: who else is in it, and where. */
  sharedHub: SharedHub | undefined;
  showFiles: () => void;
  status: OmcStatus;
  toggle: (id: string, hide?: boolean) => void;
};

export function TopBar(o: TopBarProps) {
  const {
    bar,
    board,
    checking,
    closePlace,
    commands,
    conKey,
    fileOpening,
    fit,
    home,
    hubs,
    leave,
    live,
    messages,
    model,
    notes,
    opener,
    openInHub,
    pickFolder,
    place,
    recentItems,
    runCheck,
    running,
    sharedHub,
    showFiles,
    status,
    toggle,
  } = o;
  const shared = sharedPage(globalThis.location?.pathname ?? "");
  return (
    <header ref={bar} className="bar">
      <span className="lk">
        <AppMark app="articula" size={26} idle={!live} label="Articula" />
        <span className="wm">Articula</span>
      </span>
      <MenuBar commands={commands} menus={MENUS} />
      {place && (
        <WorkspaceWell
          workspace={place}
          home={home}
          recent={recentItems}
          hubs={hubs ?? []}
          opening={opener.opening ?? fileOpening}
          onOpenFolder={pickFolder}
          onClose={shared ? undefined : closePlace}
          onLeave={leave}
          onSignOut={shared?.signOut}
          hubData={shared?.hubData}
          onFiles={showFiles}
        />
      )}
      <BarKeys
        people={sharedHub && <HubPeople hub={sharedHub} open={openInHub} />}
        board={board}
        modelOpen={!!model}
        checking={checking}
        onCheck={() => void runCheck()}
        consoleKey={conKey}
        messageErrors={messageCounts(messages).error}
        status={status}
        running={running}
        notes={notes}
        panels={PANELS.map((p) => ({ id: p.side, label: p.name, keys: p.keys, shown: fit.shown(p.side) }))}
        layout={LAYOUT}
        onToggle={toggle}
      />
    </header>
  );
}
