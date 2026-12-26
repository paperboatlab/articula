// The model's messages, from wherever they come: Check's (or Check all's), omc's word on the Text view's text as it
// stands, what omc said as it translated the last run, what the 3D view says of its shapes, and a run that stopped; and
// the one selected. A new document starts with none. Pure; test/messagesState.test.ts runs it.
import type { Message } from "@paperboatlab/ui";
import type { RunFailure } from "../store/index.tsx";

/** The last Check's reply and messages (articula#145): the notch's balance and the Text view's marks. */
export type LastCheck = { reply: string; messages: Message[] };

export type MessagesView = {
  /** Check's messages, or Check all's. */
  checked: Message[];
  /** What omc says of the Text view's text as it stands (gap 09), ahead of Check's. */
  parsed: Message[];
  /** What omc said as it translated the last run (articula#153): an initialization it completed, a start value it
   *  assumed; and what the run's program says as it goes. */
  ranSaid: Message[];
  /** What the 3D view says of the last run's shapes. */
  drawn: Message[];
  lastCheck: LastCheck | null;
  /** A run that stopped (articula#124): its card goes in the list too, first, and the notch says it. */
  stopped: RunFailure | null;
  selected: Message | null;
};

export type MessagesAction =
  /** Check all's messages, or none. */
  | { type: "messages/checked"; messages: Message[] }
  /** One class checked: its messages, the reply kept for the notch, nothing selected. */
  | { type: "messages/check"; check: LastCheck }
  | { type: "messages/parsed"; messages: Message[] }
  | { type: "messages/ran"; messages: Message[] }
  | { type: "messages/drawn"; messages: Message[] }
  | { type: "messages/stopped"; stopped: RunFailure | null }
  | { type: "messages/select"; message: Message | null }
  /** A new document: no messages, none selected. */
  | { type: "messages/clear" };

export const NO_MESSAGES: MessagesView = {
  checked: [],
  parsed: [],
  ranSaid: [],
  drawn: [],
  lastCheck: null,
  stopped: null,
  selected: null,
};

const same = (a: Message[], b: Message[]) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function messagesReducer(s: MessagesView, a: MessagesAction): MessagesView {
  switch (a.type) {
    case "messages/checked":
      return { ...s, checked: a.messages };
    case "messages/check":
      return { ...s, checked: a.check.messages, lastCheck: a.check, selected: null };
    case "messages/parsed":
      // the Text view says its messages as often as it parses: the same ones change nothing
      return same(s.parsed, a.messages) ? s : { ...s, parsed: a.messages };
    case "messages/ran":
      return { ...s, ranSaid: a.messages };
    case "messages/drawn":
      return same(s.drawn, a.messages) ? s : { ...s, drawn: a.messages };
    case "messages/stopped":
      return s.stopped === a.stopped ? s : { ...s, stopped: a.stopped };
    case "messages/select":
      return s.selected === a.message ? s : { ...s, selected: a.message };
    case "messages/clear":
      return NO_MESSAGES;
  }
}

/** The list as the Messages tab shows it: a stopped run's card first (`card` words it), then the text's, Check's and
 *  the run's. */
export const listed = (
  s: Pick<MessagesView, "stopped" | "parsed" | "checked" | "ranSaid" | "drawn">,
  card: (stopped: RunFailure) => Message,
): Message[] => [...(s.stopped ? [card(s.stopped)] : []), ...s.parsed, ...s.checked, ...s.ranSaid, ...s.drawn];

/** The Text view's text doesn't parse: Simulate waits for it, and the run key says why (gap 09). */
export const parseWaits = (s: MessagesView) =>
  s.parsed.some((m) => m.level === "error")
    ? "The text doesn't parse: Simulate waits for it (see the mark in Text)"
    : undefined;
