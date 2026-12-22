// The window while the server has another folder or hub open than its own, another window having switched it, and it
// has something unsaved: it keeps that, takes nothing else meanwhile, and goes on once its own is open again. A window
// with nothing unsaved is loaded again instead (App.tsx).
import { Dialog, holdWindow, Key } from "@paperboatlab/ui";
import type { Workspace as Place } from "@paperboatlab/ui/workspace";
import { useEffect, useState } from "react";
import type { OpenPlace } from "../omc/omc.ts";

const kindOf = (kind: string | null | undefined) => (kind === "hub" ? "hub" : "folder");

export function Elsewhere({
  open,
  own,
  file,
  back,
  discard,
  text,
  copy,
}: {
  /** What the server has open now. */
  open: OpenPlace;
  /** This window's folder or hub. */
  own: Place | null | undefined;
  /** The file with unsaved changes, by its name. */
  file: string;
  /** Open this window's own again. */
  back: () => Promise<unknown>;
  /** The window loaded again for what is open now, without its changes. */
  discard: () => void;
  /** The file's text with the changes; null when the window has no text of them (an icon's drawing). */
  text: () => string | null;
  copy: (text: string) => void;
}) {
  // held while it shows; the dialog itself has the focus, so Enter or Space from someone still typing presses nothing
  useEffect(() => {
    const box = () => document.querySelector<HTMLElement>(".dialog.elsewhere");
    box()?.focus();
    return holdWindow(box);
  }, []);
  const [why, setWhy] = useState("");
  const mine = own?.name ?? "this window's folder";
  const goBack = () => {
    setWhy("");
    back().catch((e: Error) => setWhy(e.message));
  };
  const kept = why ? text() : null;
  return (
    <Dialog
      title={`Your changes to ${file} aren't saved`}
      className="elsewhere"
      wait
      onClose={() => {}}
      actions={
        <>
          {kept !== null && (
            <Key kind="quiet" onClick={() => copy(kept)}>
              Copy
            </Key>
          )}
          <Key kind="primary" onClick={goBack}>
            {open.kind ? "Go back to" : "Open"} {mine}
          </Key>
          <Key onClick={discard}>Discard changes</Key>
        </>
      }
    >
      <p>
        {open.kind
          ? `Another Articula window opened the ${kindOf(open.kind)} ${open.name}, and all Articula windows share one ${kindOf(open.kind)}. To save your changes, go back to ${mine}.`
          : `Another Articula window closed the ${kindOf(own?.kind)} ${mine}. To save your changes, open it again.`}
      </p>
      {why && <p role="alert">{why}</p>}
    </Dialog>
  );
}
