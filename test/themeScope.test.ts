// The icon's light and dark previews (IconPanel) take the kit's theme scopes (paperboat-ui#172), never a copy of the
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
  const view = fs.readFileSync(path.join(ROOT, "src/icon/IconPanel.tsx"), "utf8");
  assert.match(view, /\["light", "dark"\] as const/);
  assert.match(view, /className=\{`studio-preview-tile theme-\$\{theme\}`\}/);
  const styles = fs.readFileSync(path.join(ROOT, "src/variables/variables.css"), "utf8");
  assert.doesNotMatch(styles, /studio-preview-tile\[data-theme/, "no theme of articula's own");
  assert.doesNotMatch(styles, /^\s*--(surface|text|line)[\w-]*\s*:/m, "the roles come from the kit's scope");
});
