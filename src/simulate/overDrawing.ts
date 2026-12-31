// Where a small Board card's line of names lies: over the top of its plot's drawing. The line itself (one line, "and 2
// more", opened under the pointer) is the kit's NamesLine.
import { pageZoom } from "@paperboatlab/ui";
import { type RefObject, useLayoutEffect } from "react";

/** Sets `--over-left` and `--over-right` on `over`, round the line, from the drawing in `box`, on a small card (`on`);
 *  `units` whether a plotted variable has a unit. */
export function useOverDrawing(
  box: RefObject<HTMLElement | null>,
  line: RefObject<HTMLElement | null>,
  on: boolean,
  units: boolean,
) {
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
}
