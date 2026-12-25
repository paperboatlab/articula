// The file holds something else by now than what the unsaved work was made from: the person says which stays. The Text
// view asks it of typed text (#418), the window of a save from the Diagram (#420).

import { Dialog, Key } from "@paperboatlab/ui";

// Or it is gone (#639): it is written again only when they say so.
export function ChangedOnDisk({
  name,
  gone,
  since,
  joins,
  onLoad,
  onKeep,
  onNotNow,
}: {
  name: string;
  /** Somebody removed, renamed or moved it: there is nothing to load. */
  gone?: boolean;
  /** How the sentence ends: since when it changed, and what of theirs isn't saved. */
  since: string;
  /** Keep mine is about the lines both changed: what they did in others stays. Without it, yours is saved over theirs. */
  joins?: boolean;
  onLoad?: () => void;
  onKeep: () => void;
  onNotNow: () => void;
}) {
  return (
    <Dialog
      title={gone ? `${name} isn't there any more` : `${name} changed on disk`}
      wait
      onClose={onNotNow}
      actions={
        <>
          {!gone && <Key onClick={onLoad}>Load from disk</Key>}
          <Key onClick={onKeep}>{gone ? "Save it again" : "Keep mine"}</Key>
          {/* focused, not the first key: it opens as someone types, and Enter or Space must lose nothing */}
          <Key shortcut="Esc" autoFocus onClick={onNotNow}>
            Not now
          </Key>
        </>
      }
    >
      {gone ? (
        <p>
          It was removed, renamed or moved since {since}. Save it again puts it back where it was, with your changes.
          Not now saves nothing: Articula asks again when you save.
        </p>
      ) : (
        <p>
          It was changed since {since}. Load from disk drops yours. Keep mine{" "}
          {joins ? "keeps yours in the lines both changed, and their other changes stay" : "saves yours over it"}. Not
          now saves neither: Articula asks again when you save.
        </p>
      )}
    </Dialog>
  );
}
