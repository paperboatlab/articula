// sameName.test.ts's page: the Simulate pane with a fake omc and two files that each have a model Tank.
// window.show(file, stopTime) is a tab switch, with the experiment(StopTime) of that file's; a run ends when the test says
// (window.release()), and gives the level of the file it was asked for; window.hear(run) is a shared hub's message.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { Of, SharedRun } from "../../src/omc/omc.ts";
import { moved } from "../../src/simulate/kept.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const FILES = ["/lab/one/Tank.mo", "/lab/two/Tank.mo"];
const result = (level: number) => ({ t: [0, 1], series: { h: [1, level] }, names: ["time", "h"] });
const w = window as unknown as {
  show: (file: string, stopTime?: number) => void;
  release: () => void;
  hear: (run: SharedRun) => void;
  move: (from: string, to: string) => void;
  asked: { of: Of; stop: number }[];
};
w.asked = []; // the runs, as they were asked for
w.move = (from, to) => moved(null, from, to);
const actions = {
  simulate: async (stop: number, _i: unknown, _s: unknown, _o: unknown, of: Of) => {
    w.asked.push({ of, stop });
    await new Promise<void>((ok) => (w.release = ok));
    return result(of.from === FILES[0] ? 0.5625 : 0.81);
  },
  cancelSimulate: async () => undefined,
  onSharedRun: (fn: (run: SharedRun) => void) => {
    w.hear = fn;
    return () => undefined;
  },
  sharedResult: async () => result(0.7),
} as unknown as Actions;
const root = createRoot(document.getElementById("root")!);
w.show = (file, stopTime) =>
  root.render(
    <Simulate
      actions={actions}
      model={
        {
          ...{ name: "Tank", file, stopTime, entries: [], components: [], connections: [] },
          params: [{ id: "A", type: "number", default: file === FILES[0] ? 2 : 5 }],
        } as unknown as StudioModel
      }
      models={[...new Set([...FILES, file])].map((one) => ({ file: one, name: "Tank" }))}
    />,
  );
w.show(FILES[0]);
