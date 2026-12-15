// The Console window (Ctrl `, the bar's key): the log, and the model's messages with Check model. Shown, and on its
// tab, as the page's state says (src/state/console.ts).
import type { RefObject } from "react";
import {
  Console,
  describe,
  ConsoleWindow,
  HelpScope,
  Key,
  MessageList,
  logText,
  messageCounts,
  type Message,
} from "@paperboatlab/ui";
import { logErrors, type ConsoleTab } from "../state/console.ts";
import { usePage } from "../state/page.tsx";
import { HELP } from "./docs.ts";

export function ConsoleDialog({
  triggerRef,
  messages,
  selected,
  onSelect,
  onOpen,
  checking,
  canCheck,
  onCheck,
}: {
  /** the bar's key, which the window returns the focus to */
  triggerRef: RefObject<HTMLButtonElement | null>;
  messages: Message[];
  selected: Message | null;
  onSelect: (m: Message | null) => void;
  onOpen: (m: Message) => void;
  checking: boolean;
  /** a model is open to check */
  canCheck: boolean;
  onCheck: () => void;
}) {
  const { state, dispatch } = usePage();
  const con = state.console;
  if (!con.shown) return null;
  const { logs } = con;
  const counts = messageCounts(messages);
  return (
    <HelpScope id={HELP.console}>
      <ConsoleWindow
        onClose={() => dispatch({ type: "console/close" })}
        triggerRef={triggerRef}
        tab={con.tab}
        onTab={(t) => dispatch({ type: "console/tab", tab: t as ConsoleTab })}
        tabs={[
          {
            value: "log",
            label: "Log",
            count: logErrors(con),
            content: <Console logs={logs} />,
            meta: `${logs.length} ${logs.length === 1 ? "line" : "lines"}`,
            text: logs.length ? () => logs.map(logText).join("\n") : undefined,
          },
          {
            value: "messages",
            label: "Messages",
            count: messages.length,
            meta: `${counts.error} ${counts.error === 1 ? "error" : "errors"} · ${counts.warning} ${counts.warning === 1 ? "warning" : "warnings"}`,
            content: (
              <MessageList
                messages={messages}
                selected={selected}
                onSelect={onSelect}
                onOpen={onOpen}
                empty={`No messages. Model › Check (${describe("Ctrl Shift C")}).`}
              />
            ),
            tools: (
              <Key size="sm" kind="quiet" icon="check" disabled={checking || !canCheck} onClick={onCheck}>
                {checking ? "Checking…" : "Check model"}
              </Key>
            ),
          },
        ]}
      />
    </HelpScope>
  );
}
