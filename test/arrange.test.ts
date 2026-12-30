// Edit › Arrange parts (src/canvas/arrange.ts): what the diagram as drawn changes of the class.
import assert from "node:assert/strict";
import test from "node:test";
import { arrangePlan, type Drawn, type Plan } from "../src/canvas/arrange.ts";
import type { Connection, StudioModel } from "../src/model/types.ts";

const part = (name: string, x: number, more: object = {}) => ({
  name,
  class: "Modelica.Electrical.Analog.Basic.Resistor",
  params: {},
  placement: { x, y: 0, rotation: 0 },
  ...more,
});

/** A part as the canvas draws it: 80 wide on its placement, a port on either side. */
const block = (name: string, x: number): Drawn["blocks"][number] => ({
  id: name,
  x: x - 40,
  y: -40,
  width: 80,
  height: 80,
  card: { x: 0, width: 80, height: 80 },
  ports: [
    { id: "p", side: "left" as never, x: 0, y: 40 },
    { id: "n", side: "right" as never, x: 80, y: 40 },
  ],
});

const drawnOf = (model: StudioModel): Drawn => ({
  blocks: model.components.map((c) => block(c.name, c.placement.x)),
  wires: model.connections.map((wire, i) => ({
    id: `w${i}`,
    source: wire.a.split(".")[0]!,
    sourceHandle: wire.a.split(".")[1]!,
    target: wire.b.split(".")[0]!,
    targetHandle: wire.b.split(".")[1]!,
    wire,
    flipped: false,
  })),
});

/** The model as it reads after `plan` is written into it. */
const after = (model: StudioModel, plan: Plan): StudioModel => {
  const moves = new Map(plan.moves);
  const lines = new Map<Connection, [number, number][]>(plan.lines);
  return {
    ...model,
    components: model.components.map(({ unplaced: _, ...c }) => ({
      ...c,
      placement: moves.get(c.name) ?? c.placement,
    })),
    connections: model.connections.map((w) => (lines.has(w) ? { ...w, line: lines.get(w)! } : w)),
  };
};

const model = (components: object[], connections: Connection[]) =>
  ({ name: "M", components, connections, diagram: [] }) as unknown as StudioModel;

test("parts that stand on one another are moved apart, and a second press changes nothing", () => {
  const before = model(
    [part("a", 0), part("b", 20)],
    [
      {
        a: "a.n",
        b: "b.p",
        line: [
          [40, 0],
          [-20, 0],
        ],
      },
    ],
  );
  const plan = arrangePlan(before, drawnOf(before))!;
  const next = after(before, plan);
  const [a, b] = next.components.map((c) => c.placement.x);
  assert.ok(b! - a! >= 80, `${a} and ${b}`);
  assert.equal(plan.lines.length, 1, "the wire goes with its parts");
  assert.equal(arrangePlan(next, drawnOf(next)), null);
});

test("a drawing with room for every part is left as it is", () => {
  const spread = model(
    [part("a", 0), part("b", 200)],
    [
      {
        a: "a.n",
        b: "b.p",
        line: [
          [40, 0],
          [160, 0],
        ],
      },
    ],
  );
  assert.equal(arrangePlan(spread, drawnOf(spread)), null);
});

test("a part with no place in the class gets one, though it stands on nothing", () => {
  const unplaced = model([part("a", 0), part("b", 200, { unplaced: true })], []);
  const plan = arrangePlan(unplaced, drawnOf(unplaced))!;
  assert.deepEqual(plan.moves, [["b", { x: 200, y: 0, rotation: 0 }]]);
  assert.equal(arrangePlan(after(unplaced, plan), drawnOf(after(unplaced, plan))), null);
});

test("a label drawn beside an arrow moves with it", () => {
  // the arrow right of the line between the two parts, its label left of it: only what is right of the line moves
  const drawn = {
    ...model([part("a", 0), part("b", 20)], []),
    diagram: [
      {
        g: [
          {
            t: "Line",
            at: 0,
            points: [
              [6, -30],
              [6, -38],
            ],
          },
          { t: "Text", at: 1, text: "u", extent: [-2, -30, 2, -38] },
        ],
      },
    ],
    drawn: ["", ""],
  } as unknown as StudioModel;
  const to = new Map(arrangePlan(drawn, drawnOf(drawn))!.drawings);
  const arrow = to.get(0)![0]![0] - 6;
  assert.ok(arrow > 0, "the arrow moves");
  assert.equal(to.get(1)![0]![0] - -2, arrow, "and its label with it, as far");
});
