// Another app's page is never opened by the switcher itself: the kit's openInApp does, so this window morphs or a new one
// opens, as Settings › General says; never a second window and server of the CLI's (articula#175; QA of Morph mode,
// 2026-12-08, B3 and B4).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// The source as the formatter lays it out: the patterns allow a line break where it may wrap.
const switcher = () => fs.readFileSync(path.join(process.cwd(), "src/shell/switcher.tsx"), "utf8");

test("no page opens another app's page by itself (articula#175)", () => {
  assert.doesNotMatch(switcher(), /openElsewhere\(/);
});
