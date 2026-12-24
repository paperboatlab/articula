import assert from "node:assert/strict";
import { test } from "node:test";
import { iconNodes } from "@paperboatlab/ui/canvas";
import { iconValid, type IconDef, type Prim } from "@paperboatlab/ui/canvas";
import {
  addPrimToIcon,
  applyPlateSize,
  begun,
  buildLinkedBlockDef,
  drawnOn,
  drawnOver,
  movePrimBy,
  numbered,
  PLATE_SIZES,
  plateSizeKey,
  PRIM_KINDS,
  removePrimAt,
  renamedIn,
  sanitizeIconDef,
  setPortPlacement,
  type Shape,
  snapTo5,
  syncPortsWithEntries,
  updatePrimTokens,
  samePlaces,
} from "../src/icon/look.ts";
import { createFakeStudio } from "./fake.ts";

test("look: snapTo5 snaps coordinates to 0..100 multiples of 5", () => {
  assert.equal(snapTo5(0), 0);
  assert.equal(snapTo5(-12), 0);
  assert.equal(snapTo5(2), 0);
  assert.equal(snapTo5(3), 5);
  assert.equal(snapTo5(12.4), 10);
  assert.equal(snapTo5(12.6), 15);
  assert.equal(snapTo5(103), 100);
  assert.equal(snapTo5(Number.NaN), 50);
});

test("look: every primitive kind, move, token edit, plate size and port placement passes shared icon.ts validation", async () => {
  const api = createFakeStudio();
  let icon: IconDef = syncPortsWithEntries(api.model.icon, api.model.entries);
  assert.equal(iconValid(icon), true);

  for (const kind of PRIM_KINDS) {
    icon = addPrimToIcon(icon, kind, {
      stroke: "ink",
      weight: "normal",
      dash: "solid",
      fill: "raised",
    });
    assert.equal(iconValid(icon), true, `valid after adding ${kind}`);
    assert.ok(iconNodes(icon, "TestModel"), `drawable after adding ${kind}`);
  }

  // Move each primitive by off-grid deltas and verify every coordinate snaps to 5
  icon = {
    ...icon,
    g: icon.g.map((p) => movePrimBy(p, 7, -13)),
  };
  assert.equal(iconValid(icon), true, "valid after moving primitives");

  // Update tokens on each primitive and ensure invalid tokens are ignored
  icon = {
    ...icon,
    g: icon.g.map((p) =>
      updatePrimTokens(p, {
        stroke: "muted",
        weight: "wire",
        dash: "axis",
        fill: "sunken",
        corner: "md",
        font: "mono",
        size: 15,
        x: 13,
        y: 27,
      }),
    ),
  };
  assert.equal(iconValid(icon), true, "valid after token and position edits");

  // Plate sizes: 1x1, 1x2 (one row, wide), 2x1 (tall) only
  for (const sz of PLATE_SIZES) {
    const sized = applyPlateSize(icon, sz);
    assert.equal(plateSizeKey(sized), sz);
    assert.equal(iconValid(sized), true, `valid plate size ${sz}`);
  }
  assert.deepEqual([applyPlateSize(icon, "1x2").w, applyPlateSize(icon, "1x2").h], [2, 1], "1x2 is one row of two");

  // A circle keeps its shape on a wide plate (squeezed on the grid, round on screen), and comes back
  const circle: IconDef = { g: [{ t: "ellipse", x: 0, y: 0, w: 100, h: 100 }] };
  const wide = applyPlateSize(circle, "1x2");
  const e = wide.g[0] as Extract<Prim, { t: "ellipse" }>;
  assert.equal(e.h, 100);
  assert.ok(Math.abs((e.w * 112) / (e.h * 40) - 48 / 40) < 0.1, `round on screen: ${e.w}`);
  const back = applyPlateSize(wide, "1x1").g[0] as Extract<Prim, { t: "ellipse" }>;
  assert.ok(back.x <= 5 && back.w >= 90 && back.h === 100, "and back, within the grid's rounding");

  // 2x2 is sanitized back to 1x1
  const bad2x2 = sanitizeIconDef({ ...icon, w: 2, h: 2 }, api.model.entries);
  assert.equal(iconValid(bad2x2), true);
  assert.notDeepEqual([bad2x2.w, bad2x2.h], [2, 2]);

  // Port placement snaps 'at' to multiples of 5
  const placed = setPortPlacement(icon, api.model.entries, "u", "top", 33);
  const uPort = placed.ports?.find((p) => p.id === "u");
  assert.equal(uPort?.side, "top");
  assert.equal(uPort?.at, 35);
  assert.equal(iconValid(placed), true);

  // Removing a primitive keeps icon valid
  const beforeLen = placed.g.length;
  const afterRemove = removePrimAt(placed, 0);
  assert.equal(afterRemove.g.length, beforeLen - 1);
  assert.equal(iconValid(afterRemove), true);

  // Save via StudioApi
  await api.setIcon(afterRemove);
  assert.deepEqual(api.calls.at(-1), {
    method: "setIcon",
    args: [afterRemove],
  });
  assert.equal(iconValid(api.model.icon), true);
});

test("sheet: linked block preview and station props / entries wire through fake StudioApi", async () => {
  const api = createFakeStudio();
  await api.setParam("R_nom", "25");
  assert.equal(api.model.params.find((p) => p.id === "R_nom")?.default, 25);

  const blockDef = buildLinkedBlockDef(api.model);
  assert.equal(blockDef.linked, true);
  assert.deepEqual(
    blockDef.inputs.map((i) => [i.id, i.unit]),
    [["u", "V"]],
  );
  assert.deepEqual(
    blockDef.outputs.map((o) => [o.id, o.unit]),
    [["i_L", "A"]],
  );
  assert.equal(iconValid(blockDef.view?.icon), true);

  await api.removeEntry("i_L");
  assert.equal(
    api.model.entries.some((e) => e.name === "i_L"),
    false,
  );
});

test("look: off-grid raw primitive coordinates are sanitized onto the 5-unit grid", () => {
  const raw: IconDef = {
    w: 1,
    h: 1,
    g: [
      {
        t: "line",
        p: [
          [3, 48],
          [97, 52],
        ] as Prim & { t: "line" } extends { p: infer P } ? P : never,
      },
      { t: "rect", x: 12, y: 18, w: 63, h: 41, corner: "sm" },
    ],
  };
  const clean = sanitizeIconDef(raw);
  assert.equal(iconValid(clean), true);
  assert.deepEqual(clean.g[0], {
    t: "line",
    p: [
      [5, 50],
      [95, 50],
    ],
  });
  assert.deepEqual(clean.g[1], { t: "rect", x: 10, y: 20, w: 65, h: 40, corner: "sm" });
});

const box = (x: number, more: object = {}): Prim => ({ t: "rect", x, y: 10, w: 20, h: 20, ...more });
const bare = (icon: IconDef) => icon.g.map(({ id: _, ...p }: Shape) => p);

test("look: each shape drawn says where it was in the icon, and one that didn't change is as it was read", () => {
  const was: IconDef = { w: 1, h: 1, g: [box(0, { stroke: "ink" }), box(12), box(40)] };
  const began = begun(was);
  const [a, b, c] = sanitizeIconDef(began).g as [Prim, Prim, Prim];
  // the last one in front moved and copied, the first one gone, one new
  const drawn = numbered({ ...began, g: [movePrimBy(c, 5, 0), b, box(60), c] });
  assert.equal(new Set(drawn.g.map((p: Shape) => p.id)).size, 4, "a copy is a shape of its own");
  assert.deepEqual(JSON.parse(JSON.stringify(drawnOn(was, drawn))), {
    w: 1,
    h: 1,
    g: [{ ...box(45), from: 2 }, { ...box(12), from: 1 }, box(60), box(40)],
  });
  assert.equal(numbered(drawn).g[0], drawn.g[0], "a shape keeps its number");
  assert.ok(a);
});

test("look: a drawing goes on over the icon somebody else has changed by now", () => {
  const was: IconDef = { w: 1, h: 1, g: [box(0), box(20), box(40), box(60)] };
  const began = begun(was);
  const g = began.g as [Prim, Prim, Prim, Prim];
  // mine: the second moved, the third gone, one new
  const mine = numbered({ ...began, g: [g[0], movePrimBy(g[1], 0, 30), g[3], box(80)] });
  const moved = { ...box(20), y: 40 };
  // the others moved the first and the second: the first is theirs, the second mine
  const over = drawnOver(was, mine, { w: 1, h: 1, g: [box(5), box(25), box(40), box(60)] });
  assert.deepEqual(bare(over), [box(5), moved, box(60), box(80)]);
  assert.deepEqual(
    drawnOn({ w: 1, h: 1, g: [box(5), box(25), box(40), box(60)] }, over).g.map((p) => (p as { from?: number }).from),
    [0, 1, 3, undefined],
  );
  // one of theirs more, and the second gone: mine stays as a new shape
  const more = drawnOver(was, mine, { w: 1, h: 1, g: [box(0), box(40), box(60), box(10)] });
  assert.deepEqual(bare(more), [box(0), moved, box(60), box(80), box(10)]);
});

test("a parameter's new name goes into the texts of the icon that say it, and into no other word", () => {
  const text = (s: string): Prim => ({ t: "text", x: 50, y: 50, s });
  const icon: IconDef = { g: [text("k = {k}, {kk}, k"), text("{j}{k}"), { t: "rect", x: 0, y: 0, w: 10, h: 10 }] };
  const now = renamedIn(icon, new Map([["k", "gain"]]));
  assert.deepEqual(now.g, [text("k = {gain}, {kk}, k"), text("{j}{gain}"), icon.g[2]]);
});

test("the chosen shapes are the same ones once the drawing is read again (#615)", () => {
  const [a, b, c] = [10, 20, 30].map((x): Prim => ({ t: "rect", x, y: 0, w: 5, h: 5 }));
  const wide: Prim = { t: "rect", x: 20, y: 0, w: 50, h: 5 };
  assert.deepEqual(samePlaces([a!, b!], [c!, a!, b!], [0, 1]), [1, 2], "one comes before them");
  assert.deepEqual(samePlaces([a!, b!, c!], [a!, c!], [1, 2]), [1], "one is gone");
  assert.deepEqual(samePlaces([a!, b!, c!], [a!, wide, c!], [1]), [1], "changed where it is");
  assert.deepEqual(samePlaces([a!, a!], [a!, a!], [1]), [1], "two alike");
});
