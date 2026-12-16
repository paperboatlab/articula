// Model › Show the flat model and View › Flat model / Causal ODE (C++) open the right card on a Focus that has the
// source: with Simulate on Plots they used to leave it there, so the command seemed to do nothing (articula#280).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Focus, showSource } from "../src/shell/commands.ts";

const run = (focus: Focus, view: "flat" | "cpp") => {
  let f = focus;
  let shown = false;
  let v = "";
  showSource({ view: (x) => (v = x), focus: (g) => (f = g(f)), side: (g) => (shown = g(shown)) }, view);
  return { focus: f, shown, view: v };
};

test("showing the source leaves Plots for Both, and keeps Source and Both as they are", () => {
  assert.deepEqual(run("scopes", "flat"), { focus: "split", shown: true, view: "flat" });
  assert.deepEqual(run("scopes", "cpp"), { focus: "split", shown: true, view: "cpp" });
  assert.deepEqual(run("code", "flat"), { focus: "code", shown: true, view: "flat" });
  assert.deepEqual(run("split", "cpp"), { focus: "split", shown: true, view: "cpp" });
});
