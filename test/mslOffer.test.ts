// Paperboat's QA of P8 (B4), the owner's mockup (articula-msl-offer-p8-b4e1): the first run's offer of the index's
// Modelica Standard Library, in words. Install when you have none; Replace when a Modelica of yours is in its way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mslDialog, type MslOffer } from "../src/library/mslOffer.ts";

const adds = [{ what: "Modelica library", name: "Modelica 4.0.0+maint.om" }];
const none: MslOffer = { offer: "install", package: "modelica-standard-library", version: "4.0.0", adds, yours: "" };

test("none: Install the Modelica Standard Library, what it adds, Not now", () => {
  assert.deepEqual(mslDialog(none), {
    title: "Install the Modelica Standard Library?",
    say: [
      "Most models use the Modelica Standard Library, and you don't have it yet. Install it once, for every workspace?",
    ],
    rows: [
      ["Package", "modelica-standard-library 4.0.0"],
      ["Modelica library", "Modelica 4.0.0+maint.om"],
    ],
    foot: "From paperboatlab's index",
    ok: "Install",
    no: "Not now",
    replace: false,
    decline: "not-now",
  });
});

test("a Modelica of yours in its way: Replace, yours named, removed; Keep mine", () => {
  const d = mslDialog({ ...none, offer: "replace", yours: "4.1.0+maint.om" })!;
  assert.equal(d.title, "Use the index's Modelica Standard Library?");
  // the bold parts are the odd ones: the versions
  assert.deepEqual(d.say, [
    "You have Modelica ",
    "4.1.0",
    ", added for you by an earlier Articula. The index's package pins ",
    "4.0.0",
    ", and it can't go in beside yours. Put it in place of yours?",
  ]);
  assert.deepEqual(d.rows, [
    ["Yours, removed", "Modelica 4.1.0+maint.om"],
    ["Package", "modelica-standard-library 4.0.0"],
    ["Modelica library", "Modelica 4.0.0+maint.om"],
  ]);
  assert.deepEqual([d.ok, d.no, d.replace, d.decline], ["Replace", "Keep mine", true, "keep-mine"]);
  // one you added yourself, at another version: not said to be an earlier Articula's
  assert.deepEqual(mslDialog({ ...none, offer: "replace", yours: "4.0.1" })!.say.slice(0, 3), [
    "You have Modelica ",
    "4.0.1",
    ". The index's package pins ",
  ]);
});

test("nothing to offer: no dialog", () => {
  assert.equal(mslDialog({ ...none, offer: "" }), null);
  assert.equal(mslDialog(null), null);
});
