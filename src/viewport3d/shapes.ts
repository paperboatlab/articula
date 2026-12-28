// A MultiBody shape from omc's _visual.xml (the server's `shapes`) placed at one instant: pure math,
// no three.js, so a node test checks it.

/** A number, or the result variable whose series drives it. */
export type Value = number | string;

export type Shape = {
  ident: string;
  type: string; // box, cylinder, sphere, cone, pipecylinder, beam, gearwheel, spring; or a mesh's address, modelica://…
  T: Value[]; // 9, row-major: world → shape frame
  r: Value[]; // 3, frame origin in world
  r_shape: Value[]; // 3, shape origin in the frame
  lengthDir: Value[];
  widthDir: Value[];
  length: Value;
  width: Value;
  height: Value;
  extra: Value;
  color: Value[]; // 0..255
  /** Of one that is a mesh: what the server gives its file by (shapeFiles.ts), or why it has none. */
  file?: string;
  why?: string;
  /** Of one that is another file (a DXF): why its box stands for it. */
  box?: string;
};

type Vec = [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a);
  return n > 1e-12 ? scale(a, 1 / n) : [0, 0, 0];
};

/**
 * The shape's 4×4 at sample `i`, column-major (three.js `Matrix4.fromArray`): it maps a unit shape
 * (x along the length from 0 to 1, y and z centred, size 1) to world. `at` reads a value at `i`.
 */
export function shapeMatrix(s: Shape, at: (v: Value) => number): number[] {
  const v3 = (a: Value[]): Vec => [at(a[0] ?? 0), at(a[1] ?? 0), at(a[2] ?? 0)];
  const T = s.T.map(at);
  const toWorld = (u: Vec): Vec => [
    T[0] * u[0] + T[3] * u[1] + T[6] * u[2],
    T[1] * u[0] + T[4] * u[1] + T[7] * u[2],
    T[2] * u[0] + T[5] * u[1] + T[8] * u[2],
  ];
  const ex = unit(v3(s.lengthDir));
  let ey = unit(sub(v3(s.widthDir), scale(ex, dot(v3(s.widthDir), ex))));
  if (!Math.hypot(...ey)) ey = unit(cross(ex, Math.abs(ex[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const ez = cross(ex, ey);
  const [X, Y, Z] = [
    toWorld(scale(ex, at(s.length))),
    toWorld(scale(ey, at(s.width))),
    toWorld(scale(ez, at(s.height))),
  ];
  const r = v3(s.r);
  const p = toWorld(v3(s.r_shape));
  return [...X, 0, ...Y, 0, ...Z, 0, r[0] + p[0], r[1] + p[1], r[2] + p[2], 1];
}

// ponytail: the sample at or before `time`, no interpolation; 500 samples a run look smooth enough
export function sampleAt(t: number[], time: number): number {
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * shapeMatrix for the kit's stage (`@paperboatlab/ui/stage`), whose unit shapes are centred on the origin, a cylinder or
 * cone along y: shift by half the length, and turn y onto x for the round ones. Pairs with `kitShape`.
 */
export function entityMatrix(s: Shape, at: (v: Value) => number): number[] {
  const m = shapeMatrix(s, at);
  const [X, Y, Z, P] = [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11), m.slice(12, 15)];
  const p = [P[0] + X[0] / 2, P[1] + X[1] / 2, P[2] + X[2] / 2];
  // Rz(-90°): the unit's +y (a cone's tip) goes along the length (X), its x along -Y
  const round = kitShape(s.type) === "cylinder" || kitShape(s.type) === "cone";
  const cols = round ? [Y.map((n) => -n), X, Z] : [X, Y, Z];
  return [...cols[0], 0, ...cols[1], 0, ...cols[2], 0, ...p, 1];
}

/** The kit shape that draws an omc one; KIT_SIZE sizes it to shapeMatrix's unit (length 1, width 1). */
export function kitShape(type: string): "box" | "sphere" | "cylinder" | "cone" {
  if (type === "sphere") return "sphere";
  if (type === "cone") return "cone";
  if (type === "cylinder" || type === "pipecylinder" || type === "pipe" || type === "gearwheel" || type === "spring")
    return "cylinder";
  return "box"; // ponytail: a beam draws as its box
}

/** A shape that is a mesh: a file, whose own origin and numbers place it. */
export const inFile = (s: Shape) => s.file !== undefined || s.why !== undefined;

/**
 * A mesh's 4×4 at one instant, as shapeMatrix gives it: the file's x goes along lengthDirection, its y along
 * widthDirection. Its numbers are metres; with `extra` 1 they are multiplied by the length, the width and the height
 * (the Modelica library's rule for a shape from a file), which have no say otherwise.
 */
export const meshMatrix = (s: Shape, at: (v: Value) => number): number[] =>
  shapeMatrix(at(s.extra) ? s : { ...s, length: 1, width: 1, height: 1 }, at);

export const KIT_SIZE = {
  box: [1, 1, 1],
  sphere: [0.5, 0.5, 0.5],
  cylinder: [0.5, 1, 0.5],
  cone: [0.5, 1, 0.5],
} as const;

/** The box of a shape that isn't a mesh, before shapeMatrix. */
const UNIT = { min: [0, -0.5, -0.5], max: [1, 0.5, 0.5] };

/** The world box [min, max] around the shapes at sample `at`: the eight corners of each through its matrix. `box`: a
 *  mesh's, in its file's numbers; none for one that isn't drawn, which then doesn't count. */
export function bounds(
  shapes: Shape[],
  at: (v: Value) => number,
  box: (s: Shape) => { min: Vec; max: Vec } | undefined = () => undefined,
): [Vec, Vec] {
  const lo: Vec = [Infinity, Infinity, Infinity];
  const hi: Vec = [-Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    const b = inFile(s) ? box(s) : UNIT;
    if (!b) continue;
    const m = inFile(s) ? meshMatrix(s, at) : shapeMatrix(s, at);
    for (const x of [b.min[0], b.max[0]])
      for (const y of [b.min[1], b.max[1]])
        for (const z of [b.min[2], b.max[2]])
          for (let k = 0; k < 3; k++) {
            const w = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
            lo[k] = Math.min(lo[k], w);
            hi[k] = Math.max(hi[k], w);
          }
  }
  return lo[0] <= hi[0]
    ? [lo, hi]
    : [
        [0, 0, 0],
        [0, 0, 0],
      ];
}

/** How much larger than all else a mesh is that was probably meant in millimetres. */
const FAR_LARGER = 50;
/** `s` as the point it hangs from. */
const point = (s: Shape): Shape => ({
  ...s,
  type: "box",
  file: undefined,
  why: undefined,
  length: 0,
  width: 0,
  height: 0,
});

/**
 * The meshes whose numbers count as metres (`extra` 0) and that are far larger than everything else in the scene: each
 * file once, by its first shape, with its longest side in metres. All else: the other shapes and the places where the
 * meshes hang, over the whole run; with nothing of any size there, no mesh is too large.
 */
export function farLarger(
  shapes: Shape[],
  { t, series }: { t: number[]; series: Record<string, (number | null)[]> },
  box: (s: Shape) => { min: Vec; max: Vec } | undefined,
): { shape: Shape; size: number }[] {
  const first = (v: Value) => (typeof v === "number" ? v : (series[v]?.[0] ?? 0));
  const side = (lo: Vec, hi: Vec) => Math.max(...lo.map((n, k) => hi[k] - n));
  const inMetres = shapes.filter((s) => inFile(s) && !first(s.extra));
  const others = shapes.filter((s) => !inMetres.includes(s));
  const rest = side(...runBounds([...others, ...shapes.map(point)], t, series, box));
  const files = new Set<string | undefined>();
  return inMetres.flatMap((shape) => {
    const b = box(shape);
    if (!b || !rest || side(b.min, b.max) <= FAR_LARGER * rest || files.has(shape.file)) return [];
    files.add(shape.file);
    return [{ shape, size: side(b.min, b.max) }];
  });
}

/** The box around the shapes over the whole run: the view is fitted to where they go, not only where they start. `box`:
 *  as in bounds(). */
export function runBounds(
  shapes: Shape[],
  t: number[],
  series: Record<string, (number | null)[]>,
  box?: Parameters<typeof bounds>[2],
): [Vec, Vec] {
  const step = Math.max(1, Math.floor(t.length / 200)); // enough samples for a box, however long the run
  const samples = t.map((_, i) => i).filter((i) => i % step === 0 || i === t.length - 1);
  const boxes = (samples.length ? samples : [0]).map((i) =>
    bounds(shapes, (v) => (typeof v === "number" ? v : (series[v]?.[i] ?? 0)), box),
  );
  return [
    [0, 1, 2].map((k) => Math.min(...boxes.map(([lo]) => lo[k]))) as Vec,
    [0, 1, 2].map((k) => Math.max(...boxes.map(([, hi]) => hi[k]))) as Vec,
  ];
}
