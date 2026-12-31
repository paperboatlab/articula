// What a model needs (paperboat#259, P7, articula#204): its uses() as `paperboat package check` needs, and the kit's
// NeedsNotice rows, title and words from the answer, as the approved mockup (needs-notice-p7-3a9f) says them.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { NeedCheck } from "@paperboatlab/ui/packages";
import {
  fromIndex,
  guestRows,
  libRange,
  moNeeds,
  needRows,
  needsText,
  needsTitle,
  versionFor,
} from "../src/library/needs.ts";
import { needWords, refusedWork } from "@paperboatlab/ui/packages";

const check = (more: Partial<NeedCheck>): NeedCheck => ({
  kind: "modelica-library",
  name: "Buildings",
  range: "10.0.0",
  state: "missing",
  have: null,
  from: null,
  install: null,
  ...more,
});

test("a uses() version is the range it asks for: three numbers, or any version when it names none", () => {
  assert.equal(libRange("10.0.0"), "10.0.0");
  assert.equal(libRange("4.0.0+maint.om"), "4.0.0+maint.om");
  assert.equal(libRange("3.2"), "3.2.0");
  assert.equal(libRange(" 1 "), "1.0.0");
  assert.equal(libRange("1.0.0-beta.2"), "1.0.0-beta.2");
  assert.equal(libRange(""), "");
  assert.equal(libRange("trunk"), "");
  assert.equal(libRange("default"), "");
});

test("a model's needs are its uses(), each a modelica-library with its range, and what omc has loaded", () => {
  assert.deepEqual(
    moNeeds([
      { name: "Modelica", version: "4.0.0", have: "4.0.0" },
      { name: "Buildings", version: "10.0.0" },
      { name: "IBPSA", version: "3.0" },
    ]),
    [
      { kind: "modelica-library", name: "Modelica", range: "4.0.0", have: "4.0.0" },
      { kind: "modelica-library", name: "Buildings", range: "10.0.0" },
      { kind: "modelica-library", name: "IBPSA", range: "3.0.0" },
    ],
  );
  assert.deepEqual(moNeeds([]), []);
});

test("each row is a Modelica library; omc's own MSL, met, says it is loaded and comes with omc", () => {
  const rows = needRows([
    check({ name: "Modelica", range: "4.0.0", state: "ok", have: "4.0.0", from: "" }),
    check({ install: { package: "buildings", version: "10.0.0", update: false } }),
    check({
      name: "IBPSA",
      range: "3.0.0",
      state: "old",
      have: "2.1.0",
      from: "ibpsa",
      install: { package: "ibpsa", version: "3.0.1", update: true },
    }),
    check({ name: "Mine", range: "1.0.0", state: "ok", have: "1.0.0", from: "" }),
  ]);
  assert.deepEqual(
    rows.map((r) => r.sub),
    ["Modelica library", "Modelica library", "Modelica library", "Modelica library"],
  );
  assert.deepEqual(
    rows.map((r) => r.detail),
    ["loaded (comes with omc)", undefined, undefined, "loaded"],
  );
  assert.equal(rows[1].install?.version, "10.0.0", "the check's own row, kept");
});

test("the title counts the libraries you don't have, and names one; the line says the model opens meanwhile", () => {
  const rows = [
    check({ name: "Modelica", state: "ok", have: "4.0.0" }),
    check({}),
    check({ name: "IBPSA", state: "old", have: "2.1.0" }),
  ];
  assert.equal(needsTitle("PumpStation.mo", rows), "PumpStation.mo uses 2 libraries you don't have.");
  assert.equal(needsTitle("PumpStation.mo", [check({})]), "PumpStation.mo uses Buildings, which you don't have.");
  assert.equal(needsText(rows), "The model opens; it checks once they are loaded.");
  assert.equal(needsText([check({})]), "The model opens; it checks once it is loaded.");
});

test("a refusal in the resolver's words: its reason, not the CLI's own lead-in again", () => {
  // the kit's words (paperboat-ui#221), as Articula said them
  assert.equal(
    refusedWork(
      "ibpsa",
      "paperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1\nyou have 4.0.0 (loose)\nmore\n",
    ).text,
    "can't be installed · IBPSA 3.0.1 needs Modelica 4.1; you have 4.0.0 (loose) · nothing was changed",
  );
  // all it said, as the server sends it: not the step before the refusal (paperboat-ui#660)
  assert.equal(
    refusedWork(
      "ibpsa",
      "checking ibpsa against your packages (modelica)…\npaperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1\n",
    ).text,
    "can't be installed · IBPSA 3.0.1 needs Modelica 4.1 · nothing was changed",
  );
  assert.equal(refusedWork("ibpsa", "no network").text, "can't be installed · no network · nothing was changed");
});

test("the CLI's own refusal reads once: its reason, not its lead-in and nothing was changed: again (paperboat-ui#221)", () => {
  const why =
    "paperboat: ibpsa can't be installed: it conflicts with your packages, or can't be resolved; nothing was changed:\nIBPSA 3.0.1 needs Modelica 4.1\n";
  assert.equal(
    refusedWork("ibpsa", why).text,
    "can't be installed · IBPSA 3.0.1 needs Modelica 4.1 · nothing was changed",
  );
});

test("what no Paperboat package brings is offered from the OpenModelica index: that version, else a later one of its major", () => {
  const versions = ["3.0.0-dev", "2.0.1", "2.0.0", "1.2.5", "master"];
  assert.equal(versionFor(versions, "2.0.0"), "2.0.0");
  assert.equal(versionFor(versions, "1.2.0"), "1.2.5");
  assert.equal(versionFor(versions, "2.1.0"), undefined);
  assert.equal(versionFor(versions, ""), "2.0.1");
  assert.equal(versionFor(["4.1.0+maint.om"], "4.1.0"), "4.1.0+maint.om");
  // however the list is ordered: the CLI lists your installed ones in its own order
  assert.equal(versionFor(["1.0.0", "1.2.0", "1.1.0"], ""), "1.2.0");
  assert.equal(versionFor(["1.0.0", "1.1.0", "1.2.0"], "1.0.5"), "1.2.0");

  const index = [
    { name: "VehicleInterfaces", versions: ["2.0.1"] },
    { name: "Modelica", versions: ["4.1.0", "3.2.3"] },
  ];
  const rows = needRows([
    check({ name: "VehicleInterfaces", range: "2.0.1", state: "unknown" }),
    check({ name: "Modelica", range: "3.2.3", state: "newer", have: "4.0.0" }),
    check({ name: "Nowhere", range: "1.0.0", state: "unknown" }),
  ]);
  const [vehicle, msl, nowhere] = fromIndex(rows, index);
  assert.deepEqual(vehicle.install, { package: "VehicleInterfaces", version: "2.0.1", update: false });
  assert.deepEqual([vehicle.state, vehicle.detail], ["missing", "isn't installed: the OpenModelica index has 2.0.1"]);
  // not what comes with omc: another version of it would change the library under every open model
  assert.deepEqual([msl.omc, msl.install], [undefined, null]);
  assert.deepEqual([nowhere.state, nowhere.install, nowhere.omc], ["unknown", null, undefined]);
  // the version you want, where you have another
  assert.equal(needsTitle("Car.mo", [msl]), "Car.mo uses Modelica 3.2.3, which you don't have.");
});

test("a shared hub's guest is shown the libraries the session hasn't, with nothing to install", () => {
  const rows = guestRows([
    { name: "Modelica", version: "4.0.0", have: "4.0.0" },
    // loaded with no version of its own: there
    { name: "Own", version: "", have: "" },
    { name: "Buildings", version: "10.0.0" },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.name, r.range, r.sub, needWords(r, true)]),
    [["Buildings", "10.0.0", "Modelica library", "isn't installed. The host has to install it."]],
  );
});
