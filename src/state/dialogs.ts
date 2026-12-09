// The window's dialogs and which of them is open: Load library, Libraries, About, Settings (on a page), Help (with a
// query), the command search (Ctrl K), the trash, New class (in a package). Pure; test/dialogsState.test.ts runs it.

/** A dialog that is only open or shut. */
export type Dialog = "library" | "packages" | "about" | "search" | "trash";

export type DialogsView = {
  library: boolean;
  packages: boolean;
  about: boolean;
  search: boolean;
  trash: boolean;
  /** The page Settings is open on; null: shut. */
  settings: string | null;
  /** Help's query; null: shut ("" is Help with nothing asked). */
  help: string | null;
  /** New class, and the package it is made in (undefined: the workspace's top); null: shut. */
  newClass: { within?: string } | null;
};

export type DialogsAction =
  | { type: "dialogs/open"; dialog: Dialog }
  | { type: "dialogs/settings"; page: string }
  | { type: "dialogs/help"; query: string }
  | { type: "dialogs/newClass"; within?: string }
  | { type: "dialogs/close"; dialog: Dialog | "settings" | "help" | "newClass" };

export const NO_DIALOGS: DialogsView = {
  library: false,
  packages: false,
  about: false,
  search: false,
  trash: false,
  settings: null,
  help: null,
  newClass: null,
};

export function dialogsReducer(s: DialogsView, a: DialogsAction): DialogsView {
  switch (a.type) {
    case "dialogs/open":
      return s[a.dialog] ? s : { ...s, [a.dialog]: true };
    case "dialogs/settings":
      return s.settings === a.page ? s : { ...s, settings: a.page };
    case "dialogs/help":
      return s.help === a.query ? s : { ...s, help: a.query };
    case "dialogs/newClass":
      return { ...s, newClass: { within: a.within } };
    case "dialogs/close": {
      const shut = a.dialog === "settings" || a.dialog === "help" || a.dialog === "newClass" ? null : false;
      return s[a.dialog] === shut ? s : { ...s, [a.dialog]: shut };
    }
  }
}
