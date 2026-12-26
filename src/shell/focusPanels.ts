// Focus mode's panels (Ctrl Shift F, View › Focus mode; paperboat-ui#67): the record the kit's useFocusMode
// collapses and restores, true while collapsed. Files and library (l), Simulate (r) and the figure of the open run (f).
import type { PanelsHidden } from "@paperboatlab/ui";

export type Cards = { l: boolean; r: boolean };
export const focusPanels = (hidden: Cards, figure: boolean): PanelsHidden => ({ ...hidden, f: figure });
export const fromFocusPanels = (p: PanelsHidden): { hidden: Cards; figure: boolean } => ({
  hidden: { l: !!p.l, r: !!p.r },
  figure: !!p.f,
});
