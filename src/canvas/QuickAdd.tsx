// `/` on the canvas: the kit's floating search over the class library. Pick a part and it lands at the centre, or,
// with a wire selected, splices into that wire; the line under the list (the kit Search's preview) is the edit it
// will make, or why it can't. For a wire it opens beside it, so that the wire and its two parts stay in view.

import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Search, pageZoom, type SearchItem } from "@paperboatlab/ui";
import { partDrawn } from "../library/ClassArt.tsx";
import { type ClassIndex, indexRow, indexWords } from "../library/classIndex.ts";
import { partItems } from "../library/partItems.ts";
import type { OmcClient } from "../omc/omc.ts";

export type SplicePlan = { line: string; apply(): Promise<void> } | { why: string };

type Props = {
  omc: OmcClient;
  index: ClassIndex;
  /** The selected wire, as "R1.n - L1.p", when there is one. */
  wire?: string;
  plan(cls: string): Promise<SplicePlan>;
  onPlace(cls: string): void;
  /** A splice that can't be made: why, said. */
  onRefused(why: string): void;
  /** Where it opens: the canvas, in the viewport. */
  at: DOMRect | undefined;
  /** The selected wire and its two parts, in the viewport. */
  around?: Rect;
  onClose(): void;
};

type Place = Pick<ComponentProps<typeof Search>, "at" | "line">;
type Rect = { left: number; top: number; right: number; bottom: number };
/** The kit's box is this wide, at interface scale 1; with less height than this its list shows too few parts. */
const WIDTH = 400,
  LOW = 300,
  GAP = 8;
/** Where the search stands beside `around`: under it or over it, as the kit does at a line of text; at its right or
 *  left when both are too low. Undefined with no room anywhere, or when nothing of it shows in the canvas. */
export function besideWire(
  around: Rect,
  canvas: Rect,
  view: { width: number; height: number },
  z: number,
): Place | undefined {
  const top = Math.max(around.top, canvas.top) - GAP,
    bottom = Math.min(around.bottom, canvas.bottom) + GAP,
    left = Math.max(around.left, canvas.left) - GAP,
    right = Math.min(around.right, canvas.right) + GAP;
  if (bottom - top <= 2 * GAP || right - left <= 2 * GAP) return undefined;
  if (Math.max(top, view.height - bottom) >= LOW * z)
    return { line: { top, bottom, left: Math.max(canvas.left + GAP, (left + right - WIDTH * z) / 2) } };
  const x = view.width - right >= (WIDTH + 2 * GAP) * z ? right : left - WIDTH * z;
  return x < 0 ? undefined : { at: { x: x / z, y: top / z } };
}

export function QuickAdd({ omc, index, wire, plan, onPlace, onRefused, at, around, onClose }: Props) {
  const items = useMemo<SearchItem[]>(
    () =>
      partItems(
        index.names,
        (cls) => {
          if (!wire) return onPlace(cls);
          void plan(cls).then(
            (p) => ("apply" in p ? p.apply() : onRefused(p.why)),
            (e: Error) => onRefused(e.message),
          );
        },
        undefined,
        partDrawn(omc),
      ),
    [index.names, wire, plan, onPlace, onRefused, omc],
  );
  // beside the wire, or at the canvas's top, centred, in the page's own px (CSS zoom at interface scale)
  const [place] = useState((): Place => {
    if (!at) return {};
    const z = pageZoom(),
      beside = around && besideWire(around, at, { width: window.innerWidth, height: window.innerHeight }, z);
    return beside ?? { at: { x: (at.left + at.width / 2) / z - WIDTH / 2, y: (at.top + at.height * 0.18) / z } };
  });
  return (
    <Search
      items={items}
      app="articula"
      {...place}
      limit={12}
      action={wire ? "insert" : "add"}
      placeholder={wire ? `Insert into ${wire}…` : "Add a part…"}
      empty={indexWords(index)?.[0]}
      extra={() => indexRow(index)}
      footer={wire ? (it) => it && <Splice key={it.id} cls={it.id} plan={plan} /> : undefined}
      onClose={onClose}
    />
  );
}

/** The splice the selected part makes, planned as it is selected. */
function Splice({ cls, plan }: { cls: string; plan: (cls: string) => Promise<SplicePlan> }): ReactNode {
  const [p, setP] = useState<SplicePlan | null>(null);
  useEffect(() => {
    let live = true;
    plan(cls).then(
      (r) => live && setP(r),
      (e: Error) => live && setP({ why: e.message }),
    );
    return () => {
      live = false;
    };
  }, [cls, plan]);
  return (
    <span data-testid="splice-line" className={p && "why" in p ? "refused" : undefined}>
      {p ? ("line" in p ? p.line : p.why) : "…"}
    </span>
  );
}
