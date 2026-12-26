// The Board in place of the model (articula#653): one Board of the folder's, drawn by the kit (FolderBoard), with Files
// and the right panel as slim bars at its sides, each of which goes back to the model with its panel open. Articula's
// own are what a card shows (RunFace.tsx) and the words of its pin.
import { Panel } from "@paperboatlab/ui";
import { FolderBoard } from "@paperboatlab/ui/board";
import { memo } from "react";
import type { Plot } from "../simulate/plots.ts";
import { HELP } from "../shell/docs.ts";
import { type BoardCard, keyOf, newestOf, type RunLists } from "./cards.ts";
import { RunFace } from "./RunFace.tsx";
import type { Boards, ReadCurves } from "./useBoards.ts";

const SIDES = {
  l: { side: "left", icon: "folder" },
  r: { side: "right", icon: "play" },
} as const;
export type BoardSide = { id: keyof typeof SIDES; name: string; count?: number; onOpen: () => void };

export const BoardPane = memo(function BoardPane({
  boards,
  runs,
  read,
  root,
  hub,
  home,
  backTo,
  sides,
  onPlot,
  pinTick = 0,
  retryPin,
}: {
  boards: Boards;
  runs: RunLists | undefined;
  read: ReadCurves;
  /** The open folder or hub. */
  root: string;
  /** Whether a hub is open, no folder: its Boards are with what every app keeps in it. */
  hub: boolean;
  home: string | undefined;
  /** What going back shows: the model's name. */
  backTo: string;
  /** The panels that the model has beside it. */
  sides: BoardSide[];
  /** Called when a card's plotted variables, kind, or replacements change. */
  onPlot?: (card: BoardCard, plot: Plot) => void;
  /** Bumped on server Board pushes so a card that saw null before op_board_keep_pin finished can retry. */
  pinTick?: number;
  retryPin?: (file: string, card: BoardCard) => Promise<void>;
}) {
  const keptIn = hub ? ".paperboat/articula/boards" : ".articula/boards";
  const file = boards.shown?.file ?? "";
  const mine = Object.values(runs ?? {})
    .flatMap((of) => of.runs)
    .find((r) => r.mine);
  const newest = (card: BoardCard) => newestOf(runs?.[keyOf(card, runs, root)]?.runs);
  const bars = (at: "left" | "right") =>
    sides
      .filter(({ id }) => SIDES[id].side === at)
      .map(({ id, name, count, onOpen }) => (
        <Panel key={id} {...SIDES[id]} name={name} count={count} hidden onHidden={onOpen} />
      ));
  return (
    <div className="ws board-ws">
      {bars("left")}
      <div className="mid bay">
        <FolderBoard
          boards={boards}
          face={(card, { name, pin }) => (
            <RunFace
              card={card}
              name={name}
              file={file}
              pin={pin}
              runs={runs}
              root={root}
              read={read}
              copyAt={`${keptIn}/${file}/${card.id}.json`}
              person={mine?.who?.name}
              onPlot={onPlot ? (plot) => onPlot(card, plot) : undefined}
              pinTick={pinTick}
              retryPin={retryPin ? () => void retryPin(file, card) : undefined}
            />
          )}
          canPin={(c) => !!runs && !!newest(c)}
          pinTitle={(c, name, can) =>
            c.pinned
              ? `Pinned: unpin ${name} to show the newest run of ${c.model}`
              : can
                ? `Pin ${name}: keep this run when ${c.model} runs again`
                : `Nothing to pin: ${c.model} has no run now`
          }
          keptIn={keptIn}
          home={home}
          backTo={backTo}
          help={HELP.board}
        />
      </div>
      {bars("right")}
    </div>
  );
});
