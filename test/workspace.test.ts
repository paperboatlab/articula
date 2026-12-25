import assert from "node:assert/strict";
import { test } from "node:test";
import { treeAfter } from "../src/shell/followTree.ts";
import {
  closeDoc,
  emptyFiles,
  inside,
  neighbour,
  openClassKind,
  openDoc,
  openingFile,
  treeRows,
  workspaceName,
  type Doc,
  type OtherEntry,
  type WorkspaceEntry,
} from "../src/shell/workspace.ts";

const entries: WorkspaceEntry[] = [
  { name: "Pkg", path: "/w/Pkg", kind: "package", depth: 0 },
  { name: "A", path: "/w/Pkg/A.mo", kind: "class", depth: 1 },
  { name: "Sub", path: "/w/Pkg/Sub", kind: "package", depth: 1 },
  { name: "B", path: "/w/Pkg/Sub/B.mo", kind: "class", depth: 2 },
  { name: "Quick", path: "/w/Quick.mo", kind: "class", depth: 0 },
];

test("a folder's other files come after its classes, a package's before the next class", () => {
  const other = (path: string, kind: OtherEntry["kind"], depth: number, at?: number): OtherEntry => ({
    name: path.split("/").at(-1)!,
    path,
    kind,
    depth,
    at,
  });
  const others = [
    other("/w/Pkg/Sub/notes.md", "file", 2, 4),
    other("/w/Pkg/Resources", "folder", 1, 4),
    other("/w/Pkg/Resources/arm.csv", "file", 2, 4),
    other("/w/README.md", "file", 0, 5),
  ];
  const names = (o?: OtherEntry[]) => treeRows({ root: "/w", entries, others: o }).map((e) => e.name);
  assert.deepEqual(names(others), ["Pkg", "A", "Sub", "B", "notes.md", "Resources", "arm.csv", "Quick", "README.md"]);
  assert.deepEqual(names([other("/w/last.md", "file", 0)]), ["Pkg", "A", "Sub", "B", "Quick", "last.md"]);
  assert.deepEqual(names(), ["Pkg", "A", "Sub", "B", "Quick"]);

  // Modelica files only: of the other ones, a .mo file in a plain folder, and that folder (#448)
  const loose = [
    ...others.slice(0, 3),
    other("/w/data", "folder", 0, 5),
    other("/w/data/run.csv", "file", 1, 5),
    other("/w/loose", "folder", 0, 5),
    other("/w/loose/deep", "folder", 1, 5),
    other("/w/loose/deep/Valve.mo", "file", 2, 5),
    other("/w/loose/a.txt", "file", 1, 5),
    other("/w/README.md", "file", 0, 5),
  ];
  assert.deepEqual(
    treeRows({ root: "/w", entries, others: loose }, true).map((e) => e.name),
    ["Pkg", "A", "Sub", "B", "Quick", "loose", "deep", "Valve.mo"],
  );
});

test("documents open once and keep their order", () => {
  const a: Doc = { file: "/w/A.mo", name: "A" };
  const b: Doc = { file: "/w/B.mo", name: "B" };
  assert.deepEqual(openDoc([], a), [a]);
  assert.deepEqual(openDoc([a], b), [a, b]);
  assert.deepEqual(openDoc([a, b], a), [a, b]);
  assert.deepEqual(openDoc([a], { ...a, name: "Renamed" }), [{ ...a, name: "Renamed" }]);
});

test("closing a document leaves a neighbour to show, never a hole", () => {
  const docs: Doc[] = [
    { file: "/w/A.mo", name: "A" },
    { file: "/w/B.mo", name: "B" },
    { file: "/w/C.mo", name: "C" },
  ];
  assert.equal(neighbour(docs, "/w/A.mo")?.name, "B");
  assert.equal(neighbour(docs, "/w/B.mo")?.name, "C");
  assert.equal(neighbour(docs, "/w/C.mo")?.name, "B");
  assert.equal(neighbour(docs, "/w/none.mo"), undefined);
  assert.deepEqual(closeDoc(docs, "/w/B.mo"), [docs[0], docs[2]]);
});

test("the rail names the folder it is in", () => {
  assert.equal(workspaceName({ root: "/home/me/chiller", entries: [] }), "chiller");
  assert.equal(workspaceName({ root: "/", entries: [] }), "/");
  assert.equal(workspaceName(null), "workspace");
});

test("a path is inside a workspace root, never a sibling that shares its start", () => {
  assert.ok(inside("/w/a/B.mo", "/w/a"));
  assert.ok(inside("/w/a", "/w/a"));
  assert.ok(inside("/w/a/B.mo", "/w/a/"));
  assert.ok(!inside("/w/ab/B.mo", "/w/a"));
  assert.ok(!inside("/w/B.mo", "/w/a"));
});

test("the open class's kind is its own: a model the tree doesn't list (a hub's pedal/ToneFilter.mo) still exports", () => {
  assert.equal(
    openClassKind("model", undefined),
    "model",
    "opened through ?open=, Ctrl O, another app's Open in Articula",
  );
  assert.equal(openClassKind("block", entries[1]), "block", "omc's word over the row's");
  assert.equal(openClassKind("", { ...entries[1], classKind: "block" }), "block", "before omc answers: the row's");
  assert.equal(openClassKind("expandable connector", undefined), "connector", "its last word says what it is");
  assert.equal(openClassKind("operator record", undefined), "record");
  assert.equal(openClassKind("type", undefined), "type", "an enumeration: no model, so no diagram");
  assert.equal(openClassKind("operator", undefined), "class", "none the views know");
});

test("an empty Files tree points to the models in a hub's plain folders", () => {
  assert.match(emptyFiles(undefined), /^No \.mo files here yet/);
  assert.match(emptyFiles([]), /^No \.mo files here yet/);
  assert.equal(
    emptyFiles(["pedal/ToneFilter.mo", "pedal/Tone2.mo"]),
    "No package or class at the top of this folder. In its folders: pedal/ToneFilter.mo, pedal/Tone2.mo. Open one with File › Open file… (Ctrl O).",
  );
  assert.match(emptyFiles(Array.from({ length: 9 }, (_, i) => `f/M${i}.mo`)), /f\/M4\.mo and 4 more\./);
});

test("a folder opened with nothing named shows the class its example writes results for, else the first .mo", () => {
  const root = "/x/03-tank-loop";
  const row = (path: string, kind: WorkspaceEntry["kind"], depth: number): WorkspaceEntry => ({
    name: path.slice(path.lastIndexOf("/") + 1).replace(/\.mo$/, ""),
    path: `${root}/${path}`,
    kind,
    depth,
  });
  const tree = {
    root,
    entries: [row("Basics", "package", 0), row("Basics/Tank.mo", "class", 1), row("Basics/Loop.mo", "class", 1)],
  };
  const manifest = '[[check]]\nfile = "build/Basics.Loop_res.csv"\n';
  assert.equal(openingFile(tree, manifest), `${root}/Basics/Loop.mo`);
  assert.equal(openingFile(tree), `${root}/Basics/Tank.mo`);
  assert.equal(openingFile(tree, 'file = "build/Gone_res.csv"'), `${root}/Basics/Tank.mo`, "names no file here");
  // a class in a one-file package: its file
  const one = { root, entries: [row("Alone.mo", "class", 0), row("Rig.mo", "class", 0)] };
  assert.equal(openingFile(one, 'file = "build/Rig.Bench_res.mat"'), `${root}/Rig.mo`);
  // a plain folder's models count, and a folder with a package.mo alone opens that
  const loose = {
    root,
    entries: [],
    others: [
      { name: "pedal", path: `${root}/pedal`, kind: "folder" as const, depth: 0 },
      { name: "Tone.mo", path: `${root}/pedal/Tone.mo`, kind: "file" as const, depth: 1 },
    ],
  };
  assert.equal(openingFile(loose), `${root}/pedal/Tone.mo`);
  assert.equal(openingFile({ root, entries: [row("Pumps", "package", 0)] }), `${root}/Pumps/package.mo`);
  assert.equal(openingFile({ root, entries: [] }), undefined);
});

test("the folder is looked at again soon after one slow look, and later when it is slow each time", () => {
  assert.equal(treeAfter(0, 0), 3000);
  assert.equal(treeAfter(5000, 0), 3000); // the first look waited for the model that opened
  assert.equal(treeAfter(200, 5000), 10_000);
  assert.equal(treeAfter(5000, 5000), 30_000);
});
