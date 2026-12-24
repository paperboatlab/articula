// `/` on the canvas: the kit's floating search over the class library. Pick a part and it lands at the centre, or,
// with a wire selected, splices into that wire; the line under the list (the kit Search's preview) is the edit it
// will make, or why it can't.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search, pageZoom, type SearchItem } from "@paperboatlab/ui";
import { type ClassIndex, indexRow, indexWords } from "../library/classIndex.ts";
import { partItems } from "../library/partItems.ts";

export type SplicePlan = { line: string; apply(): Promise<void> } | { why: string };

type Props = {
  index: ClassIndex;
  /** The selected wire, as "R1.n - L1.p", when there is one. */
  wire?: string;
  plan(cls: string): Promise<SplicePlan>;
  onPlace(cls: string): void;
  /** A splice that can't be made: why, said. */
  onRefused(why: string): void;
  /** Where it opens: the canvas, in the viewport. */
  at: DOMRect | undefined;
  onClose(): void;
};

export function QuickAdd({ index, wire, plan, onPlace, onRefused, at, onClose }: Props) {
  const items = useMemo<SearchItem[]>(
    () =>
      partItems(index.names, (cls) => {
        if (!wire) return onPlace(cls);
        void plan(cls).then(
          (p) => ("apply" in p ? p.apply() : onRefused(p.why)),
          (e: Error) => onRefused(e.message),
        );
      }),
    [index.names, wire, plan, onPlace, onRefused],
  );
  // at the canvas's top, centred, in the page's own px (CSS zoom at interface scale)
  const z = pageZoom(),
    place = at && { x: (at.left + at.width / 2 - 200) / z, y: (at.top + at.height * 0.18) / z };
  return (
    <Search
      items={items}
      app="articula"
      at={place}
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
