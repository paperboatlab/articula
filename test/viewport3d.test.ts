import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bounds,
  entityMatrix,
  farLarger,
  leastView,
  meshMatrix,
  runBounds,
  runPoints,
  sampleAt,
  shapeMatrix,
  type Shape,
  type Value,
} from "../src/viewport3d/shapes.ts";

const box: Shape = {
  ident: "b",
  type: "box",
  T: [0, 1, 0, -1, 0, 0, 0, 0, 1], // frame turned +90° about z: its x is world y
  r: ["x", 0, 0],
  r_shape: [0.1, 0, 0],
  lengthDir: [2, 0, 0],
  widthDir: [1, 1, 0], // widthDir is made square to lengthDir
  length: 0.5,
  width: 0.2,
  height: 0.1,
  extra: 0,
  color: [255, 0, 0],
};

test("shapeMatrix maps the unit shape into world through T", () => {
  const m = shapeMatrix(box, (v) => (typeof v === "number" ? v : 3)).map((n) => Math.round(n * 1e9) / 1e9 + 0);
  assert.deepEqual(m.slice(0, 3), [0, 0.5, 0]); // length along world y
  assert.deepEqual(m.slice(4, 7), [-0.2, 0, 0]); // width along world -x
  assert.deepEqual(m.slice(8, 11), [0, 0, 0.1]);
  assert.deepEqual(m.slice(12), [3, 0.1, 0, 1]); // r + Tᵀ r_shape
});

test("sampleAt finds the sample at or before a time", () => {
  const t = [0, 0.5, 1, 1.5];
  assert.equal(sampleAt(t, 0), 0);
  assert.equal(sampleAt(t, 0.7), 1);
  assert.equal(sampleAt(t, 9), 3);
});

test("entityMatrix puts the kit's centred unit where shapeMatrix's unit is", () => {
  const at = (v: Value) => (typeof v === "number" ? v : 3);
  const tf = (m: number[], p: number[]) =>
    [0, 1, 2].map((k) => Math.round((m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]) * 1e9) / 1e9 + 0);
  const ref = shapeMatrix(box, at);
  // a box's centre is the unit's (0.5, 0, 0)
  assert.deepEqual(tf(entityMatrix(box, at), [0, 0, 0]), tf(ref, [0.5, 0, 0]));
  // a cone's tip (+y, half its length up) is the far end of the length
  const cone = { ...box, type: "cone" };
  assert.deepEqual(tf(entityMatrix(cone, at), [0, 0.5, 0]), tf(ref, [1, 0, 0]));
  assert.deepEqual(tf(entityMatrix(cone, at), [0, -0.5, 0]), tf(ref, [0, 0, 0]));
});

test("bounds holds every corner of the shapes", () => {
  const [lo, hi] = bounds([box], (v) => (typeof v === "number" ? v : 3));
  assert.deepEqual(
    [lo, hi].map((v) => v.map((n) => Math.round(n * 1e9) / 1e9 + 0)),
    [
      [2.9, 0.1, -0.05],
      [3.1, 0.6, 0.05],
    ],
  );
});

const mesh: Shape = { ...box, type: "modelica://Lab/arm.stl", file: "0/arm.stl" };

test("a mesh is placed by its file's own origin, in metres, or with `extra` 1 times the length, width and height", () => {
  const at = (v: Value) => (typeof v === "number" ? v : 3);
  const tidy = (m: number[]) => m.map((n) => Math.round(n * 1e9) / 1e9 + 0);
  // the axes of the box above, each 1 long, and its origin where the length starts
  assert.deepEqual(tidy(meshMatrix(mesh, at)), [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 3, 0.1, 0, 1]);
  assert.deepEqual(tidy(meshMatrix({ ...mesh, extra: 1 }, at)), tidy(shapeMatrix(box, at)));
});

test("bounds takes a mesh's own box, and leaves out one that isn't drawn", () => {
  const at = (v: Value) => (typeof v === "number" ? v : 3);
  const file = { min: [0, 0, 0] as const, max: [2, 1, 1] as const };
  const tidy = (b: number[][]) => b.map((v) => v.map((n) => Math.round(n * 1e9) / 1e9 + 0));
  const boxOf = () => ({
    min: [...file.min] as [number, number, number],
    max: [...file.max] as [number, number, number],
  });
  assert.deepEqual(tidy(bounds([mesh], at, boxOf)), [
    [2, 0.1, 0],
    [3, 2.1, 1],
  ]);
  const lost = { ...mesh, file: undefined, why: "no file is there" };
  assert.deepEqual(tidy(bounds([box, lost, mesh], at)), tidy(bounds([box], at)));
  assert.deepEqual(bounds([lost], at), [
    [0, 0, 0],
    [0, 0, 0],
  ]);
});

test("the view is fitted to the whole run: a box that moves off stays in it", () => {
  const [lo, hi] = runBounds([box], [0, 1, 2], { x: [3, 8, 4] });
  assert.ok(lo[0] < 3 && hi[0] > 8, `x from ${lo[0]} to ${hi[0]}`);
  // and a mesh by its own box
  const file = { min: [0, 0, 0] as [number, number, number], max: [2, 1, 1] as [number, number, number] };
  const [from, to] = runBounds([mesh], [0, 1, 2], { x: [3, 8, 4] }, () => file);
  assert.deepEqual(
    [from, to].map((v) => v.map((n) => Math.round(n * 1e9) / 1e9 + 0)),
    [
      [2, 0.1, 0],
      [8, 2.1, 1],
    ],
  );
});

test("a mesh whose numbers count as metres and that dwarfs all else is found, by its longest side", () => {
  const run = { t: [0, 1], series: { x: [0, 0.4] } };
  const mesh = (file: string, more: Partial<Shape> = {}): Shape => ({
    ...box,
    type: `modelica://Lab/${file}`,
    file,
    ...more,
  });
  const sides: Record<string, [number, number, number]> = {
    "arm.stl": [112, 20, 10],
    "hand.stl": [0.2, 0.1, 0.1],
    "far.stl": [9, 49, 1],
  };
  const large = (shapes: Shape[]) =>
    farLarger(shapes, run, (s) => (s.file ? { min: [0, 0, 0], max: sides[s.file] } : undefined)).map(
      ({ shape, size }) => [shape.file, size],
    );
  // beside a box of half a metre: the arm once, though two shapes are drawn from it, and not the hand
  assert.deepEqual(large([box, mesh("arm.stl"), mesh("arm.stl", { ident: "c" }), mesh("hand.stl")]), [
    ["arm.stl", 112],
  ]);
  // with `extra` 1 its numbers are multiplied, so it is what the model says
  assert.deepEqual(large([box, mesh("arm.stl", { extra: 1 })]), []);
  // the way it swings through counts, 0.4 m here: less than fifty times that is no fault
  assert.deepEqual(large([mesh("arm.stl")]), [["arm.stl", 112]]);
  assert.deepEqual(large([mesh("hand.stl")]), []);
  assert.deepEqual(large([{ ...box, length: 1 }, mesh("far.stl")]), []);
  // alone and at rest there is nothing it is too large for, and one that isn't read has no size
  assert.deepEqual(large([mesh("arm.stl", { r: [0, 0, 0] })]), []);
  assert.deepEqual(large([box, { ...mesh("arm.stl"), file: undefined, why: "no file is there" }]), []);
});

test("the points of a run: of a long one a shake between the instants taken still counts, a still shape once", () => {
  const x = new Array<number>(100_000).fill(0);
  x[12_345] = 7;
  x[54_321] = -7;
  const [lo, hi] = runBounds(
    [box],
    x.map((_, i) => i),
    { x },
  );
  assert.ok(lo[0] < -6.5 && hi[0] > 6.5, `x from ${lo[0]} to ${hi[0]}`);
  const still: Shape = { ...box, r: [1, 0, 0] };
  assert.equal(runPoints([still], [0, 1, 2], {}).length, 8);
  assert.equal(runPoints([still, box], [0, 1, 2], { x: [0, 1, 2] }).length, 8 + 3 * 8);
});

test("the camera's points: a round shape's lie close round it, and two keep a small one from filling the view", () => {
  const ball: Shape = { ...box, type: "sphere", r: [0, 0, 0], r_shape: [0, 0, 0], T: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  const round: Shape = { ...ball, lengthDir: [1, 0, 0], widthDir: [0, 1, 0], length: 2, width: 2, height: 2 };
  const out = (p: number[]) => Math.hypot(p[0]! - 1, p[1]!, p[2]!); // its middle is at x = 1, its radius 1
  const points = runPoints([round], [0], {});
  assert.ok(
    points.every((p) => out(p) >= 1 && out(p) < 1.17),
    "none inside the ball, none far out",
  );
  for (const type of ["cylinder", "cone", "sphere"]) {
    const [lo, hi] = bounds([{ ...round, type }], (v) => v as number);
    assert.deepEqual(
      [lo, hi].flat().map((n) => Math.round(n * 1e9) / 1e9),
      [0, -1, -1, 2, 1, 1],
      type,
    );
  }
  // above and below the middle as the camera sees it: square to the way it looks, 0.4 of the least height from it
  const from: [number, number, number] = [0.6, 0.5, 1];
  const [top, foot] = leastView([0, 0, 0], [0.2, 0.2, 0.2], from, 0.5);
  for (const [p, sign] of [
    [top, 1],
    [foot, -1],
  ] as const) {
    const off = p.map((n) => n - 0.1);
    assert.ok(Math.abs(Math.hypot(...off) - 0.2) < 1e-9, `${off}`);
    assert.ok(Math.abs(off.reduce((sum, n, k) => sum + n * from[k]!, 0)) < 1e-9, "square to the view");
    assert.ok(sign * off[1]! > 0, "above, below");
  }
});
