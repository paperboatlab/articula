// unsaved.test.ts's page: the App's useUnsaved over the live texts of a shared hub in memory, with a stand-in for the
// Launcher's side of a Paperboat window: `window.names` is what it was told last and `window.save` the function that
// came with it. In `window.unsavedPage`, `join` opens a file's live text and `show` shows its model; `type` types into
// it as the Text view does, `peer` as somebody else in the file.
import { EditorView } from "@codemirror/view";
import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { liveText } from "../../src/live/liveText.ts";
import { connectWith, showLive } from "../../src/live/open.ts";
import type { LiveFile } from "../../src/live/types.ts";
import { useUnsaved } from "../../src/shell/unsaved.ts";
import type { Actions } from "../../src/store/index.tsx";
import { memoryHub } from "./liveMemory.ts";

const PATHS = ["Tank.mo", "plant/Pipe.mo", "Valve.mo"];
const hub = memoryHub(Object.fromEntries(PATHS.map((path) => [path, "model M\nend M;\n"])));
connectWith((path) => hub.window(path));
const files: Record<string, LiveFile> = {};
const peers: Record<string, LiveFile> = {};
const views: Record<string, EditorView> = {};

let show = (_path: string | undefined) => {};
const page = {
  hub,
  join(path: string) {
    files[path] = showLive(path);
  },
  show: (path: string | undefined) => show(path),
  type(path: string, words: string) {
    const live = files[path]!;
    const extensions = live.editing(() => {});
    views[path] ??= new EditorView({ doc: live.state().doc, extensions, parent: document.body });
    views[path].dispatch({ changes: { from: 0, insert: words }, userEvent: "input.type" });
  },
  async peer(path: string, words: string) {
    peers[path] ??= liveText(path, hub.window(path, "Jonas", 4));
    await hub.settle();
    peers[path].dispatch({ changes: { from: 0, insert: words } });
  },
  /** Somebody else's words reach the hub while the next save of `path` is on its way. */
  overtake(path: string, words: string) {
    hub.beforeSave(path, async () => {
      await page.peer(path, words);
      await hub.settle();
    });
  },
};
export type UnsavedPage = typeof page;

const told = window as unknown as { names: string[]; save: () => Promise<void> };
told.names = [];
Object.assign(window, {
  unsavedPage: page,
  paperboatWindow: {
    platform: "linux",
    minimize() {},
    toggleMaximize() {},
    close() {},
    onMaximized: () => () => {},
    unsaved: (names: string[], save?: () => Promise<void>) => {
      told.names = names;
      if (save) told.save = save;
    },
  },
});

function App() {
  const [shown, setShown] = useState<string>();
  show = setShown;
  const actions = { live: shown ? files[shown] : undefined, gone: null, save: async () => {}, settle: async () => {} };
  useUnsaved(shown?.split("/").pop(), actions as unknown as Actions, useRef(null));
  return null;
}
createRoot(document.getElementById("root")!).render(<App />);
