// passedOn.test.ts's page: Export station's ticks and pins, on a model that extends another.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { ModelVar, StudioApi, StudioModel } from "../../src/model/types.ts";
import { type Asked, NOTHING_ASKED, StationAsks, writeAsked } from "../../src/transfer/Station.tsx";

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
  name: "Basics.Pendulum",
  // a model's own connectors are parts of it too
  components: [
    { name: "pivot", class: "Damper", params: { d: "damping" } },
    { name: "torque", class: "RealInput", params: {} },
    { name: "angle", class: "RealOutput", params: {} },
  ],
  connections: [],
  entries: [
    { name: "torque", kind: "input", target: "pivot.tau" },
    { name: "angle", kind: "output", target: "pivot.phi" },
  ],
  params: [
    { id: "damping", type: "number", default: 0.1 },
    { id: "mass", type: "number", default: 2, unit: "kg", private: true },
  ],
  vars: [
    own,
    { ...own, name: "mass", value: "2", visibility: "protected" },
    { ...own, name: "length", value: "0.337", inherited: "Arm" },
    { ...own, name: "half", value: "length/2", inherited: "Arm", visibility: "protected" },
    { ...own, name: "phi", value: undefined, inherited: "Arm", variability: "unspecified" },
  ],
  // one pin placed already, and one it has from Arm
  icon: {
    w: 1,
    h: 1,
    g: [],
    ports: [
      { id: "torque", class: "RealInput", side: "left", at: 50 },
      { id: "wind", class: "RealInput", side: "top", at: 50 },
    ],
  },
} as unknown as StudioModel;

/** What was written into the model. */
const written: unknown[] = [];
const api = {
  model,
  iconDraft: null,
  setPrivate: async (name: string, isPrivate: boolean) => void written.push(["private", name, isPrivate]),
  setIcon: async (icon: { ports: { id: string; side: string; at: number }[] }) =>
    void written.push(["ports", icon.ports.map((p) => `${p.id} ${p.side} ${p.at}`)]),
} as unknown as StudioApi;

function Page() {
  const [asked, setAsked] = useState<Asked>(NOTHING_ASKED);
  Object.assign(window, { write: () => writeAsked(api, asked).then(() => written.splice(0)) });
  return (
    <div className="transfer-page">
      <StationAsks api={api} asked={asked} onAsk={setAsked} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
