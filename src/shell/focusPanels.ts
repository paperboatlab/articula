// Focus mode's panels (Ctrl Shift Enter, View › Focus mode; paperboat-ui#67): the record the kit's useFocusMode
// collapses and restores, true while collapsed. Files and library (l) and Simulate (r).
import type { PanelsHidden } from "@paperboatlab/ui";

export type Cards = { l: boolean; r: boolean };
export const focusPanels = (hidden: Cards, _sheet: boolean): PanelsHidden => ({ ...hidden });
export const fromFocusPanels = (p: PanelsHidden): { hidden: Cards; sheet?: boolean } => ({ hidden: { l: !!p.l, r: !!p.r } });
