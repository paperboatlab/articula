import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { diagnosticsOf, markedLine, notLoaded } from "../src/text/textLint.ts";

test("the Text view's marks: a missing ; where it belongs, omc's other words where omc points (gap 09)", () => {
  const doc = Text.of(["model Tank", "  Real h;", "equation", "  der(h) = 1   ", "", "end Tank;"]);
  // omc 1.27.1 points a missing ; at the next token: 6:1
  const [semi] = diagnosticsOf(doc, [
    { level: "error", text: "Expected token of type SEMICOLON, got 'Tank' of type END_IDENT", line: 6, column: 1 },
  ]);
  assert.equal(doc.sliceString(semi.from, semi.to), "1", "the end of the code before it, not the next token");
  assert.equal(semi.to, doc.line(4).from + "  der(h) = 1".length);
  assert.match(semi.message, /omc points at 6:1, the next token\): a ; is missing here\./);
  assert.deepEqual(
    semi.actions?.map((a) => a.name),
    ["Add ;"],
  );
  const [other] = diagnosticsOf(doc, [
    { level: "warning", text: "Something else", line: 2, column: 3 },
    { level: "error", text: "no line" },
  ]);
  assert.deepEqual([other.from, other.to, other.severity], [doc.line(2).from + 2, doc.line(2).from + 3, "warning"]);
  assert.equal(
    diagnosticsOf(doc, [{ level: "error", text: "x", line: 99, column: 1 }]).length,
    1,
    "a line past the end marks the last",
  );
  assert.match(
    notLoaded([{ level: "error", text: "Missing token: SEMICOLON" }]),
    /^Saved, but omc can't read it \(Missing token: SEMICOLON\): see the mark/,
  );
});

test("the diagram names the line of the mark, which a missing ; has before where omc points", () => {
  const arm = "model Arm\r\n  parameter Real g = 9.81\r\n\r\n  Real phi;\r\nend Arm;\r\n";
  const semi = { level: "error" as const, text: "Missing token: SEMICOLON", line: 4, column: 3 };
  assert.equal(markedLine(arm, semi), 2);
  assert.equal(markedLine(arm, { level: "error", text: "Something else", line: 4, column: 3 }), 4);
});
