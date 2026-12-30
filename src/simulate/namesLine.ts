// A small Board card's names are one line in its plot's top margin. Those with no room wait at its end as "and 2 more";
// under the pointer, or with the keyboard in it, the line opens over the drawing with them all (styles.css).
import { pageZoom } from "@paperboatlab/ui";
import { type RefObject, useLayoutEffect, useState } from "react";

/** How many names the closed line shows, and whether the runs' marks fit after them. */
export type Fit = { names: number; runs: boolean };
const ALL: Fit = { names: Number.POSITIVE_INFINITY, runs: true };

/** A part's width on the closed line, whole: the first name may be cut to fit, and its cut part counts. */
const whole = (part: HTMLElement) => {
  const name = part.querySelector("b");
  return part.offsetWidth + (name ? name.scrollWidth - name.clientWidth : 0);
};

/** Measures `line`, the names over the plot in `box`, on a small card (`on`); `look` says what it holds, `units` whether
 *  a plotted variable has a unit. */
export function useNamesLine(
  box: RefObject<HTMLElement | null>,
  line: RefObject<HTMLElement | null>,
  on: boolean,
  look: string,
  units: boolean,
): Fit {
  const [fit, setFit] = useState(ALL);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `look` says what the line holds
  useLayoutEffect(() => {
    const el = line.current;
    if (!on || !el) return;
    const measure = () => {
      // an open line has its × and + and every name: the closed one is measured
      if (el.matches(":hover, :focus-within")) return;
      const parts = (s: string) => [...el.querySelectorAll<HTMLElement>(s)];
      const names = parts(":scope > .chip:not(.add)").map(whole);
      const [more = 0] = parts(":scope > .chips-more").map((m) => m.offsetWidth);
      const runs = parts(":scope > .chips-run").map((r) => r.offsetWidth);
      const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
      const wide = (widths: number[]) => widths.reduce((sum, w) => sum + w + gap, -gap);
      const room = el.clientWidth + 0.5;
      let shown = names.length;
      if (wide(names) > room) {
        // one name stands whatever its length, cut where it has to be
        shown = 1;
        while (shown < names.length - 1 && wide([...names.slice(0, shown + 1), more]) <= room) shown++;
      }
      const used = shown < names.length ? [...names.slice(0, shown), more] : names;
      const next = { names: shown, runs: !runs.length || wide([...used, ...runs]) <= room };
      setFit((was) => (was.names === next.names && was.runs === next.runs ? was : next));
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    // closed again with as many rows as it had open, its size says nothing
    const after = () => requestAnimationFrame(measure);
    el.addEventListener("pointerleave", after);
    el.addEventListener("focusout", after);
    return () => {
      sizes.disconnect();
      el.removeEventListener("pointerleave", after);
      el.removeEventListener("focusout", after);
    };
  }, [line, on, look]);

  // The line stands over the drawing. A unit is written beside its top, at the left of the y axis: with one, the line
  // begins where the drawing does. It ends there too where there is a y axis at the right.
  useLayoutEffect(() => {
    const root = box.current,
      el = line.current;
    if (!on || !root || !el) return;
    let over: Element | null = null;
    const place = () => {
      if (!over) return;
      const all = root.getBoundingClientRect(),
        drawing = over.getBoundingClientRect(),
        k = pageZoom();
      const right = (all.right - drawing.right) / k;
      el.style.setProperty("--over-left", `${units ? (drawing.left - all.left) / k : 4}px`);
      // less than an axis takes (44 px) is the room after the x axis for its unit: the line may use it
      el.style.setProperty("--over-right", `${right > 42 ? right : 4}px`);
    };
    const sizes = new ResizeObserver(place);
    const find = () => {
      const now = root.querySelector(".u-over");
      if (now === over) return;
      sizes.disconnect();
      over = now;
      if (over) sizes.observe(over);
      place();
    };
    const tree = new MutationObserver(find);
    tree.observe(root, { childList: true, subtree: true });
    find();
    return () => {
      tree.disconnect();
      sizes.disconnect();
    };
  }, [box, line, on, units]);

  return on ? fit : ALL;
}
