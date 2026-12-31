import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { serverBin, skipServer, tempDir } from "./browser.ts";
import {
  relPath,
  defaultOut,
  csvColumns,
  resultsSay,
  exportKinds,
  importKinds,
  linearBlock,
  moMatrix,
  parseSet,
  tableMods,
} from "../src/transfer/Transfer.tsx";

test("the operating point: name = number, comma-separated; anything else is named", () => {
  assert.deepEqual(parseSet("alpha0=0, km = 0.04"), { set: { alpha0: "0", km: "0.04" } });
  assert.deepEqual(parseSet(""), { set: {} });
  assert.equal(parseSet("alpha0=0, x=sin(1)").bad, "x=sin(1)");
  assert.deepEqual(parseSet("pendulum.m=1e-3").set, { "pendulum.m": "1e-3" });
  // a matrix's element keeps the comma between its subscripts
  assert.deepEqual(parseSet("R[1,2]=3, a.K[2, 1] = 0.5,k=1"), { set: { "R[1,2]": "3", "a.K[2,1]": "0.5", k: "1" } });
  assert.equal(parseSet("R[1,2]=3, k 2=1").bad, "k 2=1");
});

test("exports land where they belong: stations/, the model's out/, runs/", () => {
  assert.equal(defaultOut("station", "Furuta.Rig", "model"), "stations/rig.pst");
  // the generator's station_name (server/src/generate.cpp): DCMotor -> dc-motor
  assert.equal(defaultOut("station", "DCMotor", ""), "stations/dc-motor.pst");
  assert.equal(defaultOut("station", "Lib.Pkg.my_model2", ""), "stations/my-model2.pst");
  assert.equal(defaultOut("linear-station", "Furuta.Pendulum", "model"), "stations/pendulum-linear.pst");
  assert.equal(defaultOut("linear", "Furuta.Pendulum", "model", "python"), "model/out/Pendulum-lin.py");
  assert.equal(defaultOut("fmu", "Furuta.Rig", ""), "out/Furuta.Rig.fmu");
  assert.match(defaultOut("results", "DCMotor", "models"), /^runs\/\d{4}-\d\d-\d\d_dc-motor\/run\.csv$/);
});

test("a data table from a CSV as programs write it: a heading on two lines, spaces round a quoted cell (#820)", () => {
  const table = (csv: string) => {
    const mods = tableMods(csv, [2], "hold");
    return "why" in mods ? mods.why : mods.table;
  };
  // Excel's: the mark first, a heading with a line break, CRLF
  assert.equal(table('\uFEFF"time\r\n(s)","speed\r\n(rad/s)"\r\n0,1\r\n1,2\r\n'), "[0, 1; 1, 2]");
  assert.equal(table('time,"x[1,2]","a""b"\n0,3,5\n1,4,6\n'), "[0, 3, 5; 1, 4, 6]");
  assert.equal(table(' "t" , "a, ""b"""\n 0 , "1" \n"2" ,3'), "[0, 1; 2, 3]");
  // the rows of nothing a spreadsheet leaves under its table
  assert.equal(table("t,a\n0,1\n1,2\n,\n,\n"), "[0, 1; 1, 2]");
  // a line is the file's, however many the headings take
  assert.equal(table('"t\n(s)","a\n(m)"\n\n0,1\n1,x\n'), 'line 6 has "x", not a number');
  assert.equal(table('t,a\n0,"1\n'), "a quoted cell not closed, line 3");
  assert.equal(table('t,a\n0,1"\n'), "a quote inside an unquoted cell, line 2");
});

test("a linear import: K alone is u = −K x, A, B, C, D a StateSpace", () => {
  assert.equal(
    moMatrix([
      [1, 2],
      [3, 4],
    ]),
    "[1, 2; 3, 4]",
  );
  assert.equal(moMatrix([1, 2]), "[1, 2]");
  assert.deepEqual(linearBlock({ K: [-9.6, -80.8, -4, -7.6], Ts: 0.002 }), {
    cls: "Modelica.Blocks.Math.MatrixGain",
    mods: { K: "[9.6, 80.8, 4, 7.6]" },
  });
  const ss = linearBlock({
    A: [
      [0, 1],
      [-2, -3],
    ],
    B: [[0], [1]],
    C: [[1, 0]],
    D: [[0]],
  });
  assert.deepEqual(ss, {
    cls: "Modelica.Blocks.Continuous.StateSpace",
    mods: { A: "[0, 1; -2, -3]", B: "[0; 1]", C: "[1, 0]", D: "[0]" },
  });
  assert.deepEqual(linearBlock({ Ts: 1 }), { why: "the file has neither K nor A, B, C and D" });
});

test("a kind that can't be chosen says why", () => {
  assert.equal(exportKinds({ run: null }).find((k) => k.id === "station")?.why, "open a model first");
  const model = { name: "M", components: [], connections: [], params: [], entries: [], connectors: {} };
  const kinds = exportKinds({ model, run: null, stationWhy: "add an input first" });
  assert.equal(kinds.find((k) => k.id === "station")?.why, "add an input first");
  assert.equal(kinds.find((k) => k.id === "results")?.why, "simulate first");
  assert.equal(kinds.find((k) => k.id === "fmu")?.why, undefined);
  assert.match(importKinds(model).find((k) => k.id === "fmu")?.why ?? "", /can't import/);
});

test("a connector can only be written as its flat text; every other kind says why it is off", () => {
  const model = { name: "Pin", components: [], connections: [], params: [], entries: [], connectors: {} };
  const run = { t: [0], series: {} };
  const why = (canExport: boolean) =>
    Object.fromEntries(
      exportKinds({ model, canExport, stationWhy: canExport ? undefined : "no station", run }).map((k) => [
        k.id,
        k.why,
      ]),
    );
  const only = "only a model or a block can be exported this way";
  assert.deepEqual(why(false), {
    station: "no station",
    "linear-station": only,
    linear: only,
    fmu: only,
    flat: undefined,
    equations: only,
    results: undefined,
  });
  assert.ok(Object.values(why(true)).every((w) => w === undefined));
});

test("a path from a folder: up to the common part, then down", () => {
  assert.equal(relPath("/h/lab/model", "/h/lab/runs/e2/id.csv"), "../runs/e2/id.csv");
  assert.equal(relPath("/h/lab/model", "/h/lab/model/data/id.csv"), "data/id.csv");
  assert.equal(relPath("/h/lab/model/", "/h/lab/model/x.csv"), "x.csv");
});

test("a data table goes into the model: its rows inline, each number as the file writes it (#257)", () => {
  const csv = '"time","a","b"\n0,0,1\n.5,-.25,2e-3\r\n1,1.,+3\n\n';
  assert.deepEqual(tableMods(csv, [2, 3], "linear"), {
    tableOnFile: "false",
    table: "[0, 0, 1; 0.5, -0.25, 2e-3; 1, 1., +3]",
    columns: "{2, 3}",
    smoothness: "Modelica.Blocks.Types.Smoothness.LinearSegments",
  });
  assert.equal(
    (tableMods(csv, [2], "hold") as Record<string, string>).smoothness,
    "Modelica.Blocks.Types.Smoothness.ConstantSegments",
  );
  assert.deepEqual(tableMods("t,a\n0,1\n1,x\n", [2], "hold"), { why: 'line 3 has "x", not a number' });
  assert.deepEqual(tableMods("t,a\n0,1,2\n", [2], "hold"), { why: "line 2 has 3 columns, not the header's 2" });
  assert.deepEqual(tableMods("t,a\n0,\n", [2], "hold"), { why: "line 2 has an empty cell, not a number" });
  assert.deepEqual(tableMods("t,a\n", [2], "hold"), { why: "it has no rows under its header" });
  // more of them than omc holds in a model
  const rows = (n: number, columns: number) =>
    `t${",a".repeat(columns - 1)}\n` + `0${",1".repeat(columns - 1)}\n`.repeat(n);
  assert.ok("table" in tableMods(rows(100_000, 2), [2], "hold"));
  for (const [n, columns, said] of [
    [100_001, 2, /^it has 100,001 rows of 2 columns\..*at most 100,000 rows and 500,000 numbers/],
    [50_001, 10, /^it has 50,001 rows of 10 columns/],
  ] as const) {
    const mods = tableMods(rows(n, columns), [2], "hold");
    assert.match("why" in mods ? mods.why : "", said);
  }
});

// A model made by Import ▸ Data table exports on the ODE path under Auto (#257): the table the import writes, generated
// as a station by omc (Paperboat's omc runtime, in the sandbox npm test runs in).
const skipOmc = skipServer("transfer.test.ts", { omc: true });
test("an imported data table exports on the ODE path (#257)", { skip: skipOmc, timeout: 600_000 }, () => {
  const mods = tableMods("time,u\n0,0\n0.5,1\n0.5,3\n1.25,0\n", [2], "linear");
  assert.ok(!("why" in mods));
  const dir = tempDir("articula-import-table-");
  try {
    const set = Object.entries(mods)
      .map(([p, v]) => `${p} = ${v}`)
      .join(", ");
    fs.writeFileSync(
      path.join(dir, "Played.mo"),
      `model Played "A run played back"\n  Modelica.Blocks.Sources.CombiTimeTable table(${set});\n` +
        "  Real x(start = 0, fixed = true);\n  Modelica.Blocks.Interfaces.RealOutput y;\nequation\n" +
        "  der(x) = table.y[1];\n  y = table.y[1];\nend Played;\n",
    );
    const r = spawnSync(
      serverBin,
      ["generate", path.join(dir, "Played.mo"), "--model", "Played", "--out", path.join(dir, "out")],
      {
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(
      r.stdout,
      /\(ODE: its events on the Model's discrete state; its external functions compiled from their C sources\)/,
    );
    assert.ok(fs.existsSync(path.join(dir, "out", "domain", "model.cpp")));
    assert.ok(!fs.existsSync(path.join(dir, "out", "fmu")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("each FMI version the export offers is one OpenModelica makes, and 3.0 says that it can't", {
  skip: skipOmc,
  timeout: 600_000,
}, () => {
  const articula = (...args: string[]) => spawnSync(serverBin, args, { encoding: "utf8" });
  const versions = /--fmi (\S+)/.exec(articula("--help").stdout)![1].split("|");
  assert.ok(versions.length && !versions.includes("3.0"), versions.join());
  const dir = tempDir("articula-fmi-");
  try {
    const file = path.join(dir, "Decay.mo");
    fs.writeFileSync(file, "model Decay\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend Decay;\n");
    const make = (version: string, out: string) =>
      articula("export", file, "--model", "Decay", "--as", "fmu", "--fmi", version, "--out", out);
    for (const version of versions) {
      const out = path.join(dir, `Decay${version[0]}.fmu`),
        made = make(version, out);
      assert.equal(made.status, 0, `${version}: ${made.stderr}`);
      assert.equal(fs.readFileSync(out).subarray(0, 2).toString(), "PK", "a zip, as an FMU is");
    }
    const refused = make("3.0", path.join(dir, "no.fmu"));
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /OpenModelica can't make an FMU for FMI 3\.0: it makes them for FMI 2\.0/);
    assert.ok(!fs.existsSync(path.join(dir, "no.fmu")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an FMU gets the file name that a person gives it, whatever is in it (#655)", {
  skip: skipOmc,
  timeout: 600_000,
}, async () => {
  const dir = tempDir("articula-fmu-");
  try {
    const file = path.join(dir, "Decay.mo");
    fs.writeFileSync(file, "model Decay\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend Decay;\n");
    const names = ["pump-v2.fmu", "pump v2.fmu", "2pump.fmu", "größe.fmu"];
    await Promise.all(
      names.map(async (name) => {
        const args = ["export", file, "--model", "Decay", "--as", "fmu", "--out", path.join(dir, "out", name)];
        await promisify(execFile)(serverBin, args, { maxBuffer: 1 << 26 });
        const zip = fs.readFileSync(path.join(dir, "out", name), "latin1");
        assert.match(zip, /^PK[\s\S]*binaries\/\w+\/Decay\.(so|dylib)/, `${name}: the model's library is in it`);
      }),
    );
    assert.deepEqual(fs.readdirSync(path.join(dir, "out")).sort(), names.sort());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Export shows the headings the results CSV has: `name (unit)`, and `t (s)` first", () => {
  const run = { t: [0], series: { x: [1], "R.T[1,1]": [290], u: [0] } };
  assert.deepEqual(csvColumns({ ...run, units: { x: "m", "R.T[1,1]": "K" } }), ["t (s)", "x (m)", "R.T[1,1] (K)", "u"]);
  // of a kept run, every variable it has, not only those read
  assert.deepEqual(csvColumns({ ...run, names: ["time", "x", "y"], units: { y: "m/s" } }), ["t (s)", "x", "y (m/s)"]);
});

test("Export names the run whose results it writes", () => {
  const run = { t: [0], series: {} };
  assert.equal(resultsSay({ ...run, kept: { run: 3 } }), "From Run 3; nothing runs again");
  assert.equal(resultsSay(run), "From the last run; nothing runs again", "one that couldn't be kept has no number");
});
