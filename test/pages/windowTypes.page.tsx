// windowTypes.test.ts's page: every window of Articula's own, one a load, the one the address's # names; each holds more
// than a window of 600 has room for where it can. window.windows lists them.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import { applyScale, type Scale } from "@paperboatlab/ui";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ComponentDialog } from "../../src/component/ComponentDialog.tsx";
import { ExtendDialog } from "../../src/library/LibraryClass.tsx";
import { StudioContext, type StudioApi } from "../../src/model/types.ts";
import { LibraryModal } from "../../src/shell/Dialogs.tsx";
import { NewClassSheet } from "../../src/shell/NewClassSheet.tsx";
import { RenameDialog } from "../../src/shell/RenameDialog.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";
import { SolverSettings } from "../../src/simulate/SolverSettings.tsx";
import { DEFAULTS, OPTIONS, SOLVERS } from "../../src/simulate/solver.ts";
import type { RenameAsk } from "../../src/state/workflow.ts";

declare global {
  interface Window {
    windows: string[];
    applyScale: (scale: Scale) => void;
  }
}
document.documentElement.dataset.app = "articula";
window.applyScale = applyScale;

const workspace: Workspace = {
  root: "/w",
  entries: [
    { name: "Chiller", path: "/w/Chiller", kind: "package", depth: 0 },
    { name: "Interfaces", path: "/w/Chiller/Interfaces", kind: "package", depth: 1 },
    { name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 },
  ],
};
const nothing = () => {};
const never = async () => {};

/** A part's class as omc gives it: parameters of each kind, on two tabs. */
const bool = (name: string, value: string, comment: string) => ({
  $kind: "component",
  name,
  type: "Boolean",
  modifiers: value,
  prefixes: { variability: "parameter" },
  comment,
});
const real = (name: string, unit: string, value: string, comment: string, tab?: string) => ({
  $kind: "component",
  name,
  type: {
    name: "Modelica.Units.SI.Value",
    restriction: "type",
    elements: [{ $kind: "extends", modifiers: { unit: { final: true, $value: `"${unit}"` } }, baseClass: "Real" }],
  },
  modifiers: value,
  prefixes: { variability: "parameter" },
  comment,
  ...(tab ? { annotation: { Dialog: { tab } } } : {}),
});
const JOINT = {
  name: "Modelica.Mechanics.MultiBody.Joints.Revolute",
  elements: [
    bool("useAxisFlange", "false", "= true, if axis flange is enabled"),
    bool("animation", "true", "= true, if animation shall be enabled"),
    real("cylinderLength", "m", "world.defaultJointLength", "Length of the cylinder along the axis"),
    real("cylinderDiameter", "m", "world.defaultJointWidth", "Diameter of the cylinder"),
    real("length", "m", "1", "Length of the rod"),
    real("mass", "kg", "0.5", "Mass of the rod"),
    real("d", "N.m.s/rad", "0.01", "Damping constant"),
    real("w_small", "rad/s", "1e10", "Below it the joint is stuck", "Advanced"),
  ],
};
const api = {
  omc: { call: async () => JSON.stringify(JSON.stringify(JOINT)) },
  model: {
    name: "Pendulum",
    file: "/w/Pendulum.mo",
    components: [
      { name: "revolute", class: JOINT.name, params: { useAxisFlange: "true" }, comment: "The pendulum's pivot" },
    ],
    params: [],
    connections: [],
  },
} as unknown as StudioApi;

const omc = {
  call: async (q: string) =>
    q.startsWith("getClassRestriction") ? '"block"' : q.startsWith("getClassComment") ? '"A first order block"' : '""',
  op: never,
} as unknown as StudioApi["omc"];
// more models use the class than a window of 600 has room for
const users = Array.from({ length: 24 }, (_, i) => ({
  file: `/w/Plant${i}.mo`,
  name: `CoolingLoopWithBypass${i}`,
  kind: "class" as const,
  classKind: "model" as const,
}));
const rename: RenameAsk = {
  title: "Rename Tank",
  value: "Tank",
  uses: Promise.resolve({ uses: users, left: [{ ...users[0], name: "Examples.Loop", why: "example" as const }] }),
  run: nothing,
};

const OWN: Record<string, ReactNode> = {
  component: (
    <StudioContext.Provider value={api}>
      <ComponentDialog component="revolute" onApply={never} onClose={nothing} />
    </StudioContext.Provider>
  ),
  newClass: <NewClassSheet workspace={workspace} defaultWithin="Chiller" onClose={nothing} onCreate={never} />,
  extend: (
    <ExtendDialog
      omc={omc}
      cls="Modelica.Blocks.Continuous.FirstOrder"
      workspace={workspace}
      onCreate={never}
      onClose={nothing}
    />
  ),
  rename: <RenameDialog ask={rename} onClose={nothing} />,
  loadLibrary: <LibraryModal onLoad={nothing} onClose={nothing} />,
  setup: (
    <SolverSettings
      title="Simulation setup"
      intro="omc's integrator for Pendulum."
      solvers={SOLVERS}
      options={OPTIONS}
      solver="dassl"
      values={{ tolerance: 1e-6 }}
      defaults={DEFAULTS}
      onSolver={nothing}
      onOption={nothing}
      onReset={nothing}
      onClose={nothing}
      tabs={[
        { value: "output", label: "Output", content: null },
        { value: "flags", label: "Simulation flags", content: null },
      ]}
      foot={
        <div className="setup-keep">
          <p className="setup-note">Kept in this browser; the model isn't changed.</p>
        </div>
      }
    />
  ),
};

window.windows = Object.keys(OWN);
const name = location.hash.slice(1);
createRoot(document.getElementById("root")!).render(OWN[name] ?? null);
