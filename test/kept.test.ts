// Under which name the browser keeps a model's plots, solver and signals (src/simulate/kept.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { keptAs, MOVED, moved, takeOver } from "../src/simulate/kept.ts";

test("two files' models of one name keep their own, in a hub by the hub and the path in it (#703)", () => {
  assert.notEqual(keptAs(null, "/a/Rig.mo"), keptAs(null, "/b/Rig.mo"));
  assert.equal(keptAs({ root: "/h", hub: "Furuta Lab" }, "/h/models/Rig.mo"), "Furuta Lab:models/Rig.mo");
  assert.equal(keptAs({ root: "/h", hub: "Furuta Lab" }, "/elsewhere/Rig.mo"), "/elsewhere/Rig.mo");
});

test("what was kept by the model's name goes to the first of its files to open (#703)", () => {
  const stored = new Map([["articula-solver:Rig", "cvode"]]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  };
  takeOver("Rig", "/a/Rig.mo");
  takeOver("Rig", "/b/Rig.mo");
  assert.deepEqual([...stored], [["articula-solver:/a/Rig.mo", "cvode"]]);
});

test("a file renamed or moved in Files takes what was kept for it along (#703)", () => {
  const stored = new Map([
    ["articula-solver:/a/Rig.mo", "cvode"],
    ["articula.plots:/a/Rig.mo", "[1]"],
    ["articula.plots:/a/Gone.mo", "[2]"],
    ["articula-solver:/a/Gone.mo", "euler"],
    ["articula-solver:/a/Other.mo", "rk"],
  ]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  };
  const said: unknown[] = [];
  const window = new EventTarget();
  window.addEventListener(MOVED, (e) => said.push((e as CustomEvent).detail));
  (globalThis as { window?: unknown }).window = window;

  // to a name a deleted file left something under: that goes
  moved("/a/Rig.mo", "/a/Gone.mo");
  assert.deepEqual(Object.fromEntries(stored), {
    "articula-solver:/a/Gone.mo": "cvode",
    "articula.plots:/a/Gone.mo": "[1]",
    "articula-solver:/a/Other.mo": "rk",
  });
  assert.deepEqual(said, [["/a/Rig.mo", "/a/Gone.mo"]]);
});
