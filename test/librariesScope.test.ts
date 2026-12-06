// paperboat 0.3.0 QA (#215): Modelica libraries are yours, in every workspace (P5's user scope, the owner, 2026-12-06),
// as the Libraries panel says. The window's tag, the runtimes popover's footer and Settings say so too; none says
// "this workspace" of them. (The runtimes head's "this workspace" stays: omc runs one session per workspace.)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// run from the checkout (scripts/test.ts bundles each test elsewhere first)
const app = fs.readFileSync(path.join(process.cwd(), "src/App.tsx"), "utf8");

test("the libraries' words say they are yours, in every workspace (#215)", () => {
  assert.doesNotMatch(app, /Libraries live with this workspace/);
  assert.doesNotMatch(app, /Modelica libraries live with this workspace/);
  assert.doesNotMatch(app, /tags=\{\[status\.version \|\| "omc", "this workspace"\]\}/);
  assert.match(app, /tags=\{\[status\.version \|\| "omc", "yours, in every workspace"\]\}/);
  assert.match(app, /<span>Your libraries are in every workspace\.<\/span>/);
  assert.match(app, /hint="Modelica libraries are yours, in every workspace"/);
});
