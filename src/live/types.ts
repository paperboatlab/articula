// The live text of a shared hub: one per file while the window has it open, whichever view shows. The Text view types
// into it, the diagram and icon draw into it. Desktop Articula never opens one.
import type { ChangeSpec, EditorState, Extension, TransactionSpec } from "@codemirror/state";
import type { LiveStatus, PresenceChannel } from "@paperboatlab/collab/session";
import type { DrawnSession } from "./drawnSession.ts";

export { closeLive, connectWith, openLive } from "./open.ts";
export type { LiveStatus, PresenceChannel };

export interface LiveText {
  /** Relative to the hub. */
  readonly path: string;
  /** The text as this window has it, with this person's text history. */
  state(): EditorState;
  /** Typing: sent, and in this person's text history. */
  dispatch(spec: TransactionSpec): void;
  /** A diagram edit: sent, and in this person's diagram history only. "typed": in their text history instead, as what
   *  the diagram doesn't show. */
  draw(changes: ChangeSpec, how?: "typed"): void;
  /** Whether the last drawing, or the last one taken back or made again, is not in the text after all, as the host had
   *  another's change of the same lines first: it is then worked out again on what is there. Known once it is saved,
   *  and told once. */
  overtaken(): boolean;
  /** Sends what was typed here, so that a drawing goes alone. False when the host doesn't have it all. */
  flush(): Promise<boolean>;
  /** False when there is no drawing to take back, or someone changed its lines since: then nothing happens. */
  undoDraw(): boolean;
  redoDraw(): boolean;
  /** Whether there is a drawing to take back, or to make again: someone may have changed its lines since. */
  canUndoDraw(): boolean;
  canRedoDraw(): boolean;
  /** With the file's own line ends. */
  text(): string;
  /** Until `joined`, the text is empty and takes no edits. */
  status(): LiveStatus;
  /** `fn` hears every change of the text or the status. */
  subscribe(fn: () => void): () => void;
  /** Others in this file, in the text and on the canvas. */
  presence: PresenceChannel;
}

/** A file's live text as the window that shows it has it: LiveText, and what the Text view and the registry need. */
export interface LiveFile extends LiveText {
  /** Its own, whatever its file is called by now. */
  readonly id: string;
  /** Whether `path` is its file's, by the name it has now or the one before: a window hears of a rename before it
   *  shows the file under its new name. */
  is(path: string): boolean;
  /** The file is at `path` now, in the hub and at its live writer: the text goes on there, with its history. */
  moved(path: string): void;
  /** For the one editor view that shows the text, made with `state().doc`: the view then holds the text and its history,
   *  and shows the others' carets, selections and pointers. `again` is called when the view has to be made anew. */
  editing(again: () => void): Extension;
  /** Writes what was typed to the file now. `movedOn`: the hub has it, and the text has changed since (collab's). */
  save(): Promise<{ saved: boolean; movedOn?: boolean; why?: string; trash?: string }>;
  /** Signed out, or the share was started again: nothing typed now would reach the file. */
  revoked(): boolean;
  /** Signed in again, as `actor`: the text is joined anew, with what was typed. */
  resume(actor: string): void;
  /** The window shows the file again, or shows another one. */
  show(): void;
  part(): Promise<void>;
  /** Words the file couldn't take, kept in this window until the host has them. */
  recovery: ReadonlySet<string>;
  /** This computer's own window: what the file may hold of its typing (host.ts); none for a guest's. */
  sent(): string[];
  /** Nothing typed or drawn here still waits to be written. */
  written(): boolean;
  /** Something typed or drawn in this window would be lost with it: not in the file yet, or kept here alone. */
  unsaved(): boolean;
}

/** What a connection gives for one file: the part of collab's `connect` a live text uses. */
export type Link = {
  session: DrawnSession;
  socket: PresenceChannel;
  close(): void;
  onRevoked?(fn: () => void): void;
  resume?(actor: string): void;
  /** As the session's, and hears a text appear in `recovery` or leave it. */
  subscribe?(fn: () => void): () => void;
  recovery?: ReadonlySet<string>;
  sent?(): string[];
};
