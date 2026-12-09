// The window's own dialogs, over whatever is open: the Library and Packages, About, Settings, the Console,
// help, the screenshot, the toasts, Switch app, Ctrl K's search, an example's offer and MSL's.
import {
  type Command,
  ExampleOffer,
  type HelpProvider,
  HelpScope,
  HelpWindow,
  type Log,
  type Message,
  Search,
  type SearchItem,
  Toasts,
  type TransferMode,
  type useToasts,
} from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import { PackageWindow } from "@paperboatlab/ui/packages";
import {
  type AppEntry,
  AppSwitcher,
  openInApp,
  type SharedSettings,
  type SwitchItem,
  type useSettings,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import type { Offer } from "../library/examples.ts";
import { MslOffer } from "../library/MslOffer.tsx";
import { Packages } from "../library/Packages.tsx";
import type { MessageId, Values } from "../messages.ts";
import type { StudioModel } from "../model/types.ts";
import type { OmcClient, OmcStatus } from "../omc/omc.ts";
import type { Dialog, DialogsView } from "../state/dialogs.ts";
import type { Actions, RunFailure } from "../store/index.tsx";
import { AboutDialog } from "./AboutDialog.tsx";
import { ConsoleDialog } from "./ConsoleDialog.tsx";
import { LibraryModal } from "./Dialogs.tsx";
import { failed, HELP, toast } from "./docs.ts";
import type { AppHub, PlaceExample } from "./place.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";

import { usePage } from "../state/page.tsx";
export type WindowDialogsProps = {
  actions: Actions;
  apps: AppEntry[];
  checking: boolean;
  closeDialog: (dialog: Dialog | "settings" | "help" | "newClass") => void;
  closeOffer: () => void;
  closePlace: () => void;
  commands: Command[];
  conKey: RefObject<HTMLButtonElement | null>;
  dialogs: DialogsView;
  editor: EditorSettings;
  example: PlaceExample | null;
  exampleFooter: (sel: SearchItem | undefined) => string | undefined;
  exportReady: boolean;
  exportWhy:
    | ""
    | "only a model or a block can be exported to Paperboat"
    | "add a public parameter or an input/output first";
  helpProvider: HelpProvider;
  hub: AppHub | undefined;
  installAndOpen: (o: Offer) => void;
  messages: Message[];
  model: StudioModel | undefined;
  notes: ReturnType<typeof useToasts>;
  offer: Offer | null;
  omc: OmcClient;
  openConnect: () => undefined;
  openInMalachite: () => null | undefined;
  openMessage: (message: Message) => void;
  openStop: (f: RunFailure) => void;
  openTransfer: (mode: TransferMode, kind?: string) => void;
  place: Place | null | undefined;
  runCheck: (quiet?: boolean) => Promise<unknown>;
  say: (text: string, level?: Log["level"]) => void;
  searchItems: SearchItem[];
  selectedMessage: Message | null;
  set: ReturnType<typeof useSettings>[1];
  setEditor: (next: EditorSettings) => void;
  setLibraries: Dispatch<SetStateAction<number>>;
  setSwitcher: Dispatch<SetStateAction<SwitchItem[] | null>>;
  settle: () => Promise<boolean>;
  shared: SharedSettings;
  shot: { commands: Command[]; element: ReactNode };
  show: ReturnType<typeof useToasts>["show"];
  status: OmcStatus;
  stay: (err: unknown, id: MessageId, params?: Values) => void;
  stopped: RunFailure | null;
  switchFile: (p: string) => null | undefined;
  switcher: SwitchItem[] | null;
  went: () => void;
};

export function WindowDialogs(o: WindowDialogsProps) {
  const { dispatch } = usePage();
  const {
    actions,
    apps,
    checking,
    closeDialog,
    closeOffer,
    closePlace,
    commands,
    conKey,
    dialogs,
    editor,
    example,
    exampleFooter,
    exportReady,
    exportWhy,
    helpProvider,
    hub,
    installAndOpen,
    messages,
    model,
    notes,
    offer,
    omc,
    openConnect,
    openInMalachite,
    openMessage,
    openStop,
    openTransfer,
    place,
    runCheck,
    say,
    searchItems,
    selectedMessage,
    set,
    setEditor,
    setLibraries,
    setSwitcher,
    settle,
    shared,
    shot,
    show,
    status,
    stay,
    stopped,
    switchFile,
    switcher,
    went,
  } = o;
  return (
    <>
      {dialogs.library && (
        <LibraryModal
          onLoad={(lib) => {
            const id = show({ ...toast("articula.msg.library-loading", { library: lib }), state: "working" });
            return actions.loadLibrary(lib).then(
              () => (
                setLibraries((n) => n + 1), void show({ id, ...toast("articula.msg.library-loaded", { library: lib }) })
              ),
              (e: Error) => (
                say(e.message, "error"),
                void show({ id, ...failed("articula.msg.library-not-loaded", e, { library: lib }) })
              ),
            );
          }}
          onClose={() => closeDialog("library")}
        />
      )}

      {dialogs.packages && (
        <HelpScope id={HELP.libraries}>
          <PackageWindow
            title="Modelica libraries"
            tags={[status.version || "omc", "yours, in every workspace"]}
            onClose={() => closeDialog("packages")}
          >
            <Packages omc={omc} />
          </PackageWindow>
        </HelpScope>
      )}

      <AboutDialog omc={omc} status={status} />
      <SettingsDialog
        settings={shared}
        set={set}
        status={status}
        editor={editor}
        setEditor={setEditor}
        commands={commands}
        place={place}
        hub={hub}
        modelOpen={!!model}
        exportReady={exportReady}
        exportWhy={exportWhy}
        onSolver={() => commands.find((c) => c.id === "solver")?.run()}
        onExport={() => openTransfer("export", "station")}
        onConnect={openConnect}
        onClosePlace={closePlace}
        onMalachite={() => void openInMalachite()}
      />
      <ConsoleDialog
        triggerRef={conKey}
        messages={messages}
        selected={selectedMessage}
        onSelect={(message) => dispatch({ type: "messages/select", message })}
        onOpen={(m) => (stopped && m === messages[0] ? openStop(stopped) : openMessage(m))}
        checking={checking}
        canCheck={!!model}
        onCheck={() => void runCheck()}
      />
      {dialogs.help !== null && (
        <HelpScope id={HELP.help}>
          <HelpWindow
            app="Articula"
            provider={helpProvider}
            commands={commands}
            query={dialogs.help}
            onClose={() => closeDialog("help")}
          />
        </HelpScope>
      )}

      {shot.element}
      <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
      {switcher && (
        <HelpScope id={HELP["app-switcher"]}>
          <AppSwitcher
            items={switcher}
            example={!!example}
            labels={Object.fromEntries(apps.map((a) => [a.name, a.label]))}
            onClose={() => setSwitcher(null)}
            onFile={(p) => {
              setSwitcher(null);
              switchFile(p);
            }}
            onApp={(it) => {
              setSwitcher(null);
              void openInApp(
                { app: it.app, label: apps.find((a) => a.name === it.app)?.label ?? it.app, file: it.file },
                async () => ({ url: it.url }),
                { mode: shared.open, before: settle, path: "" },
              ).then(went, (e) => stay(e, "articula.msg.switch-failed"));
            }}
          />
        </HelpScope>
      )}
      {dialogs.search && (
        <HelpScope id={HELP.search}>
          <Search
            items={searchItems}
            footer={exampleFooter}
            scopes={["All", "Commands", "Files"]}
            placeholder={`Search ${place ? place.name : "the commands"}, or run a command`}
            onClose={() => closeDialog("search")}
          />
        </HelpScope>
      )}
      {offer && (
        <HelpScope id={HELP["example-offer"]}>
          <ExampleOffer
            name={offer.name}
            pkg={offer.pkg}
            version={offer.version}
            index={offer.index}
            adds={offer.adds}
            onInstall={() => installAndOpen(offer)}
            onClose={closeOffer}
          />
        </HelpScope>
      )}
      {/* the first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4), once omc is up */}
      <MslOffer omc={omc} ready={status.state === "ready"} show={show} />
    </>
  );
}
