// plotNames.test.ts's page: the Simulate pane with a fake omc, on a model whose names have what TeX reads (_ ^ \).
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { TexText } from "@paperboatlab/ui/plot";
import { createRoot } from "react-dom/client";
import type { StudioModel } from "../../src/model/types.ts";
import { Simulate } from "../../src/simulate/Simulate.tsx";
import type { Actions } from "../../src/store/index.tsx";

const series = { "bearing.a_rel": [0, 1], "'x^2'": [1, 0], "'k\\alpha'": [0, 2] };
const actions = {
  simulate: async () => ({ t: [0, 1], series, names: ["time", ...Object.keys(series)] }),
} as unknown as Actions;
const model = {
  name: "Bearing",
  entries: [],
  params: [{ id: "alpha_0", label: "alpha_0", type: "number", default: 0.1 }],
  components: [],
  connections: [],
} as unknown as StudioModel;
createRoot(document.getElementById("root")!).render(
  <>
    <Simulate actions={actions} model={model} />
    {/* TeX on purpose: once it is drawn, the plot would draw it too */}
    <TexText className="tex" text="a_1" />
  </>,
);
