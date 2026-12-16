// textSave.test.ts's page: the Text view over one file in memory whose writes wait for window.release(): a save is
// "slow" until the test lets it finish. window.writes lists what each write was given, window.disk the file.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { DEFAULT_EDITOR_SETTINGS, DocStates } from "@paperboatlab/ui/editor";
import { createRoot } from "react-dom/client";
import { TextStage } from "../../src/text/TextStage.tsx";
import type { StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";

document.documentElement.dataset.app = "articula";
const state = { disk: "model A\n  Real x;\nend A;\n", writes: [] as string[], waiting: [] as (() => void)[] };
declare global {
  interface Window {
    state: typeof state;
    release(): void;
    editor: { dirty: boolean; save: () => Promise<void> } | null;
  }
}
window.state = state;
window.release = () => state.waiting.shift()?.();
window.editor = null;

const states = new DocStates();
const model = { name: "A", file: "/w/A.mo", components: [], connections: [], params: [] } as unknown as StudioModel;
const actions = {
  fileText: async () => state.disk,
  saveText: async (text: string) => {
    state.writes.push(text);
    await new Promise<void>((done) => state.waiting.push(done));
    state.disk = text;
  },
  parseText: async () => [],
} as unknown as Actions;

createRoot(document.getElementById("root")!).render(
  <div style={{ height: 500, display: "flex", flexDirection: "column" }}>
    <TextStage
      model={model}
      actions={actions}
      active
      theme="light"
      settings={DEFAULT_EDITOR_SETTINGS}
      states={states}
      onEditor={(h) => {
        window.editor = h;
      }}
    />
  </div>,
);
