// A hub is drawn with the kit's hub glyph everywhere, and Malachite's mark means Malachite alone (the owner,
// 21 December 2026): Settings › Hub takes the glyph, and nothing here draws with Malachite's mark.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const src = path.join(process.cwd(), "src");
const sources = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? sources(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [],
    );

test("Settings › Hub takes the hub glyph; nothing draws with Malachite's mark", () => {
  const dialog = fs.readFileSync(path.join(src, "shell/SettingsDialog.tsx"), "utf8");
  assert.match(dialog, /id: "hub",\s*label: "Hub",\s*icon: "hub" as const,/);
  const marks = sources(src).filter((f) => fs.readFileSync(f, "utf8").includes("mark-malachite"));
  assert.deepEqual(marks, []);
});
