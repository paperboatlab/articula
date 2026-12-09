// The window's bar: the mark, the menus, the workspace's well and the keys at its right end.
/** The cards the Panels key shows and hides, with their keys. */
export const PANELS: { side: Side; name: string; keys: string }[] = [
  { side: "l", name: "Files and library", keys: "Ctrl B" },
  { side: "r", name: "Source and Simulate", keys: "Ctrl Alt B" },
];
/** The window as the Panels key sketches it: files, the model, source and simulate. */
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
  type Opening as OpeningState,
  type useOpening,
  type Workspace as Place,
  WorkspaceWell,
} from "@paperboatlab/ui/workspace";
import type { RefObject } from "react";
import type { StudioModel } from "../model/types.ts";
import type { OmcStatus } from "../omc/omc.ts";
import { BarKeys } from "./BarKeys.tsx";
import type { Side } from "./commands.ts";
import { MENUS } from "./menus.ts";
import type { AppHub } from "./place.tsx";

export type TopBarProps = {
  bar: (bar: HTMLElement | null) => void;
  checking: boolean;
  closePlace: () => void;
  commands: Command[];
  conKey: RefObject<HTMLButtonElement | null>;
  connect: (id: string) => void;
  fileOpening: OpeningState | null;
  fit: ReturnType<typeof usePanelFit>;
  home: string | undefined;
  hubs: AppHub[] | null;
  live: boolean;
  messages: Message[];
  model: StudioModel | undefined;
  newHub: () => void;
  notes: ReturnType<typeof useToasts>;
  openConnect: () => undefined;
  openInMalachite: () => null | undefined;
  opener: ReturnType<typeof useOpening>;
  pickFolder: () => void;
  place: Place | null | undefined;
  recentItems: MenuEntry[];
  runCheck: (quiet?: boolean) => Promise<unknown>;
  running: boolean;
  showFiles: () => void;
  status: OmcStatus;
  toggle: (id: string, hide?: boolean) => void;
};

export function TopBar(o: TopBarProps) {
  const {
    bar,
    checking,
    closePlace,
    commands,
    conKey,
    connect,
    fileOpening,
    fit,
    home,
    hubs,
    live,
    messages,
    model,
    newHub,
    notes,
    openConnect,
    openInMalachite,
    opener,
    pickFolder,
    place,
    recentItems,
    runCheck,
    running,
    showFiles,
    status,
    toggle,
  } = o;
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
          onConnect={openConnect}
          onClose={closePlace}
          onSwitchHub={connect}
          onNewHub={newHub}
          onOpenInMalachite={openInMalachite}
          onUseFolder={pickFolder}
          onFiles={showFiles}
        />
      )}
      <BarKeys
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
