// What the window says carries no issue number, and calls Articula by its name ("Studio" was the one before).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout

/** Each line of the page's and the server's sources that isn't a comment, as `file:line: text`. */
function* code(): Generator<string> {
  for (const dir of ["src", "server/src", "server/include"])
    for (const name of fs.readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })) {
      if (!/\.(ts|tsx|cpp|hpp)$/.test(name)) continue;
      let comment = false;
      for (const [i, line] of fs
        .readFileSync(path.join(root, dir, name), "utf8")
        .split("\n")
        .entries()) {
        const open = !comment && /^\s*(\{?\/\*)/.test(line);
        if (open) comment = true;
        if (comment) {
          if (line.includes("*/")) comment = false;
          continue;
        }
        const text = line.replace(/(^|\s)\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
        yield `${dir}/${name}:${i + 1}: ${text}`;
      }
    }
}

const said = (pattern: RegExp) => [...code()].filter((l) => pattern.test(l.replace(/^[^ ]+ /, "")));

const NUMBER = /\b(articula|simplicial|julix|malachite|paperboat)#\d/;

test("no issue number is shown to a person", () => {
  // the page, and the server's words; what the server writes into a station's C++ is code, and may say where from
  assert.deepEqual(
    said(NUMBER).filter((l) => !l.startsWith("server/src/")),
    [],
  );
  for (const file of ["server/src/generate.cpp", "server/src/export.cpp"]) {
    const notes = fs.readFileSync(path.join(root, file), "utf8").match(/(notices|notes)\.push_back\([^;]*;/g) ?? [];
    assert.ok(notes.length, `${file} has notices`);
    assert.deepEqual(
      notes.filter((n) => NUMBER.test(n)),
      [],
    );
  }
});

test('Articula is not "Studio" in its own words', () => {
  assert.deepEqual(said(/(?<![<\w.])Studio(?:'s)? (?!omc=)[a-z]/), []);
});
