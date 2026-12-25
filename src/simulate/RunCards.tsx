// The runs of the models (server/src/kept.hpp), a card each (articula#653): the newest first, those of the model shown
// first, those of the others folded away. A card has a small picture of the first curve plotted, its number, what it had
// otherwise than the model and when; a press shows its figure beside the diagram, a press on the open one closes it.
import { clockTime, PictureCard, PictureCardGroup } from "@paperboatlab/ui";
import { useEffect, useState } from "react";
import type { KeptRun } from "../omc/omc.ts";
import type { Curves } from "./plots.ts";
import { runState, runWords, trace } from "./runWords.ts";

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
};

/** A curve of a run at the size of its picture. */
export type ReadPicture = (model: string, run: number, name: string) => Promise<Curves>;

function RunPicture({
  model,
  run,
  picks,
  read,
}: Pick<RunGroup, "model" | "picks"> & { run: KeptRun; read: ReadPicture }) {
  const [drawn, setDrawn] = useState({ name: "", points: "" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a run doesn't change
  useEffect(() => {
    let live = true;
    const draw = async () => {
      for (const name of run.rows ? picks : []) {
        if (name === drawn.name) return;
        const { t, series } = await read(model, run.run, name);
        if (!live) return;
        if (series[name]) return setDrawn({ name, points: trace(t, series[name], [run.start, run.stop]) });
      }
    };
    void draw().catch(() => undefined); // the run made room for another, or the connection was lost
    return () => void (live = false);
  }, [picks.join("\n")]);
  return (
    <svg viewBox="0 0 54 38" aria-hidden="true">
      <polyline points={drawn.points} className="run-trace" />
    </svg>
  );
}

const count = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

export function RunCards({
  groups,
  shown,
  open,
  read,
  onOpen,
  onRemove,
}: {
  /** The shown model's first. */
  groups: RunGroup[];
  /** The model shown, whose cards aren't folded. */
  shown: string;
  /** The run whose figure is open. */
  open: { model: string; run: number } | null;
  read: ReadPicture;
  onOpen: (model: string, run: number) => void;
  /** None: who may only look deletes no run. */
  onRemove?: (model: string, runs: number[]) => void;
}) {
  // what was folded or unfolded by hand
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  return (
    <div className="run-list" role="group" aria-label="Runs">
      {groups.map(({ model, name, runs, going, picks }) => {
        const unfolded = folds[model] ?? model === shown;
        return (
          <PictureCardGroup
            key={model}
            name={name}
            count={count(runs.length)}
            open={unfolded}
            onFold={() => setFolds((f) => ({ ...f, [model]: !unfolded }))}
            onRemove={
              onRemove && runs.length
                ? () =>
                    onRemove(
                      model,
                      runs.map((r) => r.run),
                    )
                : undefined
            }
            removeLabel={`Delete the runs of ${name}`}
          >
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
            {[...runs].reverse().map((r) => (
              <PictureCard
                key={r.run}
                picture={<RunPicture model={model} run={r} picks={picks} read={read} />}
                paper
                name={`Run ${r.run}`}
                sub={runWords(r)}
                time={clockTime(r.at)}
                state={runState(r)}
                on={open?.model === model && open.run === r.run}
                onOpen={() => onOpen(model, r.run)}
                onRemove={onRemove && (() => onRemove(model, [r.run]))}
                title={runWords(r)}
              />
            ))}
          </PictureCardGroup>
        );
      })}
    </div>
  );
}
