// The graphics of a model's own Diagram: where each stands, by its corners or its points, and its name in the selection.

import type { ArtGraphic, StudioModel, Xy } from "./types.ts";

/** A graphic in the selection, beside the parts' names: by its place in the Diagram's list. */
export const drawingId = (at: number) => `drawing:${at}`;
export const drawingAt = (id: string): number | null => (id.startsWith("drawing:") ? Number(id.slice(8)) : null);

/** A text of the diagram as a reading of the class has it: its place in the list, its Modelica words, and itself. */
export type TextThere = { at: number; words: string; g: ArtGraphic };

/** The text `was`, in a later reading of the class: where it was while it says the same there, else where its words are
 *  now, else still at its place while the text there says the same or stands where it did (another moved or reworded
 *  it, or the class is laid out anew). Undefined where it isn't there, or no graphic can be changed by itself. */
export function textNow(
  { diagram, drawn }: Pick<StudioModel, "diagram" | "drawn">,
  was: TextThere,
): TextThere | undefined {
  if (!drawn) return;
  const found = drawn[was.at] === was.words ? was.at : drawn.indexOf(was.words);
  const at = found < 0 ? was.at : found;
  const g = (diagram ?? []).flatMap((layer) => layer.g).find((one) => one.at === at);
  const stands = (one: ArtGraphic) => `${one.origin} ${one.extent}`;
  if (g?.t !== "Text" || (found < 0 && g.text !== was.g.text && stands(g) !== stands(was.g))) return;
  return { at, words: drawn[at]!, g };
}

/** The two corners of a graphic's extent, or its points, as it has them itself: before its turn and its origin. */
export function pointsOf(g: ArtGraphic): Xy[] {
  if (g.points) return g.points;
  const [x1, y1, x2, y2] = g.extent ?? [0, 0, 0, 0];
  return [
    [x1, y1],
    [x2, y2],
  ];
}

/** `g` with other corners or points. */
export const withPoints = (g: ArtGraphic, p: Xy[]): ArtGraphic =>
  g.points ? { ...g, points: p } : { ...g, extent: [p[0]![0], p[0]![1], p[1]![0], p[1]![1]] };

const turned = ([x, y]: Xy, degrees: number): Xy => {
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [x * cos - y * sin, x * sin + y * cos];
};

/** A point of the graphic, on the diagram; and one of the diagram, as the graphic has it. */
export function onDiagram(g: ArtGraphic, p: Xy): Xy {
  const [x, y] = turned(p, g.rotation ?? 0);
  return [x + (g.origin?.[0] ?? 0), y + (g.origin?.[1] ?? 0)];
}
export const inGraphic = (g: ArtGraphic, [x, y]: Xy): Xy =>
  turned([x - (g.origin?.[0] ?? 0), y - (g.origin?.[1] ?? 0)], -(g.rotation ?? 0));

/** What a hand takes to give the graphic another size or shape: each corner of its extent, or each of its points. `to`:
 *  its points once that one is moved, null where nothing would be left of its width or height. */
export function gripsOf(g: ArtGraphic): { p: Xy; to(p: Xy): Xy[] | null }[] {
  const own = pointsOf(g);
  if (g.points) return own.map((p, i) => ({ p, to: (q) => own.map((one, j) => (i === j ? q : one)) }));
  const [a, b] = own as [Xy, Xy];
  return [0, 1].flatMap((i) =>
    [0, 1].map((j) => ({
      p: [own[i]![0], own[j]![1]] as Xy,
      to: ([x, y]: Xy) => {
        const [p, q]: [Xy, Xy] = [
          [i ? a[0] : x, j ? a[1] : y],
          [i ? x : b[0], j ? y : b[1]],
        ];
        return Math.abs(p[0] - q[0]) < 1 || Math.abs(p[1] - q[1]) < 1 ? null : [p, q];
      },
    })),
  );
}

/** The box round the graphic on the diagram, in its units: left, top (y up), width and height. */
export function boxOf(g: ArtGraphic): { x: number; y: number; w: number; h: number } {
  const all = gripsOf(g).map(({ p }) => onDiagram(g, p));
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.max(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: y - Math.min(...ys) };
}
