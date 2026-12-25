// runSays.test.ts's page: the Simulate pane of Heater, with a fake server. A run waits for window.says(messages), what
// its program says, and for window.ends(result) or window.fails(why). window.list: what the Messages list was given.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/notch/notch.css";
import type { Message } from "@paperboatlab/ui";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const w = window as unknown as {
  says: (messages: Message[]) => void;
  ends: (result: object) => void;
  fails: (why: string) => void;
  list: string[];
};
w.list = [];

const actions = {
  simulate: (...[, , , onStage]: Parameters<Actions["simulate"]>) =>
    new Promise((yes, no) => {
      w.says = (messages) => onStage!("simulating", messages);
      w.ends = (result) => yes({ t: [0, 1], series: { T: [10, 20] }, names: ["time", "T"], ...result });
      w.fails = (why) => no(new Error(why));
    }),
  cancelSimulate: async () => undefined,
} as unknown as Actions;

createRoot(document.getElementById("root")!).render(
  <Simulate
    actions={actions}
    model={{ name: "Heater", entries: [], params: [], components: [], connections: [] } as unknown as StudioModel}
    models={[{ name: "Heater" }]}
    onSaid={(messages) => void (w.list = messages.map((m) => `${m.level}: ${m.text}`))}
  />,
);
