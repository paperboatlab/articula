// End to end in a browser: the diagram's wires are the kit's, as in Simplicial. Wires that meet at a port leave it as
// one line and part at a dot, in their domain's colour, whichever end of each connect(…) the port is. Ctrl-drag or
// right-drag pulls a branch out of a wire; an end dragged to another port moves there in its place in the text, and let
// go on none the wire goes; a press on a port starts a new wire, also where wires end. An example, which opens
// read-only, takes none of it. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("wires.test.ts", { omc: true });

const part = (declared: string, x: number, y: number) =>
  `  Modelica.${declared} annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})));\n`;
// one output into three inputs; the port R1.n with three wires, which two connect(…) name second; R5-R6 alone; and
// two elements of one array port, m.u
const RIG = `model Rig
${[
  part("Blocks.Sources.Constant k1(k = 1)", -100, 60),
  part("Blocks.Math.Gain g1(k = 1)", 0, 100),
  part("Blocks.Math.Gain g2(k = 1)", 0, 60),
  part("Blocks.Math.Gain g3(k = 1)", 0, 20),
  part("Blocks.Math.Gain g4(k = 1)", 90, 20),
  part("Electrical.Analog.Basic.Resistor R1", -100, -40),
  part("Electrical.Analog.Basic.Resistor R2", 0, -20),
  part("Electrical.Analog.Basic.Resistor R3", 0, -70),
  part("Electrical.Analog.Basic.Ground G", -40, -90),
  part("Electrical.Analog.Basic.Resistor R5", -100, -140),
  part("Electrical.Analog.Basic.Resistor R6", 20, -140),
  part("Electrical.Analog.Basic.Resistor L", 90, -70),
  part("Blocks.Math.MultiSum m(nu = 2)", 90, 80),
].join("")}equation
  connect(k1.y, g1.u);
  connect(k1.y, g2.u);
  connect(k1.y, g3.u);
  connect(R1.n, R2.p);
  connect(R3.p, R1.n);
  connect(G.p, R1.n);
  connect(R5.n, R6.p);
  connect(g1.y, m.u[1]);
  connect(g2.y, m.u[2]);
end Rig;
`;
const SIGNAL = ["k1.y|g1.u", "k1.y|g2.u", "k1.y|g3.u"];
const ELECTRICAL = ["R1.n|R2.p", "R3.p|R1.n", "G.p|R1.n"];
const view = { viewport: { width: 1600, height: 1000 } };
const COUNT = RIG.split("connect(").length - 1;
/** The two drags that pull a branch out of a wire. */
const BRANCHING = [
  { by: "Ctrl-drag", key: "Control", button: "left" },
  { by: "right-drag", key: undefined, button: "right" },
] as const;

type Point = readonly [number, number];
const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The corners of a wire's path, in the canvas's coordinates: M, L and the rounded corners (Q) between them. */
const corners = (d: string): Point[] =>
  [...d.matchAll(/[MLQ]([^MLQ]+)/g)].flatMap(([, rest]) => {
    const n = rest!.trim().split(/[ ,]+/).map(Number);
    return n.length === 4 ? [[n[0]!, n[1]!] as const, [n[2]!, n[3]!] as const] : [[n[0]!, n[1]!] as const];
  });
const lengthOf = (line: Point[]) => line.slice(1).reduce((sum, p, i) => sum + gap(line[i]!, p), 0);
/** The point `s` along the line. */
function along(line: Point[], s: number): Point {
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const l = gap(a, b);
    if (s <= l && l) return [a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l];
    s -= l;
  }
  return line.at(-1)!;
}
/** How far two lines that start at one point run together. */
function together(a: Point[], b: Point[]) {
  let s = 0;
  while (s < Math.min(lengthOf(a), lengthOf(b)) && gap(along(a, s + 1), along(b, s + 1)) <= 1) s++;
  return s;
}

const edge = (page: Page, id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
const port = (page: Page, end: string) => {
  const [name, id] = end.split(".");
  return page.locator(`.react-flow__node[data-id="${name}"] .react-flow__handle[data-handleid="${id}"]`).first();
};
const middle = async (page: Page, end: string): Promise<Point> => {
  const box = (await port(page, end).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};

/** The wires `ids` at one port: one line out of it, a dot wherever two of them part, that corner square, one ink. */
async function oneLine(page: Page, ids: string[]) {
  const what = ids.join(" ");
  const paths = await Promise.all(
    ids.map(async (id) => (await edge(page, id).locator("path.react-flow__edge-path").getAttribute("d"))!),
  );
  const lines = paths.map(corners);
  const shared = [lines[0]![0]!, lines[0]!.at(-1)!].find((p) =>
    lines.every((l) => gap(l[0]!, p) <= 1 || gap(l.at(-1)!, p) <= 1),
  );
  assert.ok(shared, `${what}: all end at one port`);
  const out = lines.map((l) => (gap(l[0]!, shared) <= 1 ? l : [...l].reverse()));
  const dots = await page.locator(".react-flow__edge .wire-dot").evaluateAll((circles) =>
    circles.map((c) => ({
      at: [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))] as [number, number],
      fill: getComputedStyle(c).fill,
    })),
  );
  const on = (line: Point[], p: Point) =>
    Array.from({ length: Math.ceil(lengthOf(line)) }, (_, s) => along(line, s)).some((q) => gap(p, q) <= 1);
  const own = dots.filter((d) => out.some((l) => on(l, d.at)));
  assert.ok(own.length, `${what}: a dot where they part`);
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const s = together(out[i]!, out[j]!);
      assert.ok(s >= 8, `${ids[i]} and ${ids[j]} leave the port as one line: ${paths[i]} / ${paths[j]}`);
      const at = along(out[i]!, s);
      assert.ok(
        own.some((d) => gap(d.at, at) <= 7),
        `${ids[i]} and ${ids[j]}: a dot at ${at}, got ${own.map((d) => d.at).join(" ")}`,
      );
    }
  for (const d of paths)
    for (const dot of own) assert.ok(!d.includes(`Q ${dot.at[0]},${dot.at[1]} `), `${what}: square at a dot: ${d}`);
  const inks = await Promise.all(
    ids.map((id) =>
      edge(page, id)
        .locator("path.react-flow__edge-path")
        .evaluate((p) => getComputedStyle(p).stroke),
    ),
  );
  assert.equal(new Set(inks).size, 1, `${what}: one ink: ${inks}`);
  for (const dot of own) assert.equal(dot.fill, inks[0], `${what}: the dots have it`);
  return inks[0]!;
}

/** A point on the screen where a press takes wire `id`, clear of both its ports (nearer them an end is moved): the one
 *  closest to `part` of its way. */
const grab = (page: Page, id: string, at = 0.5) =>
  page.locator(`.wire-hit[data-wire="${id}"]`).evaluate((p: SVGPathElement, at) => {
    const length = p.getTotalLength();
    const screen = (s: number) => p.getPointAtLength(s).matrixTransform(p.getScreenCTM()!);
    const ends = [screen(0), screen(length)];
    let best: [number, number] | undefined;
    let off = Infinity;
    for (let s = 0; s <= length; s += 2) {
      const q = screen(s);
      if (ends.some((e) => Math.hypot(e.x - q.x, e.y - q.y) < 50) || document.elementFromPoint(q.x, q.y) !== p)
        continue;
      if (Math.abs(s / length - at) < off) [off, best] = [Math.abs(s / length - at), [q.x, q.y]];
    }
    if (!best) throw new Error("no place to grab the wire");
    return best;
  }, at);

/** Where the end of wire `id` is taken, to be moved. */
async function endOf(page: Page, id: string, which: "source" | "target"): Promise<Point> {
  const box = (await edge(page, id).locator(`.react-flow__edgeupdater-${which}`).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** The model's file, which began as `first`, as the canvas is saved into it. */
function inFile(page: Page, file: string, first: string) {
  const text = () => fs.readFileSync(file, "utf8");
  const lines = () => text().split("\n");
  const wired = () => lines().filter((l) => l.trim().startsWith("connect("));
  // the file has what the canvas shows once it is saved
  const save = () => page.keyboard.press("ControlOrMeta+s");
  /** Saves until the file is as `ok` says, then waits for the canvas to show as many wires. */
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; !ok(); i++) {
      if (i === 60) assert.fail(`${what}:\n${text()}`);
      await save();
      await page.waitForTimeout(500);
    }
    await page.waitForFunction((n) => document.querySelectorAll(".react-flow__edge").length === n, wired().length);
  };
  const undo = async (what: string) => {
    await page.keyboard.press("ControlOrMeta+z");
    await until(() => text() === first, `${what}: one Ctrl Z takes it back`);
  };
  return { text, lines, wired, save, until, undo };
}

/** Press at `from`, drag to `to`, let go. */
async function drag(
  page: Page,
  from: Point,
  to: Point,
  { button = "left", key }: { button?: "left" | "right"; key?: string } = {},
) {
  if (key) await page.keyboard.down(key);
  await page.mouse.move(...(from as [number, number]));
  await page.mouse.down({ button });
  await page.mouse.move(...(to as [number, number]), { steps: 12 });
  await page.mouse.up({ button });
  if (key) await page.keyboard.up(key);
}

test("the wires branch, move and part as in Simplicial", { skip, timeout: 420_000 }, async () => {
  const tmp = tempDir("articula-wires-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp, { context: view });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.locator('.react-flow__node[data-id="L"]').waitFor({ timeout: 180_000 });
    await edge(page, "R5.n|R6.p").waitFor({ state: "attached", timeout: 30_000 });
    const { text, lines, wired, save, until, undo } = inFile(page, file, RIG);
    /** Nothing changes: the file, saved a second later, is as it was. */
    const nothing = async (what: string) => {
      await page.waitForTimeout(1000);
      await save();
      await page.waitForTimeout(500);
      assert.equal(text(), RIG, what);
      assert.equal(await page.locator(".react-flow__edge").count(), COUNT, what);
    };
    const empty: Point = await page.locator(".react-flow__pane").evaluate((pane) => {
      const r = pane.getBoundingClientRect();
      for (let y = r.top + 60; y < r.bottom - 60; y += 20)
        for (let x = r.right - 60; x > r.left + 60; x -= 20)
          if (
            [-40, 0, 40].every((dx) => [-40, 0, 40].every((dy) => document.elementFromPoint(x + dx, y + dy) === pane))
          )
            return [x, y] as const;
      throw new Error("no empty place");
    });

    await shot(page, "wires");
    const signal = await oneLine(page, SIGNAL);
    const electrical = await oneLine(page, ELECTRICAL);
    assert.notEqual(signal, electrical, "each in the colour of its domain");
    assert.equal(
      await edge(page, "R5.n|R6.p")
        .locator("path.react-flow__edge-path")
        .evaluate((p) => getComputedStyle(p).stroke),
      electrical,
    );

    // two elements of one port are two things: no line and no dot in common
    const elements = ["g1.y|m.u[1]", "g2.y|m.u[2]"];
    const [first, second] = await Promise.all(
      elements.map(
        async (id) => corners((await edge(page, id).locator("path.react-flow__edge-path").getAttribute("d"))!).at(-1)!,
      ),
    );
    assert.ok(gap(first!, second!) >= 3, `the elements come in apart: ${first} and ${second}`);
    for (const id of elements) assert.equal(await edge(page, id).locator(".wire-dot").count(), 0, `${id}: no dot`);

    // a branch, with Ctrl-drag and with the right button, out of an output and out of a wire with no direction
    for (const how of BRANCHING) {
      const { by } = how;
      await drag(page, await grab(page, "k1.y|g3.u", 0.8), await middle(page, "g4.u"), how);
      await until(() => wired().some((l) => l.includes("connect(k1.y, g4.u)")), `${by}: a branch of the output`);
      assert.equal(wired().length, COUNT + 1);
      await undo(by);
      // from the port nearer to where it was grabbed
      for (const [at, from] of [
        [0.25, "R5.n"],
        [0.75, "R6.p"],
      ] as const) {
        await drag(page, await grab(page, "R5.n|R6.p", at), await middle(page, "L.p"), how);
        const made = [`connect(${from}, L.p)`, `connect(L.p, ${from})`];
        await until(
          () => wired().some((l) => made.some((m) => l.includes(m))),
          `${by} at ${at}: a branch from ${from}`,
        );
        await undo(by);
      }
      await drag(page, await grab(page, "k1.y|g3.u", 0.8), empty, how);
      await nothing(`${by}, let go over nothing`);
    }

    // a wire's end onto another port: one step, in its place in the text; on none, the wire goes
    for (const [id, which, onto, was, becomes] of [
      ["k1.y|g3.u", "target", "g4.u", "connect(k1.y, g3.u)", "connect(k1.y, g4.u)"],
      ["R3.p|R1.n", "source", "L.p", "connect(R3.p, R1.n)", "connect(L.p, R1.n)"],
    ] as const) {
      const place = lines().findIndex((l) => l.includes(was));
      await drag(page, await endOf(page, id, which), await middle(page, which === "target" ? "g3.u" : "R3.p"));
      await nothing(`${was}, its end let go where it was`);
      await drag(page, await endOf(page, id, which), await middle(page, onto));
      await until(() => lines()[place]!.includes(becomes), `${was} becomes ${becomes}, where it stood`);
      assert.equal(wired().length, COUNT, "moved, not added");
      assert.ok(!text().includes(was));
      await undo(`moving ${was}`);
      await drag(page, await endOf(page, id, which), empty);
      await until(() => !text().includes(was), `${was}, its end let go over nothing`);
      assert.equal(wired().length, COUNT - 1);
      await undo(`removing ${was}`);
    }

    // a press on a port that has wires starts a new one; a wire that is there is not drawn twice
    for (const [from, to] of [
      ["k1.y", "g4.u"],
      ["R1.n", "L.p"],
    ] as const) {
      await drag(page, await middle(page, from), await middle(page, to));
      await until(() => wired().length === COUNT + 1, `a new wire from ${from}`);
      // an output is named first; between ports with no direction, either
      const made = [`connect(${from}, ${to})`, ...(from === "R1.n" ? [`connect(${to}, ${from})`] : [])];
      assert.ok(
        wired().some((l) => made.some((m) => l.includes(m))),
        `a new wire from ${from}:\n${text()}`,
      );
      for (const line of RIG.split("\n").filter((l) => l.includes("connect(")))
        assert.ok(wired().includes(line), `${line} stays`);
      await undo(`a new wire from ${from}`);
      await drag(page, await middle(page, from), empty);
      await nothing(`from ${from}, let go over nothing`);
    }
    // pulled and brought back, the wire is given up, with no words
    const home = await middle(page, "g4.u");
    await page.mouse.move(...(home as [number, number]));
    await page.mouse.down();
    await page.mouse.move(...(empty as [number, number]), { steps: 6 });
    await page.mouse.move(...(home as [number, number]), { steps: 6 });
    await page.mouse.up();
    await nothing("a wire brought back to its port");
    assert.equal(await page.getByRole("alert").count(), 0, "brought back: no words");
    await drag(page, await middle(page, "R1.n"), await middle(page, "R2.p"));
    await page.getByRole("alert").filter({ hasText: "those two are already wired" }).waitFor();
    await nothing("a wire that is there");

    // the list behind ? says the gestures, in Simplicial's words
    await page.keyboard.press("?");
    for (const words of ["Branch a wire", "Remove a wire", "Drag its end off the port"])
      await page.getByText(words).first().waitFor({ timeout: 10_000 });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// one wire of two whole arrays, and ports one of its ends can go to: two more arrays and a plain input
const VECTORS = `model Vectors
${[
  part("Blocks.Routing.Replicator r1(nout = 2)", -80, 50),
  part("Blocks.Routing.Replicator r2(nout = 2)", -80, -50),
  part("Blocks.Math.MultiSum s1(nu = 2)", 60, 50),
  part("Blocks.Math.MultiSum s2(nu = 2)", 60, -50),
  part("Blocks.Math.Gain g(k = 1)", 60, 0),
].join("")}equation
  connect(r1.y, s1.u);
end Vectors;
`;

test("the end of a wire of whole arrays moves: what that wire holds is free for it", {
  skip,
  timeout: 420_000,
}, async () => {
  const tmp = tempDir("articula-wires-vectors-");
  const file = path.join(tmp, "work", "Vectors.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, VECTORS);
  const { page, close } = await startApp(file, tmp, { context: view });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.locator('.react-flow__node[data-id="g"]').waitFor({ timeout: 180_000 });
    await edge(page, "r1.y|s1.u").waitFor({ state: "attached", timeout: 30_000 });
    const { until, undo, wired } = inFile(page, file, VECTORS);
    for (const [which, onto, becomes] of [
      ["target", "s2.u", "connect(r1.y, s2.u)"],
      ["source", "r2.y", "connect(r2.y, s1.u)"],
    ] as const) {
      await drag(page, await endOf(page, "r1.y|s1.u", which), await middle(page, onto));
      await until(() => wired().some((l) => l.includes(becomes)), becomes);
      assert.equal(wired().length, 1, "moved, not added");
      await undo(becomes);
    }
    // a branch of it is of whole arrays too
    await drag(page, await grab(page, "r1.y|s1.u"), await middle(page, "s2.u"), BRANCHING[0]);
    await until(() => wired().some((l) => l.includes("connect(r1.y, s2.u)")), "a branch of whole arrays");
    assert.equal(wired().length, 2);
    await undo("a branch of whole arrays");
    // onto a plain input: which element of the array, and the one the wire held is among them
    await drag(page, await endOf(page, "r1.y|s1.u", "target"), await middle(page, "g.u"));
    const card = page.getByRole("menu", { name: "Element of r1.y" });
    for (const name of [/y\[1\]/, /y\[2\]/])
      assert.equal(await card.getByRole("menuitem", { name }).getAttribute("aria-disabled"), null, `${name} is free`);
    await card.getByRole("menuitem", { name: /y\[1\]/ }).click();
    await until(() => wired().some((l) => l.includes("connect(r1.y[1], g.u)")), "one element of it");
    assert.equal(wired().length, 1, "moved, not added");
    await undo("an element of it");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// wires of one element of an array of parts and of an array port, and of one signal of a bus
const NAMED = `model Named
${[
  part("Electrical.Analog.Basic.Resistor R[3]", -90, 70),
  part("Electrical.Analog.Basic.Resistor L", 30, 70),
  part("Electrical.Analog.Basic.Resistor Z", 30, 30),
  part("Blocks.Routing.Replicator rep(nout = 2)", -90, -10),
  part("Blocks.Math.Gain g1(k = 1)", 30, -10),
  part("Blocks.Math.Gain g3(k = 1)", 30, -50),
  part("Blocks.Sources.Constant k1(k = 1)", -90, -90),
  part("Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus bus", -10, -90),
  part("Blocks.Math.Gain g2(k = 1)", 90, -90),
  part("Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus other", 90, -50),
].join("")}equation
  connect(R[1].n, L.p);
  connect(rep.y[1], g1.u);
  connect(k1.y, bus.speed);
  connect(bus.speed, g2.u);
end Named;
`;

test("a branch takes its wire's element or signal, and an end let go nowhere stays", {
  skip,
  timeout: 420_000,
}, async () => {
  const tmp = tempDir("articula-wires-named-");
  const file = path.join(tmp, "work", "Named.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, NAMED);
  const { page, close } = await startApp(file, tmp, { context: view });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.locator('.react-flow__node[data-id="g2"]').waitFor({ timeout: 180_000 });
    await edge(page, "bus.speed|g2.u").waitFor({ state: "attached", timeout: 30_000 });
    const { text, wired, save, until, undo } = inFile(page, file, NAMED);
    for (const [id, at, onto, becomes] of [
      ["R[1].n|L.p", 0.25, "Z.p", "connect(R[1].n, Z.p)"],
      ["rep.y[1]|g1.u", 0.6, "g3.u", "connect(rep.y[1], g3.u)"],
      ["bus.speed|g2.u", 0.6, "g3.u", "connect(bus.speed, g3.u)"],
    ] as const) {
      await drag(page, await grab(page, id, at), await middle(page, onto), BRANCHING[0]);
      // no card asks for the element or the name: the branch has its wire's
      await until(() => wired().some((l) => l.includes(becomes)), becomes);
      assert.equal(wired().length, 5, `${becomes}: and nothing else`);
      await undo(becomes);
    }

    // a branch of a bus's signal let go on another bus asks the name there, the signal's own to begin with
    await drag(page, await grab(page, "bus.speed|g2.u", 0.6), await middle(page, "other.other"), BRANCHING[0]);
    const card = page.getByRole("dialog", { name: "Name in the bus" });
    await card.waitFor();
    assert.equal(await card.getByRole("textbox", { name: "Name in the bus" }).inputValue(), "speed");
    await card.getByRole("button", { name: "Connect" }).click();
    await until(() => wired().some((l) => l.includes("connect(bus.speed, other.speed)")), "into the other bus");
    assert.equal(wired().length, 5);
    await undo("into the other bus");

    // a moved end that is given up leaves the wire as it was
    const kept = async (what: string) => {
      await page.waitForTimeout(1000);
      await save();
      await page.waitForTimeout(500);
      assert.equal(text(), NAMED, what);
    };
    const id = "rep.y[1]|g1.u";
    const hold = async (to: Point) => {
      await page.mouse.move(...((await endOf(page, id, "target")) as [number, number]));
      await page.mouse.down();
      await page.mouse.move(...(to as [number, number]), { steps: 12 });
    };
    await hold(await middle(page, "g3.u"));
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await kept("Escape");
    await hold(await middle(page, "rep.y"));
    await page.mouse.up();
    await kept("its own other port");
    await hold([-20, -20]);
    await page.mouse.up();
    await kept("off the window");
    await hold(await middle(page, "L.p"));
    await page.mouse.up();
    await kept("a port that refuses it");
    // and why it does is still there to read
    assert.match(await page.getByRole("alert").innerText(), /\w/);
    assert.equal(await page.locator(".react-flow__edge").count(), 4);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("an example's wires take no branch, no moved end and no bend", { skip, timeout: 420_000 }, async () => {
  const tmp = tempDir("articula-wires-example-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp, { context: view, env: { PAPERBOAT_EXAMPLE: "rig" } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.locator('.react-flow__node[data-id="L"]').waitFor({ timeout: 180_000 });
    await edge(page, "R5.n|R6.p").waitFor({ state: "attached", timeout: 30_000 });
    await page.locator('[aria-label="Text on the diagram"]:disabled').waitFor({ timeout: 30_000 }); // read-only
    assert.equal(await page.locator(".react-flow__edgeupdater").count(), 0, "no end to move");
    for (const { by, key, button } of BRANCHING) {
      const at = await grab(page, "k1.y|g3.u", 0.8);
      if (key) await page.keyboard.down(key);
      await page.mouse.move(...(at as [number, number]));
      await page.mouse.down({ button });
      await page.mouse.move(...((await middle(page, "g4.u")) as [number, number]), { steps: 12 });
      assert.equal(await page.locator(".wire-branching").count(), 0, `${by}: no branch is drawn`);
      await page.mouse.up({ button });
      if (key) await page.keyboard.up(key);
    }
    await page.mouse.move(...((await middle(page, "R1.n")) as [number, number]));
    await page.mouse.down();
    await page.mouse.move(...((await middle(page, "L.p")) as [number, number]), { steps: 12 });
    assert.equal(await page.locator(".react-flow__connection").count(), 0, "no wire is pulled");
    await page.mouse.up();
    await page.mouse.click(...((await grab(page, "R5.n|R6.p")) as [number, number]));
    await edge(page, "R5.n|R6.p").and(page.locator(".selected")).waitFor({ state: "attached" });
    assert.equal(await page.locator(".wire-bend").count(), 0, "no bend");
    assert.equal(await page.locator(".wire-remove").count(), 0, "no remove key");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(1000);
    assert.equal(fs.readFileSync(file, "utf8"), RIG);
    assert.equal(await page.locator(".react-flow__edge").count(), COUNT);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
