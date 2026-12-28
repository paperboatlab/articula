import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTargets, passes, resultMessages, summary } from "../src/check/checkAll.ts";

// omc 1.27.1's answers for Furuta.mo: a model, a partial one, a model, a package holding one more
const ANSWERS: Record<string, string> = {
  "getClassNames(Furuta, recursive=true)":
    "{Furuta, Furuta.Pendulum, Furuta.Base, Furuta.Rig, Furuta.Parts, Furuta.Parts.Broken}",
  "getClassRestriction(Furuta.Pendulum)": '"model"',
  "getClassRestriction(Furuta.Base)": '"model"',
  "getClassRestriction(Furuta.Rig)": '"model"',
  "getClassRestriction(Furuta.Parts)": '"package"',
  "getClassRestriction(Furuta.Parts.Broken)": '"model"',
  "isPartial(Furuta.Pendulum)": "false",
  "isPartial(Furuta.Base)": "true",
  "isPartial(Furuta.Rig)": "false",
  "isPartial(Furuta.Parts.Broken)": "false",
};

test("Check all checks a package's classes, not packages or partial ones; each result is cards (gap 10)", async () => {
  const omc = {
    call: async (e: string) =>
      ANSWERS[e] ??
      (() => {
        throw new Error(`unexpected ${e}`);
      })(),
    op: async () => ({}),
  } as never;
  assert.deepEqual(await checkTargets(omc, "Furuta"), {
    check: ["Furuta.Pendulum", "Furuta.Rig", "Furuta.Parts.Broken"],
    skipped: ["Furuta.Base"],
  });
  const pass = {
    name: "Furuta.Rig",
    ok: true,
    reply: "Check of Furuta.Rig completed successfully.",
    equations: 4,
    unknowns: 4,
    messages: [],
  };
  const fail = {
    name: "Furuta.Parts.Broken",
    ok: false,
    reply: "",
    equations: 0,
    unknowns: 0,
    messages: [{ level: "error" as const, text: "Variable z not found in scope Broken.", line: 21 }],
  };
  assert.deepEqual(resultMessages(pass), [
    { level: "info", text: "Furuta.Rig: check completed successfully · 4 equations, 4 variables" },
  ]);
  assert.deepEqual(resultMessages(fail), [
    { level: "error", text: "Furuta.Parts.Broken: Variable z not found in scope Broken.", line: 21 },
  ]);
  assert.equal(summary([pass, fail], 3100), "1 of 2 pass · 3.1 s");
  assert.equal(summary([pass, fail], 3100, 1), "1 of 2 pass · 1 partial skipped · 3.1 s");
  assert.equal(summary([], 0, 2), "nothing to check: no class in it is a model · 2 partial skipped");
});

test("Check all: an under-determined class is no pass, and only models, blocks and classes are checked (#144)", async () => {
  const answers: Record<string, string> = {
    "getClassNames(Lib, recursive=true)": "{Lib, Lib.C, Lib.Pin, Lib.R, Lib.f, Lib.B}",
    "getClassRestriction(Lib.C)": '"model"',
    "getClassRestriction(Lib.Pin)": '"connector"',
    "getClassRestriction(Lib.R)": '"record"',
    "getClassRestriction(Lib.f)": '"function"',
    "getClassRestriction(Lib.B)": '"block"',
    "isPartial(Lib.C)": "false",
    "isPartial(Lib.B)": "false",
  };
  const omc = {
    call: async (e: string) =>
      answers[e] ??
      (() => {
        throw new Error(`unexpected ${e}`);
      })(),
    op: async () => ({}),
  } as never;
  assert.deepEqual(await checkTargets(omc, "Lib"), { check: ["Lib.C", "Lib.B"], skipped: [] });
  const reply = "Check of Lib.C completed successfully.\nClass Lib.C has 1 equation(s) and 2 variable(s).";
  const under = { name: "Lib.C", reply, equations: 1, unknowns: 2, messages: [] };
  assert.equal(passes(under), false);
  assert.deepEqual(resultMessages({ ...under, ok: false }), [
    { level: "warning", text: "Lib.C: under-determined by 1 · 1 equations, 2 variables" },
  ]);
  // Revolute (a class with a public connector): 795 / 804 and checkModel passes, a pass
  const rev = {
    reply: "Check of Lib.R completed successfully.\nClass Lib.R has 795 equation(s) and 804 variable(s).",
    equations: 795,
    unknowns: 804,
    messages: [],
  };
  assert.equal(passes(rev), false);
  assert.equal(passes(rev, true), true);
  // an equation too many: checkModel passes it, and no simulation runs. The message says so, and not omc's "completed
  // successfully"
  const over = {
    name: "Lib.B",
    reply: "Check of Lib.B completed successfully.\nClass Lib.B has 10 equation(s) and 9 variable(s).",
    equations: 10,
    unknowns: 9,
    messages: [],
  };
  assert.equal(passes(over), false);
  const says = { level: "error", text: "Lib.B: over-determined by 1 · 10 equations, 9 variables" };
  assert.deepEqual(resultMessages({ ...over, ok: false }), [says]);
  // … beside a warning too; an error of omc's own says what is wrong by itself
  const unused = { level: "warning" as const, text: "x is not used" };
  assert.deepEqual(resultMessages({ ...over, ok: false, messages: [unused] }), [
    says,
    { level: "warning", text: "Lib.B: x is not used" },
  ]);
  const error = { level: "error" as const, text: "y isn't there" };
  assert.deepEqual(resultMessages({ ...over, ok: false, messages: [error] }), [
    { level: "error", text: "Lib.B: y isn't there" },
  ]);
});
