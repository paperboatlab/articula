// The bar's right end, in the order every app has: Check (with a model open), the others in a shared hub, the runtimes
// key (omc: its state, where it runs; the libraries), the Console key (its badge: the log's errors and the messages'),
// the notifications, the Board key (with a folder open), the Panels key and the window's keys. The Console key reads and
// toggles the page's state (src/state/console.ts).
import type { ComponentProps, ReactNode, RefObject } from "react";
import { describe, Icon, Key, Notifications, PanelsKey, RuntimesKey, WindowKeys } from "@paperboatlab/ui";
import { BoardKey } from "@paperboatlab/ui/board";
import type { OmcStatus } from "../omc/omc.ts";
import { logErrors } from "../state/console.ts";
import { usePage } from "../state/page.tsx";
import { BOARD_KEYS } from "./commands.ts";
import { useIsGuest } from "./guest.ts";

type Panels = ComponentProps<typeof PanelsKey>;

export function BarKeys({
  people,
  board,
  modelOpen,
  checking,
  onCheck,
  consoleKey,
  messageErrors,
  status,
  running,
  notes,
  panels,
  layout,
  onToggle,
}: {
  /** The others in the shared hub this page is of. */
  people?: ReactNode;
  /** The Board in place of the model, and back; none without a folder. */
  board?: { on: boolean; onToggle: () => void };
  modelOpen: boolean;
  checking: boolean;
  onCheck: () => void;
  consoleKey: RefObject<HTMLButtonElement | null>;
  /** the messages' errors, for the Console key's badge with the log's */
  messageErrors: number;
  status: OmcStatus;
  /** a simulation runs: omc is busy */
  running: boolean;
  notes: ComponentProps<typeof Notifications>;
  panels: Panels["panels"];
  layout: Panels["layout"];
  onToggle: Panels["onToggle"];
}) {
  const { state, dispatch } = usePage();
  const guest = useIsGuest();
  const errors = logErrors(state.console) + messageErrors;
  const omcVersion = /\d+\.\d+\.\d+/.exec(status.version)?.[0];
  return (
    <span className="bend">
      {modelOpen && (
        <Key
          size="sm"
          kind="quiet"
          icon="check"
          disabled={checking}
          onClick={onCheck}
          title={`Check the model (${describe("Ctrl Shift C")})`}
        >
          <span className="bar-label">{checking ? "Checking…" : "Check"}</span>
        </Key>
      )}
      {people}
      <RuntimesKey
        scope="this workspace"
        runtimes={[
          {
            id: "omc",
            name: `OpenModelica${omcVersion ? ` ${omcVersion}` : ""}`,
            lang: "omc",
            via: status.mode,
            state: running
              ? "busy"
              : status.state === "checking"
                ? "starting"
                : status.state === "failed"
                  ? "failed"
                  : "idle",
            now: running ? "simulating" : "working",
            note: status.state === "failed" ? "the next call starts a new session" : undefined,
          },
        ]}
        footer={(close) => (
          <>
            <span>{guest ? "The libraries are the host's." : "Your libraries are in every workspace."}</span>
            <Key
              size="sm"
              kind="quiet"
              icon="package"
              onClick={() => {
                close();
                dispatch({ type: "dialogs/open", dialog: "packages" });
              }}
            >
              Libraries…
            </Key>
          </>
        )}
      />
      <button
        ref={consoleKey}
        type="button"
        className="key round"
        aria-label={`Console (${describe("Ctrl `")})`}
        title={`Console (${describe("Ctrl `")})`}
        aria-pressed={state.console.shown}
        onClick={() => dispatch({ type: "console/toggle" })}
      >
        <Icon name="a-console" />
        {errors > 0 && <b className="badge bad">{errors}</b>}
      </button>
      <Notifications {...notes} />
      {board && <BoardKey {...board} back="the model" keys={describe(BOARD_KEYS)} />}
      <PanelsKey panels={panels} layout={layout} onToggle={onToggle} />
      <WindowKeys />
    </span>
  );
}
