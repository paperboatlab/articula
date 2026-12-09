// paperboat 0.3.0 QA (#215): Modelica libraries are yours, in every workspace (P5's user scope, the owner, 2026-12-06),
// as the Libraries panel says. The window's tag, the runtimes popover's footer and Settings say so too; none says
// "this workspace" of them. (The runtimes head's "this workspace" stays: omc runs one session per workspace.)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// run from the checkout (scripts/test.ts bundles each test elsewhere first)
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const dialogs = read("src/shell/WindowDialogs.tsx"),
  settings = read("src/shell/SettingsDialog.tsx"),
  bar = read("src/shell/BarKeys.tsx");

test("the libraries' words say they are yours, in every workspace (#215)", () => {
  for (const text of [dialogs, settings, bar]) {
    assert.doesNotMatch(text, /Libraries live with this workspace/);
    assert.doesNotMatch(text, /Modelica libraries live with this workspace/);
  }
  assert.doesNotMatch(dialogs, /tags=\{\[status\.version \|\| "omc", "this workspace"\]\}/);
  assert.match(dialogs, /tags=\{\[status\.version \|\| "omc", "yours, in every workspace"\]\}/);
  assert.match(bar, /<span>Your libraries are in every workspace\.<\/span>/);
  assert.match(settings, /hint="Modelica libraries are yours, in every workspace"/);
});
