// textSave.test.ts's page: the Text view over one file in memory whose writes wait for window.release(): a save is
// "slow" until the test lets it finish. window.state.writes lists what each write was given, state.disk is the file;
// window.checked() is a check of the text as it is, that finds a fault in line 2. state.gone: somebody removed the file,
// and a write goes through only when it is told to make it again (base null). A test that sets state.disk is another
// program or a guest of the hub: a write made from an older text is refused. state.hold: the file is read, and what it
// said arrives with window.arrive().
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import type { Message } from "@paperboatlab/ui";
import { DEFAULT_EDITOR_SETTINGS, DocStates } from "@paperboatlab/ui/editor";
import { createRoot } from "react-dom/client";
import { TextStage } from "../../src/text/TextStage.tsx";
import type { StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";

document.documentElement.dataset.app = "articula";
const state = {
  // #windows: a file with Windows line endings
  disk: "model A\n  Real x;\nend A;\n".replaceAll("\n", location.hash === "#windows" ? "\r\n" : "\n"),
  writes: [] as string[],
  waiting: [] as (() => void)[],
  gone: false,
  hold: false,
  reading: [] as (() => void)[],
};
declare global {
  interface Window {
    state: typeof state;
    release(): void;
    arrive(): void;
    checked(): void;
    editor: { dirty: boolean; save: () => Promise<void> } | null;
  }
}
window.state = state;
window.release = () => state.waiting.shift()?.();
window.arrive = () => state.reading.shift()?.();
window.editor = null;

const states = new DocStates();
const model = { name: "A", file: "/w/A.mo", components: [], connections: [], params: [] } as unknown as StudioModel;
const actions = {
  fileText: async () => {
    const { disk } = state;
    if (state.hold) await new Promise<void>((done) => state.reading.push(done));
    return disk;
  },
  follow: async () => null,
  saveText: async (text: string, base: string | null) => {
    if (state.gone && base !== null) throw Object.assign(new Error("gone"), { id: "articula.msg.file-removed" });
    if (base !== null && base !== state.disk)
      throw Object.assign(new Error("changed"), { id: "articula.msg.changed-on-disk" });
    state.writes.push(text);
    await new Promise<void>((done) => state.waiting.push(done));
    state.disk = text;
  },
  parseText: async () => [],
} as unknown as Actions;

const root = createRoot(document.getElementById("root")!);
const show = (checked: Message[]) =>
  root.render(
    <div style={{ height: 500, display: "flex", flexDirection: "column" }}>
      <TextStage
        model={model}
        actions={actions}
        active
        view="model"
        onView={() => {}}
        theme="light"
        settings={DEFAULT_EDITOR_SETTINGS}
        states={states}
        checked={checked}
        onEditor={(h) => {
          window.editor = h;
        }}
      />
    </div>,
  );
window.checked = () => show([{ level: "error", text: "x has no equation", file: "/w/A.mo", line: 2 } as Message]);
show([]);
