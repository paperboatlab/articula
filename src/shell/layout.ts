// The cards' layout: which are hidden (the Panels key, Ctrl B / Ctrl Alt B) and Simulate's width, kept between
// visits; the row as the window has room for it (the kit's usePanelFit), and Focus mode.
import { readStored, SLIM_WIDTH, useFocusMode, usePanelFit, usePanelWidth, writeStored } from "@paperboatlab/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SHEET_W, sheetOver } from "../variables/index.tsx";
import type { Side } from "./commands.ts";
import { FILES_W } from "./Rail.tsx";
import { focusPanels, fromFocusPanels } from "./focusPanels.ts";
import { PANELS } from "./TopBar.tsx";

// The stage's minimum width: in a narrower window Files, Simulate and the Variables sheet fold to their slim bars (the
// kit's usePanelFit), Simulate kept longest; what else the row takes: the bay's edges and padding (2 + 2 × 14) and the
// gutter before Simulate (14). The sheet lies over Simulate while Simulate is docked, taking no room of its own
// (`floats`) but Simulate's width at least (`sheetOver`); once Simulate folds or is hidden it takes its own (QA A1).
export const STAGE_MIN = 420;
const GUTTER = 14;
const ROW_FIXED = 2 + 2 * GUTTER + GUTTER;
/** The figure of the open run, beside the stage: the least it is dragged to. */
export const FIGURE_MIN = 320;
export const SIMULATE_W = 380;
/** The width it has at first: 45% of what the cards leave the stage and it, and the stage keeps its minimum. `files` and
 *  `simulate`: how wide those are; where the figure doesn't fit beside both, Files folds. */
export function firstFigureWidth(window: number, files: number, simulate: number): number {
  const beside = (files: number) => window - ROW_FIXED - GUTTER - files - simulate - SLIM_WIDTH;
  const room = beside(files) < STAGE_MIN + FIGURE_MIN ? beside(SLIM_WIDTH) : beside(files);
  return Math.round(Math.max(FIGURE_MIN, Math.min(900, room * 0.45, room - STAGE_MIN)));
}
const isNumber = (v: unknown): v is number => typeof v === "number";

const isHidden = (v: unknown): v is Record<Side, boolean> =>
  !!v && typeof v === "object" && PANELS.every((p) => typeof (v as Record<string, unknown>)[p.side] === "boolean");

export function useLayout() {
  const [sheet, setSheet] = useState(false);
  // which cards are hidden (the Panels key, Ctrl B / Ctrl Alt B), kept between visits
  const [hidden, setHidden] = useState<Record<Side, boolean>>(
    () => readStored("articula.panels", isHidden) ?? { l: false, r: false },
  );
  useEffect(() => writeStored("articula.panels", hidden), [hidden]);
  // The right card's width, dragged on the gutter beside it (double-click: back to 380).
  const [simWidth, setSimWidth] = useState(() => readStored("articula.simWidth", isNumber) ?? SIMULATE_W);
  useEffect(() => writeStored("articula.simWidth", simWidth), [simWidth]);
  // Files' and the sheet's widths, dragged on their inner edge (the kit's Panel `onWidth`): kept in the browser, held
  // to the window, and what the fit counts
  const [filesW, setFilesW] = usePanelWidth("articula.files", FILES_W, { mainMin: STAGE_MIN });
  const [sheetW, setSheetW] = usePanelWidth("articula.sheet", SHEET_W, { mainMin: STAGE_MIN });
  const figureWidth = () =>
    firstFigureWidth(window.innerWidth, hidden.l ? SLIM_WIDTH : filesW, hidden.r ? SLIM_WIDTH : simWidth);
  const [figureW, setFigureW] = useState(() => readStored("articula.figure", isNumber) ?? figureWidth());
  useEffect(() => writeStored("articula.figure", figureW), [figureW]);
  // it is there while a run is open (Simulate says so), and folds to its slim bar as the cards do; not kept
  const [figure, setFigure] = useState(false);
  const [figureFolded, setFigureFolded] = useState(false);
  // what brought it out last was done in Simulate's list (`bringFigure`): Simulate then counts as opened after it
  const beside = useRef(false);
  const [asked, setAsked] = useState(0);
  // the cards as laid out: those the window has no room for folded, one opened again lying over the stage
  const cards = useMemo(() => ({ ...hidden, v: !sheet, f: figureFolded }), [hidden, sheet, figureFolded]);
  const fit = usePanelFit({
    hidden: cards,
    onHidden: (h) => {
      setHidden({ l: !!h.l, r: !!h.r });
      setSheet(!h.v);
      setFigureFolded(!!h.f);
    },
    main: STAGE_MIN,
    fixed: ROW_FIXED + (figure ? GUTTER : 0),
    panels: {
      l: filesW,
      r: sheet ? Math.max(simWidth, sheetOver(sheetW)) : simWidth,
      v: sheetW,
      ...(figure ? { f: figureW } : {}),
    },
    floats: { v: "r" },
  });
  const laid = fit.hidden as Record<Side | "v" | "f", boolean>;
  // opened as any card is: where there isn't room for all, the others make room for it
  useLayoutEffect(() => {
    if (!figure) return;
    fit.set(beside.current ? "r" : "f", false);
    beside.current = false;
  }, [figure]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The figure comes out. `inList`: for a tick or a run added in Simulate's list, or a run that ends while somebody
   *  types there; Simulate then stays where it is, and the figure stays folded where both don't fit. */
  const bringFigure = (inList: boolean) => {
    beside.current = inList;
    if (!inList) return fit.set("f", false);
    setFigureFolded(false);
    setAsked((n) => n + 1);
  };
  useLayoutEffect(() => {
    if (!asked) return;
    fit.set("r", false);
    if (figure) beside.current = false; // it is there already
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // the sheet, over a docked Simulate, takes no room of its own: it may reach as far as Simulate could
  const simRoom = fit.panel("r").roomWidth;
  const sheetRoom = fit.panel("v").roomWidth ?? (simRoom === undefined ? undefined : simRoom - sheetOver(0));
  const toggle = fit.toggle; // a side panel shown or hidden (`hide`), or the other way round
  // Focus mode (Ctrl Shift F, View › Focus mode; paperboat-ui#67): Files and library, the figure, Simulate and the
  // Variables sheet collapse, the model stays; the same key opens them again as they were (Simulate's width is kept
  // while collapsed)
  const focusMode = useFocusMode({
    hidden: focusPanels(hidden, sheet, figureFolded),
    remember: "articula.focus",
    onHidden: (h) => {
      const p = fromFocusPanels(h);
      setHidden(p.hidden);
      setSheet(p.sheet);
      setFigureFolded(p.figure);
    },
  });
  const side = fit.shown("r");
  const setSide = (f: (shown: boolean) => boolean) => toggle("r", !f(side));
  return {
    bringFigure,
    figure,
    figureW,
    figureWidth,
    fit,
    filesW,
    focusMode,
    laid,
    setFigure,
    setFigureW,
    setFilesW,
    setHidden,
    setSheetW,
    setSide,
    setSimWidth,
    sheet,
    sheetRoom,
    sheetW,
    side,
    simWidth,
    toggle,
  };
}
