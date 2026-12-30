// libraryToast.test.ts's page: the server's events and their toasts, over a stand-in omc. window.change() is a library
// changed in a terminal, which the server announces; its loading ends when window.loaded(ok) says so.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import { Toasts } from "@paperboatlab/ui";
import { createRoot } from "react-dom/client";
import type { LibraryChange } from "../../src/omc/omc.ts";
import { useServerEvents } from "../../src/shell/serverEvents.ts";

declare global {
  interface Window {
    change(change: Partial<LibraryChange>): void;
    loaded(ok: boolean): void;
  }
}
document.documentElement.dataset.app = "articula";
const listeners = new Set<(change: LibraryChange) => void>();
window.change = (change) => {
  for (const l of listeners) l({ added: [], removed: [], package: null, from: "", ...change } as LibraryChange);
};
const never = () => () => {};
const omc = {
  onLog: () => {},
  onRuntime: never,
  onLine: never,
  onParts: never,
  onPackages: (fn: (change: LibraryChange) => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
const actions = {
  loadLibrary: () =>
    new Promise<void>((done, fail) => {
      window.loaded = (ok) => (ok ? done() : fail(new Error("no such library")));
    }),
};
const status = { state: "ready" };
const dispatch = () => {};
function Page() {
  const { notes } = useServerEvents({ actions, dispatch, guest: undefined, omc, status } as never);
  return <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />;
}
createRoot(document.getElementById("root")!).render(<Page />);
