import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "./compare.ts";

const file = "model A\n  Real ada;\n  Real ben;\nend A;\n";
const made = { Ada: ["Real ada;"], Ben: ["Real ben;"] };

test("the end of a scenario fails on anything lost, doubled or not seen", () => {
  compare(file, { Ada: file, Ben: file }, made);
  const lost = file.replace("  Real ben;\n", "");
  assert.throws(() => compare(lost, { Ada: lost }, made), /Ben's "Real ben;" is in the file 0 times/);
  const twice = file.replace("end A", "  Real ada;\nend A");
  assert.throws(() => compare(twice, { Ada: twice }, made), /Ada's "Real ada;" is in the file 2 times/);
  assert.throws(() => compare(file, { Ada: file, Ben: lost }, made), /Ben sees other text than the file has/);
});
