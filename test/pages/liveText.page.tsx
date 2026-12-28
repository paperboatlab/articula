// liveText.test.ts's page: the Text view of two windows on one file of an in-memory shared hub. window.liveDraw(old, new)
// draws in the first window, as its diagram would; window.liveShow(false) takes the first window's Text view away, as
// showing another file does; window.liveFile() is the file as the host has it; window.liveHush() stops the host
// answering what is typed from then on; window.liveHeld(why) says why the file can't be written, and without it that it is.
// window.liveReplace(text) is another program that writes the file; window.liveRejoin() has the first window join again,
// as when its line was lost and is back, and the host answers only at window.liveJoined(); window.liveComing(coming) is
// another file on its way to the first window's stage.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { DEFAULT_EDITOR_SETTINGS } from "@paperboatlab/ui/editor";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { liveText } from "../../src/live/liveText.ts";
import type { LiveFile } from "../../src/live/types.ts";
import type { Coming } from "../../src/shell/hubs.ts";
import type { StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";
import { TextStage } from "../../src/text/TextStage.tsx";
import { memoryHub } from "./liveMemory.ts";

document.documentElement.dataset.app = "articula";
const FILE = "Arm.mo";
const hub = memoryHub({ [FILE]: "model Arm\n  Real x;\nequation\nend Arm;\n" });
setInterval(() => void hub.settle(), 30);
const line = hub.window(FILE, "Mira", 1);
const mira = liveText(FILE, line),
  jonas = liveText(FILE, hub.window(FILE, "Jonas", 4));
declare global {
  interface Window {
    liveDraw(old: string, insert: string): void;
    liveShow(on: boolean): void;
    liveFile(): string;
    liveHush(): void;
    liveHeld(why?: string): void;
    liveReplace(text: string): void;
    liveRejoin(): void;
    liveJoined(): void;
    liveComing(coming?: Coming): void;
  }
}
window.liveDraw = (old, insert) => {
  const from = mira.state().doc.toString().indexOf(old);
  mira.draw({ from, to: from + old.length, insert });
};
window.liveFile = () => hub.text(FILE);
window.liveHush = () => hub.hush(FILE);
window.liveHeld = (why) => hub.held(FILE, why);
window.liveReplace = (text) => hub.replace(FILE, text);
window.liveRejoin = () => {
  hub.holdJoins(FILE, new Promise((done) => (window.liveJoined = done)));
  line.session.again();
};

const model = {
  name: "Arm",
  file: `/Furuta Lab/${FILE}`,
  components: [],
  connections: [],
  params: [],
} as unknown as StudioModel;

function Stage({ id, live, coming }: { id: string; live: LiveFile; coming?: Coming }) {
  const actions = { live, parseText: async () => [] } as unknown as Actions;
  return (
    <div id={id} style={{ height: 320, display: "flex", flexDirection: "column" }}>
      <TextStage
        model={model}
        actions={actions}
        active
        coming={coming}
        view="model"
        onView={() => {}}
        theme="light"
        settings={DEFAULT_EDITOR_SETTINGS}
      />
    </div>
  );
}
function Page() {
  const [on, setOn] = useState(true);
  window.liveShow = setOn;
  const [coming, setComing] = useState<Coming>();
  window.liveComing = setComing;
  return (
    <>
      {on && <Stage id="mira" live={mira} coming={coming} />}
      <Stage id="jonas" live={jonas} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
