// Make a package from these… (paperboat#259, P7, articula#204): which of Files' chosen rows are files to make it from,
// Articula's words, and what it made that the session loads. The flow itself is the kit's (MakePackage).
import assert from "node:assert/strict";
import { test } from "node:test";
import { madeLibraries, makeFiles, makeLicenceHint, omcMake } from "../src/library/make.ts";

test("the chosen rows: each class's .mo once, a class in a one-file package its file; a package row is none", () => {
  const classes = new Set(["/w/Valve.mo", "/w/P/Tank.mo", "/w/Lib.mo"]);
  assert.deepEqual(
    makeFiles(["/w/Valve.mo", "/w/P", "/w/P/Tank.mo", "/w/Lib.mo#Lib.Pump", "/w/Lib.mo#Lib.Pipe", "/w/Lib.mo"], (p) =>
      classes.has(p),
    ),
    ["/w/Valve.mo", "/w/P/Tank.mo", "/w/Lib.mo"],
  );
  assert.deepEqual(
    makeFiles(["/w/P"], (p) => classes.has(p)),
    [],
  );
});

test("the licence hint for models, and the libraries it made that the session loads", () => {
  assert.equal(makeLicenceHint(["modelica-library"]), "models: CC-BY-4.0; free, always");
  assert.equal(makeLicenceHint(["modelica-library", "julia-package"]), undefined);
  assert.deepEqual(
    madeLibraries([
      { kind: "modelica-library", name: "Mytools", files: [] },
      { kind: "julia-package", name: "Mytools", files: [] },
    ]),
    ["Mytools"],
  );
});

test("Add files… (articula#225): the open folder's other .mo files, as paths in it, from hub_files; none open, no Add files…", async () => {
  const asked: [string, unknown][] = [];
  const omc = {
    op: async <T>(op: string, args?: unknown) => {
      asked.push([op, args]);
      return [
        { path: "P", kind: "folder" },
        { path: "P/package.mo", kind: "file" },
        { path: "Valve.mo", kind: "file" },
        { path: "notes.md", kind: "file" },
        { path: "data", kind: "folder" },
      ] as T;
    },
  };
  const calls = omcMake(omc, "/home/me/lab");
  assert.deepEqual(await calls.others!(), ["P/package.mo", "Valve.mo"]);
  assert.deepEqual(asked, [["hub_files", { root: "/home/me/lab" }]]);
  assert.equal(omcMake(omc, undefined).others, undefined);
});
