// runSays.test.ts's page: the Simulate pane of Heater, with a fake server. A run waits for window.says(messages), what
// its program says, and for window.ends(result) or window.fails(why). window.list: what the Messages list was given.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import type { Message } from "@paperboatlab/ui";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { KeptRun, KeptRuns } from "../../src/omc/omc.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

const w = window as unknown as {
  says: (messages: Message[]) => void;
  ends: (result: object) => void;
  fails: (why: string) => void;
  list: string[];
};
w.list = [];

const kept: KeptRun[] = [];
let tell: (model: string, now: KeptRuns) => void = () => {};
const actions = {
  simulate: (...[, , , onStage]: Parameters<Actions["simulate"]>) =>
    new Promise((yes, no) => {
      w.says = (messages) => onStage!("simulating", messages);
      w.ends = (result) => {
        const run = { run: kept.length + 1, at: 0, ms: 1, start: 0, stop: 1, rows: 2, over: {} };
        kept.push(run);
        tell("Heater", { runs: [...kept], next: run.run + 1 });
        yes({ t: [0, 1], series: { T: [10, 20] }, names: ["time", "T"], kept: run, ...result });
      };
      w.fails = (why) => no(new Error(why));
    }),
  cancelSimulate: async () => undefined,
  onKeptRuns: (fn: typeof tell) => ((tell = fn), () => undefined),
  runPicture: async () => ({ t: [0, 1], series: { T: [10, 20] } }),
  runCurves: async () => ({ t: [0, 1], series: { T: [10, 20] } }),
} as unknown as Actions;

createRoot(document.getElementById("root")!).render(
  <WithFigure
    actions={actions}
    model={{ name: "Heater", entries: [], params: [], components: [], connections: [] } as unknown as StudioModel}
    models={[{ name: "Heater" }]}
    onSaid={(messages) => void (w.list = messages.map((m) => `${m.level}: ${m.text}`))}
  />,
);
