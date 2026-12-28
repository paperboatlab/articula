// ownPicks.test.ts's page: the Simulate pane with a fake omc whose runs each have other variables: the n-th run has
// what `window.next` says.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import type { Actions } from "../../src/store/index.tsx";
import { WithFigure } from "./withFigure.tsx";

let run = 0;
const had = new Map<number, string[]>();
const curves = (names: string[]) => Object.fromEntries(names.map((n) => [n, [0, 1]]));
const actions = {
  simulate: async (...[, , , , , more]: Parameters<Actions["simulate"]>) => {
    const names = (window as unknown as { next: string[] }).next;
    had.set(++run, names);
    return {
      t: [0, 1],
      series: curves(names),
      names: ["time", ...names],
      kept: { run, at: 0, ms: 1, start: 0, stop: 1, rows: 2, over: more!.overrides },
    };
  },
  runCurves: async (_: string, n: number) => ({ t: [0, 1], series: curves(had.get(n)!) }),
  runPicture: async (_: string, n: number) => ({ t: [0, 1], series: curves(had.get(n)!) }),
} as unknown as Actions;
const model = {
  name: "Rig",
  entries: [],
  params: [{ id: "k", label: "k", type: "number", default: 1 }],
  components: [],
  connections: [],
} as unknown as StudioModel;
createRoot(document.getElementById("root")!).render(<WithFigure actions={actions} model={model} />);
