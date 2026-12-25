// Focus mode's panels (Ctrl Shift F, View › Focus mode; paperboat-ui#67): the record the kit's useFocusMode
// collapses and restores, true while collapsed. Files and library (l), Simulate (r), the figure of the open run (f) and
// the Variables sheet, which
// floats over the model and has its own collapse key: focus mode shuts it too, and the same key opens it again
// (QA 0.4.0 N3). A focus mode remembered from before the sheet was in it leaves the sheet as it is.
import type { PanelsHidden } from "@paperboatlab/ui";

export type Cards = { l: boolean; r: boolean };
export const focusPanels = (hidden: Cards, sheet: boolean, figure: boolean): PanelsHidden => ({
  ...hidden,
  f: figure,
  sheet: !sheet,
});
export const fromFocusPanels = (p: PanelsHidden): { hidden: Cards; sheet: boolean; figure: boolean } => ({
  hidden: { l: !!p.l, r: !!p.r },
  figure: !!p.f,
  sheet: !p.sheet,
});
