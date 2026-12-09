// Preview tabs in Articula (the hub's "Preview tabs" note): models and read-only library classes share one strip, placed
// by the kit's openTab. A library class opened to look at it is the preview; kept, several stand side by side.
import assert from "node:assert/strict";
import { test } from "node:test";
import { keepTab, openTab } from "@paperboatlab/ui/editor";
import { afterTabsClose, classOf, isLib, lastModel, libId, reconcile } from "../src/shell/strip.ts";

test("a library class is a tab of the strip: lib:<class>", () => {
  assert.equal(libId("Modelica.Blocks.Math.Gain"), "lib:Modelica.Blocks.Math.Gain");
  assert.ok(isLib("lib:Modelica.Blocks.Math.Gain"));
  assert.ok(!isLib("/w/Tank.mo"));
  assert.equal(classOf("lib:Modelica.Blocks.Math.Gain"), "Modelica.Blocks.Math.Gain");
});

test("the strip keeps its order; a model it hasn't placed (the server's first) goes at the end", () => {
  assert.deepEqual(reconcile(["/w/B.mo", "/w/A.mo"], ["/w/A.mo", "/w/B.mo", "/w/C.mo"]), [
    "/w/B.mo",
    "/w/A.mo",
    "/w/C.mo",
  ]);
  assert.deepEqual(reconcile(["/w/B.mo", "lib:X"], ["/w/A.mo"]), ["/w/A.mo"], "what closed is gone");
});

test("a library class looked at takes the preview's place; the next look takes its place; kept, two stand side by side", () => {
  let s = { tabs: ["/w/Tank.mo"], current: "/w/Tank.mo", preview: null as string | null };
  s = openTab(s, libId("Modelica.Blocks.Math.Gain"), {});
  assert.deepEqual(
    [s.tabs, s.preview],
    [["/w/Tank.mo", "lib:Modelica.Blocks.Math.Gain"], "lib:Modelica.Blocks.Math.Gain"],
  );
  const next = openTab(s, "/w/Pipe.mo", {});
  assert.deepEqual(
    [next.tabs, next.closed],
    [["/w/Tank.mo", "/w/Pipe.mo"], ["lib:Modelica.Blocks.Math.Gain"]],
    "the lock tab was the preview",
  );
  s = keepTab(s, s.preview!);
  s = openTab(s, libId("Modelica.Blocks.Math.Add"), {});
  s = keepTab(s, s.preview!);
  assert.deepEqual(s.tabs, ["/w/Tank.mo", "lib:Modelica.Blocks.Math.Gain", "lib:Modelica.Blocks.Math.Add"]);
  assert.equal(s.preview, null);
});

test("the last model stays open; a close shows its neighbour and loads the model under it", () => {
  const tabs = ["/w/Tank.mo", "lib:G", "/w/Pipe.mo", "lib:H"];
  assert.ok(lastModel(["/w/Tank.mo", "lib:G"], ["/w/Tank.mo"]));
  assert.ok(!lastModel(tabs, ["/w/Tank.mo"]));
  assert.ok(!lastModel(["lib:G"], ["lib:G"]), "no model at all: nothing to keep");
  // the shown lock tab closes: its right neighbour, a model, shows and loads
  assert.deepEqual(afterTabsClose(tabs, "lib:G", "/w/Tank.mo", ["lib:G"]), {
    tabs: ["/w/Tank.mo", "/w/Pipe.mo", "lib:H"],
    current: "/w/Pipe.mo",
    load: "/w/Pipe.mo",
  });
  // the loaded model closes while a lock tab shows: the lock tab stays shown, the next model loads under it
  assert.deepEqual(afterTabsClose(tabs, "lib:H", "/w/Tank.mo", ["/w/Tank.mo"]), {
    tabs: ["lib:G", "/w/Pipe.mo", "lib:H"],
    current: "lib:H",
    load: "/w/Pipe.mo",
  });
  // a lock tab closes while a model shows: nothing to load anew
  assert.equal(afterTabsClose(tabs, "/w/Tank.mo", "/w/Tank.mo", ["lib:H"]).load, "/w/Tank.mo");
});
