// `/` on the canvas: the kit's floating search over the class library. Pick a part and it lands at the centre, or,
// with a wire selected, splices into that wire; the line under the list (the kit Search's preview) is the edit it
// will make, or why it can't. For a wire it opens beside it, so that the wire and its two parts stay in view.

import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Search, pageZoom, type SearchItem } from "@paperboatlab/ui";
import { partDrawn } from "../library/ClassArt.tsx";
import { indexRow, indexWords } from "../library/classIndex.ts";
import { allParts, isRead, type Parts } from "../library/found.ts";
import { partItems } from "../library/partItems.ts";
import type { OmcClient } from "../omc/omc.ts";

export type SplicePlan = { line: string; apply(): Promise<void> } | { why: string };

type Props = {
  omc: OmcClient;
  index: Parts;
  /** The open model: it goes into itself no more than a model that holds it. */
  model: string | undefined;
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
  return x < 0 ? undefined : { at: { x, y: top } };
}

export function QuickAdd({ omc, index, model, wire, plan, onPlace, onRefused, at, around, onClose }: Props) {
  const items = useMemo<SearchItem[]>(
    () =>
      partItems(
        allParts(index.names, index.found, model),
        (cls) => {
          void index
            .read(cls)
            .then(async () => {
              if (!wire) return onPlace(cls);
              const p = await plan(cls);
              return "apply" in p ? p.apply() : onRefused(p.why);
            })
            .catch((e: Error) => onRefused(e.message));
        },
        undefined,
        partDrawn(omc),
      ),
    [index, model, wire, plan, onPlace, onRefused, omc],
  );
  // beside the wire, or at the canvas's top, centred. In the viewport's px, as the kit's Search takes them: at interface
  // scale (CSS zoom) its box is z times as wide there
  const [place] = useState((): Place => {
    if (!at) return {};
    const z = pageZoom(),
      beside = around && besideWire(around, at, { width: window.innerWidth, height: window.innerHeight }, z);
    return beside ?? { at: { x: at.left + at.width / 2 - (WIDTH * z) / 2, y: at.top + at.height * 0.18 } };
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
      footer={wire ? (it) => it && <Splice key={it.id} omc={omc} cls={it.id} plan={plan} /> : undefined}
      onClose={onClose}
    />
  );
}

/** The splice the selected part makes, planned as it is selected. None for a part omc hasn't read: highlighting a row
 *  reads nothing. */
function Splice({
  omc,
  cls,
  plan,
}: {
  omc: OmcClient;
  cls: string;
  plan: (cls: string) => Promise<SplicePlan>;
}): ReactNode {
  const [p, setP] = useState<SplicePlan | null>(null);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    let live = true;
    isRead(omc, cls)
      .then((read) => (read ? plan(cls) : void (live && setUnread(true))))
      .then(
        (r) => live && r && setP(r),
        (e: Error) => live && setP({ why: e.message }),
      );
    return () => {
      live = false;
    };
  }, [omc, cls, plan]);
  if (unread) return null;
  return (
    <span data-testid="splice-line" className={p && "why" in p ? "refused" : undefined}>
      {p ? ("line" in p ? p.line : p.why) : "…"}
    </span>
  );
}
