// Release QA of paperboat 0.3.0 (#208, #209): quick add's long class paths end in "…" inside the panel, and the dock's
// ⋮ More shows a disabled item's reason whole. Both are the kit's (paperboat-ui#203); this checks the kit Articula pins
// has them. The layout is measured in the kit's demo, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// run from the checkout (scripts/test.ts bundles each test elsewhere first)
const kit = (f: string) =>
  fs
    .readFileSync(path.join(process.cwd(), "node_modules/@paperboatlab/ui/src", f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");

test("quick add: a row's text ends in an ellipsis inside the panel (#208)", () => {
  assert.match(kit("ui.css"), /\.search-row \{[^}]*grid-template-columns: 22px minmax\(0, 1fr\) auto;/);
  assert.match(kit("ui.css"), /\.search-row > :nth-child\(2\) \{[^}]*text-overflow: ellipsis;/);
});

test("⋮ More: a disabled item's reason wraps whole, never cut (#209)", () => {
  assert.match(kit("workspace/workspace.css"), /\.menu-item \.menu-meta\.why \{[^}]*white-space: normal;/);
});
