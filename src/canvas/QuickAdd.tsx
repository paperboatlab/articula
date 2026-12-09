// `/` on the canvas: the kit's floating search over the class library. Pick a part and it lands at the centre, or,
// with a wire selected, splices into that wire; the line under the list (the kit Search's preview) is the edit it
// will make, or why it can't.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search, pageZoom, type SearchItem } from "@paperboatlab/ui";

export type SplicePlan = { line: string; apply(): Promise<void> } | { why: string };

type Props = {
  names: string[];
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

export function QuickAdd({ names, wire, plan, onPlace, onRefused, at, onClose }: Props) {
  const items = useMemo<SearchItem[]>(
    () =>
      names.map((n) => {
        const dot = n.lastIndexOf(".");
        return {
          id: n,
          label: n.slice(dot + 1),
          detail: n.slice(0, dot),
          group: "Parts",
          run: () => {
            if (!wire) return onPlace(n);
            void plan(n).then(
              (p) => ("apply" in p ? p.apply() : onRefused(p.why)),
              (e: Error) => onRefused(e.message),
            );
          },
        };
      }),
    [names, wire, plan, onPlace, onRefused],
  );
  // at the canvas's top, centred, in the page's own px (CSS zoom at interface scale)
  const z = pageZoom(),
    place = at && { x: (at.left + at.width / 2 - 200) / z, y: (at.top + at.height * 0.18) / z };
  return (
    <Search
      items={items}
      at={place}
      limit={12}
      action={wire ? "insert" : "add"}
      placeholder={wire ? `Insert into ${wire}…` : names.length ? "Add a part…" : "Reading the library…"}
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
