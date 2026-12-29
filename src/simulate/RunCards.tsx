// The runs of the models (server/src/kept.hpp), a card each (articula#653): the newest first, those of the model shown
// first, those of the others folded away. A card has a small picture of the first curve plotted, its number, what it had
// otherwise than the model and when; a press shows its figure beside the diagram, a press on the open one closes it.
// Ctrl and a click, Shift and a click, or the tick on a card compare several of a model, each in its colour. The pinned
// ones stand on top. A card, or all the picked ones, is dragged to a Board (boards/). A line stands between two others
// that ran another version of the model.
import { type ItemPress, PictureCard, PictureCardGroup, shortWhen, useCardPicks } from "@paperboatlab/ui";
import { type DragEvent, Fragment, useEffect, useRef, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import type { Curves, InFigure } from "./plots.ts";
import { type Now, runColour, runState, runWords, trace } from "./runWords.ts";

export type RunGroup = {
  /** Its file, where it has one, else its name: two files may each have a model of one name. */
  model: string;
  /** What it is called here. */
  name: string;
  /** The oldest first, as the server lists them. */
  runs: KeptRun[];
  /** The one on its way, before it has a row: its number, what it has otherwise, and how far it is. */
  going?: { run: number; words: string; says: string; onStop?: () => void };
  /** What its plot shows: a card's picture is the first of these that its run has. */
  picks: string[];
  /** The model's own parameters as they are now, which a card says its run by; none for a model that isn't in front. */
  now?: Now;
};

/** A curve of a run at the size of its picture. */
export type ReadPicture = (model: string, run: number, name: string) => Promise<Curves>;

function RunPicture({
  model,
  run,
  picks,
  place,
  read,
}: Pick<RunGroup, "model" | "picks"> & { run: KeptRun; place?: number; read: ReadPicture }) {
  const [drawn, setDrawn] = useState({ name: "", points: "" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a run doesn't change
  useEffect(() => {
    let live = true;
    const draw = async () => {
      for (const name of run.rows && !run.writing ? picks : []) {
        if (name === drawn.name) return;
        const { t, series } = await read(model, run.run, name);
        if (!live) return;
        if (series[name]) return setDrawn({ name, points: trace(t, series[name], [run.start, run.stop]) });
      }
    };
    void draw().catch(() => undefined); // the run made room for another, or the connection was lost
    return () => void (live = false);
  }, [picks.join("\n"), run.writing, !run.results]);
  return (
    <svg viewBox="0 0 54 38" aria-hidden="true">
      <polyline points={drawn.points} className="run-trace" style={runColour(place)} />
    </svg>
  );
}

const count = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;
const idOf = (model: string, run: number) => `${model} ${run}`;
const changedBetween = (a: KeptRun, b: KeptRun) => !!a.version && !!b.version && a.version !== b.version;

export function RunCards({
  groups,
  shown,
  open,
  read,
  onPick,
  onDrag,
  onPin,
  onRemove,
}: {
  /** The shown model's first. */
  groups: RunGroup[];
  /** The model shown, whose cards aren't folded. */
  shown: string;
  /** The figure that is open: the model, and its runs there. */
  open: { model: string; figure: InFigure } | null;
  read: ReadPicture;
  /** The runs that the figure is to show; none closes it. `how`: the press on a card that says so, or its tick. */
  onPick: (model: string, runs: number[], how: ItemPress) => void;
  /** The `dragstart` of a card, with its run, or of a picked one with all those picked. */
  onDrag?: (model: string, runs: KeptRun[], e: DragEvent) => void;
  /** None: who may only look pins no run, and there is no place for one in an example or without a folder. */
  onPin?: (model: string, run: number, pinned: boolean) => void;
  /** None: who may only look deletes no run. */
  onRemove?: (model: string, runs: number[]) => void;
}) {
  // what was folded or unfolded by hand
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const picked = open?.figure.picked ?? [];
  const last = useRef<ItemPress>("one");
  const chosen = useCardPicks(
    picked.map((run) => idOf(open?.model ?? "", run)),
    (ids) => {
      const of = groups.find((g) => g.runs.some((r) => ids.includes(idOf(g.model, r.run))));
      onPick(
        of?.model ?? "",
        (of?.runs ?? []).map((r) => r.run).filter((run) => ids.includes(idOf(of?.model ?? "", run))),
        last.current,
      );
    },
  );
  const press = (group: string[], id: string, how: ItemPress) => ((last.current = how), chosen(group, id, how));
  return (
    <div className="run-list" role="group" aria-label="Runs" data-own-keys>
      {groups.map(({ model, name, runs, going, picks, now }) => {
        const unfolded = folds[model] ?? model === shown;
        const newest = [...runs].reverse();
        const [pinned, others] = [newest.filter((r) => r.pinned), newest.filter((r) => !r.pinned)];
        const cards = [...pinned, ...others];
        const ids = cards.map((r) => idOf(model, r.run));
        const figure = open?.model === model ? open.figure : undefined;
        const several = !!figure && figure.picked.length > 1;
        // a run without a row has nothing to show on a Board
        const dragged = (r: KeptRun) =>
          figure?.picked.includes(r.run) ? runs.filter((x) => x.rows && figure.picked.includes(x.run)) : [r];
        const card = (r: KeptRun) => (
          <PictureCard
            key={r.run}
            wrap={!!r.unwritten}
            picture={
              <RunPicture
                model={model}
                run={r}
                picks={picks}
                place={several ? figure.places[r.run] : undefined}
                read={read}
              />
            }
            paper
            name={`Run ${r.run}`}
            sub={runWords(r, now)}
            time={shortWhen(r.at)}
            state={runState(r)}
            on={figure?.picked.includes(r.run)}
            several={several}
            onOpen={(how) => !r.writing && press(ids, idOf(model, r.run), how)}
            onTick={r.writing ? undefined : () => press(ids, idOf(model, r.run), "toggle")}
            onDragStart={onDrag && r.rows ? (e) => onDrag(model, dragged(r), e) : undefined}
            pinned={r.pinned}
            onPin={onPin && (() => onPin(model, r.run, !r.pinned))}
            onRemove={onRemove && (() => onRemove(model, [r.run]))}
            labels={{
              tick: `Compare Run ${r.run}`,
              pin: r.pinned
                ? `Unpin Run ${r.run}`
                : `Pin Run ${r.run}: it is kept, and stays in the figure when you run again`,
            }}
            title={runWords(r, now)}
          />
        );
        return (
          <PictureCardGroup
            key={model}
            name={name}
            count={count(runs.length)}
            open={unfolded}
            onFold={() => setFolds((f) => ({ ...f, [model]: !unfolded }))}
            onRemove={
              onRemove && others.length
                ? () =>
                    onRemove(
                      model,
                      others.map((r) => r.run),
                    )
                : undefined
            }
            removeLabel={`Delete the runs of ${name}${pinned.length ? " that aren't pinned" : ""}`}
          >
            {pinned.map(card)}
            {going && (
              <PictureCard
                picture={<svg viewBox="0 0 54 38" aria-hidden="true" />}
                paper
                name={`Run ${going.run}`}
                sub={going.words}
                state={{ is: "running", says: going.says, onStop: going.onStop }}
                onOpen={() => undefined}
              />
            )}
            {others.map((r, i) => (
              <Fragment key={r.run}>
                {i > 0 && changedBetween(r, others[i - 1]) && <p className="run-changed">model changed</p>}
                {card(r)}
              </Fragment>
            ))}
          </PictureCardGroup>
        );
      })}
    </div>
  );
}
