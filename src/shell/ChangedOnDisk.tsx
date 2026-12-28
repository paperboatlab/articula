// The file holds something else by now than what the unsaved work was made from: the person says which stays. The Text
// view asks it of typed text (#418), the window of a save from the Diagram (#420).

import { ChangedOnDisk as Question } from "@paperboatlab/ui/workspace";

export function ChangedOnDisk({
  name,
  since,
  joins,
  onLoad,
  onKeep,
  onNotNow,
}: {
  name: string;
  /** How the sentence ends: since when it changed, and what of theirs isn't saved. */
  since: string;
  /** Keep mine is about the lines both changed: what they did in others stays. Without it, yours is saved over theirs. */
  joins?: boolean;
  onLoad: () => void;
  onKeep: () => void;
  onNotNow: () => void;
}) {
  return (
    <Question name={name} onLoad={onLoad} onKeep={onKeep} onNotNow={onNotNow}>
      It was changed since {since}. Load from disk drops yours. Keep mine{" "}
      {joins ? "keeps yours where both changed, and their other changes stay" : "saves yours over it"}. Not now saves
      neither: Articula asks again when you save.
    </Question>
  );
}
