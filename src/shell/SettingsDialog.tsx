// Settings: the kit's pages (General, Editor, Shortcuts) and Articula's own (omc, the libraries, the solver, export),
// with the hub's when a hub is open. Open on the page the page's state says (src/state/dialogs.ts).
import type { ComponentProps } from "react";
import {
  GeneralSettings,
  HelpScope,
  Icon,
  Key,
  SettingRow,
  Settings,
  SettingsSection,
  ShortcutList,
  type Command,
} from "@paperboatlab/ui";
import { EditorSettingsPane, type EditorSettings } from "@paperboatlab/ui/editor";
import type { Hub } from "@paperboatlab/ui/hub";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import type { OmcStatus } from "../omc/omc.ts";
import { usePage } from "../state/page.tsx";
import { HELP } from "./docs.ts";
import { useGuestWhy, useIsGuest } from "./guest.ts";
import { MENUS } from "./menus.ts";

type General = ComponentProps<typeof GeneralSettings>;

/** The pages with settings of their own, for Ctrl K (the kit's settingItems). */
export const SETTING_PAGES = [
  { id: "general", label: "General" },
  { id: "editor", label: "Editor" },
];

export function SettingsDialog({
  settings,
  set,
  status,
  editor,
  setEditor,
  commands,
  place,
  hub,
  modelOpen,
  exportWhy,
  onSolver,
  onExport,
  onConnect,
  onClosePlace,
}: {
  settings: General["settings"];
  set: General["set"];
  status: OmcStatus;
  editor: EditorSettings;
  setEditor: (next: EditorSettings) => void;
  commands: Command[];
  place: Place | null | undefined;
  hub: Hub | undefined;
  /** a model is open: its solver can be set */
  modelOpen: boolean;
  /** why Export station… can't run, when it can't */
  exportWhy: string;
  onSolver: () => void;
  onExport: () => void;
  /** The Hubs window; undefined where no Launcher can draw it. */
  onConnect?: () => void;
  onClosePlace: () => void;
}) {
  const { state, dispatch } = usePage();
  const exportOff = useGuestWhy("file.export");
  const closeOff = useGuestWhy("file.closeWorkspace");
  const guest = useIsGuest();
  const page = state.dialogs.settings;
  if (!page) return null;
  const close = () => dispatch({ type: "dialogs/close", dialog: "settings" });
  const omcVersion = /\d+\.\d+\.\d+/.exec(status.version)?.[0];
  return (
    <HelpScope id={HELP.settings}>
      <Settings
        app="Articula"
        page={page}
        onClose={close}
        pages={[
          {
            id: "general",
            label: "General",
            icon: "a-settings",
            body: <GeneralSettings settings={settings} set={set} />,
          },
          {
            id: "articula",
            label: "Articula",
            icon: "mark-articula",
            body: (
              <>
                <SettingsSection title="OpenModelica">
                  <SettingRow
                    label="omc"
                    hint={`${status.state === "ready" ? "Running" : status.state === "failed" ? "Stopped: the next call starts a new session" : "Starting"}${status.mode ? `, ${status.mode === "native" ? "on this computer" : `in ${status.mode}`}` : ""}; one session per workspace`}
                  >
                    <span className="well">{omcVersion ?? "…"}</span>
                  </SettingRow>
                  <SettingRow
                    label="Libraries"
                    hint={
                      guest ? "Modelica libraries are the host's" : "Modelica libraries are yours, in every workspace"
                    }
                  >
                    <Key
                      size="sm"
                      icon="package"
                      onClick={() => (close(), dispatch({ type: "dialogs/open", dialog: "packages" }))}
                    >
                      Libraries…
                    </Key>
                  </SettingRow>
                </SettingsSection>
                <SettingsSection title="Simulation">
                  <SettingRow label="Solver" hint="omc's integrator, kept per model">
                    <Key
                      size="sm"
                      disabled={!modelOpen}
                      title={modelOpen ? undefined : "open a model first"}
                      onClick={() => (close(), onSolver())}
                    >
                      Simulation setup…
                    </Key>
                  </SettingRow>
                </SettingsSection>
                <SettingsSection title="Export">
                  <SettingRow label="Station" hint="A model or block becomes a Paperboat station (.pst) for Simplicial">
                    <Key
                      size="sm"
                      disabled={!!(exportOff ?? exportWhy)}
                      title={exportOff ?? (exportWhy || undefined)}
                      onClick={() => (close(), onExport())}
                    >
                      Export station…
                    </Key>
                  </SettingRow>
                </SettingsSection>
              </>
            ),
          },
          {
            id: "editor",
            label: "Editor",
            icon: "file-code",
            // Articula's editor completes nothing and lints nothing: those two switches would do nothing
            body: <EditorSettingsPane settings={editor} onSettings={setEditor} without={["autocomplete", "lint"]} />,
          },
          ...(place?.kind === "hub"
            ? [
                {
                  id: "hub",
                  label: "Hub",
                  icon: "hub" as const,
                  body: (
                    <div className="hub-settings">
                      <SettingsSection title="The hub">
                        <SettingRow label="Name">
                          <span className="well">{place.name}</span>
                        </SettingRow>
                        <SettingRow label="Folder">
                          <span className="well wide" title={place.root}>
                            <Icon name="folder" />
                            <span>{`\u200e${hub?.path ?? place.root}`}</span>
                          </span>
                        </SettingRow>
                        {onConnect && (
                          <SettingRow label="Switch hub" hint="The open models close; unsaved changes ask first">
                            <Key size="sm" onClick={() => (close(), onConnect())}>
                              Switch hub…
                            </Key>
                          </SettingRow>
                        )}
                        <SettingRow label="Close hub" hint="Back to the Start page">
                          <Key
                            size="sm"
                            disabled={!!closeOff}
                            title={closeOff}
                            onClick={() => (close(), onClosePlace())}
                          >
                            Close hub
                          </Key>
                        </SettingRow>
                        <p className="settings-note">
                          The hub's own settings (its author, history and what it leaves out) are set in Malachite.
                        </p>
                      </SettingsSection>
                    </div>
                  ),
                },
              ]
            : []),
          {
            id: "shortcuts",
            label: "Shortcuts",
            icon: "keys",
            body: <ShortcutList commands={commands} menus={MENUS} />,
          },
        ]}
      />
    </HelpScope>
  );
}
