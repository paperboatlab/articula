// textUndo.test.ts's page: the Text view over three files held in memory, with the window's kept states
// (DocStates) as the App holds them. window.show(file) shows another file; window.renamed(from, to) and
// window.trashed(file) do what the App does after a class rename and Move to trash.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { DEFAULT_EDITOR_SETTINGS, DocStates } from "@paperboatlab/ui/editor";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TextStage } from "../../src/text/TextStage.tsx";
import type { Actions } from "../../src/store/index.tsx";
import type { StudioModel } from "../../src/model/types.ts";

document.documentElement.dataset.app = "articula";
const disk: Record<string, string> = {
  "/w/A.mo": "model A\n  Real x;\nend A;\n",
  "/w/B.mo": "model B\n  Real y;\nend B;\n",
};
const states = new DocStates();
declare global {
  interface Window {
    show(file: string): void;
    renamed(from: string, to: string): void;
    trashed(file: string): void;
    disk: typeof disk;
  }
}
window.disk = disk;

function Page() {
  const [file, setFile] = useState("/w/A.mo");
  window.show = setFile;
  window.renamed = (from, to) => {
    disk[to] = disk[from];
    delete disk[from];
    states.rename(from, to);
    setFile(to);
  };
  window.trashed = (f) => {
    states.drop(f);
    setFile("/w/B.mo");
  };
  const model = {
    name: file.replace(/^.*\/|\.mo$/g, ""),
    file,
    components: [],
    connections: [],
    params: [],
  } as unknown as StudioModel;
  const actions = {
    fileText: async () => disk[file] ?? "",
    saveText: async (text: string) => {
      disk[file] = text;
    },
    parseText: async () => [],
  } as unknown as Actions;
  return (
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
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
