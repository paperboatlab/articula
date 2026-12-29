// Test page for RunPlot: chips, missing variable, unit mismatch, x-y picker, and 10,000-variable responsiveness.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { Kept, Plot } from "../../src/simulate/plots.ts";
import { inMemory } from "../../src/simulate/runFiles.ts";
import { RunPlot } from "../../src/simulate/RunPlot.tsx";

const mode = location.search.slice(1) || "single";
document.documentElement.dataset.app = "articula";

const t = Array.from({ length: 40 }, (_, i) => i * 0.05);
const wave = (k: number) => t.map((x) => Math.sin(x * k) + k * 0.1);

const baseRun = (
  id: number,
  names: string[],
  units: Record<string, string>,
  over: Kept["over"] = {},
  series?: Kept["series"],
): Kept => ({
  id,
  over,
  t,
  names,
  units,
  series:
    series ??
    Object.fromEntries(names.filter((n) => n !== "time").map((n, i) => [n, wave(1 + (i % 5) * 0.4 + id * 0.1)])),
});

function makeMany(count: number): Kept {
  const names = ["time"];
  const units: Record<string, string> = {};
  const series: Record<string, (number | null)[]> = {};
  for (let i = 0; i < count; i++) {
    const g = `block${Math.floor(i / 50)}`;
    const name = `${g}.var${i}`;
    names.push(name);
    units[name] = i % 3 === 0 ? "rad/s" : "V";
    if (i < 3) series[name] = wave(1 + i * 0.5);
  }
  return baseRun(1, names, units, {}, series);
}

const SCENARIOS: Record<string, { runs: Kept[]; allRuns: Kept[]; plot: Plot }> = {
  single: {
    runs: [
      baseRun(1, ["time", "load.w", "load.phi", "motor.i"], {
        "load.w": "rad/s",
        "load.phi": "rad",
        "motor.i": "A",
      }),
    ],
    allRuns: [],
    plot: { name: "Plot 1", kind: "time", picks: ["load.w", "motor.i"] },
  },
  several: {
    runs: [
      baseRun(1, ["time", "load.w", "motor.i"], { "load.w": "rad/s", "motor.i": "A" }),
      baseRun(2, ["time", "load.w", "motor.i"], { "load.w": "rad/s", "motor.i": "A" }, { J: 0.3 }),
    ],
    allRuns: [],
    plot: { name: "Plot 1", kind: "time", picks: ["load.w", "motor.i"] },
  },
  missing: {
    runs: [baseRun(5, ["time", "rotor.w", "motor.i"], { "rotor.w": "rad/s", "motor.i": "A" })],
    allRuns: [
      baseRun(4, ["time", "load.w", "motor.i"], { "load.w": "rad/s", "motor.i": "A" }),
      baseRun(5, ["time", "rotor.w", "motor.i"], { "rotor.w": "rad/s", "motor.i": "A" }),
    ],
    plot: { name: "Plot 1", kind: "time", picks: ["load.w", "motor.i"] },
  },
  unit: {
    runs: [baseRun(1, ["time", "load.w"], { "load.w": "rpm" }), baseRun(2, ["time", "load.w"], { "load.w": "rad/s" })],
    allRuns: [],
    plot: { name: "Plot 1", kind: "time", picks: ["load.w"] },
  },
  many: {
    runs: [makeMany(10_000)],
    allRuns: [],
    plot: { name: "Plot 1", kind: "time", picks: ["block0.var0"] },
  },
};

const s = SCENARIOS[mode] ?? SCENARIOS.single!;
if (!s.allRuns.length) s.allRuns = s.runs;

function App() {
  const [plot, setPlot] = useState<Plot>(s.plot);
  return (
    <div
      style={{
        width: 460,
        height: 420,
        margin: 24,
        display: "flex",
        flexDirection: "column",
        background: "var(--surface-panel)",
        borderRadius: 12,
      }}
    >
      <RunPlot
        runs={s.runs}
        files={new Map(s.runs.map((r) => [r.id, inMemory(r)]))}
        allRuns={s.allRuns}
        plot={plot}
        onChange={setPlot}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
