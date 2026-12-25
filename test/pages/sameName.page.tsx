// sameName.test.ts's page: the Simulate pane with a fake omc, two files that each have a model Tank and one with a Drum.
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

const LEVELS: Record<string, number> = { "/lab/one/Tank.mo": 0.5625, "/lab/two/Tank.mo": 0.81, "/lab/Drum.mo": 4 };
const FILES = Object.keys(LEVELS);
const nameOf = (file: string) => file.split("/").at(-1)!.replace(".mo", "");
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
    return result(LEVELS[of.from ?? ""] ?? 0.81);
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
          ...{ name: nameOf(file), file, stopTime, entries: [], components: [], connections: [] },
          params: [{ id: "A", type: "number", default: file === FILES[0] ? 2 : 5 }],
        } as unknown as StudioModel
      }
      models={[...new Set([...FILES, file])].map((one) => ({ file: one, name: nameOf(one) }))}
    />,
  );
w.show(FILES[0]);
