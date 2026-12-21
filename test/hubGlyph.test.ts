// A hub is drawn with the kit's hub glyph everywhere, and Malachite's mark means Malachite alone (the owner,
// 21 December 2026): Settings › Hub takes the glyph; the Open in Malachite key, which opens the app, keeps the mark.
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

test("Settings › Hub takes the hub glyph; the Malachite mark stays on Open in Malachite alone", () => {
  const dialog = fs.readFileSync(path.join(src, "shell/SettingsDialog.tsx"), "utf8");
  assert.match(dialog, /id: "hub",\s*label: "Hub",\s*icon: "hub" as const,/);
  assert.match(
    dialog,
    /<Key size="sm" icon="mark-malachite" onClick=\{\(\) => \(close\(\), onMalachite\(\)\)\}>\s*Open in Malachite\s*<\/Key>/,
  );
  const marks = sources(src).flatMap((f) =>
    fs
      .readFileSync(f, "utf8")
      .split("\n")
      .filter((line) => line.includes("mark-malachite"))
      .map(() => path.relative(src, f)),
  );
  assert.deepEqual(marks, ["shell/SettingsDialog.tsx"], "no other place draws with Malachite's mark");
});
