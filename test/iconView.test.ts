import assert from "node:assert/strict";
import { test } from "node:test";
import type { IconDef } from "@paperboatlab/ui/canvas";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IconArt } from "../src/icon/art.tsx";
import { IconEditorProvider } from "../src/icon/editor.tsx";
import { Preview } from "../src/icon/IconPanel.tsx";
import { IconView } from "../src/icon/IconView.tsx";
import { type ArtGraphic, type StudioApi, StudioContext } from "../src/model/types.ts";
import { plateExtent } from "../src/store/read.ts";
import { primBounds, primFromDrag, resizePrim } from "../src/icon/look.ts";

test("a drag draws the shape's box, snapped by the caller", () => {
  assert.deepEqual(primFromDrag("rect", [10, 10], [50, 40]), { t: "rect", x: 10, y: 10, w: 40, h: 30, corner: "0" });
  assert.deepEqual(primFromDrag("ellipse", [60, 70], [20, 30]), { t: "ellipse", x: 20, y: 30, w: 40, h: 40 });
  assert.deepEqual(primFromDrag("line", [5, 5], [95, 95]), {
    t: "line",
    p: [
      [5, 5],
      [95, 95],
    ],
  });
  assert.equal(primFromDrag("poly", [10, 10], [30, 30]).t, "poly");
});

test("a click adds the default shape instead of a zero-size one", () => {
  assert.equal(primFromDrag("rect", [50, 50], [50, 50]).t, "rect");
  assert.deepEqual(primFromDrag("rect", [50, 50], [50, 50]), { t: "rect", x: 20, y: 25, w: 60, h: 50, corner: "0" });
  const text = primFromDrag("text", [20, 75], [20, 75]);
  assert.deepEqual(text.t === "text" && [text.x, text.y], [20, 75], "a text where it was clicked");
});

test("a text is as high and in the same font in the Icon view as on the diagram", () => {
  const read = (svg: string) => {
    const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!.map(Number);
    const text = /<text [^>]*>/.exec(svg)![0];
    const font = /font-family[:=]"?([^";]+)/.exec(text)![1];
    return { w, h, size: Number(/font-size="([\d.]+)"/.exec(text)![1]), font };
  };
  for (const [plate, size, font] of [
    [{}, 12, "sans"],
    [{}, 30, "mono"],
    [{ w: 2 }, 15, "sans"],
    [{ h: 2 }, 15, "sans"],
  ] as const) {
    const icon: IconDef = { ...plate, g: [{ t: "text", x: 50, y: 50, s: "Tank", size, font }] };
    const extent = plateExtent(icon);
    const model = { name: "Lab.Tank", components: [], connections: [], params: [], entries: [], connectors: {}, icon };
    const view = read(
      renderToStaticMarkup(
        createElement(
          StudioContext.Provider,
          { value: { model, selection: [] } as unknown as StudioApi },
          createElement(IconEditorProvider, { failed: () => undefined }, createElement(IconView)),
        ),
      ),
    );
    // what the save writes of it, as the diagram gets it back
    const g: ArtGraphic = { t: "Text", extent: [-80, -20, 80, 20], text: "Tank", fontSize: size };
    const art = [{ extent, g: [font === "mono" ? { ...g, font } : g] }];
    const svg = renderToStaticMarkup(createElement(IconArt, { art, icon, params: {} }));
    const drawn = read(svg);
    const pixels = drawn.size * Number(/scale\(([\d.]+)\) translate/.exec(svg)![1]);
    const inside = Math.max(drawn.w, drawn.h) - 16; // of the plate: the long side of the view
    assert.ok(
      Math.abs((view.size / Math.max(view.w, view.h)) * inside - pixels) < 0.02,
      `${JSON.stringify(plate)} ${size}`,
    );
    assert.equal(view.font, drawn.font);
  }
});

test("a shape is where the diagram draws it in the Icon view and the preview, and a circle is round in all three", () => {
  for (const [plate, own] of [[{}], [{ w: 2 }], [{ h: 2 }], [{ w: 2 }, [-100, -100, 100, 100]]] as const) {
    const extent = own ? ([...own] as [number, number, number, number]) : plateExtent(plate);
    const [x1, y1, x2, y2] = extent;
    // 60 units high and wide, up and left of the middle, on the grid of 0 to 100
    const [w, h] = [6000 / (x2 - x1), 6000 / (y2 - y1)];
    const icon: IconDef = { ...plate, g: [{ t: "ellipse", x: 10, y: 20, w, h }] };
    const model = { name: "Lab.Tank", components: [], connections: [], params: [], entries: [], connectors: {}, icon };
    const shown = (view: typeof IconView | typeof Preview) => {
      const svg = renderToStaticMarkup(
        createElement(
          StudioContext.Provider,
          { value: { model: { ...model, iconExtent: own && extent }, selection: [] } as unknown as StudioApi },
          createElement(IconEditorProvider, { failed: () => undefined }, createElement(view)),
        ),
      );
      return ellipseOf(svg);
    };
    const [left, top] = [x1 + (x2 - x1) / 10, y2 - (y2 - y1) / 5];
    const g: ArtGraphic = { t: "Ellipse", extent: [left, top - 60, left + 60, top] };
    const svg = renderToStaticMarkup(createElement(IconArt, { art: [{ extent, g: [g] }], icon, params: {} }));
    const scale = Number(/scale\(([\d.]+)\) translate/.exec(svg)![1]);
    const { size, at } = ellipseOf(svg);
    // on the diagram from the plate's middle, in pixels
    const there = [...at.map((n) => n * scale), size[0]! * scale, size[1]! * scale];
    assert.ok(Math.abs(there[2]! - there[3]!) < 0.01, "a circle on the diagram");
    const preview = shown(Preview);
    const view = shown(IconView);
    const pixels = (Math.max(preview.box[0]!, preview.box[1]!) - 16) / 100; // of the view's long side of 100
    for (const [name, one, px] of [
      ["the preview", preview, 1],
      ["the view", view, pixels],
    ] as const) {
      const here = [one.at[0]! - one.box[0]! / 2, one.at[1]! - one.box[1]! / 2, ...one.size].map((n) => n * px);
      for (const [i, n] of here.entries())
        assert.ok(Math.abs(n - there[i]!) < 0.03, `${name} of ${JSON.stringify([plate, own])}: ${here}, not ${there}`);
    }
  }
});

/** The first ellipse of `svg`: its middle and its two radii, and the size of the picture. */
function ellipseOf(svg: string) {
  const tag = /<ellipse [^>]*>/.exec(svg)![0];
  const of = (key: string) => Number(new RegExp(` ${key}="(-?[\\d.]+)"`).exec(tag)![1]);
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"[^>]*>(?:(?!<svg).)*<ellipse /s.exec(svg)!.slice(1, 3).map(Number);
  return { at: [of("cx"), of("cy")], size: [of("rx"), of("ry")], box };
}

test("a corner handle resizes the box, never below five units", () => {
  const rect = { t: "rect" as const, x: 20, y: 20, w: 40, h: 40, corner: "0" as const };
  assert.deepEqual(resizePrim(rect, "se", [80, 80]), { t: "rect", x: 20, y: 20, w: 60, h: 60, corner: "0" });
  assert.deepEqual(resizePrim(rect, "nw", [10, 10]), { t: "rect", x: 10, y: 10, w: 50, h: 50, corner: "0" });
  const narrow = resizePrim(rect, "ne", [20, 0]);
  assert.equal(narrow.t === "rect" ? narrow.w : 0, 5);
});

test("the selection box wraps each primitive kind", () => {
  assert.deepEqual(primBounds({ t: "rect", x: 20, y: 20, w: 40, h: 40 }), { x: 18, y: 18, w: 44, h: 44 });
  const line = primBounds({
    t: "line",
    p: [
      [10, 10],
      [50, 50],
    ],
  });
  assert.deepEqual(line, { x: 7, y: 7, w: 46, h: 46 });
  assert.equal(primBounds({ t: "text", x: 50, y: 50, s: "x" }).w, 28);
});

test("the preview at the foot draws a text as the diagram does: as high, and with the parameter's value", () => {
  const icon: IconDef = {
    g: [
      { t: "text", x: 50, y: 30, s: "A = {A}", size: 30 },
      { t: "text", x: 50, y: 70, s: "small, 5 %", size: 12 },
      { t: "text", x: 50, y: 90, s: "{name} {gone}" },
    ],
  };
  const params = [{ id: "A", type: "number", default: 2 }];
  const model = { name: "Lab.Tank", components: [], connections: [], params, entries: [], connectors: {}, icon };
  const svg = renderToStaticMarkup(
    createElement(
      StudioContext.Provider,
      { value: { model, selection: [] } as unknown as StudioApi },
      createElement(IconEditorProvider, { failed: () => undefined }, createElement(Preview)),
    ),
  );
  const drawn = [...svg.matchAll(/<text [^>]*font-size="([\d.]+)"[^>]*>([^<]*)/g)].map((m) => [Number(m[1]), m[2]]);
  // on the diagram: the same two texts as the save writes them, in pixels of the plate
  const text = (y: number, text: string, fontSize: number): ArtGraphic => ({
    ...{ t: "Text", extent: [-80, y - 20, 80, y + 20], text, fontSize },
  });
  const art = [{ extent: plateExtent(icon), g: [text(40, "A = %A", 30), text(-40, "small, 5 %%", 12)] }];
  const diagram = renderToStaticMarkup(createElement(IconArt, { art, icon, params: { A: "2" } }));
  const scale = Number(/scale\(([\d.]+)\) translate/.exec(diagram)![1]);
  const there = [...diagram.matchAll(/<text [^>]*font-size="([\d.]+)"[^>]*>([^<]*)/g)];
  assert.deepEqual(
    drawn.map(([, words]) => words),
    [...there.map((m) => m[2]), "", ...there.map((m) => m[2]), ""],
    "light, then dark; a text whose parameter has no value stays away",
  );
  for (const [i, m] of there.entries())
    assert.ok(Math.abs((drawn[i]![0] as number) - Number(m[1]) * scale) < 0.02, m[2]);
});
