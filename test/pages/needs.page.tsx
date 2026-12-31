// needs.test.ts's page: the model's NeedsNotice (useModelNeeds) at the top of a bay over a model's text, as the App
// shows it, with a stand-in for the server's ops (uses, package_check, package_install, open_packages). What it is asked
// is kept in window.calls; window.closeTab / window.openTab close and open PumpStation.mo again.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import type { NeedCheck } from "@paperboatlab/ui/packages";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useModelNeeds, type NeedsIO } from "../../src/library/Needs.tsx";

document.documentElement.dataset.app = "articula";
declare global {
  interface Window {
    calls: string[];
    closeTab: () => void;
    openTab: () => void;
  }
}
window.calls = [];
const file = "/w/PumpStation.mo";
const installed = new Set<string>();
let ibpsaTries = 0;
const row = (more: Partial<NeedCheck>): NeedCheck => ({
  kind: "modelica-library",
  name: "",
  range: "",
  state: "missing",
  have: null,
  from: null,
  install: null,
  ...more,
});
const io: NeedsIO = {
  uses: async (model) => {
    window.calls.push(`uses ${model}`);
    // #index: a model of a library that only the OpenModelica index has
    if (location.hash === "#index") return [{ name: "VehicleInterfaces", version: "2.0.1" }];
    return [
      { name: "Modelica", version: "4.0.0", have: "4.0.0" },
      { name: "Buildings", version: "10.0.0" },
      { name: "IBPSA", version: "3.0.0" },
    ];
  },
  check: async (needs) => {
    window.calls.push(`check ${needs.map((n) => `${n.name} ${n.range}${n.have ? ` have ${n.have}` : ""}`).join(", ")}`);
    if (location.hash === "#index")
      return [
        installed.has("VehicleInterfaces")
          ? row({ name: "VehicleInterfaces", range: "2.0.1", state: "ok", have: "2.0.1" })
          : row({ name: "VehicleInterfaces", range: "2.0.1", state: "unknown" }),
      ];
    return [
      row({ name: "Modelica", range: "4.0.0", state: "ok", have: "4.0.0", from: "" }),
      installed.has("buildings")
        ? row({ name: "Buildings", range: "10.0.0", state: "ok", have: "10.0.0", from: "buildings" })
        : row({
            name: "Buildings",
            range: "10.0.0",
            install: { package: "buildings", version: "10.0.0", update: false },
          }),
      row({
        name: "IBPSA",
        range: "3.0.0",
        state: "old",
        have: "2.1.0",
        from: "ibpsa",
        install: { package: "ibpsa", version: "3.0.1", update: true },
      }),
    ];
  },
  install: async (pkg, version, onLine) => {
    window.calls.push(`install ${pkg}@${version}`);
    onLine(`fetching ${pkg}`);
    await new Promise((r) => setTimeout(r, 300));
    if (pkg === "ibpsa" && ++ibpsaTries === 1)
      // all it said, as the server sends it: its step, then why
      throw new Error(
        "checking ibpsa against your packages (modelica)…\npaperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1\nyou have 4.0.0 (loose)\n",
      );
    installed.add(pkg);
  },
  load: async (lib) => {
    window.calls.push(`load ${lib}`);
  },
  openPackages: async () => {
    window.calls.push("open packages");
  },
  // #newer: installing Buildings would update Articula
  plan: async (pkg) =>
    location.hash === "#newer" && pkg === "buildings"
      ? {
          ok: true,
          app_updates: [{ app: "articula", label: "Articula", from: "0.16.0", to: "0.99.0", needed: "0.99.0" }],
        }
      : { ok: true },
  openLauncher: async (on) => {
    window.calls.push(`launcher ${on}`);
  },
  index: async () => [{ name: "VehicleInterfaces", versions: ["2.0.1"] }],
  add: async (library, version) => {
    window.calls.push(`add ${library}@${version}`);
    installed.add(library);
  },
};

function Page() {
  const [open, setOpen] = useState([file]);
  window.closeTab = () => setOpen([]);
  window.openTab = () => setOpen([file]);
  const needs = useModelNeeds(
    io,
    open.length ? { file, model: "PumpStation" } : null,
    open,
    {
      onDetails: (why) => window.calls.push(`details ${why.trim().split("\n").join(" | ")}`),
      onError: () => window.calls.push("error"),
    },
    // #guest: a shared hub's guest
    location.hash === "#guest",
  );
  return (
    <div
      className="mid bay"
      style={{ height: 520, width: 1040, display: "flex", flexDirection: "column", gap: 8, padding: 8 }}
    >
      {needs.notice}
      {needs.offer}
      <main className="panel stage" aria-label="PumpStation" style={{ flex: 1, padding: 16 }}>
        <pre className="mono" style={{ margin: 0 }}>{`within ;
model PumpStation "Two pumps, a tank and a controller"
  Buildings.Fluid.Movers.SpeedControlled_y pump1(redeclare package Medium = Medium);
  IBPSA.Controls.Continuous.LimPID pid(k = 0.4, Ti = 30);
  Modelica.Blocks.Sources.Step setpoint(height = 1.5);
equation
  connect(setpoint.y, pid.u_s);
  annotation(uses(Modelica(version="4.0.0"), Buildings(version="10.0.0"), IBPSA(version="3.0.0")));
end PumpStation;`}</pre>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
