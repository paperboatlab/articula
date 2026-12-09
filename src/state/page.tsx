// The page's state, shared: one reducer over the parts the window's pieces read, given to them by one context
// (`PageProvider` around `Studio`, `usePage()` inside). Each part is a pure module in src/state/ with its own tests.
import { createContext, useContext, useMemo, useReducer, type Dispatch, type ReactNode } from "react";
import { consoleReducer, NO_CONSOLE, type ConsoleAction, type ConsoleView } from "./console.ts";
import { dialogsReducer, NO_DIALOGS, type DialogsAction, type DialogsView } from "./dialogs.ts";
import { messagesReducer, NO_MESSAGES, type MessagesAction, type MessagesView } from "./messages.ts";

export type PageState = {
  /** The window's dialogs and which is open (src/state/dialogs.ts). */
  dialogs: DialogsView;
  /** The Console window, its tab and the log's lines (src/state/console.ts). */
  console: ConsoleView;
  /** The model's messages, from Check, the text, the last run and a stopped run (src/state/messages.ts). */
  messages: MessagesView;
};

export type PageAction = DialogsAction | ConsoleAction | MessagesAction;

/** The page as it opens: no dialog, the Console hidden and empty, no messages. */
export const firstPage = (): PageState => ({ dialogs: NO_DIALOGS, console: NO_CONSOLE, messages: NO_MESSAGES });

export function pageReducer(s: PageState, a: PageAction): PageState {
  if (a.type.startsWith("console/")) {
    const console = consoleReducer(s.console, a as ConsoleAction);
    return console === s.console ? s : { ...s, console };
  }
  if (a.type.startsWith("messages/")) {
    const messages = messagesReducer(s.messages, a as MessagesAction);
    return messages === s.messages ? s : { ...s, messages };
  }
  const dialogs = dialogsReducer(s.dialogs, a as DialogsAction);
  return dialogs === s.dialogs ? s : { ...s, dialogs };
}

const Page = createContext<{ state: PageState; dispatch: Dispatch<PageAction> } | null>(null);

export function PageProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(pageReducer, undefined, firstPage);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Page value={value}>{children}</Page>;
}

/** The page's state and its dispatch; inside `PageProvider` only. */
export function usePage() {
  const page = useContext(Page);
  if (!page) throw new Error("usePage outside PageProvider");
  return page;
}
