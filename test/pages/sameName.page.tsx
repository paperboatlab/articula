// sameName.test.ts's page: the Simulate pane with a fake omc, two files that each have a model Tank and one with a Drum.
// window.show(file, stopTime) is a tab switch, with the experiment(StopTime) of that file's; a run ends when the test says
// (window.release()), and gives the level of the file it was asked for; window.hear(run) is a shared hub's message. The
// server keeps the runs of each file, as the real one does.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { KeptRun, KeptRuns, Of, SharedRun } from "../../src/omc/omc.ts";
import { moved } from "../../src/simulate/kept.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

const LEVELS: Record<string, number> = { "/lab/one/Tank.mo": 0.5625, "/lab/two/Tank.mo": 0.81, "/lab/Drum.mo": 4 };
const FILES = Object.keys(LEVELS);
const nameOf = (file: string) => file.split("/").at(-1)!.replace(".mo", "");
/** The model's own parameter: the first file's keeps it when that file is renamed. */
const own = (file: string) => (file === FILES[0] || file.includes("/three/") ? 2 : 5);
const kept: Record<string, { row: KeptRun; level: number }[]> = {};
let tell: (of: string, runs: KeptRuns) => void = () => undefined;
const rows = (file: string): KeptRuns => {
  const runs = (kept[file] ?? []).map((one) => one.row);
  return { model: nameOf(file), runs, next: runs.length + 1 };
};
const ended = (file: string, level: number, who?: KeptRun["who"]) => {
  // as the server: with each run, what the model's own parameters had in it
  const values = { A: own(file) };
  const row = { run: rows(file).next, at: 0, ms: 40, start: 0, stop: 1, rows: 2, over: {}, values, who, mine: !who };
  kept[file] = [...(kept[file] ?? []), { row, level }];
  tell(file, rows(file));
  return result(file, row.run);
};
const result = (file: string, n: number) => {
  const { row, level } = kept[file].find((one) => one.row.run === n)!;
  return { t: [0, 1], series: { h: [1, level] }, names: ["time", "h"], kept: row };
};
const w = window as unknown as {
  show: (file: string, stopTime?: number) => void;
  release: () => void;
  hear: (run: SharedRun) => void;
  move: (from: string, to: string) => void;
  asked: { of: Of; stop: number }[];
};
w.asked = []; // the runs, as they were asked for
let going = ""; // the file of the run on its way
w.move = (from, to) => {
  if (going === from) going = to;
  kept[to] = kept[from] ?? [];
  delete kept[from];
  tell(to, rows(to));
  moved(null, from, to);
};
const actions = {
  simulate: async (stop: number, _i: unknown, _s: unknown, _o: unknown, of: Of) => {
    w.asked.push({ of, stop });
    going = of.from!;
    await new Promise<void>((ok) => (w.release = ok));
    return ended(going, LEVELS[of.from ?? ""] ?? 0.81);
  },
  cancelSimulate: async () => undefined,
  onSharedRun: (fn: (run: SharedRun) => void) => {
    w.hear = (run) => {
      if (run.stage === "done") ended(run.file!, 0.7, run.who);
      fn(run);
    };
    return () => undefined;
  },
  keptRuns: async () => Object.fromEntries(Object.keys(kept).map((file) => [file, rows(file)])),
  onKeptRuns: (fn: typeof tell) => {
    tell = fn;
    return () => undefined;
  },
  runResult: async (file: string, n: number) => result(file, n),
  runCurves: async (file: string, n: number) => result(file, n),
  runPicture: async (file: string, n: number) => result(file, n),
} as unknown as Actions;
const root = createRoot(document.getElementById("root")!);
w.show = (file, stopTime) =>
  root.render(
    <WithFigure
      actions={actions}
      model={
        {
          ...{ name: nameOf(file), file, stopTime, entries: [], components: [], connections: [] },
          params: [{ id: "A", type: "number", default: own(file) }],
        } as unknown as StudioModel
      }
      models={[...new Set([...FILES, file])].map((one) => ({ file: one, name: nameOf(one) }))}
    />,
  );
w.show(FILES[0]);
