// The cards' layout: which are hidden (the Panels key, Ctrl B / Ctrl Alt B) and Simulate's width, kept between
// visits; the row as the window has room for it (the kit's usePanelFit), and Focus mode.
import { pageZoom, readStored, useFocusMode, usePanelFit, usePanelWidth, writeStored } from "@paperboatlab/ui";
import { useEffect, useMemo, useState } from "react";
import { SHEET_W, SLIM, sheetOver } from "../variables/index.tsx";
import type { Side } from "./commands.ts";
import { FILES_W } from "./Rail.tsx";
import { focusPanels, fromFocusPanels } from "./focusPanels.ts";
import { PANELS } from "./TopBar.tsx";

// The stage's minimum width: in a narrower window Files, Simulate and the Variables sheet fold to their slim bars (the
// kit's usePanelFit), Simulate kept longest; what else the row takes: the bay's edges and padding (2 + 2 × 14) and the
// gutter before Simulate (14). The sheet lies over Simulate while Simulate is docked, taking no room of its own
// (`floats`) but Simulate's width at least (`sheetOver`); once Simulate folds or is hidden it takes its own (QA A1).
export const STAGE_MIN = 420;
const ROW_FIXED = 2 + 2 * 14 + 14;

const isHidden = (v: unknown): v is Record<Side, boolean> =>
  !!v && typeof v === "object" && PANELS.every((p) => typeof (v as Record<string, unknown>)[p.side] === "boolean");

/** How wide each card may be dragged: what the other two leave of `room` (the window less the stage's minimum and the
 *  row's edges), counted as the kit's fit counts them, so a drag stops there and never folds a card (articula#415). The
 *  sheet, over a docked Simulate, may reach as far as Simulate could. A card laid over the stage has no such limit. */
export function widestFit(
  room: number,
  laid: Record<Side | "v", boolean>,
  overlay: string | null,
  open: Record<Side | "v", number>,
) {
  const taken = (id: Side | "v") => (laid[id] ? SLIM : open[id]);
  const max = (id: Side | "v", left: number) => (overlay === id ? undefined : Math.floor(left));
  return {
    l: max("l", room - taken("r") - (laid.r ? taken("v") : SLIM)),
    r: max("r", room - taken("l") - SLIM),
    v: max("v", laid.r ? room - taken("l") - SLIM : room - taken("l") - sheetOver(0)),
  };
}

export function useLayout() {
  const [sheet, setSheet] = useState(false);
  // which cards are hidden (the Panels key, Ctrl B / Ctrl Alt B), kept between visits
  const [hidden, setHidden] = useState<Record<Side, boolean>>(
    () => readStored("articula.panels", isHidden) ?? { l: false, r: false },
  );
  useEffect(() => writeStored("articula.panels", hidden), [hidden]);
  // The right card's width, dragged on the gutter beside it (double-click: back to 420).
  const [simWidth, setSimWidth] = useState(
    () => readStored("articula.simWidth", (v): v is number => typeof v === "number") ?? 420,
  );
  useEffect(() => writeStored("articula.simWidth", simWidth), [simWidth]);
  // Files' and the sheet's widths, dragged on their inner edge (the kit's Panel `onWidth`): kept in the browser, held
  // to the window, and what the fit counts
  const [filesW, setFilesW] = usePanelWidth("articula.files", FILES_W, { mainMin: STAGE_MIN });
  const [sheetW, setSheetW] = usePanelWidth("articula.sheet", SHEET_W, { mainMin: STAGE_MIN });
  // the cards as laid out: those the window has no room for folded, one opened again lying over the stage
  const cards = useMemo(() => ({ ...hidden, v: !sheet }), [hidden, sheet]);
  const fit = usePanelFit({
    hidden: cards,
    onHidden: (h) => {
      setHidden({ l: !!h.l, r: !!h.r });
      setSheet(!h.v);
    },
    main: STAGE_MIN,
    fixed: ROW_FIXED,
    panels: { l: filesW, r: sheet ? Math.max(simWidth, sheetOver(sheetW)) : simWidth, v: sheetW },
    floats: { v: "r" },
  });
  const laid = fit.hidden as Record<Side | "v", boolean>;
  // read as it renders: the fit renders it again when the window changes
  const widest = widestFit(window.innerWidth / pageZoom() - ROW_FIXED - STAGE_MIN, laid, fit.overlay, {
    l: filesW,
    r: sheet ? Math.max(simWidth, sheetOver(sheetW)) : simWidth,
    v: sheetW,
  });
  const toggle = fit.toggle; // a side panel shown or hidden (`hide`), or the other way round
  // Focus mode (Ctrl Shift F, View › Focus mode; paperboat-ui#67): Files and library, Source, Simulate and the Variables sheet collapse, the
  // model stays; the same key opens them again as they were (Simulate's width is kept while collapsed)
  const focusMode = useFocusMode({
    hidden: focusPanels(hidden, sheet),
    remember: "articula.focus",
    onHidden: (h) => {
      const p = fromFocusPanels(h);
      setHidden(p.hidden);
      setSheet(p.sheet);
    },
  });
  const side = fit.shown("r");
  const setSide = (f: (shown: boolean) => boolean) => toggle("r", !f(side));
  return {
    fit,
    filesW,
    focusMode,
    laid,
    setFilesW,
    setHidden,
    setSheetW,
    setSide,
    setSimWidth,
    sheet,
    sheetW,
    side,
    simWidth,
    toggle,
    widest,
  };
}
