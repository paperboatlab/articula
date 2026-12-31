// passedOn.test.ts's page: Export station's ticks and pins, on a model that extends another; with `#board=…`, on a rig,
// whose pins the server says as the hash has it.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { ModelVar, StudioApi, StudioModel } from "../../src/model/types.ts";
import { StationAsks } from "../../src/transfer/Station.tsx";

document.documentElement.dataset.app = "articula";
const said = location.hash.startsWith("#board=") ? decodeURIComponent(location.hash.slice(7)) : "";
document.documentElement.dataset.theme = (!said && location.hash.slice(1)) || "light";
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

/** What was written into the model; `window.refuse` makes the next write fail. */
const written: unknown[] = [];
Object.assign(window, { written: () => written.splice(0) });
const refused = () => {
  const w = window as unknown as { refuse?: string };
  const why = w.refuse;
  w.refuse = undefined;
  if (why) throw new Error(why);
};
type Port = { id: string; class: string; side: string; at: number };

// the rig's parts as omc says them: what the model gives them, and the flat model, where one that omc had to evaluate is
// final and takes no setting
const instance = {
  name: "MotorRig",
  elements: [
    { $kind: "extends", modifiers: { motor: { L: "0.5" } }, baseClass: { name: "Bare", elements: [] } },
    {
      ...{ $kind: "component", name: "motor", type: { name: "Motor", restriction: "model" } },
      modifiers: { R: "8", brake: "true", geared: "true", T_ref: { $value: "300", final: true }, w: { start: "1" } },
    },
    { $kind: "component", name: "lag", modifiers: { a: "{0.5, 1}" } },
  ],
};
const flat = `class MotorRig
  parameter Real motor.R(quantity = "Resistance", unit = "Ohm") = 8.0 "Resistance";
  parameter Real motor.L(unit = "H") = 0.5;
  parameter Real motor.J = 2.0 * load;
  parameter Real motor.k = 1.0 "not set by the model";
  parameter Boolean motor.brake = true;
  final parameter Boolean motor.geared = true;
  final parameter Real motor.T_ref(unit = "K") = 300.0;
  parameter Real motor.w(start = 1.0) = 0.0;
  parameter Real lag.a[1] = 0.5;
  parameter Real lag.a[2] = 1.0;
  protected parameter Real lag.a_end = 1.0;
end MotorRig;
`;

const rig = {
  name: "MotorRig",
  components: [
    { name: "uno", class: "PaperboatHardware.ArduinoUnoR3", params: {} },
    { name: "motor", class: "Motor", params: { R: "8", brake: "true" } },
  ],
  connections: [],
  entries: [],
  params: [],
} as unknown as StudioModel;

function Page() {
  // the model changes as it is written, as the store's does
  const [now, setNow] = useState(said ? rig : model);
  const api = {
    model: now,
    iconDraft: null,
    onFile: (job: (of: { model: string }) => Promise<unknown>) => job({ model: now.name }),
    omc: {
      op: async () => JSON.parse(said),
      call: async (asked: string) =>
        JSON.stringify(
          asked.startsWith("instantiateModel") ? flat : JSON.stringify(said ? instance : { name: now.name }),
        ),
    },
    setPrivate: async (name: string, isPrivate: boolean) => {
      refused();
      written.push(["private", name, isPrivate]);
      setNow((m) => ({
        ...m,
        params: m.params.map((p) => (p.id === name ? { ...p, private: isPrivate } : p)),
        vars: m.vars!.map((v) => (v.name === name ? { ...v, visibility: isPrivate ? "protected" : "public" } : v)),
      }));
    },
    setIcon: async (icon: NonNullable<StudioModel["icon"]> & { ports: Port[] }) => {
      refused();
      written.push(["ports", icon.ports.map((p) => `${p.id} ${p.side} ${p.at}`)]);
      setNow((m) => ({ ...m, icon }) as StudioModel);
    },
  } as unknown as StudioApi;
  return (
    <div className="transfer-page">
      <StationAsks api={api} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
