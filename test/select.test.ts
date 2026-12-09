// Every dropdown is the kit's Select (a well, a chevron and the kit Menu), as in every Paperboat app: no native
// <select> in Articula's own components, which opens the OS's own list and doesn't follow the kit (paperboat-ui#100).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const SRC = path.resolve("src"); // scripts/test.ts runs the bundle from the checkout
const files = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [],
    );

test("Articula renders no native <select>: every dropdown is the kit Select", () => {
  const native = files(SRC).filter((f) => /<select[\s>]/.test(fs.readFileSync(f, "utf8").replace(/\/\/.*$/gm, "")));
  assert.deepEqual(
    native.map((f) => path.relative(SRC, f)),
    [],
  );
});
