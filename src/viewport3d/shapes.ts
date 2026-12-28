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

/** The eight corners of a box. */
const cornersOf = ({ min, max }: { min: Vec; max: Vec }): Vec[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0, 1, 2].map((k) => ((i >> k) & 1 ? max[k] : min[k])) as Vec);

/** An eight-sided ring round a circle of radius 0.5 at `x` along the length, none of the circle outside it. */
const ring = (x: number): Vec[] =>
  [1, 3, 5, 7, 9, 11, 13, 15].map((i) => {
    const [a, r] = [(i * Math.PI) / 8, 0.5 / Math.cos(Math.PI / 8)];
    return [x, r * Math.cos(a), r * Math.sin(a)];
  });

/** What holds a shape that isn't a mesh, before shapeMatrix: of a round one points close round it, so that the empty
 *  corners of its box don't count. A sphere's are those of a solid of 26 faces that all touch it. */
const HULL = {
  box: cornersOf({ min: [0, -0.5, -0.5], max: [1, 0.5, 0.5] }),
  cylinder: [...ring(0), ...ring(1)],
  cone: [...ring(0), [1, 0, 0] as Vec],
  sphere: [0, 1, 2].flatMap((long) =>
    cornersOf({ min: [-1, -1, -1], max: [1, 1, 1] }).map((c) => {
      const [x, y, z] = c.map((v, k) => (k === long ? v : v * (Math.SQRT2 - 1)) / 2);
      return [x + 0.5, y, z] as Vec;
    }),
  ),
};

/** Points in the world that hold the shapes at one instant, through each one's matrix. `box`: a mesh's, in its file's
 *  numbers; none for one that isn't drawn, which then doesn't count. */
function outline(
  shapes: Shape[],
  at: (v: Value) => number,
  box: (s: Shape) => { min: Vec; max: Vec } | undefined = () => undefined,
): Vec[] {
  const out: Vec[] = [];
  for (const s of shapes) {
    const b = inFile(s) ? box(s) : undefined;
    if (inFile(s) && !b) continue;
    const m = b ? meshMatrix(s, at) : shapeMatrix(s, at);
    // written out: a long run of round shapes has hundreds of thousands of these
    for (const [x, y, z] of b ? cornersOf(b) : HULL[kitShape(s.type)])
      out.push([
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      ]);
  }
  return out;
}

/** The box [min, max] round the points; all zeros with none. */
export function around(points: Vec[]): [Vec, Vec] {
  const lo: Vec = [Infinity, Infinity, Infinity];
  const hi: Vec = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  return lo[0] <= hi[0]
    ? [lo, hi]
    : [
        [0, 0, 0],
        [0, 0, 0],
      ];
}

/** The world box [min, max] around the shapes at sample `at`; `box` as in outline(). */
export const bounds = (shapes: Shape[], at: (v: Value) => number, box?: Parameters<typeof outline>[2]) =>
  around(outline(shapes, at, box));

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

/** The series a shape takes its place or size from: none for one that never moves. */
const driven = (s: Shape) =>
  [...s.T, ...s.r, ...s.r_shape, ...s.lengthDir, ...s.widthDir, s.length, s.width, s.height, s.extra].filter(
    (v) => typeof v === "string",
  );

/** Of a long run, how many instants spread over it say where the shapes go. */
const INSTANTS = 1000;

/** The instants that say where the shapes go: all of a short run's; of a long one INSTANTS spread over it, and where
 *  each of the shapes' series is lowest and highest, so that a shake between two of them isn't lost. */
function instants(shapes: Shape[], t: number[], series: Record<string, (number | null)[]>): Set<number> {
  const step = Math.max(1, t.length / INSTANTS);
  const at = new Set([Math.max(0, t.length - 1)]);
  for (let i = 0; i < t.length; i += step) at.add(Math.floor(i));
  if (step > 1)
    for (const name of new Set(shapes.flatMap(driven))) {
      const v = series[name] ?? [];
      let [lo, hi] = [0, 0];
      for (let i = 1; i < v.length; i++) {
        if ((v[i] ?? 0) < (v[lo] ?? 0)) lo = i;
        if ((v[i] ?? 0) > (v[hi] ?? 0)) hi = i;
      }
      at.add(lo).add(hi);
    }
  return at;
}

/** Where the shapes go over the whole run, as points: those that hold each at those instants, of one that never moves
 *  once. The view is fitted to these, not only to where the shapes start. `box` as in outline(). */
export function runPoints(
  shapes: Shape[],
  t: number[],
  series: Record<string, (number | null)[]>,
  box?: Parameters<typeof outline>[2],
): Vec[] {
  const at = (i: number) => (v: Value) => (typeof v === "number" ? v : (series[v]?.[i] ?? 0));
  const still = shapes.filter((s) => !driven(s).length);
  const moving = shapes.filter((s) => driven(s).length);
  const points = outline(still, at(0), box);
  for (const i of instants(moving, t, series)) for (const p of outline(moving, at(i), box)) points.push(p);
  return points;
}

/** The box round runPoints(). */
export const runBounds = (...run: Parameters<typeof runPoints>) => around(runPoints(...run));

/** Two points above and below the middle of the box [lo, hi], as seen from `from`, that keep the view at least `tall`
 *  metres high there when they are among the camera's: what is smaller isn't blown up to fill it. */
export function leastView(lo: Vec, hi: Vec, from: Vec, tall: number): [Vec, Vec] {
  const middle = sub(hi, scale(sub(hi, lo), 0.5));
  const back = unit(from);
  // up as the camera has it; the kit leaves a fifth of the view round its points
  const half = scale(unit(sub([0, 1, 0], scale(back, back[1]))), 0.4 * tall);
  return [sub(middle, scale(half, -1)), sub(middle, half)];
}
