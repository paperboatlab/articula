// A run's card on a Board (articula#653), in the kit's Instrument frame: renders the same reusable RunPlot component
// as the figure panel (variable chips with × and +, and the picker beside it). The footer says which run it is, what
// it had changed, and when it began; a pin before the time says that the card keeps it. Unpinned, it follows the
// model's newest run.
import { BoardGone, PinnedRun } from "@paperboatlab/ui/board";
import { Instrument } from "@paperboatlab/ui/plot";
import { useEffect, useMemo, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import type { About, Kept, Plot } from "../simulate/plots.ts";
import { type OpenRun, useRunFiles } from "../simulate/runFiles.ts";
import { RunPlot } from "../simulate/RunPlot.tsx";
import { runState, runWords } from "../simulate/runWords.ts";
import { shortWhen } from "@paperboatlab/ui";
import {
  type BoardCard,
  copyOf,
  isCopyOf,
  keyOf,
  needs,
  newestOf,
  type PinnedRuns,
  plotOf,
  type RunCopy,
  type RunLists,
  runsOf,
} from "./cards.ts";
import type { ReadCurves } from "./useBoards.ts";

/** The curves and full variable metadata of the run that a card without a pin follows. */
function useNewest(card: BoardCard, of: string, row: KeptRun | undefined, read: ReadCurves) {
  const [got, setGot] = useState<{ copies?: RunCopy[]; about?: About; why?: string }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: what of the card is read
  useEffect(() => {
    if (!row) return setGot(undefined);
    let live = true;
    read(card, of, row.run, true).then(
      (res) =>
        live &&
        setGot({
          copies: [copyOf(row, res)],
          about: { names: res.names, units: res.units, parameters: res.parameters },
        }),
      (e: Error) => live && setGot({ why: e.message }),
    );
    return () => void (live = false);
  }, [of, row, read, needs(card).join("\n")]);
  return got;
}

/** Full variable metadata (names, units) from the server for a pinned card whose run is still kept there, so the
 *  picker (+) can offer variables beyond the ones originally copied into the Board pin. */
function usePinnedAbout(
  card: BoardCard,
  of: string,
  runs: RunLists | undefined,
  read: ReadCurves,
): Record<number, About> {
  const [aboutByRun, setAboutByRun] = useState<Record<number, About>>({});
  const matching = useMemo(() => {
    if (!card.pinned || !runs) return [];
    const list = runs[of]?.runs;
    // one whose results file isn't there is read once it is
    return runsOf(card.pinned).flatMap(
      ({ run, at }) => list?.find((r) => r.run === run && r.at === at && !r.writing && !r.unwritten) ?? [],
    );
  }, [card.pinned, of, runs]);
  const key = matching.map((r) => `${r.run}@${r.at}`).join(" ");
  useEffect(() => {
    if (!matching.length) return setAboutByRun({});
    let live = true;
    const empty: BoardCard = { ...card, vars: [], xy: undefined, also: undefined };
    void Promise.all(
      matching.map(async (r) => {
        const res = await read(empty, of, r.run, true);
        return [r.run, { names: res.names, units: res.units, parameters: res.parameters }] as const;
      }),
    )
      .then((entries) => live && setAboutByRun(Object.fromEntries(entries)))
      .catch(() => undefined);
    return () => void (live = false);
  }, [key, of, read]); // eslint-disable-line react-hooks/exhaustive-deps
  return aboutByRun;
}

export function RunFace({
  card,
  name,
  file,
  pin,
  runs,
  root,
  read,
  copyAt,
  person,
  onPlot,
  open,
  onNotice,
}: {
  card: BoardCard;
  /** Its name as the Board shows it. */
  name: string;
  /** The Board's file name, used as a stable scope for the plot. */
  file?: string;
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
  /** Called when the user edits the card's plotted variables, kind, or replacements. */
  onPlot?: (next: Plot) => void;
  /** A run's results file, for the plot of a card that isn't pinned. */
  open: OpenRun;
  /** What an export of the plot did, or why it failed. */
  onNotice?: (text: string, failed?: boolean) => void;
}) {
  const of = keyOf(card, runs ?? {}, root);
  const row = card.pinned ? undefined : newestOf(runs?.[of]?.runs);
  // one with no results file yet, or none at all, is not read: the card says why
  const none = row?.writing ? "reading…" : row?.unwritten && `no results file: ${row.unwritten}`;
  const newest = useNewest(card, of, none ? undefined : row, read);
  const pinnedAbout = usePinnedAbout(card, of, runs, read);
  const copies = card.pinned ? pin?.runs : newest?.copies;
  const plot = useMemo(
    () => plotOf(card),
    // biome-ignore lint/correctness/useExhaustiveDependencies: a Board read again has the same cards as other objects
    [JSON.stringify([card.vars, card.xy, card.also])],
  );

  const keptRuns = useMemo<Kept[] | undefined>(() => {
    if (!copies) return undefined;
    return copies.map((r) => {
      const about = card.pinned ? pinnedAbout[r.run] : newest?.about;
      return {
        id: r.run,
        over: r.over,
        t: r.t,
        rows: r.rows,
        series: r.series,
        names: about?.names ?? Object.keys(r.series),
        units: about?.units,
        parameters: about?.parameters,
        // a pinned card draws its copy
        ...(row?.results ? { results: row.results } : {}),
        ...(r.by && r.by !== person ? { by: r.by } : {}),
        ...(card.pinned ? { pinned: true } : {}),
      };
    });
  }, [copies, card.pinned, pinnedAbout, newest?.about, row?.results, person]);
  const files = useRunFiles(keptRuns ?? [], open);

  const gone = (why: string) => <BoardGone name={name} detail={card.model} why={why} />;
  if (card.pinned && (pin === null || (pin && !isCopyOf(card, pin))))
    return gone(`Its pinned copy is gone (${copyAt}): unpin it to show the newest run of ${card.model}`);
  if (!card.pinned && runs && !row)
    return gone(`No run of ${card.model} yet: simulate it, and its newest run shows here`);
  if (none)
    return <Instrument name={name} detail={`${card.model} · Run ${row!.run}`} className="board-run" idle hint={none} />;
  if (newest?.why) return gone(newest.why);
  if (!keptRuns || !copies) return <Instrument name={name} detail={card.model} className="board-run" />;

  const many = copies.length > 1;
  const words = (r: RunCopy) => {
    const w = runWords({
      over: r.over,
      ...(r.by && r.by !== person ? { mine: false, who: { name: r.by, color: 0 } } : {}),
    });
    return [w, runState(r)?.says].filter(Boolean).join(" · ");
  };
  const detail = many
    ? card.model
    : [card.pinned ? "" : `${card.model} · Run ${copies[0].run}`, words(copies[0])].filter(Boolean).join(" · ");
  const time = shortWhen(copies[copies.length - 1].at, { time: true });
  const began = new Date(copies[copies.length - 1].at).toLocaleString();

  return (
    <Instrument
      name={name}
      detail={detail ? <span title={detail}>{detail}</span> : undefined}
      value={card.pinned ? <PinnedRun title={`Pinned to the run of ${began}`}>{time}</PinnedRun> : time}
      className="board-run pb-tile"
      label={`${name} of ${card.model}${card.vars.length ? `: ${card.vars.join(card.xy ? " and " : ", ")}` : ""}`}
    >
      <RunPlot
        runs={keptRuns}
        files={files}
        onNotice={onNotice}
        plot={plot}
        onChange={onPlot ?? (() => undefined)}
        legend={many}
        small={card.size === "S" || card.size === "M"}
        plotKey={`${file ?? ""}:${card.id}`}
      />
    </Instrument>
  );
}
