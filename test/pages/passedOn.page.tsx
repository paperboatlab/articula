// passedOn.test.ts's page: the Variables sheet's paperboat tab, on a model that extends another.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import "../../src/variables/sheet.css";
import { createRoot } from "react-dom/client";
import { type ModelVar, type StudioApi, StudioContext, type StudioModel } from "../../src/model/types.ts";
import { VariablesTree } from "../../src/variables/VariablesTree.tsx";

document.documentElement.dataset.app = "articula";
document.documentElement.dataset.theme = location.hash.slice(1) || "light";
const own: ModelVar = {
  name: "damping",
  type: "Real",
  variability: "parameter",
  causality: "unspecified",
  visibility: "public",
  value: "0.1",
};
const model = {
  name: "Pendulum",
  components: [],
  connections: [],
  entries: [],
  params: [{ id: "damping", type: "number", default: 0.1 }],
  vars: [
    own,
    { ...own, name: "length", value: "0.337", inherited: "Arm" },
    { ...own, name: "half", value: "length/2", inherited: "Arm", visibility: "protected" },
    { ...own, name: "phi", value: undefined, inherited: "Arm", variability: "unspecified" },
  ],
} as unknown as StudioModel;
createRoot(document.getElementById("root")!).render(
  <StudioContext.Provider value={{ model } as unknown as StudioApi}>
    <VariablesTree model={model} mode="passthrough" />
  </StudioContext.Provider>,
);
