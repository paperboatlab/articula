// The live text of a shared hub: one per file while the window has it open, whichever view shows. The Text view types
// into it, the diagram and icon draw into it. Desktop Articula never opens one.
import type { ChangeSet, ChangeSpec, EditorState, TransactionSpec } from "@codemirror/state";
import type { LiveStatus, PresenceChannel } from "@paperboatlab/collab/session";

export { closeLive, connectWith, openLive } from "./open.ts";
export type { LiveStatus, PresenceChannel };

export interface LiveText {
  /** Relative to the hub. */
  readonly path: string;
  /** The text as this window has it, with this person's text history. */
  state(): EditorState;
  /** Typing: sent, and in this person's text history. */
  dispatch(spec: TransactionSpec): void;
  /** A diagram edit: sent, and in this person's diagram history only. */
  draw(changes: ChangeSpec): void;
  /** False when there is no drawing to take back, or someone changed its lines since: then nothing happens. */
  undoDraw(): boolean;
  redoDraw(): boolean;
  /** With the file's own line ends. */
  text(): string;
  /** Until `joined`, the text is empty and takes no edits. */
  status(): LiveStatus;
  /** `fn` hears every change of the text or the status. */
  subscribe(fn: () => void): () => void;
  /** Others in this file, in the text and on the canvas. */
  presence: PresenceChannel;
}

/** What a connection gives for one file: the part of collab's `connect` a live text uses. */
export type Link = {
  session: LiveSession;
  socket: PresenceChannel;
  close(): void;
};

/** The part of collab's session a live text uses. */
export type LiveSession = {
  /** The text as this window has it; `delta`: the others' changes that made it from the one before. */
  readonly state: { editor: EditorState; delta?: ChangeSet };
  readonly text: string;
  readonly presenceBase: { path: string; session: string; epoch: number; version: number } | undefined;
  edit(change: ChangeSet): void;
  status(): LiveStatus;
  subscribe(fn: (status: LiveStatus) => void): () => void;
  /** `fn` runs when the text changes by something other than this window's own editing. */
  watch(fn: (text: string) => void): () => void;
};
