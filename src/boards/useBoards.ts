// The Boards of the open folder or hub in Articula's window (articula#653): the kit's (useFolderBoards) on Articula's
// server, with the runs that the server keeps. A card without a pin shows its model's newest run; one that is pinned, as
// each is that was dropped, keeps a copy of its runs' curves beside the Board, so it stays when the runs are gone.
import { commandKey, dialogOpen } from "@paperboatlab/ui";
import { type FolderBoardsOptions, textBoards, useFolderBoards } from "@paperboatlab/ui/board";
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeptRuns, OmcClient } from "../omc/omc.ts";
import type { About, Curves, Plot } from "../simulate/plots.ts";
import {
  type BoardCard,
  BOARDS,
  CARDS,
  copyOf,
  type Dragged,
  keyOf,
  named,
  needs,
  newestOf,
  type PinnedRuns,
  pinnedTo,
  plotFields,
  type RunLists,
  readPinned,
  runsOf,
} from "./cards.ts";
import { boardTexts } from "./store.ts";

/** The curves (and optionally full variable metadata) that a card shows of a run, of the runs kept under `of`. */
export type ReadCurves = (card: BoardCard, of: string, run: number, about?: boolean) => Promise<Curves & About>;

/** A curve has the least and the greatest value of each of so many stretches: more than a card is pixels wide. */
const POINTS = 800;

/** Undefined until the server has said them. It says each change; after a lost connection it is asked again. */
function useRunLists(omc: OmcClient, root: string | null): RunLists | undefined {
  const [of, setOf] = useState<{ root: string; lists: RunLists }>();
  useEffect(() => {
    if (root === null) return;
    let live = true;
    const listed = ({ model = "", runs }: KeptRuns) => ({ model, runs });
    const ask = () =>
      void omc.read<({ file: string } & KeptRuns)[]>("runs").then(
        (all) => live && setOf({ root, lists: Object.fromEntries(all.map((kept) => [kept.file, listed(kept)])) }),
        () => undefined, // asked again as the connection is back
      );
    ask();
    const stops = [
      omc.onKept((key, kept) => setOf((now) => ({ root, lists: { ...now?.lists, [key]: listed(kept) } }))),
      omc.onLine((up) => up && ask()),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [omc, root]);
  return of?.root === root ? of.lists : undefined;
}

/** Ctrl Z while the Board shows: the card removed last comes back. The model's own undo hears the whole window, so it is
 *  kept from it, and nothing of the model changes unseen. */
function useBoardUndo(on: boolean, undo: (() => void) | undefined) {
  const latest = useRef(undo);
  latest.current = undo;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (!commandKey(e) || !/^[zy]$/i.test(e.key) || dialogOpen()) return;
      if (at?.closest?.("input, textarea, select") || at?.isContentEditable) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key.toLowerCase() === "z" && !e.shiftKey && !e.altKey) latest.current?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);
}

export function useBoards({
  omc,
  root,
  show,
  fail,
}: { omc: OmcClient; root: string | null } & Pick<
  FolderBoardsOptions<BoardCard, Dragged, PinnedRuns>,
  "show" | "fail"
>) {
  const runs = useRunLists(omc, root);
  const read = useCallback<ReadCurves>(
    (card, of, run, about = false) =>
      omc.read("run_result", { file: of, run, vars: needs(card), points: POINTS, ...(about ? { about: true } : {}) }),
    [omc],
  );
  const texts = useMemo(() => boardTexts(omc), [omc]);
  const store = useMemo(() => textBoards(texts, BOARDS, readPinned), [texts]);
  // Bumped whenever the server pushes a Board change (including op_board_keep_pin finishing a peer's pin copy), so a
  // card that raced ahead of op_board_keep_pin and received null re-reads instead of staying permanently "gone".
  const [pinTick, setPinTick] = useState(0);
  useEffect(() => texts.listen({ changed: () => setPinTick((n) => n + 1), write: () => undefined }), [texts]);
  const boards = useFolderBoards<BoardCard, Dragged, PinnedRuns>({
    app: "Articula",
    root,
    store,
    cards: CARDS,
    async keep(c) {
      const of = keyOf(c, runs ?? {}, root ?? "");
      const list = runs?.[of]?.runs;
      const ids = c.pinned ? runsOf(c.pinned) : [newestOf(list)].filter((r) => r !== undefined);
      if (!ids.length) return null;
      // a number begins again when the folder is opened again: the run is the one that began then
      const rows = ids.flatMap(({ run, at }) => list?.find((r) => r.run === run && r.at === at) ?? []);
      if (rows.length < ids.length)
        throw new Error(`${named(ids)} of ${c.model} can't be kept: Articula has no results of it any more`);
      const kept = await Promise.all(rows.map(async (row) => copyOf(row, await read(c, of, row.run))));
      return { run: pinnedTo(rows), pin: { runs: kept } };
    },
    show,
    fail,
  });
  useBoardUndo(boards.on, boards.undo);

  /** Updates a card's plotted variables (`vars`, `xy`, `also`). For a pinned card whose runs are still kept by the
   *  server, refreshes its pinned copy so newly picked variables survive server restarts. */
  const changePlot = useCallback(
    (card: BoardCard, plot: Plot) => {
      const file = boards.shown?.file;
      if (!file) return;
      const next = plotFields(plot);
      boards.change(file, (b) => ({
        ...b,
        cards: b.cards.map((c) => {
          if (c.id !== card.id) return c;
          const { xy: _xy, also: _also, ...rest } = c;
          return { ...rest, ...next };
        }),
      }));
      if (!card.pinned) return;
      const updatedCard: BoardCard = { ...card, ...next };
      const of = keyOf(updatedCard, runs ?? {}, root ?? "");
      const list = runs?.[of]?.runs;
      const ids = runsOf(card.pinned);
      const rows = ids.flatMap(({ run, at }) => list?.find((r) => r.run === run && r.at === at) ?? []);
      if (rows.length < ids.length) return;
      void Promise.all(rows.map(async (row) => copyOf(row, await read(updatedCard, of, row.run))))
        .then((kept) => boards.pins.keep(file, card.id, card.pinned!, { runs: kept }))
        .catch(() => undefined);
    },
    [boards, read, root, runs],
  );

  /** Re-reads a pinned card's copy after a Board push (recovers from racing ahead of op_board_keep_pin). */
  const retryPin = useCallback(
    async (file: string, card: BoardCard) => {
      if (!card.pinned) return;
      try {
        const raw = await texts.pin(file, card.id);
        if (raw == null) return;
        boards.pins.took(file, card.id, card.pinned, readPinned(raw));
      } catch {
        // still missing or unreadable: keep showing the gone message
      }
    },
    [boards.pins, texts],
  );

  // a card names the model's file from the folder's top, so the Board's file says nothing of where the folder is
  const { startDrag: drag } = boards;
  const startDrag = useCallback(
    ({ file, ...what }: Dragged, e: DragEvent) =>
      drag({ ...what, file: root && file?.startsWith(`${root}/`) ? file.slice(root.length + 1) : undefined }, e),
    [drag, root],
  );
  return { boards, runs, read, startDrag, changePlot, pinTick, retryPin };
}
export type Boards = ReturnType<typeof useBoards>["boards"];
