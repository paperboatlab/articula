// The Console: a window (Ctrl `, the bar's key) with two tabs, the log (omc's lines and the page's) and the model's
// messages; and the log's lines. Pure; test/consoleState.test.ts runs it.
import type { Log } from "@paperboatlab/ui";

/** The Console window's tabs (articula#100): the log and the last check's messages. */
export type ConsoleTab = "log" | "messages";

export type ConsoleView = { shown: boolean; tab: ConsoleTab; logs: Log[] };

export type ConsoleAction =
  /** Shown, on a tab. */
  | { type: "console/open"; tab: ConsoleTab }
  /** The bar's key and Ctrl `: shown or hidden, on the tab it had. */
  | { type: "console/toggle" }
  | { type: "console/close" }
  | { type: "console/tab"; tab: ConsoleTab }
  /** A line for the log, at its end. */
  | { type: "console/log"; line: Log };

export const NO_CONSOLE: ConsoleView = { shown: false, tab: "log", logs: [] };

export function consoleReducer(s: ConsoleView, a: ConsoleAction): ConsoleView {
  switch (a.type) {
    case "console/open":
      return s.shown && s.tab === a.tab ? s : { ...s, shown: true, tab: a.tab };
    case "console/toggle":
      return { ...s, shown: !s.shown };
    case "console/close":
      return s.shown ? { ...s, shown: false } : s;
    case "console/tab":
      return s.tab === a.tab ? s : { ...s, tab: a.tab };
    case "console/log":
      return { ...s, logs: [...s.logs, a.line] };
  }
}

/** The log's errors, for the bar key's badge and the Log tab's count. */
export const logErrors = (s: ConsoleView) => s.logs.filter((l) => l.level === "error").length;
