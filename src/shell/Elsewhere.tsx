// The window while the server has another folder or hub open than its own, another window having switched it, and it
// has something unsaved: it keeps that, takes nothing else meanwhile, and goes on once its own is open again. A window
// with nothing unsaved is loaded again instead (App.tsx).
import { Dialog, holdWindow, Key } from "@paperboatlab/ui";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import { useEffect } from "react";
import type { OpenPlace } from "../omc/omc.ts";

export function Elsewhere({
  open,
  own,
  file,
  back,
  reload,
}: {
  /** What the server has open now. */
  open: OpenPlace;
  /** This window's folder or hub. */
  own: Place | null | undefined;
  /** The file with unsaved changes, by its name. */
  file: string;
  /** Open this window's own again. */
  back: () => void;
  /** The window loaded again for what is open now, without its changes. */
  reload: () => void;
}) {
  useEffect(() => holdWindow(() => document.querySelector(".dialog.elsewhere"), { reload }), []); // eslint-disable-line react-hooks/exhaustive-deps -- held while it shows
  const mine = own?.name ?? "this window's folder";
  const title = !open.kind
    ? `The ${own?.kind === "hub" ? "hub" : "folder"} was closed`
    : `Another ${open.kind === "hub" ? "hub" : "folder"} is open`;
  return (
    <Dialog
      title={title}
      className="elsewhere"
      wait
      onClose={() => {}}
      actions={
        <>
          <Key kind="primary" onClick={back}>
            Open {mine} again
          </Key>
          <Key onClick={reload}>Discard and reload</Key>
        </>
      }
    >
      <p>
        Another window {open.kind ? `opened ${open.name}` : `closed ${mine}`}. Your unsaved changes to {file} are kept
        here, and nothing of them is written anywhere else. Save them once {mine} is open again.
      </p>
    </Dialog>
  );
}
