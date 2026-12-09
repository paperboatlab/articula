// The icon's light and dark previews (IconView) take the kit's theme scopes (paperboat-ui#172), never a copy of the
// theme's tokens in articula's own stylesheet.
import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { test } from "node:test";

const ROOT = process.cwd(); // npm test runs here (the tests run bundled from elsewhere)

test("the previews are a .theme-light and a .theme-dark tile from the kit", () => {
  const tokens = fs.readFileSync(
    module.createRequire(path.join(ROOT, "package.json")).resolve("@paperboatlab/ui/tokens.css"),
    "utf8",
  );
  assert.match(tokens, /\.theme-light \{/);
  assert.match(tokens, /\.theme-dark \{/);
  const view = fs.readFileSync(path.join(ROOT, "src/icon/IconView.tsx"), "utf8");
  assert.match(view, /className="studio-preview-tile theme-light"/);
  assert.match(view, /className="studio-preview-tile theme-dark"/);
  const sheet = fs.readFileSync(path.join(ROOT, "src/variables/sheet.css"), "utf8");
  assert.doesNotMatch(sheet, /studio-preview-tile\[data-theme/, "no theme of articula's own");
  assert.doesNotMatch(sheet, /^\s*--(surface|text|line)[\w-]*\s*:/m, "the roles come from the kit's scope");
});
