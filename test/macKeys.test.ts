// Keys as a Mac shows them (paperboat-ui#241, articula#265): the kit's describe() writes Ctrl as ⌘ there, so a key label
// Articula writes itself goes through it. What may still spell "Ctrl …" is the registry's form the kit shows through
// describe (a command's `shortcut`, a panel's `keys`), and the keys that stay Ctrl on a Mac.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const DIRS = ["src"];

const ALLOWED: [file: RegExp, line: RegExp, why: string][] = [
  [
    /./,
    /\bshortcut[:=]\s*"/,
    "a command's or a Key's shortcut: the kit's menus, search and Settings › Shortcuts describe it",
  ],
  [/./, /\bkeys[:=]\s*"/, "a panel's or the notch's keys: the kit describes them"],
  [
    /^src\/canvas\/gestures\.ts$/,
    /`Ctrl\b/,
    "the kit's ? pane describes what stands between backticks, and Help takes the list through keyWords",
  ],
  [
    /^src\/simulate\/Simulate\.tsx$/,
    /Stop the simulation \(Ctrl C\)/,
    "Stop is Ctrl C on a Mac too (ctrlKey only, as a terminal)",
  ],
  [/^src\/shell\/docs\.ts$/, /\btitle: "/, "a help id's title: read by the docs export as written"],
  [
    /^src\/messages\.ts$/,
    /\b(title|detail|meaning|fix): "/,
    "the catalogue: src/shell/docs.ts shows its words through keyWords (describe), the docs as written",
  ],
  [
    /^src\/library\/make\.ts$/,
    /MAKE_WHY = "/,
    "the registry's form: Rail.tsx and studioCommands.ts show it through keyWords",
  ],
  [
    /^src\/shell\/workspace\.ts$/,
    /\(Ctrl (Shift N|O)\)/,
    "emptyFiles: Rail.tsx shows it through keyWords; node tests read it as written",
  ],
];

test("no key label Articula writes spells Ctrl itself: each goes through the kit's describe (⌘ on a Mac)", () => {
  const found: string[] = [];
  for (const dir of DIRS) {
    const files = fs
      .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(ts|tsx|js|jsx)$/.test(f) && !f.endsWith(".d.ts"));
    for (const f of files) {
      const file = `${dir}/${f}`;
      fs.readFileSync(path.join(root, file), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)) return; // a comment
          const code = line.replace(/\s\/\/\s.*$/, "");
          if (!/\bCtrl[ +`]/.test(code) || /\b(describe|keyWords)\(/.test(code)) return;
          if (ALLOWED.some(([f, l]) => f.test(file) && l.test(code))) return;
          found.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
  }
  assert.deepEqual(found, []);
});

test("a command key the app reads itself is the kit's commandKey: ⌘ alone on a Mac, where Control is the text fields'", () => {
  // `(e.ctrlKey || e.metaKey)` or `= e.ctrlKey || e.metaKey` takes Control on a Mac too (paperboat-ui#243). A list of keys
  // that must not be held (`|| e.ctrlKey || e.metaKey ||`) and a click with Ctrl or ⌘ are not commands and stay.
  const found: string[] = [];
  for (const dir of DIRS) {
    for (const f of fs
      .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".d.ts"))) {
      fs.readFileSync(path.join(root, dir, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/\(\s*\w+\.ctrlKey \|\| \w+\.metaKey\s*\)|=\s*\w+\.ctrlKey \|\| \w+\.metaKey\s*;/.test(line))
            found.push(`${dir}/${f}:${i + 1}: ${line.trim()}`);
        });
    }
  }
  assert.deepEqual(found, []);
});
