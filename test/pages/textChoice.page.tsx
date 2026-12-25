// textChoice.test.ts's page: the Text view with its choice of the model's own text, its flat model and its C++, over
// files in memory. window.made counts what was made of the model; window.show(name) opens another model, whose
// flat model waits for window.release().
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { DEFAULT_EDITOR_SETTINGS, DocStates } from "@paperboatlab/ui/editor";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { TextView } from "../../src/shell/commands.ts";
import type { Actions } from "../../src/store/index.tsx";
import { TextStage } from "../../src/text/TextStage.tsx";

document.documentElement.dataset.app = "articula";
const disk: Record<string, string> = {
  "/lab/Drive.mo": "model Drive\n  Real w;\nend Drive;\n",
  "/lab/Rig.mo": "model Rig\n  Real x;\nend Rig;\n",
};
const made = { flat: 0, cpp: 0 };
let release = () => {};
declare global {
  interface Window {
    made: typeof made;
    disk: typeof disk;
    show(name: string): void;
    release(): void;
  }
}
window.made = made;
window.disk = disk;
window.release = () => release();

const states = new DocStates();
const open = (name: string) =>
  ({ name, file: `/lab/${name}.mo`, components: [], connections: [], params: [] }) as unknown as StudioModel;
const actionsOf = (model: StudioModel) =>
  ({
    fileText: async () => disk[model.file!],
    saveText: async (text: string) => {
      disk[model.file!] = text;
    },
    wrote: () => [],
    parseText: async () => [],
    flatModel: async () => {
      made.flat++;
      if (model.name === "Rig") await new Promise<void>((done) => (release = done));
      return `class ${model.name}\n  Real flat;\nend ${model.name};\n`;
    },
    preview: async () => {
      made.cpp++;
      return {
        path: "ode",
        reason: "ODE: its events on the Model's discrete state",
        files: { "CMakeLists.txt": "project(drive)", "domain/drive.cpp": "struct Params {};" },
        notices: [],
      };
    },
  }) as unknown as Actions;

function Page() {
  const [model, setModel] = useState(() => open("Drive"));
  const [view, setView] = useState<TextView>("model");
  window.show = (name) => setModel(open(name));
  return (
    <div style={{ height: 500, display: "flex", flexDirection: "column" }}>
      <TextStage
        model={model}
        actions={actionsOf(model)}
        active
        view={view}
        onView={setView}
        theme="light"
        settings={DEFAULT_EDITOR_SETTINGS}
        states={states}
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
