// A board's card lists its wired pins with what the board does with each, and writes a pin's kind only where it is not
// what the pin does anyway, so that a kind changed and changed back leaves the model's text as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ReactNode } from "react";
import { Select } from "@paperboatlab/ui";
import { isPinKind, PinsInUse } from "../src/component/pins.tsx";
import type { ComponentInst } from "../src/model/types.ts";

const DIGITAL = ["digital_out", "digital_in", "pullup_in"];
const uno: ComponentInst = {
  name: "uno",
  class: "PaperboatHardware.ArduinoUnoR3",
  params: { "pinD3.kind": "PaperboatHardware.Kind.digital_out", "pinD4.kind": "PaperboatHardware.Kind.pullup_in" },
  placement: { x: 0, y: 0, rotation: 0 },
  ports: ["D2", "D3", "D4", "A0", "GND"].map((id) => ({ id, class: "PositivePin", side: "left" as const, at: 50 })),
  kinds: { A0: ["analog_in"], D2: DIGITAL, D3: ["pwm_out", ...DIGITAL], D4: DIGITAL },
};
const wires = [
  { a: "uno.D3", b: "r.p" },
  { a: "led.p", b: "uno.A0" },
  { a: "uno.D4", b: "button.p" },
  { a: "uno.GND", b: "ground.p" },
];

type Row = {
  label: string;
  value: string;
  options: { value: string; icon?: string }[];
  onChange: (kind: string) => void;
};
/** The lists of the rows, as they stand in what `node` draws. */
const lists = (node: ReactNode): Row[] => {
  if (Array.isArray(node)) return node.flatMap(lists);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return node.type === Select ? [node.props as unknown as Row] : lists(node.props.children);
};

test("the wired pins, in the board's order, each with what it does and what it can do", () => {
  const rows = lists(PinsInUse({ part: uno, wires, readOnly: false, onKind: () => undefined }));
  assert.deepEqual(
    rows.map((r) => [r.label, r.value, r.options.map((o) => o.value)]),
    [
      ["What pin D3 is", "digital_out", ["pwm_out", ...DIGITAL]],
      ["What pin D4 is", "pullup_in", DIGITAL],
      ["What pin A0 is", "analog_in", ["analog_in"]],
    ],
  );
  assert.deepEqual(
    rows[0]!.options.map((o) => o.icon),
    ["pin-pwm-out", "pin-digital-out", "pin-digital-in", "pin-pull-up"],
  );
  assert.equal(PinsInUse({ part: uno, wires: [], readOnly: false, onKind: () => undefined }), null);
});

test("a pin's kind is written, and none where it is what the pin does anyway", () => {
  const written: [string, string][] = [];
  const [d3, d4] = lists(
    PinsInUse({ part: uno, wires, readOnly: false, onKind: (name, value) => written.push([name, value]) }),
  );
  d3.onChange("pwm_out"); // what a PWM pin does anyway
  d3.onChange("digital_in");
  d4.onChange("digital_in"); // what another pin does anyway
  d4.onChange("digital_out");
  assert.deepEqual(written, [
    ["pinD3.kind", ""],
    ["pinD3.kind", "PaperboatHardware.Kind.digital_in"],
    ["pinD4.kind", ""],
    ["pinD4.kind", "PaperboatHardware.Kind.digital_out"],
  ]);
});

test("a pin's kind is the pin's row, not a parameter of the card", () => {
  assert.equal(isPinKind(uno, "pinD3.kind"), true);
  assert.equal(isPinKind(uno, "pinD3.drive"), false);
  assert.equal(isPinKind(uno, "bits"), false);
  assert.equal(isPinKind({ ...uno, kinds: undefined }, "pinD3.kind"), false);
});
