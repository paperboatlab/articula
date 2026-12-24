// Studio's simulation setup for a run (omc's `simulate` method and options, the result's output and the run's flags),
// kept per model in localStorage, or in the model itself (articula#111): `experiment(…)` and
// `__OpenModelica_simulationFlags(…)`, as OMEdit keeps them.

import { type SolverInfo, type SolverOptionInfo } from "./SolverSettings.tsx";

export type SolverChoice = {
  method: string;
  tolerance?: number;
  intervals?: number;
  start?: number;
  /** Output: the result's format (mat keeps parameters), a regular expression of the variables kept. */
  format?: "mat" | "csv";
  filter?: string;
  /** Output: protected variables too (-emit_protected); a grid of the output intervals only (else -noEquidistantTimeGrid); values at events (else -noEventEmit). */
  protected?: boolean;
  equidistant?: boolean;
  events?: boolean;
  /** Simulation flags: the initialization (-iim), the log streams (-lv), parameters for every run of this setup (-override), any other flags. */
  iim?: "symbolic" | "none";
  lv?: string[];
  override?: string;
  flags?: string;
};

/** The log streams Simulation setup offers (-lv). */
export const LOGS = [
  ["LOG_STATS", "Statistics"],
  ["LOG_INIT", "Initialization"],
  ["LOG_SOLVER", "Solver steps"],
  ["LOG_NLS", "Nonlinear systems"],
] as const;

const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const n = (v: number) =>
  !Number.isFinite(v)
    ? "0"
    : v !== 0 && Math.abs(v) < 1e-3
      ? (+v.toPrecision(12)).toExponential()
      : String(+v.toPrecision(12)); // 1e-6, not 0.000001

/** "a=1, b=2" to {a: 1, b: 2}; a part that isn't name=number is dropped (the field says so). */
export function overridesOf(text = ""): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of text.split(",")) {
    const m = /^\s*([A-Za-z_][\w.\[\]]*)\s*=\s*(\S+)\s*$/.exec(part);
    if (m && Number.isFinite(Number(m[2]))) out[m[1]] = Number(m[2]);
  }
  return out;
}

/** The model's annotations for a setup and a stop time: what Keep in the model writes. */
export function setupAnnotations(v: SolverChoice, stop: number): { experiment: string; flags: string } {
  const start = v.start ?? DEFAULTS.start,
    intervals = v.intervals ?? DEFAULTS.intervals,
    tolerance = v.tolerance ?? DEFAULTS.tolerance;
  const flags: [string, string][] = [["s", v.method]];
  if (v.iim) flags.push(["iim", v.iim]);
  if (v.lv?.length) flags.push(["lv", v.lv.join(",")]);
  if (v.override?.trim())
    flags.push([
      "override",
      Object.entries(overridesOf(v.override))
        .map(([k, x]) => `${k}=${x}`)
        .join(","),
    ]);
  if (v.protected) flags.push(["emit_protected", "()"]);
  if (v.equidistant === false) flags.push(["noEquidistantTimeGrid", "()"]);
  if (v.events === false) flags.push(["noEventEmit", "()"]);
  for (const f of (v.flags ?? "").split(/\s+/).filter(Boolean)) {
    const m = /^-([A-Za-z]\w*)(?:=(.*))?$/.exec(f);
    if (m) flags.push([m[1], m[2] ?? "()"]);
  }
  return {
    experiment: `experiment(StartTime=${n(start)}, StopTime=${n(stop)}, Tolerance=${n(tolerance)}, Interval=${n((stop - start) / intervals)})`,
    flags: `__OpenModelica_simulationFlags(${flags.map(([k, x]) => `${k}=${str(x)}`).join(", ")})`,
  };
}

/** A setup from the model's annotations (what omc reads back), over `base`; null when the model has neither. */
export function fromAnnotations(
  base: SolverChoice,
  read: {
    experiment?: { start: number; stop: number; tolerance: number; intervals: number };
    flags?: Record<string, string>;
  },
): { solver: SolverChoice; stop?: number } | null {
  if (!read.experiment && !read.flags) return null;
  const v: SolverChoice = { ...base };
  if (read.experiment)
    Object.assign(v, {
      start: read.experiment.start,
      tolerance: read.experiment.tolerance,
      intervals: Math.round(read.experiment.intervals),
    });
  const more: string[] = [];
  for (const [k, x] of Object.entries(read.flags ?? {})) {
    if (k === "s" && SOLVERS.some((s) => s.id === x)) v.method = x;
    else if (k === "iim" && (x === "symbolic" || x === "none")) v.iim = x;
    else if (k === "lv") v.lv = x.split(",").filter(Boolean);
    else if (k === "override") v.override = x.replace(/,/g, ", ");
    else if (k === "emit_protected") v.protected = true;
    else if (k === "noEquidistantTimeGrid") v.equidistant = false;
    else if (k === "noEventEmit") v.events = false;
    else more.push(x === "()" ? `-${k}` : `-${k}=${x}`);
  }
  if (read.flags) v.flags = more.join(" ") || undefined;
  return { solver: v, ...(read.experiment ? { stop: read.experiment.stop } : {}) };
}

export const SOLVERS: SolverInfo[] = [
  {
    id: "dassl",
    label: "DASSL",
    family: "implicit",
    blurb: "omc's default: BDF for stiff DAEs, robust",
    options: ["tolerance", "intervals", "start"],
    recommended: true,
  },
  {
    id: "ida",
    label: "IDA (SUNDIALS)",
    family: "implicit",
    blurb: "BDF for DAEs, sparse-friendly; large models",
    options: ["tolerance", "intervals", "start"],
  },
  {
    id: "cvode",
    label: "CVODE (SUNDIALS)",
    family: "implicit",
    blurb: "BDF for stiff ODEs; what an exported FMU runs",
    options: ["tolerance", "intervals", "start"],
  },
  {
    id: "gbode",
    label: "GBODE",
    family: "adaptive",
    blurb: "Adaptive Runge–Kutta family, error-controlled",
    options: ["tolerance", "intervals", "start"],
  },
  {
    id: "rungekutta",
    label: "Runge–Kutta 4",
    family: "explicit",
    blurb: "Classic RK4, one step per interval",
    options: ["intervals", "start"],
  },
  {
    id: "heun",
    label: "Heun (RK2)",
    family: "explicit",
    blurb: "Second order, one step per interval",
    options: ["intervals", "start"],
  },
  {
    id: "euler",
    label: "Euler",
    family: "explicit",
    blurb: "First order; for checking, not accuracy",
    options: ["intervals", "start"],
  },
  {
    id: "impeuler",
    label: "Implicit Euler",
    family: "implicit",
    blurb: "First order, stable on stiff systems",
    options: ["intervals", "start"],
  },
  {
    id: "trapezoid",
    label: "Trapezoid",
    family: "implicit",
    blurb: "Second order implicit, no damping of oscillations",
    options: ["intervals", "start"],
  },
];

export const OPTIONS: SolverOptionInfo[] = [
  {
    key: "tolerance",
    label: "Tolerance",
    hint: "Relative error per step; smaller is slower and closer.",
    group: "Accuracy",
    valid: (v) => v > 0 && v < 1,
  },
  {
    key: "intervals",
    label: "Output intervals",
    hint: "Samples in the result; fixed-step solvers take one step each.",
    group: "Steps",
    whole: true,
    valid: (v) => v >= 1 && v <= 1_000_000,
  },
  {
    key: "start",
    label: "Start time",
    unit: "s",
    hint: "Where the run begins; stop is set in the run dock.",
    group: "Time",
    valid: (v) => Number.isFinite(v),
  },
];

export const DEFAULTS: Record<string, number> = { tolerance: 1e-6, intervals: 500, start: 0 };

const key = (model: string) => `articula-solver:${model}`;

/** A choice saved under "squero", Articula's name from before, moves to today's name, once. */
function moveOld(model: string): void {
  const old = `squero-solver:${model}`;
  const saved = localStorage.getItem(old);
  if (saved === null) return;
  if (localStorage.getItem(key(model)) === null) localStorage.setItem(key(model), saved);
  localStorage.removeItem(old);
}

export function loadSolver(model: string): SolverChoice {
  try {
    moveOld(model);
    const v = JSON.parse(localStorage.getItem(key(model)) ?? "null") as SolverChoice | null;
    if (v && SOLVERS.some((s) => s.id === v.method)) return v;
  } catch {
    /* a bad entry is no entry */
  }
  return { method: "dassl" };
}

export function saveSolver(model: string, v: SolverChoice): void {
  localStorage.setItem(key(model), JSON.stringify(v));
}

/** The dock's one-line summary: "DASSL · 1e-6". */
export function summary(v: SolverChoice): string {
  const s = SOLVERS.find((x) => x.id === v.method);
  const t = v.tolerance ?? DEFAULTS.tolerance;
  const tol = s?.options.includes("tolerance") ? ` · ${t < 1e-3 ? t.toExponential() : t}` : "";
  return `${s?.label.split(" ")[0] ?? v.method}${tol}`;
}
