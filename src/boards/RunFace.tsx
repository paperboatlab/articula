// A run's card on a Board (articula#653), in the kit's Instrument frame: its plot as the figure draws it, on the same
// paper, with the legend inside. Several runs of several variables have a plot for each, one under the other, whose time
// moves together. The caption says which run it is, what it had otherwise than the model, and when it began; a pin before
// the time says that the card keeps it. A card that has nothing to draw says why, and is filled again when it has.
import { BoardGone, PinnedRun } from "@paperboatlab/ui/board";
import { Instrument, Plot2D, type PlotAxes } from "@paperboatlab/ui/plot";
import { useEffect, useMemo, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import { asLine, Compared, seriesColor } from "../simulate/FigurePanel.tsx";
import {
  type BoardCard,
  copyOf,
  drawnOn,
  isCopyOf,
  keyOf,
  needs,
  newestOf,
  type PinnedRuns,
  type RunCopy,
  type RunLists,
} from "./cards.ts";
import type { ReadCurves } from "./useBoards.ts";

/** The curves of the run that a card without a pin follows. Those of the one before stay until the next one's are here. */
function useNewest(card: BoardCard, of: string, row: KeptRun | undefined, read: ReadCurves) {
  const [got, setGot] = useState<{ copies?: RunCopy[]; why?: string }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: what of the card is read
  useEffect(() => {
    if (!row) return setGot(undefined);
    let live = true;
    read(card, of, row.run).then(
      (curves) => live && setGot({ copies: [copyOf(row, curves)] }),
      (e: Error) => live && setGot({ why: e.message }),
    );
    return () => void (live = false);
  }, [of, row, read, needs(card).join("\n")]);
  return got;
}

export function RunFace({
  card,
  name,
  pin,
  runs,
  root,
  read,
  copyAt,
  person,
  theme,
}: {
  card: BoardCard;
  /** Its name as the Board shows it. */
  name: string;
  /** What it keeps: undefined while that is read, null when it is gone. */
  pin: PinnedRuns | null | undefined;
  runs: RunLists | undefined;
  /** The open folder or hub. */
  root: string;
  read: ReadCurves;
  /** Where its copy is kept, as the folder says it. */
  copyAt: string;
  /** Who looks, in a shared hub: their own runs aren't named after them. */
  person?: string;
  /** The page's theme, which the curves' colours are of. */
  theme: string;
}) {
  const of = keyOf(card, runs ?? {}, root);
  const row = card.pinned ? undefined : newestOf(runs?.[of]?.runs);
  const newest = useNewest(card, of, row, read);
  const copies = card.pinned ? pin?.runs : newest?.copies;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a Board read again has the same cards as other objects
  const shown = useMemo(
    () => copies && drawnOn(card, copies, seriesColor, person),
    [JSON.stringify([card.vars, card.xy, card.also]), copies, person, theme],
  );
  const gone = (why: string) => <BoardGone name={name} detail={card.model} why={why} />;
  if (card.pinned && (pin === null || (pin && !isCopyOf(card, pin))))
    return gone(`Its pinned copy is gone (${copyAt}): unpin it to show the newest run of ${card.model}`);
  if (!card.pinned && runs && !row)
    return gone(`No run of ${card.model} yet: simulate it, and its newest run shows here`);
  if (newest?.why) return gone(newest.why);
  if (!shown || !copies) return <Instrument name={name} detail={card.model} className="board-run" />;
  const { plots, lacks, time } = shown;
  if (!plots.length)
    return gone(
      lacks || "Nothing is plotted on it: tick a variable in the Simulate panel, and drag the run here again",
    );
  const began = new Date(copies[copies.length - 1].at).toLocaleString();
  const detail = card.pinned ? shown.detail : `${card.model} · Run ${copies[0].run} · ${shown.detail}`;
  const axes: PlotAxes = {
    xlabel: { text: card.xy ? card.vars[0] : "time (s)" },
    ...(card.xy ? { ylabel: { text: card.vars[1] } } : {}),
    grid: true,
    legend: { show: true },
  };
  return (
    <Instrument
      name={name}
      detail={<span title={detail}>{detail}</span>}
      value={card.pinned ? <PinnedRun title={`Pinned to the run of ${began}`}>{time}</PinnedRun> : time}
      className="board-run"
      label={`${name} of ${card.model}: ${card.vars.join(card.xy ? " and " : ", ")}`}
    >
      {copies.length > 1 && card.vars.length > 1 && !card.xy ? (
        <Compared plots={plots} compact />
      ) : (
        <Plot2D
          series={card.xy ? [] : plots[0].series}
          layers={card.xy ? plots[0].series.map(asLine) : []}
          axes={axes}
        />
      )}
      {lacks && (
        <p className="run-lacks" title={lacks}>
          {lacks}
        </p>
      )}
    </Instrument>
  );
}
