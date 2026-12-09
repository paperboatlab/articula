// Open in Malachite (the hub well, Settings › Hub) and Switch app go through the kit's openInApp: this window morphs,
// or a new one opens, as Settings › General says; never a second window and server of the CLI's (articula#175; QA of
// Morph mode, 2026-12-08, B3 and B4). The server's half, hub_open_malachite answering Malachite's page, is in
// server/tests/workspace_test.cpp.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

// The source as the formatter lays it out: the patterns allow a line break where it may wrap.
const switcher = () => fs.readFileSync(path.join(process.cwd(), "src/shell/switcher.tsx"), "utf8");

test("Open in Malachite and Switch app open through openInApp, with the setting (articula#175)", () => {
  assert.match(
    switcher(),
    /const openInMalachite = \(\) =>\s*place &&\s*void openInApp\(\s*\{ app: "malachite", label: "Malachite" \},\s*\(\) => omc\.op<\{ url: string \}>\("hub_open_malachite"/,
  );
  assert.match(
    switcher(),
    /\{ mode: shared\.open, before: settle, path: "" \},?\s*\)\.then\(went, \(e\) => stay\(e, "articula\.msg\.malachite-not-opened"\)\)/,
  );
  assert.doesNotMatch(switcher(), /openElsewhere\(/, "no page opens another app's page by itself");
});
