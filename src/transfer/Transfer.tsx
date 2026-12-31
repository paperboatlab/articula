// Export as ▸ and Import ▸ (the kit's TransferDialog; plans/2026-11-27_10-55_articula_export_import.md, mockup
// agent-docs rebrand/apps/articula/export.html). An export is the server's `transfer` op: it writes into the
// workspace, and `articula export` is the same from a terminal. An import runs here, as one edit to the open model
// (a component with its modifiers), so it undoes like any other edit.
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  type Ask,
  AskDialog,
  HelpScope,
  Key,
  Segmented,
  Select,
  SettingRow,
  SettingsSection,
  TransferDialog,
  TransferPreview,
  pickKind,
  shellLine,
  type TransferKind,
  type TransferMode,
} from "@paperboatlab/ui";
import { type CsvCell, CsvParser, PbrError } from "@paperboatlab/ui/pbr";
import { parse as parseToml } from "smol-toml";
import type { Of, OmcClient } from "../omc/omc.ts";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { say, type Said } from "../messages.ts";
import { settings } from "../simulate/solver.ts";
import type { Actions } from "../store/index.tsx";
import { freeSpot } from "../store/plans.ts";
import { HELP } from "../shell/docs.ts";
import { hubList, useGuestWhy, useIsGuest } from "../shell/guest.ts";
import { StationAsks } from "./Station.tsx";

/** An export that goes: what it is stopped by, and what it is at. */
export type Exporting = { job: string; said: string; stopping?: boolean };
/** The chosen file: its whole text once it is read, else why it isn't. */
type Data = { file: string; text?: string; error?: string };
export type Run = {
  t: number[];
  rows?: number;
  series: Record<string, (number | null)[]>;
  /** Every variable it has; of a kept run `series` holds only what was asked for. */
  names?: string[];
  units?: Record<string, string>;
  kept?: { run: number };
};
/** What Export says of the results it writes. */
export const resultsSay = (run: Run | null) =>
  `From ${run?.kept ? `Run ${run.kept.run}` : "the last run"}; nothing runs again`;
type TomlValue = unknown;

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])|([A-Z])([A-Z][a-z])/g, (_, a, b, c, d) => (a ? `${a}-${b}` : `${c}-${d}`))
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
const stemOf = (model: string) => model.split(".").pop() ?? model;
const LANG_EXT = { julia: "jl", python: "py", matlab: "m", modelica: "mo" } as const;
type Lang = keyof typeof LANG_EXT;

/** What Articula writes out; `why` says when one can't be chosen. A connector, a record or a function (`canExport`
    false) has no equations to solve of its own: only its flat text is written. */
export function exportKinds(o: {
  model?: StudioModel;
  canExport?: boolean;
  stationWhy?: string;
  run: Run | null;
  /** Why this person, a guest of a shared hub, may not run code. */
  noRun?: string;
}): TransferKind[] {
  const none = o.model ? undefined : "open a model first",
    solved = none ?? (o.canExport === false ? "only a model or a block can be exported this way" : undefined);
  const kinds: TransferKind[] = [
    {
      id: "station",
      group: "For Paperboat",
      name: "Station",
      types: ["pst"],
      line: "The model as it is, nonlinear, for Simplicial's flows",
      why: none ?? o.stationWhy,
    },
    {
      id: "linear-station",
      group: "For Paperboat",
      name: "Linear station",
      types: ["pst"],
      line: "ẋ = Ax + Bu about an operating point; no FMU, no omc to run it",
      why: solved,
    },
    {
      id: "linear",
      group: "Model files",
      name: "Linear model",
      types: ["jl", "py", "m", "mo"],
      line: "A, B, C, D as code: Julix designs the controller from them",
      why: solved,
    },
    {
      id: "fmu",
      group: "Model files",
      name: "FMU",
      types: ["fmu"],
      line: "For any FMI tool, or Julia's FMI.jl: not a station",
      why: solved,
    },
    {
      id: "flat",
      group: "Model files",
      name: "Flat model",
      types: ["mo"],
      line: "Every equation in one class, the connectors resolved",
      why: none,
    },
    {
      id: "equations",
      group: "Model files",
      name: "Equations",
      types: ["xml"],
      line: "The equation system omc solves, for other tools",
      why: solved,
    },
    {
      id: "results",
      group: "Results",
      name: "Results",
      types: ["csv"],
      line: "The last simulation, for a note or a script",
      why: none ?? (o.run ? undefined : "simulate first"),
    },
  ];
  const { noRun } = o;
  if (!noRun) return kinds;
  // Station still opens, for its settings and block, with its key off; the rest write nothing else
  return kinds.map((k) => (k.id === "station" && !k.why ? { ...k, keyWhy: noRun } : { ...k, why: noRun }));
}

/** What Articula reads in, into the open model. */
export function importKinds(model?: StudioModel): TransferKind[] {
  const none = model ? undefined : "open a model first";
  return [
    {
      id: "parameters",
      group: "Into the model",
      name: "Parameters",
      types: ["toml", "json"],
      line: "Set a component's or the model's parameters from a file",
      why: none,
    },
    {
      id: "table",
      group: "Into the model",
      name: "Data table",
      types: ["csv"],
      line: "A table block that plays a run back",
      why: none,
    },
    {
      id: "linear",
      group: "Into the model",
      name: "Linear model",
      types: ["toml"],
      line: "A gain or a StateSpace block from K, or A, B, C, D (Julix's design)",
      why: none,
    },
    {
      id: "fmu",
      group: "Into the model",
      name: "FMU",
      types: ["fmu"],
      line: "A block that runs it",
      why: none ?? "not yet: Articula can't import one",
    },
  ];
}

type Opts = {
  out: Record<string, string>;
  solver: "cvode" | "euler";
  set: string;
  at: string;
  lang: Lang;
  fmuType: "cs" | "me";
  stage: "flat" | "optimiser" | "backEnd";
  file: Record<string, string>;
  into: string;
  name: string;
  columns: string[];
  smooth: "hold" | "linear" | "smooth";
};

/** `alpha0=0, km = 0.04` → {alpha0: "0", km: "0.04"}; a part that isn't name=number is the error. */
export function parseSet(text: string): { set: Record<string, string>; bad?: string } {
  const set: Record<string, string> = {};
  for (const part of settings(text)) {
    const m = /^([A-Za-z_](?:[\w.]|\[[\w., ]+\])*)\s*=\s*([-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)$/.exec(part);
    if (!m) return { set, bad: part };
    set[m[1].replace(/ /g, "")] = m[2];
  }
  return { set };
}

/** The defaults: stations in stations/, model files beside the model in out/, results in runs/. */
export function defaultOut(kind: string, model: string, modelDir: string, lang: Lang = "julia"): string {
  const stem = stemOf(model),
    dir = modelDir ? `${modelDir}/out` : "out";
  const day = new Date().toISOString().slice(0, 10);
  switch (kind) {
    case "station":
      return `stations/${kebab(stem)}.pst`;
    case "linear-station":
      return `stations/${kebab(stem)}-linear.pst`;
    case "linear":
      return `${dir}/${stem}-lin.${LANG_EXT[lang]}`;
    case "fmu":
      return `${dir}/${model}.fmu`;
    case "flat":
      return `${dir}/${stem}.flat.mo`;
    case "equations":
      return `${dir}/${stem}.dae.xml`;
    default:
      return `runs/${day}_${kebab(stem)}/run.csv`;
  }
}

/** What the results CSV has above its columns, as the server writes it and the kit's Export CSV does: `t (s)`, then
 *  each variable as `name (unit)`, or its name alone where it has no unit. */
export const csvColumns = (run: Run) => [
  "t (s)",
  ...(run.names ?? Object.keys(run.series))
    .filter((n) => n !== "time")
    .map((n) => (run.units?.[n] ? `${n} (${run.units[n]})` : n)),
];

/** Modelica's matrix literal: [1, 2; 3, 4]. */
export function moMatrix(v: TomlValue): string {
  const rows = rowsOf(v);
  return `[${rows.map((r) => r.join(", ")).join("; ")}]`;
}
/** A number, a vector (one row) or a matrix, as rows of numbers. */
export function rowsOf(v: TomlValue): number[][] {
  if (!Array.isArray(v)) return [[Number(v)]];
  return v.length && Array.isArray(v[0]) ? (v as unknown[][]).map((r) => r.map(Number)) : [v.map(Number)];
}

/** As much of a table as a model takes: omc 1.27 ends itself on some 200,000 rows, and holds about 3 KB for each number. */
const ROWS = 100_000,
  NUMBERS = 500_000;

/** A number as a CSV cell may write it: 3, -0.5, .5, 1e-3, +2. */
const csvNumber = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** A quoted cell with spaces round it: the kit's reader takes none outside the quotes, nor the mark that some programs
 *  put before the first one. */
const SPACED = /(^|[,\n])[^\S\r\n]*("[^"]*(?:""[^"]*)*")[^\S\r\n]*(?=[,\r\n]|$)/g;

/** A CSV's rows by the kit's reader, blank lines left out: each one's cells without the spaces round them, and the
 *  line of the file that it starts on. A quote out of place is a PbrError. */
export function* csvRows(text: string) {
  const parser = new CsvParser();
  let line = 1;
  const taken = function* (rows: CsvCell[][]) {
    for (const row of rows) {
      const cells = row.map((c) => c?.trim() ?? "");
      if (cells.length > 1 || cells[0]) yield { line, cells };
      line += row.join("").split("\n").length; // a quoted cell may hold line breaks
    }
  };
  // a line at a time: who wants only the columns' names reads no further
  for (const [part] of text.replace(SPACED, "$1$2").matchAll(/[^\n]*\n?/g)) yield* taken(parser.push(part));
  yield* taken(parser.end(true));
}

/** A CSV's columns' names, its first row; none where that can't be read, and Import says why. */
function csvHead(text = ""): string[] {
  try {
    return csvRows(text).next().value?.cells ?? [];
  } catch {
    return [];
  }
}

/**
 * Import ▸ Data table's modifiers on a CombiTimeTable (articula#257): the CSV's rows under its header written into
 * the model (`table = [...]`, `tableOnFile = false`), so it exports on the ODE path, whose station has no file access.
 * Each number keeps the file's own digits (only a bare `.5` becomes `0.5`, as Modelica writes it), so it is the same
 * double; `columns` counts the file's columns, time first.
 */
export function tableMods(
  text: string,
  columns: number[],
  smooth: "hold" | "linear" | "smooth",
): Record<string, string> | { why: string } {
  let width = 0; // the header's
  const rows: string[][] = [];
  try {
    for (const { line, cells } of csvRows(text)) {
      if (!width) {
        width = cells.length;
        continue;
      }
      const bad = cells.find((c) => !csvNumber.test(c));
      if (bad !== undefined) return { why: `line ${line} has ${bad ? `"${bad}"` : "an empty cell"}, not a number` };
      if (cells.length !== width) return { why: `line ${line} has ${cells.length} columns, not the header's ${width}` };
      rows.push(cells.map((c) => c.replace(/^([+-]?)\./, "$10.")));
    }
  } catch (e) {
    if (e instanceof PbrError) return { why: e.message };
    throw e;
  }
  if (!rows.length) return { why: "it has no rows under its header" };
  if (rows.length > ROWS || rows.length * width > NUMBERS) {
    const [n, most, numbers] = [rows.length, ROWS, NUMBERS].map((v) => v.toLocaleString("en-US"));
    return {
      why: `it has ${n} rows of ${width} columns. They are written into the model, which takes at most ${most} rows and ${numbers} numbers: keep fewer rows, or only the columns you need`,
    };
  }
  const smoothness = { hold: "ConstantSegments", linear: "LinearSegments", smooth: "ContinuousDerivative" }[smooth];
  return {
    tableOnFile: "false",
    table: `[${rows.map((r) => r.join(", ")).join("; ")}]`,
    columns: `{${columns.join(", ")}}`,
    smoothness: `Modelica.Blocks.Types.Smoothness.${smoothness}`,
  };
}

/** The block a linear import makes from the file's matrices: K alone a gain (u = −K x), A, B, C, D a StateSpace. */
export function linearBlock(
  t: Record<string, TomlValue>,
): { cls: string; mods: Record<string, string> } | { why: string } {
  if (["A", "B", "C", "D"].every((k) => k in t))
    return {
      cls: "Modelica.Blocks.Continuous.StateSpace",
      mods: Object.fromEntries(["A", "B", "C", "D"].map((k) => [k, moMatrix(t[k])])),
    };
  if ("K" in t) {
    return { cls: "Modelica.Blocks.Math.MatrixGain", mods: { K: moMatrix(rowsOf(t.K).map((r) => r.map((x) => -x))) } };
  }
  return { why: "the file has neither K nor A, B, C and D" };
}

/** `to` from the folder `from` (both absolute, `/`-separated): "../data/x.csv". */
export function relPath(from: string, to: string): string {
  const a = from.split("/").filter(Boolean),
    b = to.split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

export function ArticulaTransfer({
  mode,
  kind,
  omc,
  api,
  model,
  centre,
  root,
  hub,
  exportsTo,
  pickOut,
  run,
  canExport,
  stationWhy,
  save,
  exporting,
  setExporting,
  onKind,
  onDone,
  onFail,
  onClose,
}: {
  mode: TransferMode;
  kind?: string;
  omc: OmcClient;
  api: StudioApi | null;
  model?: StudioModel;
  /** The middle of the diagram's view: what an import adds goes there. */
  centre: Actions["centre"];
  /** The workspace's root: exports go in it (outside a hub, anywhere), imports read from it. */
  root: string;
  /** In a hub: its exports stay in it. */
  hub: boolean;
  /** An example opened in place (paperboat#75): where its exports go instead (the server's word), as
   *  nothing is written into it; a relative path is relative to this. */
  exportsTo?: string;
  /** Change…: the hub's picker or the system's save dialog; a path relative to the root, or absolute. */
  pickOut?: (name: string, types: string[]) => Promise<string | null>;
  run: Run | null;
  /** The open class is a model or a block. */
  canExport: boolean;
  stationWhy?: string;
  /** Saves the model: a station is built from its file. */
  save: () => Promise<void>;
  /** The export that goes, kept outside: the dialog may close and open again meanwhile. */
  exporting: Exporting | null;
  setExporting: Dispatch<SetStateAction<Exporting | null>>;
  onKind: (mode: TransferMode, kind: string) => void;
  onDone: (done: Said, mode: TransferMode) => void;
  onFail: (e: Error, mode: TransferMode) => void;
  onClose: () => void;
}) {
  const name = model?.name ?? "";
  const guest = useIsGuest();
  const folderOff = useGuestWhy("export.folder"); // no other folder for a guest to export into
  const noRun = useGuestWhy("export");
  const imports = importKinds(model);
  const rel = (f: string) => (f.startsWith(root + "/") ? f.slice(root.length + 1) : f);
  const modelDir = model?.file ? rel(model.file).split("/").slice(0, -1).join("/") : "";
  const [o, setO] = useState<Opts>({
    out: {},
    solver: "cvode",
    set: "",
    at: "0",
    lang: "julia",
    fmuType: "cs",
    stage: "backEnd",
    file: {},
    into: "",
    name: "",
    columns: [],
    smooth: "hold",
  });
  const up = (p: Partial<Opts>) => setO((x) => ({ ...x, ...p }));
  const [importing, setImporting] = useState(false);
  // a file there already: ask first (Replace or Cancel), unless a picker just asked about that path
  const [replacing, setReplacing] = useState<Ask | null>(null); // kept as made: AskDialog starts over on a new one
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<string[]>([]);
  const [data, setData] = useState<Data>({ file: "" });
  const reading = useRef<Promise<Data>>(null); // of the file chosen last
  const head = useMemo(() => csvHead(data.text), [data.text]); // once for a file: a long one takes a while

  // the workspace's files, for an import to pick from
  useEffect(() => {
    void hubList(omc, root, guest).then(
      // paths relative to the root
      (t) => setFiles((Array.isArray(t) ? t : []).filter((e) => e.kind === "file").map((e) => e.path)),
      () => setFiles([]),
    );
  }, [omc, root, guest]); // eslint-disable-line react-hooks/exhaustive-deps
  const fits = (f: string, types: string[]) => types.some((t) => f.endsWith("." + t));
  // the first file that fits; for a linear model, one named like a design first (lqr, lin, gain)
  const pick = (k: string, types: string[]) =>
    o.file[k] ??
    (k === "linear"
      ? files.find((f) => fits(f, types) && /lqr|lin|gain|ctrl|control/i.test(f.split("/").pop()!))
      : undefined) ??
    files.find((f) => fits(f, types)) ??
    "";
  /** `want`, or want2, want3… when the model has a component of that name. */
  const fresh = (want: string) => {
    let n = want,
      i = 1;
    while (model?.components.some((c) => c.name === n)) n = `${want}${++i}`;
    return n;
  };
  // read the chosen file once it changes
  // the kind shown now: the dialog keeps it, and says so through onKind
  const [cur, setCur] = useState<{ mode: TransferMode; kind?: string }>(() => ({
    mode,
    kind: pickKind(mode === "export" ? exportKinds({ model, canExport, stationWhy, run, noRun }) : imports, kind)?.id,
  }));
  const want =
    cur.mode === "import" && cur.kind
      ? pick(cur.kind, (importKinds(model).find((x) => x.id === cur.kind)?.types as string[]) ?? [])
      : "";
  useEffect(() => {
    if (!want || want === data.file) return;
    setData({ file: want });
    const read = omc.op<{ text: string }>("read_data", { file: want }).then(
      (r): Data => ({ file: want, text: r.text }),
      (e: Error): Data => ({ file: want, error: e.message }),
    );
    reading.current = read;
    void read.then((got) => reading.current === read && setData(got));
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps

  const out = (k: string) => o.out[k] ?? defaultOut(k, name, modelDir, o.lang);
  const { set, bad } = parseSet(o.set);
  const args = (k: string): Record<string, unknown> => {
    const base = { kind: k, model: name, source: model?.file, out: out(k) };
    if (k === "linear" || k === "linear-station") return { ...base, set, at: Number(o.at) || 0, lang: o.lang };
    if (k === "fmu") return { ...base, fmuType: o.fmuType, fmu_solver: o.solver };
    if (k === "equations") return { ...base, stage: o.stage };
    if (k === "results") return { ...base, run: run?.kept?.run };
    return base;
  };
  const command = (m: TransferMode, k: string) => {
    if (m !== "export" || k === "results" || !model?.file) return undefined;
    const a = ["articula", "export", rel(model.file), "--model", name, "--as", k];
    if ((k === "linear" || k === "linear-station") && Object.keys(set).length)
      a.push(
        "--set",
        Object.entries(set)
          .map(([n, v]) => `${n}=${v}`)
          .join(","),
      );
    if ((k === "linear" || k === "linear-station") && Number(o.at)) a.push("--at", o.at);
    if (k === "linear" && o.lang !== "julia") a.push("--lang", o.lang);
    if (k === "fmu") a.push("--type", o.fmuType);
    if (k === "equations" && o.stage !== "backEnd") a.push("--stage", o.stage);
    return shellLine([...a, "--out", out(k)]);
  };

  /** false: a file is there and the user is asked first; the dialog stays. */
  const exportRun = async (k: string, job: string, replace = picked[k] === out(k)) => {
    if (bad) throw new Error(`the operating point takes name = number: ${bad}`);
    // a station is built from the model's file: what was set here, or left unsaved, goes into it first
    if (k === "station" && api && !api.readOnly) await save();
    const ask = (of?: Of) =>
      omc.op<{ path: string; notes: string[]; exists?: string }>(
        "transfer",
        { mode: "export", ...args(k), ...(of?.from ? { from: of.from } : {}), replace, job },
        (stage) =>
          setExporting((e) =>
            e?.job === job && !e.stopping ? { job, said: `${stage[0].toUpperCase()}${stage.slice(1)}…` } : e,
          ),
      );
    const r = await (api ? api.onFile(ask) : ask());
    if (r.exists) {
      setReplacing({
        help: HELP["replace-file"],
        title: `Replace ${r.exists.split("/").pop()}?`,
        note: `${r.exists} is there already. Replacing it writes over it${hub ? "; its earlier version stays in the hub's history" : ""}.`,
        ok: "Replace",
        danger: true,
        run: () => go("export", k, true),
      });
      return false;
    }
    onDone(
      say("articula.msg.exported", {
        path: r.path,
        notes: r.notes.filter(Boolean).join(" · ") || `into ${exportsTo ?? root.split("/").pop()}`,
      }),
      "export",
    );
  };
  const importRun = async (k: string) => {
    if (!api || !model) throw new Error("open a model first");
    // in the middle of the view, on free room, as a part from the Library is: an import after an import would lie on the
    // first
    const at = freeSpot(model, centre.current?.());
    const file = pick(k, importKinds(model).find((x) => x.id === k)!.types as string[]);
    const got = await reading.current; // a long file may still be on its way
    if (!got?.text || got.file !== file) throw new Error(got?.error ?? `couldn't read ${file || "the file"}`);
    if (k === "parameters") {
      const changes = paramRows(got).filter((r) => r.changes);
      if (changes.length) await api.setParams(changes.map((r) => [o.into ? `${o.into}.${r.name}` : r.name, r.value]));
      onDone(say("articula.msg.parameters-set", { count: changes.length, into: o.into || name, file }), "import");
    } else if (k === "table") {
      const head = csvHead(got.text),
        cols = (o.columns.length ? o.columns : head.slice(1, 2)).map((c) => head.indexOf(c) + 1);
      const mods = tableMods(got.text, cols, o.smooth);
      if ("why" in mods) throw new Error(`${file}: ${mods.why}`);
      const n = fresh(o.name || "table");
      await api.addComponent("Modelica.Blocks.Sources.CombiTimeTable", n, at, [], mods);
      onDone(say("articula.msg.table-added", { name: n, file }), "import");
    } else if (k === "linear") {
      const b = linearBlock(parseToml(got.text) as Record<string, TomlValue>);
      if ("why" in b) throw new Error(b.why);
      const n = fresh(
        o.name ||
          stemOf(
            file
              .split("/")
              .pop()!
              .replace(/\.[^.]+$/, ""),
          ).replace(/[^A-Za-z0-9_]/g, "_"),
      );
      await api.addComponent(b.cls, n, at, [], b.mods);
      onDone(say("articula.msg.block-added", { name: n, class: b.cls.split(".").pop() ?? b.cls, file }), "import");
    }
  };
  const paramRows = ({ file, text = "" }: Data) => {
    let table: Record<string, TomlValue> = {};
    try {
      table = (file.endsWith(".json") ? JSON.parse(text) : parseToml(text)) as Record<string, TomlValue>;
    } catch {
      /* shown as no rows */
    }
    const comp = model?.components.find((c) => c.name === o.into);
    const now: Record<string, string> = comp
      ? { ...comp.defaults, ...comp.params }
      : Object.fromEntries((model?.params ?? []).map((p) => [p.id, String(p.default ?? "")]));
    return Object.entries(table)
      .filter(([k, v]) => k in now && typeof v === "number")
      .map(([k, v]) => ({ name: k, was: now[k], value: String(v), changes: Number(now[k]) !== v }));
  };

  const place = root.split("/").pop();
  const where = (k: string) => (
    <SettingsSection title="Where">
      <SettingRow
        label="Save to"
        hint={
          exportsTo
            ? `${place} is an example: nothing is written into it. A path here is in ${exportsTo}, or anywhere else on this computer (an absolute path, ~/…)`
            : hub
              ? `In the hub ${place}: an export stays in it; a file there already is replaced when you say so, its earlier version in the hub's history`
              : `In ${place}, or anywhere on this computer (an absolute path, ~/…); a file there already is replaced when you say so`
        }
      >
        <input
          className="well transfer-path"
          aria-label="Save to"
          value={out(k)}
          onChange={(e) => up({ out: { ...o.out, [k]: e.target.value } })}
        />
        {pickOut && (
          <Key
            size="sm"
            disabled={!!folderOff}
            title={folderOff}
            onClick={() =>
              void pickOut(
                out(k).split("/").pop()!,
                exportKinds({ model, run }).find((x) => x.id === k)!.types as string[],
              ).then((p) => {
                if (p) {
                  up({ out: { ...o.out, [k]: p } });
                  setPicked((x) => ({ ...x, [k]: p }));
                }
              })
            }
          >
            Change…
          </Key>
        )}
      </SettingRow>
    </SettingsSection>
  );
  const opPoint = (
    <SettingsSection title="Operating point">
      <SettingRow
        label="Parameters"
        hint={
          bad
            ? `name = number: ${bad}`
            : "Changed for the linearisation only (alpha0 = 0: upright); an input keeps its start value"
        }
      >
        <input
          className="well"
          aria-label="Parameters"
          placeholder="alpha0 = 0"
          value={o.set}
          onChange={(e) => up({ set: e.target.value })}
        />
      </SettingRow>
      <SettingRow label="At" hint="The time it linearises at: 0 is the start, after the initial equations">
        <input
          className="well"
          aria-label="At"
          value={o.at}
          onChange={(e) => up({ at: e.target.value })}
          style={{ width: 80 }}
        />
        <span className="settings-note">s</span>
      </SettingRow>
    </SettingsSection>
  );
  const filePick = (k: string, types: string[]) => (
    <SettingRow
      label="File"
      hint={
        data.error ??
        (data.text === undefined && want ? "reading…" : `In the workspace: ${types.map((t) => "." + t).join(" ")}`)
      }
    >
      <Select
        label="File"
        value={pick(k, types)}
        options={files.filter((f) => types.some((t) => f.endsWith("." + t))).map((f) => ({ value: f, label: f }))}
        onChange={(f) => up({ file: { ...o.file, [k]: f } })}
      />
    </SettingRow>
  );

  const body = (m: TransferMode, k: string) => {
    if (m === "import") {
      if (k === "parameters") {
        const rows = paramRows(data);
        return (
          <SettingsSection title="Parameters">
            {filePick(k, ["toml", "json"])}
            <SettingRow label="Into" hint="A component's modifiers, or the model's own parameters">
              <Select
                label="Into"
                value={o.into}
                options={[
                  { value: "", label: `${name} (the model)` },
                  ...(model?.components ?? []).map((c) => ({ value: c.name, label: c.name })),
                ]}
                onChange={(into) => up({ into })}
              />
            </SettingRow>
            <TransferPreview>
              {rows.length
                ? rows
                    .map(
                      (r) =>
                        `${r.name.padEnd(10)}${(r.was || "–").padEnd(14)}→ ${r.value}${r.changes ? "" : "   (the same)"}`,
                    )
                    .join("\n")
                : "Nothing in the file matches its parameters"}
            </TransferPreview>
          </SettingsSection>
        );
      }
      if (k === "table") {
        return (
          <SettingsSection title="Data table">
            {filePick(k, ["csv"])}
            <SettingRow
              label="Columns"
              hint={`Time is the first (${head[0] || "–"}); the block's outputs, in this order`}
            >
              {head.slice(1).map((c) => (
                <Key
                  key={c}
                  size="sm"
                  aria-pressed={(o.columns.length ? o.columns : head.slice(1, 2)).includes(c)}
                  onClick={() => {
                    const now = o.columns.length ? o.columns : head.slice(1, 2);
                    up({ columns: now.includes(c) ? now.filter((x) => x !== c) : [...now, c] });
                  }}
                >
                  {c}
                </Key>
              ))}
            </SettingRow>
            <SettingRow label="Between rows">
              <Segmented
                label="Between rows"
                options={[
                  { value: "hold", label: "Hold" },
                  { value: "linear", label: "Linear" },
                  { value: "smooth", label: "Smooth" },
                ]}
                value={o.smooth}
                onChange={(v) => up({ smooth: v })}
              />
            </SettingRow>
            <SettingRow label="Name" hint="The component's name in the model; the file's rows are written into it">
              <input
                className="well"
                aria-label="Name"
                placeholder="table"
                value={o.name}
                onChange={(e) => up({ name: e.target.value })}
              />
            </SettingRow>
          </SettingsSection>
        );
      }
      if (k === "linear") {
        let b: ReturnType<typeof linearBlock> | null = null;
        try {
          if (data.text) b = linearBlock(parseToml(data.text) as Record<string, TomlValue>);
        } catch (e) {
          b = { why: (e as Error).message };
        }
        return (
          <SettingsSection title="Linear model">
            {filePick(k, ["toml"])}
            <SettingRow label="Name" hint="The component's name in the model">
              <input
                className="well"
                aria-label="Name"
                placeholder="from the file's name"
                value={o.name}
                onChange={(e) => up({ name: e.target.value })}
              />
            </SettingRow>
            <TransferPreview>
              {!b
                ? "…"
                : "why" in b
                  ? b.why
                  : `${b.cls}\n${Object.entries(b.mods)
                      .map(([p, v]) => `  ${p} = ${v}`)
                      .join("\n")}`}
            </TransferPreview>
          </SettingsSection>
        );
      }
      return <p className="settings-note">Articula can't import an FMU yet.</p>;
    }
    const section = (title: string, ...rows: React.ReactNode[]) => (
      <SettingsSection title={title}>
        <SettingRow label="Model">
          <span className="well">{name}</span>
        </SettingRow>
        {rows}
      </SettingsSection>
    );
    switch (k) {
      case "station":
        return (
          <>
            {section("Station")}
            {api && <StationAsks api={api} />}
            {where(k)}
          </>
        );
      case "linear-station":
        return (
          <>
            {section("Linear station")}
            {opPoint}
            <SettingsSection title="The station">
              <TransferPreview>{`One block, ${stemOf(name)}Linear:\n  ẋ = A x + B u,  y = C x + D u\nIts inputs and outputs are the model's, each counted\nfrom its value at the operating point; x starts at 0.\nThe equations path: no FMU, no omc to run it.`}</TransferPreview>
            </SettingsSection>
            {where(k)}
          </>
        );
      case "linear":
        return (
          <>
            {section(
              "Linear model",
              <SettingRow
                key="l"
                label="Language"
                hint="Julia: a function returning A, B, C, D and the names; Modelica: a model"
              >
                <Segmented
                  label="Language"
                  options={[
                    { value: "julia", label: "Julia" },
                    { value: "python", label: "Python" },
                    { value: "matlab", label: "MATLAB" },
                    { value: "modelica", label: "Modelica" },
                  ]}
                  value={o.lang}
                  onChange={(v) => up({ lang: v, out: { ...o.out, linear: undefined as unknown as string } })}
                />
              </SettingRow>,
            )}
            {opPoint}
            {where(k)}
          </>
        );
      case "fmu":
        return (
          <>
            {section(
              "FMU",
              <SettingRow
                key="t"
                label="Kind"
                hint="Co-simulation carries its own solver; model exchange gives the tool the equations"
              >
                <Segmented
                  label="Kind"
                  options={[
                    { value: "cs", label: "Co-simulation" },
                    { value: "me", label: "Model exchange" },
                  ]}
                  value={o.fmuType}
                  onChange={(v) => up({ fmuType: v })}
                />
              </SettingRow>,
              <SettingRow key="s" label="Solver" hint="Co-simulation only">
                <Segmented
                  label="Solver"
                  options={[
                    { value: "cvode", label: "CVODE" },
                    { value: "euler", label: "Euler" },
                  ]}
                  value={o.solver}
                  onChange={(v) => up({ solver: v })}
                />
              </SettingRow>,
            )}
            <SettingsSection title="In Julia">
              <TransferPreview>{`using FMI\nfmu = loadFMU("${out(k)}")   # FMI.jl, from Julix's Packages`}</TransferPreview>
            </SettingsSection>
            {where(k)}
          </>
        );
      case "flat":
        return (
          <>
            {section("Flat model")}
            {where(k)}
          </>
        );
      case "equations":
        return (
          <>
            {section(
              "Equations",
              <SettingRow
                key="s"
                label="Stage"
                hint="Flat: the model's equations. Optimised: after index reduction, the same file when it needs none. Back end: as they're solved"
              >
                <Segmented
                  label="Stage"
                  options={[
                    { value: "flat", label: "Flat" },
                    { value: "optimiser", label: "Optimised" },
                    { value: "backEnd", label: "Back end" },
                  ]}
                  value={o.stage}
                  onChange={(v) => up({ stage: v })}
                />
              </SettingRow>,
            )}
            {where(k)}
          </>
        );
      default:
        return (
          <>
            <SettingsSection title="Results">
              <TransferPreview>
                {run
                  ? `${csvColumns(run).join(", ")}\n${run.rows ?? run.t.length} rows, ${run.t[0]} to ${run.t[run.t.length - 1]} s`
                  : "Simulate first"}
              </TransferPreview>
            </SettingsSection>
            {where(k)}
          </>
        );
    }
  };

  const SAY: Record<string, string> = {
    station: "Builds the station (a minute the first time), then packs it",
    "linear-station": "Linearises, then builds a station from A, B, C, D",
    linear: "omc's linearize",
    fmu: "FMI 2.0, omc's buildModelFMU",
    flat: "omc's instantiateModel",
    equations: "omc's dumpXMLDAE",
    results: resultsSay(run),
  };
  const go = (m: TransferMode, k: string, replace?: boolean) => {
    const job = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const exports = m === "export";
    if (exports) setExporting({ job, said: "Exporting…" });
    else setImporting(true);
    (exports ? exportRun(k, job, replace) : importRun(k))
      .then(
        (done) => done !== false && onClose(),
        (e: Error & { id?: string }) => (e.id === "articula.msg.export-stopped" ? onDone(say(e.id), m) : onFail(e, m)),
      )
      .finally(() => (exports ? setExporting((e) => (e?.job === job ? null : e)) : setImporting(false)));
  };
  const stop = (job: string) => {
    setExporting({ job, said: "Stopping…", stopping: true });
    void omc.stopExport(job);
  };
  return (
    <>
      <HelpScope id={HELP.transfer}>
        <TransferDialog
          kinds={{ export: exportKinds({ model, canExport, stationWhy, run, noRun }), import: imports }}
          mode={mode}
          kind={kind}
          subject={model?.file ? `${name} · ${rel(model.file)}` : name}
          body={body}
          command={command}
          busy={exporting?.said ?? (importing ? "Importing…" : undefined)}
          onStop={exporting && !exporting.stopping ? () => stop(exporting.job) : undefined}
          say={(m, k) =>
            m === "export"
              ? SAY[k]
              : k === "parameters"
                ? `Changes ${o.into ? "the modifiers" : "the model's own parameters"}: Undo takes them back`
                : "Adds a component to the model: Undo takes it back"
          }
          onKind={(m, k) => {
            setCur({ mode: m, kind: k });
            onKind(m, k);
          }}
          onRun={(m, k) => go(m, k)}
          onClose={onClose}
        />
      </HelpScope>
      {replacing && <AskDialog ask={replacing} onClose={() => setReplacing(null)} />}
    </>
  );
}
