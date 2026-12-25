// Under which name the browser keeps a model's plots, solver and signals (src/simulate/kept.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { keptAs, takeOver } from "../src/simulate/kept.ts";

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
