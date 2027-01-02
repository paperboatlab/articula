// The StudioApi: every edit is an omc mutation followed by a re-read, so the
// model on screen is what omc says and the .mo stays OMEdit-compatible. Undo and redo are the
// shared undo.ts over the model's parts and wires; going back replays the difference through omc.

import type { ClassUses, Renamed } from "../rename.ts";
import type { Shape } from "../viewport3d/shapes.ts";
import { tookFile, type TrashItem } from "@paperboatlab/ui/files";
import { forOmc, type ModelSetup, readSetup, type SolverChoice } from "../simulate/solver.ts";
import { say as words } from "../messages.ts";
import { useUndo, type IconDef } from "@paperboatlab/ui/canvas";
import type { Message } from "@paperboatlab/ui";
import type { DocStates } from "@paperboatlab/ui/editor";
import { openResults } from "@paperboatlab/ui/results";
import type { Edge, Node } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Connection,
  ExportMode,
  ExportProgress,
  ExportResult,
  Placement,
  StudioApi,
  StudioModel,
  Xy,
} from "../model/types.ts";
import { drawingAt, drawingId } from "../model/drawings.ts";
import { type FilesNews, isOtherFile, type KeptRuns, type Of, ofFile, type OmcCalls, type OpArgs } from "../omc/omc.ts";
import type { KeptRun, OmcClient, OmcStatus, SharedRun } from "../omc/omc.ts";
import type { Curves, Read } from "../simulate/plots.ts";
import type { OpenRun } from "../simulate/runFiles.ts";
import { resultsService } from "../shell/results.ts";
import type { Wrote } from "../text/steps.ts";
import { parseValue } from "@paperboatlab/ui/modelica";
import { markedLine } from "../text/textLint.ts";
import { createFileQueue } from "./queue.ts";
import {
  asWritten,
  goBack,
  isAnew,
  keepPlaces,
  same,
  withTheirs,
  type Edit,
  type Edited,
  type Graph,
  type Move,
  type Theirs,
} from "./diff.ts";
import { busesAt, intoBus, namedEnds, nameIn } from "./bus.ts";
import * as x from "./exprs.ts";
import { forgetIcons } from "../library/classIcon.ts";
import { classLook, type IconCache } from "./looks.ts";
import { goneWords, paced, pointerWatch } from "./follow.ts";
import { type Gone, goneRefused } from "./gone.ts";
import { drawLive, type IconEdit, type LiveModel, Overtaken, useDraws } from "../live/draw.ts";
import { inSharedHub, saveUnwritten, useLiveFile } from "../live/hub.ts";
import { inTrash, rejoinLive } from "../live/open.ts";
import { closedWith, forgetClosed, typingFits } from "../live/host.ts";
import {
  atRest,
  callsOf,
  type Change,
  type GraphicChange,
  type GraphicEdit,
  type Journal,
  type Saved,
  type Step,
  takenBack,
  withSave,
} from "./journal.ts";
import type { LiveFile } from "../live/types.ts";
import type { Plan } from "../canvas/arrange.ts";
import { forgetClasses, movedPlace, placedBack, plateExtent, readModel } from "./read.ts";
import { freshName, splicePlan, throughPorts, wireRun } from "./splice.ts";
import {
  addVariableExprs,
  arraysOf,
  duplicateExprs,
  entryExprs,
  freeSpot,
  type Grow,
  connectExprs,
  iconPortExprs,
  newNames,
  modifierExprs,
  removeEntryExprs,
  removeExprs,
  removeVariableExprs,
  renameVariableExprs,
  setParamExprs,
  unnamedWords,
} from "./plans.ts";
import {
  changedIn,
  drawnOn,
  type IconTheirs,
  named,
  numbered,
  renamedIn,
  sameIcon,
  sanitizeIconDef,
  type Shape as IconShape,
  syncPortsWithEntries,
  withTheirsIn,
} from "../icon/look.ts";
import { split, without } from "./wires.ts";

/** What drives a top-level input in a local simulation: k is the value, step height, ramp slope or sine amplitude. */
export type Stimulus = { kind: "constant" | "step" | "ramp" | "sine"; k: number; t0?: number; f?: number };

/** A step of the undo history: the model as this window's change left it, with how many of the others' changes (`Theirs`)
 *  it has in it. The later ones go into it when an undo goes back to it. `of`: the history it is a step of. */
type Own = { graph: Graph; theirs: number; of: number };
/** What the undo history of one file's class goes by, beside the steps that the kit has: the last step of this window's
 *  own, what others changed, in order, and what an undo puts back from: this window's edits, and the texts it saved, which
 *  may have taken a part too. The last edit first, and as many as the history has steps. `shapes`: the words that shapes
 *  of its icon had before, the last ones last, for one that is brought back to what it was (#433). `saves`: this window's,
 *  the last one last, for an undo of what was saved (#624). */
type Ledger = { mine: Own; theirs: Theirs[]; edited: Edited[]; shapes: string[]; saves: Saved[]; pen: Pen };
/** A step of the icon's own history (#610): the icon as this window's change left it, with how many of the others'
 *  changes it has in it, as in `Own`. */
type Drawing = { icon: IconDef; theirs: number; of: number };
/** What that history goes by, beside its steps: the last one, what came into the icon besides, and the icon as the model
 *  has it. `saves`: a shared hub's text has a saved icon as a step of its own, so the history begins again there. */
type Pen = { mine: Drawing; theirs: IconTheirs[]; base: IconDef; saves: number };
/** The history a model has: its file's and its class's, as a file can have several classes and two files one of a name. */
const historyOf = (m?: StudioModel | null) => (m ? `${m.file ?? ""}#${m.name}${m.unread ? " unread" : ""}` : undefined);
/** Why nothing but Text works on a file that omc can't read. */
export const UNREAD = "The text has a mistake: correct it in Text first";
/** The server's answer to `open`; `unread`: what omc says of a text that it can't read. */
type Opened = { file: string; model: string; unread?: Message[] };
/** What shows of a file that omc can't read: its text, to be corrected, and the line where Text marks the mistake. */
async function unreadModel(
  omc: Pick<OmcClient, "readFile">,
  { file, model, unread = [] }: Opened,
): Promise<StudioModel> {
  const mistake = unread.find((one) => one.level === "error" && one.line);
  const line = mistake
    ? await omc.readFile(file).then(
        (text) => markedLine(text, mistake),
        () => Number(mistake.line), // gone meanwhile
      )
    : 0;
  return {
    ...{ name: model, file, components: [], connections: [], params: [], entries: [], connectors: {} },
    unread: { line },
  };
}
type OwnNode = Node<Own>;
type PenNode = Node<Drawing>;
const NO_EDGES: Edge[] = [];
const NOTHING: Graph = { parts: {}, wires: [], params: {} };
const unnumbered = ({ id: _, ...p }: IconShape) => p;
/** What the drawing `d` has otherwise than the icon it was drawn on. */
const drawnIn = (d: { icon: IconDef; of: StudioModel }) =>
  changedIn(syncPortsWithEntries(d.of.icon, d.of.entries), d.icon);
/** A history that begins, number `of`: with the model's graph and its icon as they are. */
function emptyLedger(of: number, graph: Graph, base: IconDef): Ledger {
  const icon = numbered(base);
  const pen: Pen = { mine: { icon, theirs: 0, of }, theirs: [], base: icon, saves: 0 };
  return { mine: { graph, theirs: 0, of }, theirs: [], edited: [], shapes: [], saves: [], pen };
}

/** What the canvas, library and quick-add do beyond the StudioApi the other views see. */
export type Notice = { text: string; failed?: boolean };
const QUIET: Notice = { text: "" };
const NO_ICON: IconDef = { w: 1, h: 1, g: [] };

/** A run that built but stopped (articula#124): an assert, a failed initialization or else; when, its words, where. */
export type RunFailure = {
  /** "stopped": by a person, with what it had calculated by then. */
  kind: "assert" | "init" | "other" | "stopped";
  time?: number;
  text: string;
  condition?: string;
  file?: string;
  line?: number;
  column?: number;
  log: string;
  /** Its line is in an installed library's file (the MSL's), not one of the user's. */
  readonly?: boolean;
};

export type Actions = {
  /** The latest word, for the Console; a failure also stands on the canvas. */
  notice: Notice;
  say(words: string, failed?: boolean): void;
  /** Parts to their new places, and graphics of the diagram, by their place in its list, `by` so much in its units: one
   *  edit, and one step for Undo. */
  move(moves: [name: string, to: Placement][], drawings?: [at: number, by: Xy][]): Promise<void>;
  /** The component dialog's OK: each changed modifier of `part` ("" back to the class's), one edit and one undo step;
   *  `each`: its arrays, whose `fixed` is `each fixed`; `items`: the Modifiers field's (gap 07). */
  modify(
    part: string,
    edits: Record<string, string>,
    each?: string[],
    items?: { head: string; code: string }[],
  ): Promise<void>;
  /** A wire to an array port's element (sum.u[2]); `grow` sets the sizes of its ends in the same edit (+ u[3]: nu = 3). */
  wire(a: string, b: string, grow?: Grow[], instead?: Connection): Promise<void>;
  /** The wire from `a` to `b`, one of them a bus, which takes the other as its signal `name`. `joins`: whoever named it
   *  was told that the bus has that signal. False, with nothing changed, where the name is something else by now: somebody
   *  took it meanwhile, and it is to be asked again. */
  wireAs(name: string, joins: boolean, a: string, b: string, grow?: Grow[], instead?: Connection): Promise<boolean>;
  /** T, ▭, ╱: a Text, Rectangle or Line of the model's own Diagram at (x, y), in the diagram's units. Its place in the
   *  Diagram's list; null when it can't. */
  draw(tool: "text" | "rect" | "line", x: number, y: number): Promise<number | null>;
  /** Other corners, points or words for the graphic at that place. */
  redraw(at: number, to: { points: Xy[] } | { text: string }): Promise<void>;
  /** Writes what Arrange found (canvas/arrange.ts), as one edit: parts' places, wires' points and the diagram's own
   *  graphics. */
  arrange(plan: Plan): Promise<void>;
  /** `wire` drawn through `line`: its two ports and the corners between, from its `a` end. */
  bend(wire: Connection, line: [number, number][]): Promise<void>;
  remove(names: string[], wires: Connection[], drawings?: number[]): Promise<void>;
  /** Where in the model to put a part, set by the canvas that shows the model: at `at`, a point of the view in the
   *  diagram's px, or in the view's middle. */
  centre: { current: ((at?: { x: number; y: number }) => { x: number; y: number }) | null };
  /** Adds a part `cls` in the free spot nearest to `from` (the view's middle), `dropped` there or not; returns its name,
   *  null when it can't. */
  place(cls: string, from?: { x: number; y: number }, dropped?: boolean): Promise<string | null>;
  /** A copy beside each of these parts; returns the copies' names. */
  duplicate(names: string[]): Promise<string[]>;
  /** The splice plan for `cls` into `wire`, or the words why not. */
  planSplice(wire: Connection, cls: string): Promise<{ line: string; apply(): Promise<void> } | { why: string }>;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** In a shared hub, the shown model's file as live text: the Text view's, in place of reading and saving it. */
  live?: LiveModel;
  /** .mo text of the model, for the split view. */
  source(): Promise<string>;
  /** checkModel: its balance and every message omc left, for the Console and Messages panel. */
  checkModel(): Promise<{ reply: string; equations: number; unknowns: number; messages: Message[] }>;
  /** checkModel on a class by name (Check all: each class of a package), queued as Check is. */
  checkClass(name: string): Promise<{ reply: string; equations: number; unknowns: number; messages: Message[] }>;
  /** instantiateModel: the flat Modelica text, for the flat source view. */
  flatModel(): Promise<string>;
  /** The generated station without writing it: path and reason, and the files for the ODE path. */
  preview(): Promise<{ path: "ode"; reason: string; files: Record<string, string>; notices: string[] }>;
  /** A local check run: every variable over [0, stop]; each top-level input fed its stimulus (held at its start value,
   *  else 0, when not given). */
  /** `shapes`: a MultiBody model's visual shapes, for the 3D view. */
  /** `onStage`: compiling, then simulating and up to which time, as the server sees them, and `said`, what the run's program
   *  says as it goes: each message once, and all of them again as the result's `said`. `of`: an open model (#73), else the current one. */
  /** `more.overrides`: parameters for this run only (-override), and `more.hand`: those of them that a person set for it,
   *  beside the setup's; `more.rerun`: the last build again, no compile, when it still fits (articula#109). `rebuilt`:
   *  whether omc compiled. */
  simulate(
    stop: number,
    inputs?: Record<string, Stimulus>,
    solver?: SolverChoice,
    onStage?: (stage: string, said?: Message[], time?: number) => void,
    of?: Of,
    more?: { overrides?: Record<string, number>; hand?: string[]; rerun?: boolean },
  ): Promise<{
    t: number[];
    series: Record<string, (number | null)[]>;
    names: string[];
    shapes?: Shape[];
    rebuilt?: boolean;
    failure?: RunFailure;
    messages?: Message[];
    said?: Message[];
    /** The overrides that OpenModelica didn't take, and why (articula#633): the run has the model's own values there. */
    unused?: { name: string; value: number; why: string }[];
    /** The parameters that are fixed in this build: a run with another value of one builds again (articula#636). */
    builds?: string[];
    /** The parameters it had, those that can be set for a run. */
    parameters?: Record<string, { value: number | boolean | string; unit?: string }>;
    /** The units of its variables, of those that have one. */
    units?: Record<string, string>;
    /** Its place among the model's runs; none when the folder was closed meanwhile. */
    kept?: KeptRun;
  }>;
  /** Stop the running simulation; its simulate() has what was calculated by then, or rejects with "cancelled" when that
   *  is nothing. In a shared hub: one's own, or the run `run`, somebody else's. */
  cancelSimulate(run?: number): Promise<void>;
  /** A shared hub's runs, everyone's, as they go and end; returns stop. The desktop says none. */
  onSharedRun(fn: (run: SharedRun) => void): () => void;
  /** A shared hub's connection, lost and back (OmcClient.onLine); returns stop. */
  onSharedLine(fn: (up: boolean) => void): () => void;
  /** The runs that the server keeps: those of every window, and of everybody in a shared hub. By `of`, here and below:
   *  the model's file, as another one may have a model of its name, else its name. */
  keptRuns(): Promise<Record<string, KeptRuns>>;
  /** A model's, each time they change; returns stop. */
  onKeptRuns(fn: (of: string, kept: KeptRuns) => void): () => void;
  /** Deletes some of a model's runs, by their numbers, or brings those back that were. */
  removeRuns(of: string, runs: number[], back?: boolean): Promise<number[] | void>;
  /** Writes a run into the folder, where it stays, or takes it out again. */
  pinRun(of: string, run: number, pinned: boolean): Promise<void>;
  /** What `simulate` answered of one of them. */
  runResult(of: string, run: number): ReturnType<Actions["simulate"]>;
  /** The curves `vars` of one of them; a variable it lacks is left out. */
  runCurves(of: string, run: number, vars: string[], about: boolean): Promise<Read>;
  /** A kept run's results file, for the plots. */
  openRun: OpenRun;
  /** One curve of one of them, no finer than a card's picture shows. */
  runPicture(of: string, run: number, name: string): Promise<Curves>;
  /** Whether Re-simulate can run `of`'s last build: nothing it compiled has changed since (articula#109). */
  buildFresh(of: Of): Promise<boolean>;
  /** What a run holds each input at while it has no stimulus: its start value, else 0 (1 for true), one for each element
   *  of an array; with a board, its wired pins too. */
  heldInputs(of: Of): Promise<HeldInputs>;
  /** A model's own setup (articula#111): its experiment(…) and its __OpenModelica_simulationFlags(…), each when it has one. */
  readSetup(of: Of): Promise<ModelSetup>;
  /** Keep in the model: write the setup's annotations into the current model (an edit, saved with it). */
  keepSetup(annotations: { experiment: string; flags: string }): Promise<void>;
  dirty: boolean;
  /** `dirty`, or a change was asked for that omc hasn't made yet (#612). */
  unsaved: boolean;
  /** Before the file is let go: each change asked for by now, or while this waits, is made and saved. */
  settle(): Promise<void>;
  /** `asked`: a person pressed Save. A file that changed outside is then refused with `articula.msg.changed-on-disk`,
   *  for them to be asked, and written only over `base`, the text they were asked about; a save a view or another file
   *  opening makes is refused and left to the line above the diagram. One that is gone is refused with
   *  `articula.msg.file-removed`, and written again with `base` null, once the person was asked. */
  save(file?: string, asked?: boolean, base?: string | null): Promise<void>;
  /** Whether the window is on the new file already: written while a run held omc, which reads it later (#1064). */
  saveAs(file: string): Promise<boolean>;
  /** The shown model's file isn't in its place: what was last read stays, and every change is refused. */
  gone: Gone | null;
  /** What this window's own saves from outside the Text view wrote into `file` since this was last asked: its text
   *  before and after each. */
  wrote(file: string): Wrote[];
  /** A save found the file gone before the window had heard of it. */
  lose(): void;
  /** The file is in its place again (written there anew). */
  back(): void;
  /** Out of the trash, where `gone` has an entry. */
  bringBack(): Promise<void>;
  /** The text to keep of a file that is gone: as it was last read, with what is unsaved here. */
  lastText(): string;
  /** A fresh model; a bare name lands in the workspace (none: Articula's own folder). `letGo`: asked once it is made,
   *  as the model that shows still takes changes till then (a run may hold omc for minutes); false, and that one
   *  stays. */
  newModel(name: string, file?: string, letGo?: () => Promise<boolean>): Promise<void>;
  /** `onStep`: what the open waits on (omc's session, the MSL, the file, the parts read so far), for the page to say.
   *  `letGo`: asked once the file is read, as the model before still takes changes till then; false, and that one stays.
   *  Answers whether the file shows. */
  openFile(
    file: string,
    content?: string,
    onStep?: (step: OpenStep) => void,
    letGo?: () => Promise<boolean>,
  ): Promise<boolean>;
  /** Show a model already read this session, without another omc round trip. */
  restore(shown: StudioModel): void;
  /** The model as it is now, also when the page hasn't drawn it yet: what to `restore` later. */
  shown(): StudioModel | null;
  /** No model shown (the last file closed, the workspace closed); what wasn't saved is dropped. */
  close(): void;
  /** The shown model's file loaded into omc again, and what wasn't saved made again on it: once this window's folder
   *  or hub is open again, after another was. */
  again(): Promise<void>;
  /** The class's text with the changes that aren't in the file, as omc last gave it: what a window that can't save
   *  offers to copy. Null with none (an icon's drawing is not in omc until it is saved). */
  changedText(): string | null;
  /** The first open answered: the server's model, or none (the Start page, an empty folder). */
  ready: boolean;
  /** Writes a new class file (and package.order); opening it is the caller's next step. */
  createClass(spec: {
    file: string;
    name: string;
    kind: string;
    within: string;
    base?: string;
    comment?: string;
    bare?: boolean;
    content?: string;
  }): Promise<{ file: string; model: string }>;
  newPackage(parent: string, name: string, within: string): Promise<{ path: string; name: string }>;
  duplicateClass(spec: {
    file: string;
    name: string;
    newName: string;
    within: string;
  }): Promise<{ file: string; model: string }>;
  /** What a rename of the class of `file` would change (#631): asked at once, behind no job of the page's. */
  classUses(spec: { file: string; name: string }): Promise<ClassUses>;
  /** The class renamed, in the models that use it too: all or nothing. `leave`: the files it was told it can't change. */
  renameClass(spec: { file: string; name: string; newName: string; within: string; leave: string[] }): Promise<Renamed>;
  /** Delete…: to the trash (it can come back); `path` is the trash's, in the folder or hub. */
  deleteClass(spec: { file: string; name: string }): Promise<Trashed>;
  deletePackage(spec: { dir: string; root: string }): Promise<Trashed>;
  /** A file or folder to the trash, with all it holds: the Undo of a drop. A class's file goes by deleteClass. */
  deleteFile(file: string): Promise<Trashed>;
  /** A drop into Files is done: the other pages' Files hear of it, once. */
  added(): Promise<void>;
  /** The trash, newest first, and how long it keeps things (ms; null: until emptied). */
  trashList(): Promise<{ list: TrashItem[]; keep: number | null }>;
  /** Back where it was (beside a newcomer as "name (restored)"); `file`: where it is now. */
  trashRestore(id: string): Promise<{ path: string; kind: "file" | "folder"; file: string }>;
  trashDelete(id: string): Promise<void>;
  trashEmpty(): Promise<void>;
  moveClass(spec: { file: string; targetDir: string; within: string }): Promise<{ file: string; model: string }>;
  /** Runs `step`, which moves or renames `file` or rewrites it, and is done once the window shows what became of the
   *  shown model: a change asked for meanwhile waits for that, and is made there. `step` answers where `file` is now. */
  holding<T extends { file: string }>(file: string, step: () => Promise<T>): Promise<T>;
  /** The .mo file itself, for the text editor (list() is the class body only). */
  fileText(): Promise<string>;
  /** That file changed, or is gone: the model is read from it again, unless something of it is unsaved here (#615). What
   *  omc says of its text, or null when it wasn't asked. */
  follow(): Promise<Message[] | null>;
  /** Another page of the folder or hub changed which files it has: the shown model's may be gone, or back (#639). */
  heard(news: FilesNews): void;
  /** A shared hub says the trash's entry was restored, or deleted for good (`deleted`): it may hold the shown file. */
  binSaid(entry: string, deleted: boolean): void;
  /** What omc says of a text, parsed and never loaded (the Text view's marks on a pause). */
  parseText(text: string): Promise<Message[]>;
  /** Write the whole file, reload it through omc and re-read the canvas. `base`: the file's text this one was made
   *  from; a file that says something else by now isn't written (`articula.msg.changed-on-disk`), nor one that is gone
   *  (`articula.msg.file-removed`) but with null, once the person was asked. `as` (Save as): into that file instead, the
   *  model's own left as it is; refused while another view has unsaved edits. */
  saveText(text: string, base: string | null, as?: string, unread?: (e: Error) => void): Promise<void>;
  loadLibrary(lib: string, version?: string): Promise<void>;
  /** The installed boards' parts are other ones (a toolkit installed, updated or removed): what shows of them is read
   *  again. */
  renewParts(): Promise<void>;
};

/** The server's `inputs`: with a board, `pins` are its wired pins (and a servo's), which a run can drive as inputs
 *  although the model has none of them, held at -1 as open ones; `units`, those of them that have one. */
export type HeldInputs = {
  inputs: Record<string, number[]>;
  /** With a board: the pins its station gets as inputs and as outputs, or why export won't make one of it. */
  pins?: string[];
  outs?: string[];
  refused?: string;
  /** The settings its station has from what the model sets on its parts, as `motor.R`: changed on the part. */
  parts?: { part: string; name: string; value: number | boolean; unit?: string }[];
};

/** Delete…'s answer: the trash entry, its path in the folder or hub, and whether a file or a folder went. */
export type Trashed = { id: string; path: string; kind: "file" | "folder" };

const asGraph = (m: StudioModel): Graph => {
  const own = new Set(m.components.map((c) => c.name));
  const pins = Object.fromEntries(
    (syncPortsWithEntries(m.icon, m.entries).ports ?? [])
      .filter((p) => own.has(p.id))
      .map((p) => [p.id, { side: p.side, at: p.at }]),
  );
  return {
    parts: Object.fromEntries(
      m.components.map((c) => [
        c.name,
        { class: c.class, params: c.params, placement: c.placement, ...(c.each ? { each: c.each } : {}) },
      ]),
    ),
    wires: m.connections.map((c) => ({
      a: c.a,
      b: c.b,
      ...(c.points ? { points: c.points } : {}),
      ...(c.line ? { line: c.line } : {}),
    })),
    params: Object.fromEntries(
      m.params.map((p) => [
        p.id,
        { class: p.modelica ?? "Real", value: p.written ?? String(p.default), private: !!p.private },
      ]),
    ),
    drawn: m.drawn ?? [],
    ...(Object.keys(pins).length ? { pins } : {}),
  };
};

/** The selection `names` of the model `was` in `next`: one of the diagram's graphics goes by its place, which another has
 *  once some came or went before it. */
function stillChosen(names: string[], was: StudioModel | null, next: StudioModel | null): string[] {
  const [had, has] = [was?.drawn ?? [], next?.drawn ?? []];
  if (had.length === has.length || names.every((one) => drawingAt(one) === null)) return names;
  return names.flatMap((one) => {
    const at = drawingAt(one);
    const here = at === null ? 0 : has.indexOf(had[at]!);
    return at === null ? [one] : here < 0 ? [] : [drawingId(here)];
  });
}

/** Changes of graphics that the model `m` has at those places, in the model `now`, once their turn comes. */
const graphicEdits = (m: StudioModel, now: StudioModel, changes: [at: number, change: GraphicChange][]) =>
  changes.flatMap(([at, change]) => {
    const [had, has] = [m.drawn ?? [], now.drawn ?? []];
    const here = had.length === has.length ? at : has.indexOf(had[at]!);
    return has[here] === undefined ? [] : [{ graphic: { at: here, was: has[here]!, ...change } }];
  });

/** What the first open waits on (the splash): omc's session, the MSL, the file, then reading the model. */
export type OpenStep =
  | { step: "omc" | "library" | "file" }
  | { step: "read"; model: string; file: string; part?: [done: number, of: number] };

/** Why an example takes no edit (the server says the same, and refuses them too). */
export const exampleWords = (name: string) =>
  `${name} is an example: it opens read-only. Copy it to a folder to change it`;

/** What was asked of the shown model is dropped once another one shows: an undo's step, which is made in the model whose
 *  history it is of (#607), and a question, which would load the file again that the window left, as by a Save as. */
const LEFT = new Error("another model shows");

/** The server's refusal of a window whose folder or hub isn't the open one. */
const OTHER_HUB = "articula.msg.other-hub";

/** Two windows with a class of one name in two files take it from each other: how often each is at it again. */
const TURNS = 5;
const WRITES_HELD = 50; // of those that the Text view hasn't taken in
/** A model that omc took longer than this to read is saved from what it would write now, when a save is asked while it
 *  reads it again after an edit (#597). */
const SLOW_READ = 500;

/** A job that changes the model, while it runs: `token` for what the server kept of the model as its edits left it (""
 *  where nothing was: `prepared`), and `read` resolves once that is written (`saved`), before the job's end. */
type Ahead = {
  model?: string;
  file?: string;
  token: Promise<string>;
  prepared: (token: string) => void;
  read: Promise<void>;
  saved: () => void;
  writing?: Promise<boolean>; // the one write of it, for every save that is asked meanwhile
};
const newAhead = (of?: Of): Ahead => {
  let prepared: Ahead["prepared"] = () => {};
  let saved: Ahead["saved"] = () => {};
  const token = new Promise<string>((done) => (prepared = done));
  const read = new Promise<void>((done) => (saved = done));
  return { model: of?.model, file: of?.from, token, prepared, read, saved };
};
/** `job`, and again after `load` each time omc's class of that name is another file's. */
async function byTurns<T>(job: () => Promise<T>, load: () => Promise<unknown>): Promise<T> {
  for (let turn = 1; ; turn++) {
    try {
      return await job();
    } catch (e) {
      if (!isOtherFile(e) || turn === TURNS) throw e;
    }
    await load();
  }
}

/** Whether a `saveText` failed because the text never reached the file, not because omc can't read what was written. */
export const notWritten = (e: Error) => "notWritten" in e;
/** Whether it failed after the model's own file was written: its text is what the file holds by now. */
export const written = (e: Error) => "written" in e;

/** `readOnly`: an example opened in place (paperboat#75), the words why nothing changes; every edit and every
 *  write is refused here before it reaches omc or the disk. Running it (check, simulate, export) is not. `states`: where
 *  each model's undo is kept while another shows (#214). `drawing`: the Icon tab shows, where Ctrl Z takes back what was
 *  drawn on the icon, and no edit of the diagram, which nobody sees there. */
export function useStudioStore(
  omc: OmcClient,
  status: OmcStatus,
  readOnly?: string,
  states?: DocStates,
  drawing = false,
): { api: StudioApi | null; actions: Actions; error: string; stage: OpenStep; reread: () => void } {
  const [model, setShown] = useState<StudioModel | null>(null);
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  const [dirty, setDirtyState] = useState(false);
  const dirtyNow = useRef(false); // as of the queue's last job: a save queued behind an edit sees it
  /** The model's text as it was saved or opened, read at the first edit after: an undo back to it is clean (#252). */
  const baseline = useRef<string | null>(null);
  /** What was changed since then, in order: made again on the file when omc's class is lost (`reload`). */
  const journal = useRef<Journal>({ steps: [] });
  const ownWrites = useRef<(Wrote & { file: string })[]>([]); // what saves here wrote that Text hasn't taken in
  const editing = useRef<Ahead | null>(null); // of the job that changes the model now
  const lastChange = useRef<Ahead | null>(null); // of the last one asked for, which may wait its turn
  /** What a save of the diagram's unsaved changes would write, worked out as a run began: a save asked for while it
   *  goes writes that, as omc is the run's till it ends (#1064). */
  const heldForRun = useRef<{ of: Of; token: Promise<string> } | null>(null);
  const readTook = useRef(new Map<string, number>()); // the last reading of each model, in ms
  /** The model's text after the last of them. */
  const changed = useRef<string | null>(null);
  const setDirty = useCallback((d: boolean) => {
    dirtyNow.current = d;
    if (!d) {
      baseline.current = null;
      journal.current = { steps: [] };
      changed.current = null;
    }
    setDirtyState(d);
  }, []);
  /** The icon as drawn and not in the file yet, with the class it is of (articula#419), the model it was drawn on and
   *  how much of what others changed it has in it: kept here, so it stays across views; it counts as unsaved, and every
   *  save writes it. */
  const drawn = useRef<{ model: string; icon: IconDef; of: StudioModel; theirs: number } | null>(null);
  const [icon, setDrawnState] = useState<typeof drawn.current>(null);
  const setDrawn = useCallback((d: typeof drawn.current) => {
    drawn.current = d;
    setDrawnState(d);
  }, []);
  const [selection, setSelection] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice>(QUIET);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<OpenStep>({ step: "omc" });
  const [ready, setReady] = useState(false);
  const looks = useRef<IconCache>(new Map());
  const centre = useRef<Actions["centre"]["current"]>(null);
  /** The looks and defaults of one's own classes are asked again. The Standard Library's are kept. */
  const forgetLooks = useCallback(() => {
    const own = (cls: string) => !/^Modelica(Services)?\./.test(cls);
    for (const cls of looks.current.keys()) if (own(cls)) looks.current.delete(cls);
    forgetClasses(own);
    forgetIcons(omc, own);
  }, [omc]);
  /** How often one's own classes were written since the window opened, and how often by when each model was read. A
   *  model read before the last write may show a part as it was. */
  const writes = useRef(0);
  const readAt = useRef(new WeakMap<StudioModel, number>());
  /** A class was written: it, and another that extends it or has it in its icon, may look different. */
  const forgetOwn = useCallback(() => {
    writes.current++;
    forgetLooks();
  }, [forgetLooks]);
  const lastRead = useRef("");
  const current = useRef<StudioModel | null>(null);
  const ledger = useRef<Ledger>(emptyLedger(0, NOTHING, NO_ICON));
  const histories = useRef(0);
  /** Keeps it beside the kit's steps while another model shows: a move or the trash of the file reaches both. */
  const leave = useRef<() => void>(undefined);
  const keepEdited = useCallback((one: Edited) => {
    ledger.current.edited = [one, ...ledger.current.edited].slice(0, 200);
  }, []);
  /** The last step of the icon's history: the kit's canvas has it, and sees it when it is drawn. */
  const [, setPen] = useState<Drawing | null>(null);
  const penned = useCallback((icon: IconDef, theirs = ledger.current.pen.theirs.length) => {
    const { pen, mine } = ledger.current;
    pen.mine = { icon, theirs, of: mine.of };
    setPen(pen.mine);
  }, []);
  /** The step that the history is at, as it is on the model's icon by now: a drawing that isn't saved, or none. */
  const redraw = useCallback(() => {
    const m = current.current;
    const { pen } = ledger.current;
    if (!m) return;
    const icon = syncPortsWithEntries(withTheirsIn(pen.mine.icon, pen.theirs.slice(pen.mine.theirs)), m.entries);
    setDrawn(sameIcon(icon, pen.base) ? null : { model: m.name, icon, of: m, theirs: pen.theirs.length });
  }, [setDrawn]);
  /** The icon that a save has just written: what is read next is that one, as omc has it. */
  const written = useRef<IconDef | null>(null);
  /** The icon of `next` with its shapes' numbers, and what is new in it: this window's, when it was typed (`own`), else
   *  somebody else's. */
  const readIcon = useCallback(
    (next: StudioModel, names: Map<string, string>, own: boolean) => {
      const { pen } = ledger.current;
      const d = drawn.current && historyOf(drawn.current.of) === historyOf(next) ? drawn.current : null;
      if (names.size) {
        const all = d?.theirs === pen.theirs.length;
        pen.theirs.push({ names: [...names] });
        pen.base = renamedIn(pen.base, names);
        // it is in the icon that is drawn and not saved, too
        if (d) {
          const of = { ...d.of, icon: d.of.icon && renamedIn(d.of.icon, names) };
          setDrawn({ ...d, icon: renamedIn(d.icon, names), of, theirs: all ? pen.theirs.length : d.theirs });
        }
      }
      const was = written.current ?? pen.base;
      const icon = next.icon && named(next.icon, was);
      if (icon) next.icon = icon;
      const now = syncPortsWithEntries(icon, next.entries);
      if (!sameIcon(was, now)) {
        const changed = changedIn(was, now);
        const pins = changed.length > 0 && changed.every((key) => key.startsWith("pin ")); // of a new input or output
        // of a save only the form that omc gives it is new, for a step that has it as it was saved
        if (written.current) pen.theirs.push({ from: was, to: now, mine: changedIn(NO_ICON, was) });
        else if (own && !d && !pins) penned(now);
        else pen.theirs.push({ from: was, to: now, mine: d ? drawnIn(d) : [] });
      }
      pen.base = now;
    },
    [penned, setDrawn],
  );
  /** Shows `next`, and `current` has it at once: a queued job runs before React renders, and must not find the model
   *  that was shown before. `own`: this window's edit, or the step of the history an undo has gone back to; without it,
   *  what is new was changed elsewhere, and is no step (#566). A model that was shown before has its history again, and
   *  what is new in it since then was changed elsewhere too (#214). `ownIcon`: the same for its icon. */
  const setModel = useCallback(
    (next: StudioModel | null, own?: true | Graph, ownIcon = !!own) => {
      const was = current.current;
      const step = own === true ? undefined : own;
      const same = historyOf(next) === historyOf(was);
      if (same && was && next) keepPlaces(was, next, step); // the history is by name too
      const to = next ? asGraph(next) : NOTHING;
      if (!same) {
        // a drawing let go with its file (Don't save): the file's icon comes after it, as one more step
        if (drawn.current) penned(ledger.current.pen.base);
        leave.current?.(); // under the name its file has by now
        const key = `${historyOf(next)}#own`;
        const none = emptyLedger(++histories.current, to, syncPortsWithEntries(next?.icon, next?.entries ?? []));
        const data = (next && states?.take<Ledger>(key, "")?.data) ?? none;
        ledger.current = data;
        leave.current = next ? states?.attach(key, () => ({ text: "", data })) : undefined;
      }
      const { mine, theirs } = ledger.current;
      const from = theirs.length > mine.theirs ? theirs.at(-1)!.to : mine.graph;
      const changed = JSON.stringify(from) !== JSON.stringify(to);
      if (step || (own && changed)) ledger.current.mine = { graph: to, theirs: theirs.length, of: mine.of };
      // one entry between two own steps: what somebody changed and took back is nothing
      else if (changed && theirs.length > mine.theirs) theirs.push({ from: theirs.pop()!.from, to });
      else if (changed) theirs.push({ from, to });
      if (next) readIcon(next, same && was ? newNames(was, next) : new Map(), ownIcon);
      setPen(ledger.current.pen.mine);
      setSelection((names) => stillChosen(names, was, next));
      current.current = next;
      setShown(next);
    },
    [penned, readIcon, states],
  );
  const fileQueue = useRef(createFileQueue());
  const trackQueue = fileQueue.current;

  const say = useCallback((words: string, failed?: boolean) => setNotice(words ? { text: words, failed } : QUIET), []);
  // the shown model's file isn't in its place: what was last read stays, and nothing changes it (`writable`)
  const [gone, setGoneState] = useState<Gone | null>(null);
  const goneRef = useRef<Gone | null>(null);
  const setGone = useCallback((next: Gone | null) => {
    goneRef.current = next;
    setGoneState(next);
  }, []);
  const away = gone && model?.file === gone.file ? gone : null;
  const sealed = readOnly ?? (away ? goneRefused(away) : undefined);
  const textLocked = useRef(sealed);
  textLocked.current = sealed;
  const why = sealed ?? (model?.unread ? UNREAD : undefined);
  const locked = useRef(why);
  locked.current = why;
  /** The shown model's file as it was last read or written here, and when: what is kept of it once it is gone, and
   *  what tells a trash entry that took it from an older one of its name. */
  const onDisk = useRef({ file: "", text: "", at: 0 });
  const keep = useCallback(
    (file: string) =>
      void (async () => {
        const at = Date.now();
        onDisk.current = { file, text: await omc.readFile(file), at };
        forgetClosed(file); // read since: what showed as its live text closed is old now
      })().catch(() => {}),
    [omc],
  );
  /** Rejects (and says why) when the model is an example's or its file is gone; nothing is sent. One whose file omc can't
   *  read takes nothing but a corrected `text`. */
  const writable = useCallback((text = false) => {
    const why = text ? textLocked.current : locked.current;
    if (!why) return Promise.resolve();
    setNotice({ text: why, failed: true });
    return Promise.reject(new Error(why));
  }, []);

  // One edit at a time: the queue keeps an undo replay and a drag from interleaving.
  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => trackQueue.enqueue(job), [trackQueue]);
  const [changing, setChanging] = useState(0);
  const changingNow = useRef(0);
  /** A job in the same queue that changes the model: `unsaved` from now on, and not only once omc has made it. */
  const change = useCallback(
    <T,>(job: () => Promise<T>, of?: Of): Promise<T> => {
      setChanging(++changingNow.current);
      const ahead = newAhead(of);
      lastChange.current = ahead;
      const done = trackQueue.change(() => {
        editing.current = ahead;
        return job().finally(() => {
          ahead.prepared("");
          editing.current = null;
        });
      }, ahead.read);
      return done.finally(() => setChanging(--changingNow.current));
    },
    [trackQueue],
  );
  /** A step that moves or renames the shown model's file, or rewrites it, while it runs: what it resolves to is where a
   *  file is after it. Until then the window shows the model as it was, whose file may be gone. */
  const onTheWay = useRef<Promise<(file?: string) => string | undefined>>(undefined);
  const [waiting, setWaiting] = useState(0);
  /** `then`, in the model the window shows: at once, but during such a step once it has ended, in the file's new place,
   *  so that nothing typed meanwhile is lost. With another model shown by then it is said, and not done. */
  const inPlace = useCallback(<T,>(then: () => Promise<T>): Promise<T> => {
    const step = onTheWay.current;
    if (!step) return then();
    const asked = current.current;
    setWaiting((n) => n + 1);
    return step
      .then((now) => {
        const file = current.current?.file;
        if (file === asked?.file || file === now(asked?.file)) return inPlace(then);
        const text = `Not changed: ${asked?.name ?? "the model"} doesn't show any more`;
        setNotice({ text, failed: true });
        throw new Error(text);
      })
      .finally(() => setWaiting((n) => n - 1));
  }, []);
  const holding = useCallback(async <T extends { file: string }>(file: string, step: () => Promise<T>) => {
    let done!: (now: (f?: string) => string | undefined) => void;
    const mine = new Promise<(f?: string) => string | undefined>((ok) => (done = ok));
    onTheWay.current = mine;
    let to = file;
    try {
      const made = await step();
      to = made.file;
      return made;
    } finally {
      if (onTheWay.current === mine) onTheWay.current = undefined;
      done((f) => (f === file ? to : f));
    }
  }, []);
  /** Whether the model of `of` still shows: a change that was asked for in it counts in no other one. */
  const shows = useCallback((of?: Of) => current.current?.name === of?.model && current.current?.file === of?.from, []);
  /** The shown model, with its file. */
  const shownOf = useCallback((): Of | undefined => {
    const m = current.current;
    return m ? { model: m.name, from: m.file } : undefined;
  }, []);
  /** A job in the same queue that only asks omc: the model's file is as it was, so reading it waits for none. */
  const ask = useCallback(<T,>(job: () => Promise<T>): Promise<T> => trackQueue.ask(job), [trackQueue]);

  /** Each model's text as omc had it when it was read: another text later is somebody else's change. */
  const texts = useRef(new WeakMap<StudioModel, string | null>());
  /** The model of `file`, read over several requests. When omc has another file's class of that name before the last one,
   *  as another window opened that, this one's is loaded `again` and read from the start. */
  const read = useCallback(
    async (
      calls: OmcCalls,
      name: string,
      file?: string,
      onPart?: Parameters<typeof readModel>[4],
      again: () => Promise<unknown> = () => calls.op("open", { file }),
    ) => {
      // another model than the last one read: what was saved meanwhile, here or in another window, is asked for
      const of = `${name} ${file}`;
      if (lastRead.current !== of) forgetLooks();
      lastRead.current = of;
      const once = async () => {
        const asks = ofFile(calls, { model: name, from: file });
        const text = await asks.calls.call(`list(${name})`).then(
          (t) => String(parseValue(t)),
          () => null,
        );
        const at = writes.current;
        const began = performance.now();
        const m = await readModel(asks.calls, name, file, looks.current, onPart).catch((e: Error) => {
          throw asks.other() ?? e;
        });
        readTook.current.set(m.name, performance.now() - began);
        const other = asks.other();
        if (other) throw other;
        if (file) keep(file);
        texts.current.set(m, text);
        readAt.current.set(m, at);
        return m;
      };
      return byTurns(once, again);
    },
    [forgetLooks, keep],
  );

  const calls = useCallback(() => callsOf(journal.current, ledger.current.saves), []);
  /** The model's file loaded into omc again, and the journal made again on it: omc lost the class (another folder or
   *  hub was open since), or holds another file's class of its name (another window opened it). */
  const loadAgain = useCallback(async () => {
    const m = current.current;
    if (!m?.file) return;
    await omc.op("open", { file: m.file });
    const of = { model: m.name, from: m.file };
    let lost = 0;
    const { steps, since } = journal.current;
    if (since) {
      // back past a save: all of it at once, as nothing but the text before that save takes it
      const after = String(parseValue(await omc.call(`list(${m.name})`, of)));
      const whole = { was: changed.current, after, parts: [], wires: [], calls: calls() };
      const back = omc.op<{ own: boolean }>("put_back", { ...of, ...whole }).catch(() => ({ own: false }));
      if (!(await back).own) lost = 1;
    }
    for (const [i, step] of since ? [] : steps.entries()) {
      const calls = callsOf({ steps: steps.slice(0, i) }, []);
      if ("graphic" in step) await omc.op("set_graphic", { ...of, ...step, calls }).catch(() => lost++);
      else if ("diagram" in step) await omc.op("set_diagram", { ...of, ...step, calls }).catch(() => lost++);
      else if ("icon" in step) await omc.op("set_icon", { ...of, ...step, calls }).catch(() => lost++);
      else if ("back" in step) await omc.op("put_back", { ...of, ...step.back, calls }).catch(() => lost++);
      else if (/^(false)?$/.test(await omc.call(step.expr, of))) lost++;
    }
    if (lost)
      setNotice({
        text: `${lost} unsaved ${lost === 1 ? "change" : "changes"} couldn't be made again on ${m.name}`,
        failed: true,
      });
  }, [omc]);
  const loading = useRef<Promise<void> | null>(null);
  const reload = useCallback(async () => {
    const going = loadAgain();
    const over = (loading.current = going.catch(() => undefined));
    void over.then(() => loading.current === over && (loading.current = null));
    await going;
  }, [loadAgain]);

  /** `job`, and once more on this window's own file when omc's class of that name is another file's. */
  const own = useCallback(<T,>(job: () => Promise<T>) => byTurns(job, reload), [reload]);
  /** `job`, a part of a change to the shown model. Refused because another window opened another folder or hub, the
   *  change is not dropped: it waits for this window's own, unsaved meanwhile, and `job` is asked again on the model
   *  loaded anew. Only the window's Discard lets it go. */
  const atHome = useCallback(
    async <T,>(job: () => Promise<T>): Promise<T> => {
      for (let left = false; ; left = true) {
        try {
          if (left) await reload();
          return await job();
        } catch (e) {
          if ((e as { id?: string }).id !== OTHER_HUB || !omc.away) throw e;
          await omc.home();
        }
      }
    },
    [omc, reload],
  );
  /** `job`, which names the class `of` and its file, for what isn't in the queue. Where omc holds another file's class of
   *  that name: the shown model is loaded again, then `job` once more; another tab's is loaded for `job` alone, and the
   *  shown one after it. Not for a `question` of the shown model alone, nor from a folder that the window has left: its
   *  file, opened, would take the window back there. */
  const onFile = useCallback(
    async <T,>(of: Of, job: () => Promise<T>, question = false): Promise<T> => {
      const { left } = omc.here();
      if (loading.current) await loading.current; // half of the class isn't the model
      try {
        return await job();
      } catch (e) {
        if (!isOtherFile(e)) throw e;
      }
      if (!shows(of))
        return ask(async () => {
          const load = () => (question || left() ? Promise.reject(LEFT) : omc.op("open", { file: of.from }));
          await load();
          return byTurns(job, load).finally(() => reload().catch(() => undefined));
        });
      const load = () =>
        ask(async () => {
          if (!shows(of)) throw LEFT;
          // somebody else's request may have had it loaded by now: loading it once more would take it from under theirs
          const there = omc.call(`getClassRestriction(${of.model})`, of).then(() => true);
          if (await there.catch((e: Error) => !isOtherFile(e))) return;
          await reload();
        });
      await load();
      return byTurns(job, load);
    },
    [ask, omc, reload, shows],
  );

  /** A question of the shown model, in its turn: not asked where another one shows by then. */
  const askShown = useCallback(
    <T,>(of: Of, job: () => Promise<T>) => ask(() => (shows(of) ? own(job) : Promise.reject(LEFT))),
    [ask, own, shows],
  );

  /** The model read again (`mine`: as `setModel` has it), and its text. `before`: waited for before it shows. */
  const refresh = useCallback(
    async (mine?: true | Graph, before?: () => Promise<void>) => {
      const m = current.current;
      if (!m) return null;
      const again = m.unread && (await omc.op<Opened>("open", { file: m.file, unread: true }));
      const next = again?.unread
        ? await unreadModel(omc, again)
        : await read(omc, again?.model ?? m.name, m.file, undefined, reload);
      await before?.();
      // another model shown while this one was read stays
      if (current.current === m) setModel(next, mine);
      return texts.current.get(next) ?? null;
    },
    [omc, read, reload, setModel],
  );

  /** The class's text as omc has it, or null when omc can't say. */
  const textOfModel = useCallback(
    async (of: Of) =>
      atHome(() => own(() => omc.call(`list(${of.model})`, of))).then(
        (t) => String(parseValue(t)),
        () => null,
      ),
    [omc, own, atHome],
  );

  /** The class's text, before this window changes it: what another window has changed by now is read first, so that it
   *  is not taken for this one's (#566). */
  const catchUp = useCallback(
    async (of: Of) => {
      const text = await textOfModel(of);
      const m = current.current;
      if (text !== null && m?.name === of.model && texts.current.get(m) !== text) await atHome(() => refresh());
      return text;
    },
    [atHome, refresh, textOfModel],
  );

  /** The part's Placement as its class has it now, kept for an undo to put it back as it is written. */
  const placeOf = useCallback(
    async (of: Of, part: string) => {
      const annotation = await atHome(() => own(() => omc.call(`getElementAnnotation(${of.model}.${part})`, of)));
      const written = x.recordIn(String(parseValue(annotation)), "Placement");
      const at = current.current?.components.find((c) => c.name === part)?.placement;
      if (at) asWritten.set(at, written);
      return written;
    },
    [omc, own, atHome],
  );

  // what a shared hub wrote of the live text is read back into the model: a guest's server has the file already and
  // reading it waits for none; this computer's own window reads it as it reads any change from outside
  const guestPage = inSharedHub(globalThis.location?.pathname ?? "");
  const followNow = useRef<() => Promise<unknown>>(undefined);
  const reread = useCallback(
    () => void (guestPage ? ask(() => own(refresh)) : followNow.current!()).catch(() => {}),
    [ask, guestPage, own, refresh],
  );
  // this computer's own window, as `paperboat share` starts: what is unsaved goes into the file before the live text
  // takes over (set below, where saving is)
  const settledNow = useRef<(text: LiveFile) => Promise<boolean>>(undefined);
  const settled = useCallback((text: LiveFile) => settledNow.current!(text), []);
  const live = useLiveFile(omc, model?.file, reread, settled, !!away);
  const liveNow = useRef(live);
  liveNow.current = live;
  /** In a shared hub, the shown file's live text while it is the one that went to the trash. */
  const binnedText = useCallback(() => {
    const text = liveNow.current;
    return typeof text === "object" && (inTrash(text.path) || text.status().trash !== undefined) ? text : undefined;
  }, []);
  // back after a dropped connection: the live text returns by itself, maybe before the server can be asked. What became
  // of the file meanwhile was said to nobody, so a guest's page asks that too, as this computer's own does in `reread`
  useEffect(
    () =>
      omc.onLine?.((up) => {
        if (!up) return;
        reread();
        if (guestPage) void followNow.current!().catch(() => {});
      }),
    [omc, reread, guestPage],
  );

  const pointer = useRef<ReturnType<typeof pointerWatch>>(undefined);
  useEffect(() => {
    const watch = pointerWatch();
    pointer.current = watch;
    return () => watch.stop();
  }, []);
  /** The last run asked for here: its model stays as omc has it until it ends. */
  const runs = useRef<Promise<unknown>>(Promise.resolve());
  const stops = useRef(0); // how often a run was stopped here
  const jobs = useRef(new Set<string>()); // the runs this window asked for that haven't ended, by name
  const behind = useRef(false); // the file changed while something was unsaved here
  const taken = useRef<FilesNews[]>([]); // what the others took from where it was, the last one last
  const lost = useRef(""); // what is said of the shown model's file while it is gone
  /** Says that the shown model's file is gone, and `who` took it, as far as that is known. */
  const isGone = useCallback((file: string, who?: string) => {
    const name = current.current?.name;
    who ??= `${name} isn't in ${file.split("/").pop()} any more: it was renamed, moved or deleted outside this window.`;
    const unsaved = dirtyNow.current || drawn.current?.model === name;
    lost.current = `${who} ${unsaved ? "Your changes are only in this window." : "What shows here is how it was last read."}`;
    setNotice({ text: lost.current, failed: true });
  }, []);
  /** `file`, which the window shows, is gone: locked from here on, with the trash's entry where it has it. */
  const lose = useCallback(
    async (file: string) => {
      if (goneRef.current?.file === file) return;
      setGone({ file });
      const [place, { list }] = await Promise.all([
        omc.op<{ root?: string }>("workspace"),
        omc.op<{ list: TrashItem[] }>("trash_list"),
      ]);
      const root = `${(place.root ?? "").replace(/[\\/]+$/, "")}/`;
      const since = onDisk.current.file === file ? onDisk.current.at : performance.timeOrigin;
      const entry = file.startsWith(root) ? tookFile(list, file.slice(root.length), since)?.id : undefined;
      if (entry && goneRef.current?.file === file) setGone({ file, entry });
    },
    [omc, setGone],
  );
  /** The file is in its place again: what was said of it goes. */
  const back = useCallback(() => {
    const was = goneRef.current;
    const said = [lost.current, was && goneRefused(was)];
    setGone(null);
    lost.current = "";
    setNotice((now) => (said.includes(now.text) ? QUIET : now));
  }, [setGone]);
  /** The model as its file has it by now, which another program, another window or a guest of the hub wrote (#615). With
   *  something unsaved here nothing changes: the next save joins the two. */
  const follow = useMemo(
    () =>
      paced(async () => {
        await runs.current;
        await pointer.current?.up();
        return ask(async () => {
          const m = current.current;
          const none = { took: 0, said: null };
          const there = (file: string) =>
            omc.readFile(file).then(
              () => "",
              (e: { id?: string }) => e.id ?? "unread",
            );
          const missing = async (file: string) => (await there(file)) === "articula.msg.no-file";
          if (goneRef.current && goneRef.current.file === m?.file) {
            const { entry } = goneRef.current;
            // a list that can't be had says nothing: the entry counts as there
            const held = () =>
              omc.op<{ list: TrashItem[] }>("trash_list").then(
                ({ list }) => list.some((item) => item.id === entry),
                () => true,
              );
            const why = await there(m.file);
            if (why) {
              // deleted for good while the window heard nothing: there is nothing to restore
              if (why === "articula.msg.no-file" && entry && !(await held())) setGone({ file: m.file });
              return none;
            }
            const text = binnedText();
            if (text) {
              // still in the trash: what has its name now is another file
              if (!entry || (await held())) return none;
              await rejoinLive(text.path);
            }
            back();
          }
          behind.current = !!m && (dirtyNow.current || drawn.current?.model === m.name);
          if (!m?.file) return none;
          if (m.unread && !(await missing(m.file))) {
            await refresh();
            return none;
          }
          if (behind.current) {
            // gone with something unsaved here: noticed all the same
            if (await missing(m.file)) {
              isGone(m.file, goneWords(m.file, taken.current));
              void lose(m.file).catch(() => {});
            } else forgetClosed(m.file);
            return none;
          }
          const began = performance.now();
          const of = { model: m.name, from: m.file };
          type CaughtUp = { state: "read" | "same" | "kept" | "gone"; messages: Message[] };
          const { state, messages } = await own(() => omc.op<CaughtUp>("catch_up", of));
          const said = lost.current;
          if (state === "gone") {
            isGone(m.file, goneWords(m.file, taken.current));
            // the class may only have been renamed in it: the file itself is what counts
            if (await missing(m.file)) void lose(m.file).catch(() => {});
          } else {
            forgetClosed(m.file);
            setNotice((now) => (said && now.text === said ? QUIET : now));
          }
          // a part of it may be of a class written since it was read (a model kept under its tab)
          const stale = (readAt.current.get(m) ?? writes.current) !== writes.current;
          if (state === "read") forgetOwn(); // the other classes of the file changed too
          // omc has it already when another window wrote it
          if (state === "read" || (state === "same" && (stale || (await textOfModel(of)) !== texts.current.get(m))))
            await refresh(undefined, () => pointer.current?.up() ?? Promise.resolve());
          return { took: performance.now() - began, said: messages };
        });
      }),
    [ask, back, binnedText, forgetOwn, isGone, lose, omc, own, refresh, setGone, textOfModel],
  );

  followNow.current = follow;

  const heard = useCallback(
    (news: FilesNews) => {
      if (news.gone.length) taken.current = [...taken.current, news].slice(-50);
      const file = current.current?.file;
      const who = file && goneWords(file, [news]);
      if (file && who) {
        isGone(file, who); // also while something is unsaved here
        void lose(file).catch(() => {});
      }
      void follow();
    },
    [follow, isGone, lose],
  );

  /** `one` as its call: a part's move is written from its Placement as its class has it now. */
  const callOf = useCallback(
    async (one: string | Move, of: Of | undefined) => {
      // a part that leaves its place: how that was written, for the move and for its undo
      const part = typeof one === "string" ? /^(?:update|delete)Component\((\w+),/.exec(one)?.[1] : one.part;
      const written = part && of ? await placeOf(of, part) : "";
      if (typeof one === "string") return one;
      const from = current.current?.components.find((c) => c.name === part)?.placement;
      const place = "as" in one ? placedBack(written, from, one.to, one.as) : movedPlace(written, one.to);
      return x.updateComponent(of!.model, one.class, one.part, one.to, place);
    },
    [placeOf],
  );

  /** `asked` with `inner` said of each new part whose class asks for it. omc's addComponent writes it unasked; in the
   *  file's own text it has to be said (#643). */
  const withInner = useCallback(
    async <T extends Edit>(asked: T[]) => {
      const each = asked.map(async (one): Promise<(T | string)[]> => {
        const [, part, cls, of] =
          (typeof one === "string" && /^addComponent\((\w+), ([\w.]+), ([\w.]+), annotate=/.exec(one)) || [];
        const asked: OmcCalls = {
          call: (expr, of) => atHome(() => omc.call(expr, of)),
          op: <T,>(name: string, args?: OpArgs) => atHome(() => omc.op<T>(name, args)),
        };
        const asks = cls && (await classLook(asked, looks.current, cls, "")).inner !== undefined;
        return asks ? [one, x.setInner(of!, part!)] : [one];
      });
      return (await Promise.all(each)).flat();
    },
    [omc, atHome],
  );

  /** `change` made in the shared hub's live text, then written and read back. */
  const inLive = useCallback(
    async (change: (text: LiveFile) => unknown) => {
      if (live === "outside") throw new Error("Nothing changed: this file is not in the shared hub");
      if (!live || live === "wait") throw new Error("Nothing changed: the shared hub doesn't answer");
      await change(live);
      const { saved, movedOn, why } = await live.save();
      if (live.overtaken()) throw new Overtaken();
      await own(refresh);
      // moved on: the hub has this change, and somebody's newer words are on their way to the file
      if (!saved && !movedOn) throw new Error(`Not in the file yet: ${why ?? "the shared hub doesn't answer"}`);
    },
    [live, own, refresh],
  );

  /** omc's words for a failed call: what it said since the last one. `of`: the class and file edited. `back`: the step
   *  an undo or a redo goes to, which makes the edits. Answers what to say of it. */
  const run = useCallback(
    async (asked: Edit[], of: Of | undefined, back?: Own) => {
      // a move to where the part is by now changes nothing: told here, as the edits asked for before it may have moved it
      // one with no place in its class is given the one it is drawn at (Arrange)
      const stays = (one: Move) =>
        current.current?.components.some((c) => c.name === one.part && !c.unplaced && same(c.placement, one.to));
      const due = () => asked.filter((one) => typeof one === "string" || !("part" in one) || !stays(one));
      if (live && of?.from) {
        const { model: cls, from } = of;
        await omc.line?.(); // what is drawn as the line is cut for a moment (a right that changes) waits for it
        const calls: string[] = [];
        const graphics: GraphicEdit[] = [];
        const free: string[] = [];
        // a part that another took out meanwhile has nothing left to move
        const gone = (move: Move) =>
          current.current?.name === cls && !current.current.components.some((c) => c.name === move.part);
        const there = (move: Move) => !stays(move) && !gone(move);
        for (const one of due())
          if (typeof one === "string") calls.push(await callOf(one, of));
          else if ("part" in one) {
            if (there(one)) calls.push(await callOf(one, of));
          } else if ("graphic" in one) graphics.push(one.graphic);
          else if ("diagram" in one) {
            for (const move of one.diagram.moves) if (there(move)) calls.push(await callOf(move, of));
            calls.push(...one.diagram.exprs);
            graphics.push(...one.diagram.graphics);
          } else if ("free" in one) free.push(...one.free);
        const exprs = await withInner(calls);
        const more = { ...(free.length ? { free } : {}), ...(graphics.length ? { graphics } : {}) };
        if (exprs.length || graphics.length) await inLive((text) => drawLive(omc, text, from, cls, { exprs, ...more }));
        return "";
      }
      /** The model it is for still shows, asked before anything is noted of it: the journal, the undo and that something
       *  isn't saved are the shown model's. After Don't save it is another one: a change says so, an undo isn't made. */
      const still = () => {
        if (!shows(of)) throw back ? LEFT : new Error(`Not changed: ${of?.model ?? "the model"} doesn't show any more`);
      };
      const before = of ? await catchUp(of) : null;
      still();
      let edits = due();
      if (asked.length && !edits.length) return "";
      const had = current.current;
      const step = back && withTheirs(back.graph, ledger.current.theirs.slice(back.theirs));
      const { saves, edited } = ledger.current;
      const saved = (changes: Change[]) => !!takenBack(journal.current, saves, changes)?.journal.since;
      if (step && had) edits = goBack(had.name, asGraph(had), step, before, edited, saved);
      edits = await withInner(edits);
      still();
      const first = !dirtyNow.current && baseline.current === null;
      if (first) baseline.current = before;
      const did: Change = { sent: [], took: [] };
      const note = (step: Step) => {
        journal.current.steps.push(step);
        did.sent.push(step);
      };
      for (const one of edits) {
        if (typeof one !== "string" && "free" in one) continue;
        if (typeof one !== "string" && "of" in one) {
          const { of: gone, changes, ...what } = one;
          const back = { ...what, was: gone.was, after: gone.after };
          // without that edit, the changes are the file's own text with these calls in it
          const left = takenBack(journal.current, saves, changes);
          const ask = { ...of, ...back, ...(left ? { calls: callsOf(left.journal, saves) } : {}) };
          const put = await atHome(() => own(() => omc.op<{ own: boolean }>("put_back", ask)));
          still();
          if (left && put.own) {
            journal.current = left.journal;
            did.sent.push(...left.did.sent);
            did.took.push(...left.did.took);
          } else note({ back });
          continue;
        }
        if (typeof one !== "string" && "graphic" in one) {
          // the server writes it into the Diagram as its source has it
          await atHome(() => own(() => omc.op("set_graphic", { ...of, ...one, calls: calls() })));
          still();
          note(one);
          continue;
        }
        if (typeof one !== "string" && "diagram" in one) {
          // all of it in one write: a call of omc's for each would read and load the class again every time
          const exprs: string[] = [];
          for (const move of one.diagram.moves) if (!stays(move)) exprs.push(await callOf(move, of));
          const diagram = { exprs: [...exprs, ...one.diagram.exprs], graphics: one.diagram.graphics };
          await own(() => omc.op("set_diagram", { ...of, diagram, calls: calls() }));
          still();
          note({ diagram });
          continue;
        }
        if (typeof one !== "string" && "pin" in one) {
          const ports = (syncPortsWithEntries(had?.icon, had?.entries ?? []).ports ?? []).map((p) =>
            p.id === one.pin ? { ...p, side: one.side, at: one.at } : p,
          );
          const [expr] = had
            ? await iconPortExprs(had, { ...(had.icon ?? NO_ICON), ports }, (part) => placeOf(of!, part))
            : [];
          if (!expr) continue;
          const answer = await atHome(() => own(() => omc.call(expr, of)));
          if (answer === "false" || answer === "") {
            const why = (await omc.call("getErrorString()").catch(() => ""))
              .replace(/^"|"$/g, "")
              .replace(/\\n/g, "\n")
              .trim();
            throw new Error(why || `omc refused ${expr.slice(0, expr.indexOf("("))}`);
          }
          still();
          note({ expr });
          continue;
        }
        const expr = await callOf(one, of);
        const answer = await atHome(() => own(() => omc.call(expr, of)));
        if (answer === "false" || answer === "") {
          const why = (await omc.call("getErrorString()").catch(() => ""))
            .replace(/^"|"$/g, "")
            .replace(/\\n/g, "\n")
            .trim();
          throw new Error(why || `omc refused ${expr.slice(0, expr.indexOf("("))}`);
        }
        still();
        note({ expr });
      }
      setDirty(true);
      /** What the edits made of the model, `now` its text: kept for an undo, and dirty while it differs from what was
       *  saved (an undo back to that leaves no dot, #252). */
      const made = (now: string | null) => {
        const was = baseline.current;
        if (had && before !== null)
          keepEdited({
            ...{ was: before, after: now, had: asGraph(had) },
            ...{ ...did, anew: edits.some(isAnew) },
          });
        changed.current = now;
        const rest = atRest(journal.current);
        setDirty(was === null || now === null || now !== was);
        if (!dirtyNow.current) journal.current = rest;
      };
      const ahead = editing.current;
      // omc takes long to read this model: what a save would write is worked out first, so that a save asked for while
      // it is read, as Text is shown, waits for none of that (#597)
      if (ahead && of && (readTook.current.get(of.model) ?? 0) > SLOW_READ && drawn.current?.model !== of.model) {
        made(await textOfModel(of));
        still();
        const kept = omc.op<{ token?: string }>("prepare_save", { ...of, calls: calls() });
        ahead.prepared((await kept.catch((): { token?: string } => ({}))).token ?? "");
        await atHome(() => refresh(step ?? true));
        still();
      } else {
        const now = await atHome(() => refresh(step ?? true));
        still();
        made(now);
      }
      return step && !edits.length ? "Nothing to take back: it was changed elsewhere since" : "";
    },
    [omc, live, inLive, own, atHome, calls, callOf, withInner, refresh, catchUp, textOfModel, setDirty, keepEdited],
  );

  const failed = useCallback(
    (e: Error) => {
      setNotice({ text: e.message, failed: true });
      void ask(() => refresh(true)).catch(() => {}); // omc may have applied some of it; show what it has
    },
    [ask, refresh],
  );
  /** `edit` and `save` as they are by now: what waited for a move goes through them (the file's live text is another). */
  const editNow =
    useRef<(exprs: Edit[] | ((now: StudioModel) => Edit[] | Promise<Edit[]>)) => Promise<void>>(undefined);
  /** `job`, and again while it was overtaken in a shared hub: another's change of the same lines was taken first, or of
   *  the name it gave (#629). What is there is read, and the job works its change out again on it. */
  const inTurns = useCallback(
    async <T,>(job: () => Promise<T>): Promise<T> => {
      for (let turn = 1; ; turn++) {
        try {
          return await job();
        } catch (e) {
          const theirs = e instanceof Overtaken || (!!live && / is taken$/.test((e as Error).message));
          if (turn === 4 || !theirs) throw e;
          await own(refresh);
        }
      }
    },
    [live, own, refresh],
  );

  /** The files that omc has still to read, as a run held it while they were written (#1064). */
  const toRead = useRef(new Set<string>());
  /** What was typed is in `file`, written while a run or an export holds omc: the window is on that file at once, and omc
   *  reads it as soon as it is free. `of`: the model as it was shown; `unread`: told when omc can't read the text. */
  const readLater = useCallback(
    (of: Of, file: string, unread?: (e: Error) => void) => {
      const m = current.current;
      if (!m || !shows(of)) return;
      forgetOwn();
      const as = file !== of.from;
      // Both asked now, so that they are answered in this order and ahead of all that is asked from here on: the class
      // as it was, for an undo of what was typed, and the file for omc to read
      const was = as || m.unread || toRead.current.has(file) ? Promise.resolve(null) : textOfModel(of);
      const opened = toRead.current.has(file) ? null : omc.op<{ file: string; model: string }>("open", { file });
      // Save as: this window's file from here on, so that what is typed next is saved into it
      if (as) setModel({ ...m, file });
      setDirty(false);
      say(`Saved ${of.model}`);
      if (!opened) return; // one that is asked already reads the file as it is by then
      toRead.current.add(file);
      const answered = () => void toRead.current.delete(file);
      void opened.then(answered, answered);
      // behind what holds omc: not one of the jobs that a read of the file waits for
      void ask(async () => {
        const got = await opened;
        const before = await was;
        const next = await read(omc, got.model, got.file);
        const had = current.current;
        // another file shows by now, or something here is newer: the next save, or look at the file, joins them
        if (!had || had.file !== file || dirtyNow.current || drawn.current?.model === had.name) return;
        if (before !== null)
          keepEdited({ ...{ was: before, after: null, had: asGraph(had) }, ...{ sent: [], took: [], anew: true } });
        setModel({ ...had, params: next.params });
        setModel(next, true);
        setSelection([]);
      }).catch((e: Error) => unread?.(e));
    },
    [omc, ask, forgetOwn, keepEdited, read, say, setDirty, setModel, shows, textOfModel],
  );

  /** `exprs`: the edits, or what makes them once their turn comes, of the model with every edit before them in it. */
  const edit = useCallback(
    (exprs: Edit[] | ((now: StudioModel) => Edit[] | Promise<Edit[]>)): Promise<void> => {
      // worked out once the model is in its file's new place, where this waited for one
      if (onTheWay.current) return inPlace(() => editNow.current!(exprs));
      // the class and file as the edit was made, not as they are when its turn comes
      const m = current.current;
      const of = m ? { model: m.name, from: m.file } : undefined;
      const once = async () => {
        if (typeof exprs !== "function") return run(exprs, of);
        // what an edit is made of may be asked of the server, too
        const asked = m ? await atHome(async () => exprs(shows(of) ? current.current! : m)) : [];
        return asked.length ? run(asked, of) : "";
      };
      return locked.current
        ? writable()
        : change(() => inTurns(once), of).then(
            (words) => say(words),
            (e: Error) => {
              failed(e);
              throw e;
            },
          );
    },
    [change, failed, inPlace, inTurns, atHome, run, say, shows, writable],
  );
  editNow.current = edit;

  /** The drawn icon `d` into the class, in omc or in the shared hub's live text: what was changed in it and nothing
   *  else. */
  const putIcon = useCallback(
    async (m: StudioModel, d: NonNullable<typeof drawn.current>, ownPins = false) => {
      const was = d.of.icon ?? NO_ICON;
      const clean = sanitizeIconDef(d.icon, m.entries);
      let made = false;
      const isIn = (gone: string[]) => {
        made = true;
        const { shapes, pen } = ledger.current;
        ledger.current.shapes = [...shapes.filter((words) => !gone.includes(words)), ...gone].slice(-50);
        written.current = withTheirsIn(clean, pen.theirs.slice(d.theirs));
      };
      try {
        const at = { model: m.name, from: m.file };
        const exprs = await iconPortExprs({ ...m, icon: d.of.icon }, clean, (part) => placeOf(at, part));
        const icon: IconEdit = {
          ...{ was: { ...was, g: was.g.map(unnumbered) }, now: drawnOn(was, clean), bases: d.of.iconBases ?? [] },
          ...{ extent: d.of.iconExtent ?? plateExtent(d.of.icon), old: ledger.current.shapes },
        };
        if (live) {
          const draw = async (text: LiveFile) =>
            isIn(await drawLive(omc, text, m.file!, m.name, { exprs, icon }, "typed"));
          await inTurns(() => inLive(draw));
        } else {
          const set = () => omc.op<{ gone: string[] }>("set_icon", { ...at, icon, calls: calls() });
          isIn((await own(set)).gone);
          journal.current.steps.push({ icon });
          setDirty(true); // omc's model has it, the file not yet
          for (const expr of exprs) {
            await atHome(() => own(() => omc.call(expr, at)));
            journal.current.steps.push({ expr });
          }
          changed.current = await textOfModel(at);
          await atHome(() => refresh(ownPins || undefined));
        }
      } catch (e) {
        if ((e as { id?: string }).id !== "articula.msg.draw-gone") throw e;
        await own(refresh);
        redraw();
        throw new Error(
          "Not saved: somebody else changed the same shapes. Yours are drawn over theirs now: save again to keep yours",
        );
      } finally {
        written.current = null;
        if (made && live) ledger.current.pen.saves++;
        if (made && drawn.current === d) setDrawn(null);
        else if (made) redraw(); // drawn on while this was written
      }
    },
    [omc, live, inLive, inTurns, own, atHome, placeOf, redraw, refresh, setDirty, setDrawn, textOfModel],
  );

  /** A save wrote `into`: what it wrote over what (`wrote`), and the texts kept of it. Nothing is unsaved. */
  const wroteFile = useCallback(
    (into: string | undefined, { was, now, wrote }: { was?: string; now?: string; wrote?: Wrote }) => {
      forgetOwn();
      if (into) keep(into);
      if (into && wrote) ownWrites.current = [...ownWrites.current, { file: into, ...wrote }].slice(-WRITES_HELD);
      const { saves } = ledger.current;
      ledger.current.saves = was && now ? withSave(journal.current, saves, was, now) : [];
      setDirty(false);
    },
    [setDirty, forgetOwn, keep],
  );

  /** Writes `m`'s file, the drawn icon with it. What can't be written stays unsaved. Run it queued. */
  const write = useCallback(
    async (m: StudioModel, file?: string, asked = false, base?: string | null, ownPins = false) => {
      const d = drawn.current?.model === m.name ? drawn.current : null;
      if (d) await putIcon(m, d, ownPins);
      if (live) return; // a shared hub's text has every other edit already
      const { others, was, now, wrote } = await own(() =>
        omc.op<{ others?: boolean; was?: string; now?: string; wrote?: Wrote }>("save", {
          ...{ model: m.name, from: m.file },
          ...(asked ? {} : { unasked: true }),
          ...(base === undefined ? {} : { base }),
          // what the file's own text takes, where omc would lay the class out anew
          ...(file ? { file } : { calls: calls() }),
        }),
      ).catch((e) => {
        // the class has the drawing and the file doesn't: the Icon tab still has it to save
        const now = current.current;
        if (d && !drawn.current && now?.icon)
          setDrawn({ model: now.name, icon: now.icon, of: now, theirs: ledger.current.pen.theirs.length });
        throw e;
      });
      wroteFile(file ?? m.file, { was, now, wrote });
      if (others) await refresh(); // the file has what another program wrote, too (a guest of a shared hub's typing)
    },
    [omc, live, putIcon, own, refresh, wroteFile],
  );

  /** What prepare_save kept as `token`, written into `file` while omc reads the model again: false where it wasn't. */
  const writeAhead = useCallback(
    async (file: string, token: string) => {
      type Written = { was: string; now: string; wrote: Wrote };
      // long: a write given up on and made all the same would read as another program's to the save after it
      const got = await omc.beside<Written>("save_prepared", { token }, 60_000);
      if (!got) return false;
      void omc.op("saved_prepared", { token }).catch(() => {}); // omc's turn: after what it reads now
      wroteFile(file, got);
      return true;
    },
    [omc, wroteFile],
  );

  // Open the server's model once the connection is up; none: the Start page or the folder alone. The reading is of
  // one folder or hub: left while it runs, it is dropped, failed or not, and what is open then is read (after another
  // window's switch the page is loaded again for it, App.tsx).
  useEffect(() => {
    let live = true;
    const first = async () => {
      const before = current.current;
      let left = () => false; // until `open` says which folder or hub it answered for
      try {
        const opened = await omc.op<Opened | { file: null; model: null }>(
          "open",
          { unread: true },
          (step) => live && (step === "omc" || step === "library" || step === "file") && setStage({ step }),
        );
        const here = omc.here();
        left = here.left;
        if (opened.file && opened.model) {
          const { model, file } = opened;
          setStage({ step: "read", model, file });
          const m = opened.unread
            ? await unreadModel(omc, opened)
            : await read(here.calls, model, file, (done, of) => {
                if (live) setStage({ step: "read", model, file, part: [done, of] });
              });
          // not in place of one that was asked for meanwhile: a link's file may be read before the server's own
          if (live && !left() && current.current === before) {
            setModel(m);
            setDirty(false);
          }
        }
      } catch (e) {
        if (live && !left()) return setError((e as Error).message);
      }
      if (!live) return;
      if (!left()) return setReady(true);
      // what the dropped reading was refused is kept for no class
      looks.current = new Map();
      forgetClasses();
      forgetIcons(omc);
      if (!omc.away) void first();
    };
    void first();
    return () => {
      live = false;
    };
  }, [omc, setModel]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- undo over the model's parts and wires ---
  // --- one node of the kit's canvas is the whole model, as this window's last change left it ---
  const canvas = useMemo<OwnNode[]>(
    () => [{ id: "model", position: { x: 0, y: 0 }, data: ledger.current.mine }],
    [model],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  /** The step an undo or a redo goes to, in its turn (`inTurn`). Rejects when it isn't made: the history has it still. */
  const goTo = async ([one]: OwnNode[]) => {
    await writable();
    const m = current.current;
    try {
      if (!m || one!.data.of !== ledger.current.mine.of) throw LEFT;
      say(await run([], { model: m.name, from: m.file }, one!.data), true); // on the canvas: that Ctrl Z did nothing
    } catch (e) {
      if (e !== LEFT) failed(e as Error);
      throw e;
    }
  };
  const seen = useRef<StudioModel | null>(null);
  const unseen = useRef<(() => void)[]>([]);
  useLayoutEffect(() => {
    seen.current = model;
    for (const drawn of unseen.current.splice(0)) drawn();
  }, [model]);
  /** An undo or a redo is a job of the queue: it goes back from what the edits before it have made (paperboat-ui#654),
   *  once that is drawn, as the history knows no other. */
  const inTurn = useCallback(
    (go: () => Promise<void>) => {
      const { canUndo, canRedo } = steps.current;
      const any = canUndo || canRedo || dirtyNow.current || changingNow.current; // else it changes nothing
      void (any ? change : enqueue)(async () => {
        while (seen.current !== current.current) await new Promise<void>((drawn) => unseen.current.push(drawn));
        await go();
      });
    },
    [change, enqueue],
  );
  const history = useUndo<OwnNode, Edge>(
    canvas,
    NO_EDGES,
    goTo,
    () => undefined,
    historyOf(model),
    !live && !drawing,
    states,
    inTurn,
  );
  // useUndo hands out new functions every render; the actions keep one pair
  const steps = useRef(history);
  steps.current = history;
  // --- undo over the icon, on its own tab: the drawing alone, which a save then writes ---
  const { mine, saves } = ledger.current.pen;
  const sheet = useMemo<PenNode[]>(() => [{ id: "icon", position: { x: 0, y: 0 }, data: mine }], [mine]);
  const pens = useUndo<PenNode, Edge>(
    sheet,
    NO_EDGES,
    async ([one]) => {
      if (one!.data.of !== ledger.current.mine.of) throw LEFT;
      ledger.current.pen.mine = one!.data;
      setPen(one!.data);
      redraw();
    },
    () => undefined,
    model && `${historyOf(model)}#icon${live ? ` ${saves}` : ""}`,
    drawing && !why,
    live ? undefined : states,
  );
  const strokes = useRef(pens);
  strokes.current = pens;
  /** A shared hub's: this person's own drawings, in the live text's history. */
  const again = useCallback(
    (which: "undoDraw" | "redoDraw") =>
      void enqueue(() =>
        inLive(async (text) => {
          if (!text[which === "undoDraw" ? "canUndoDraw" : "canRedoDraw"]()) return; // pressed once more than there is
          if (!(await text.flush())) throw new Error("Nothing changed: the shared hub doesn't answer");
          if (!text[which]()) throw new Error("Nothing changed: somebody else has changed those lines since");
        }),
      ).then(
        () => setNotice(QUIET),
        (e: Error) => setNotice({ text: e.message, failed: true }),
      ),
    [enqueue, inLive],
  );
  const undo = useCallback(() => {
    if (drawing) strokes.current.undo();
    else if (live) again("undoDraw");
    else steps.current.undo();
  }, [drawing, live, again]);
  const redo = useCallback(() => {
    if (drawing) strokes.current.redo();
    else if (live) again("redoDraw");
    else steps.current.redo();
  }, [drawing, live, again]);
  const found = useDraws(live, !drawing, undo, redo) ?? history;
  const { canUndo, canRedo } = drawing ? pens : found;

  /** One change of the icon, unsaved until a save: `change` gets the icon as it is drawn by now. */
  const draw = useCallback(
    (change: (was: IconDef) => IconDef) => {
      const m = current.current;
      if (!m) return;
      const { pen } = ledger.current;
      const d = drawn.current ?? { model: m.name, icon: pen.base, of: m, theirs: pen.theirs.length };
      const next = { ...d, icon: numbered(change(d.icon)) };
      // what somebody else has changed since it was begun isn't in it: what it changes too stays as it is drawn
      for (const one of pen.theirs.slice(d.theirs))
        if ("mine" in one) one.mine = [...new Set([...one.mine, ...drawnIn(next)])];
      penned(next.icon, d.theirs);
      setDrawn(next);
    },
    [penned, setDrawn],
  );

  // --- the StudioApi ---
  const api = useMemo<StudioApi | null>(() => {
    if (!model) return null;
    const name = model.name;
    // a change is worked out of the model as it is when it is made, never of the one React drew last: that one may go by
    // another name by now (a move). What it refuses is the caller's to say, at once
    const made = (make: (now: StudioModel) => string[]) => {
      make(current.current ?? model);
      return edit(make);
    };
    return {
      model,
      selection,
      status,
      readOnly: why,
      omc,
      onFile(job, question) {
        const of = shownOf() ?? { model: name, from: model.file };
        return onFile(of, () => job(of), question);
      },
      select: (names) => setSelection((prev) => (prev.join() === names.join() ? prev : names)),
      async setParam(path, value) {
        return made((m) => setParamExprs(m, path, value));
      },
      async setParams(values) {
        return made((m) => values.flatMap(([path, value]) => setParamExprs(m, path, value)));
      },
      async addComponent(cls, partName, at, wires = [], mods = {}) {
        await edit((m) => [
          x.addComponent(m.name, cls, partName, at, { mods }),
          ...wires.map(([a, b]) => x.addConnection(m.name, a, b)),
        ]);
      },
      async addVariable(id, value, isPrivate) {
        await made((m) => addVariableExprs(m, id, value, isPrivate));
      },
      async setPrivate(id, isPrivate) {
        await edit((m) => [x.setVariable(m.name, id, isPrivate)]);
      },
      async renameVariable(from, to) {
        await made((m) => renameVariableExprs(m, from, to));
      },
      async removeVariable(id) {
        await made((m) => removeVariableExprs(m, id));
      },
      async connect(a, b) {
        const planned = (m: StudioModel) => {
          const plan = connectExprs(m, a, b);
          if ("error" in plan) throw new Error(plan.error);
          return plan.exprs;
        };
        try {
          await made(planned);
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      },
      async addEntry(kind, target) {
        await made((m) => entryExprs(m, kind, target));
      },
      async removeEntry(entry) {
        await made((m) => removeEntryExprs(m, entry));
      },
      iconDraft: icon?.model === name ? icon.icon : null,
      drawIcon(change) {
        // not one that comes just as another model does
        if (!locked.current && historyOf(current.current) === historyOf(model))
          void inPlace(async () => draw(change)).catch(() => {});
      },
      async setIcon(next: IconDef) {
        await writable();
        if (!drawn.current || !sameIcon(drawn.current.icon, next)) draw(() => next);
        await enqueue(() => write(model, undefined, false, undefined, !drawingRef.current));
      },
      async exportStation(
        mode: ExportMode,
        onProgress: (p: ExportProgress) => void,
        port?: number,
        offset?: number,
      ): Promise<ExportResult> {
        return enqueue(async () => {
          if (!model.file) throw new Error("save the model to a file first");
          // what goes already is asked after, or stopped, by its port
          const from = mode === "serve" ? { from: model.file } : {};
          return own(() =>
            omc.op<ExportResult>(
              "export",
              { source: model.file, model: name, ...from, mode, port, offset },
              (stage, fraction) => onProgress({ stage: stage as ExportProgress["stage"], fraction }),
            ),
          );
        });
      },
    };
  }, [
    model,
    selection,
    status,
    why,
    omc,
    onFile,
    shownOf,
    own,
    edit,
    inPlace,
    enqueue,
    writable,
    icon,
    setDrawn,
    write,
    textOfModel,
  ]);

  const touched = dirty || (!!icon && icon.model === model?.name);
  const unsaved = touched || changing > 0 || waiting > 0;
  useEffect(() => {
    if (!unsaved && behind.current) void follow();
  }, [unsaved, follow]);
  // a file that is gone is looked for, however it may come back; and under something unsaved, where nothing else reads
  // the file, one that goes is noticed all the same
  const looking = !!away || unsaved;
  useEffect(() => {
    if (!looking) return;
    const again = setInterval(() => void follow(), 3000);
    return () => clearInterval(again);
  }, [looking, follow]);
  const save = useCallback(
    async (file?: string, asked?: boolean, base?: string | null) => {
      const m = current.current;
      if (!m) return;
      const target = file ?? m.file;
      // A save to the model's own file is in place even when a caller passed that same path.
      const destination = file && file !== m.file ? file : undefined;
      await writable();
      // nothing is written while another folder or hub is open. Said at once: a change that waits for this window's own
      // (`atHome`) would keep a save asked now waiting with it, and the question that closes the window with it
      if (omc.away) throw Object.assign(new Error(words("articula.msg.other-hub").title), { id: OTHER_HUB });
      const saved = () => say(`Saved ${m.name}${target ? ` to ${target}` : ""}`);
      const saveInPlace = async (ahead?: Promise<boolean>) => {
        if (await ahead) return; // written while omc read the model
        // a clean model in place: omc would only write it again, its final newline dropped (Ctrl S in the lock tab)
        if (!destination && !dirtyNow.current && drawn.current?.model !== m.name) return;
        await write(m, destination, asked, base);
        saved();
      };
      // a run holds omc: what was worked out as it began is written now, where nothing was changed since (#1064)
      const held = heldForRun.current;
      if (held && held.of.model === m.name && held.of.from === m.file && !destination && base === undefined) {
        heldForRun.current = null;
        const token = await held.token;
        if (token && !changingNow.current && !drawn.current && (await writeAhead(held.of.from!, token))) return saved();
      }
      // omc is reading the model that the one change on its way made: what was kept of it is written meanwhile (#597)
      const ahead = lastChange.current;
      if (
        !ahead ||
        !m.file ||
        ahead.model !== m.name ||
        ahead.file !== m.file ||
        destination ||
        base !== undefined ||
        changingNow.current !== 1
      )
        return enqueue(() => saveInPlace());
      const into = m.file;
      ahead.writing ??= ahead.token.then(async (token) => {
        if (!token || drawn.current?.model === m.name || !(await writeAhead(into, token).catch(() => false)))
          return false;
        ahead.saved();
        saved();
        return true;
      });
      const early = ahead.writing;
      // its place in the queue is kept: where nothing was written ahead, it saves there as ever; where it was, a read
      // of the file stops waiting on it without dropping any later queued file-changing job
      const inPlace = trackQueue.fallback(() => saveInPlace(early), early);
      await early.then((written) => (written ? undefined : inPlace));
    },
    [omc, enqueue, say, trackQueue, writable, write, writeAhead],
  );
  const saveNow = useRef(save);
  saveNow.current = save;

  settledNow.current = async (text) => {
    if (dirtyNow.current || drawn.current?.model === current.current?.name || changingNow.current) {
      await save();
      await trackQueue.tail();
      return false; // asked again: more may have been done meanwhile
    }
    return typingFits(current.current?.file, text);
  };

  const actions = useMemo<Actions>(
    () => ({
      notice,
      centre,
      say,
      async move(moves, drawings = []) {
        const m = current.current;
        if (!m) return;
        const parts = moves.flatMap(([name, to]) => {
          const part = m.components.find((c) => c.name === name);
          return part ? [{ part: name, class: part.class, to }] : [];
        });
        if (!parts.length && !drawings.length) return;
        const by = drawings.map(([at, by]): [number, GraphicChange] => [at, { by }]);
        await edit((now) => [...parts, ...graphicEdits(m, now, by)]).catch(() => undefined);
      },
      async modify(partName, edits, each, items) {
        const m = current.current;
        const part = m?.components.find((c) => c.name === partName);
        if (!m || !part) return;
        await edit((now) =>
          modifierExprs(now.name, partName, part.params, edits, each, items, !!part.dims, arraysOf(now)),
        );
      },
      async wire(a, b, grow, instead) {
        const m = current.current;
        if (!m) return;
        const planned = connectExprs(m, a, b, grow, instead);
        if ("error" in planned) return say(planned.error, true);
        await edit((now) => {
          const plan = connectExprs(now, a, b, grow, instead);
          if ("error" in plan) throw new Error(plan.error);
          return plan.exprs;
        }).catch(() => undefined);
      },
      async wireAs(name, joins, a, b, grow, instead) {
        let again = false;
        /** Whether the name is what the person was told, in the model as it is by now. */
        const asTold = (m: StudioModel, into: { signal: string; bus: string }) => {
          const now = nameIn(without(m, instead), into.signal, into.bus, name);
          return !now.why && (joins || !now.joins);
        };
        // two people who name a signal at the same moment: the one the shared hub took second is asked again
        await edit((m) => {
          const into = intoBus(m, a, b);
          if (into && !asTold(m, into)) {
            again = true;
            return [];
          }
          const plan = connectExprs(m, ...(into ? namedEnds(m, into, name) : ([a, b] as const)), grow, instead);
          if ("error" in plan) throw new Error(plan.error);
          return into && !joins
            ? [{ free: busesAt(m, into.bus).map((bus) => `${bus}.${name}`) }, ...plan.exprs]
            : plan.exprs;
        }).catch(() => undefined);
        return !again;
      },
      async draw(tool, at, y) {
        if (!current.current) return null;
        return edit([{ graphic: { tool, x: at, y } }]).then(
          () => (current.current?.drawn ? current.current.drawn.length - 1 : null),
          () => null,
        );
      },
      async arrange({ moves, lines, drawings }) {
        const m = current.current;
        if (!m) return;
        const parts = moves.flatMap(([name, to]) => {
          const part = m.components.find((c) => c.name === name);
          return part ? [{ part: name, class: part.class, to }] : [];
        });
        if (!parts.length && !lines.length && !drawings.length) return;
        const changes = drawings.map(([at, points]): [number, GraphicChange] => [at, { points }]);
        await edit((now) => [
          {
            diagram: {
              moves: parts,
              // a wire that another took out meanwhile isn't routed
              exprs: lines
                .filter(([wire]) => now.connections.some((w) => w.a === wire.a && w.b === wire.b))
                .map(([wire, line]) => x.routeConnection(now.name, wire, line)),
              graphics: graphicEdits(m, now, changes).map((one) => one.graphic),
            },
          },
        ]).catch(() => undefined);
      },
      async redraw(at, to) {
        const m = current.current;
        if (m) await edit((now) => graphicEdits(m, now, [[at, to]])).catch(() => undefined);
      },
      async bend(wire, line) {
        if (!current.current) return;
        if (!x.isNamed(wire)) return setNotice({ text: unnamedWords(wire, "change"), failed: true });
        await edit((now) => [x.routeConnection(now.name, wire, line)]).catch(() => undefined);
      },
      async remove(names, wires, drawings = []) {
        const m = current.current;
        if (!m) return;
        // the last one first: the places of the others stay
        const gone = [...drawings].sort((a, b) => b - a).map((at): [number, GraphicChange] => [at, { now: null }]);
        try {
          removeExprs(m, names, wires); // what it refuses, it says before anything goes
          await edit((now) => {
            // what another took out meanwhile is gone already
            const parts = names.filter((n) => now.components.some((c) => c.name === n));
            const still = wires.filter((w) => now.connections.some((o) => o.a === w.a && o.b === w.b));
            return [...removeExprs(now, parts, still), ...graphicEdits(m, now, gone)];
          });
        } catch (e) {
          setNotice({ text: (e as Error).message, failed: true });
        }
        setSelection([]);
      },
      async place(cls, from, dropped) {
        let name: string | null = null;
        const at = centre.current?.(from) ?? from;
        // two people who add at the same moment pick one name (#629): the one the shared hub took second is worked out
        // again, and picks another
        return edit(async (m) => {
          const { inner, named } = await classLook(omc, looks.current, cls, "");
          name = freshName(
            cls,
            m.components.map((c) => c.name),
            inner ?? named,
          );
          return [x.addComponent(m.name, cls, name, freeSpot(m, at, dropped))];
        }).then(
          () => name,
          () => null,
        );
      },
      async duplicate(names) {
        let made: string[] = [];
        return edit((m) => {
          const copies = duplicateExprs(m, names);
          made = copies.made;
          return copies.exprs;
        }).then(
          () => made,
          () => [],
        );
      },
      async planSplice(wire, cls) {
        const m = current.current!;
        const look = await classLook(omc, looks.current, cls, "");
        const ports = look.icon?.ports ?? [];
        const run = wireRun(m, wire);
        if (!run) return { why: "that wire has an end that is gone" };
        const refused = (why: string) => ({
          why: `${cls.slice(cls.lastIndexOf(".") + 1)} can't go in this wire: ${why}`,
        });
        if ("why" in run) return refused(run.why);
        const through = throughPorts(ports, { ...m.connectors, ...look.connectors }, run.cls);
        if ("why" in through) return refused(through.why);
        const pa = m.components.find((c) => c.name === split(wire.a).part);
        const pb = m.components.find((c) => c.name === split(wire.b).part);
        const mid: [number, number] =
          pa && pb ? [(pa.placement.x + pb.placement.x) / 2, (pa.placement.y + pb.placement.y) / 2] : [0, 0];
        const partName = freshName(
          cls,
          m.components.map((c) => c.name),
        );
        const plan = (name: string) => splicePlan(name, wire, cls, partName, through, mid, run.reversed);
        return { line: plan(m.name).line, apply: () => edit((now) => plan(now.name).exprs).catch(() => undefined) };
      },
      undo,
      redo,
      canUndo,
      canRedo,
      preview() {
        const m = current.current;
        if (!m?.file) return Promise.reject(new Error("the model has no file yet"));
        if (m.unread) return Promise.reject(new Error(UNREAD));
        // queued behind edits: generating reloads the file, so a half-saved edit must not be in flight
        return askShown({ model: m.name, from: m.file }, () =>
          omc.op<{ path: "ode"; reason: string; files?: Record<string, string>; notices?: string[] }>("generate", {
            source: m.file,
            model: m.name,
            dry: true,
          }),
        ).then((r) => ({ path: r.path, reason: r.reason, files: r.files ?? {}, notices: r.notices ?? [] }));
      },
      checkModel() {
        const m = current.current;
        if (!m) return Promise.reject(new Error("no model"));
        if (goneRef.current?.file === m.file) return Promise.reject(new Error(locked.current));
        if (m.unread) return Promise.reject(new Error(UNREAD));
        const of = { model: m.name, from: m.file };
        return askShown(of, () =>
          omc.op<{ reply: string; equations: number; unknowns: number; messages: Message[] }>("check_model", of),
        );
      },
      checkClass(name) {
        return ask(() =>
          omc.op<{ reply: string; equations: number; unknowns: number; messages: Message[] }>("check_model", {
            model: name,
          }),
        );
      },
      flatModel() {
        const m = current.current;
        if (!m) return Promise.reject(new Error("no model"));
        if (m.unread) return Promise.reject(new Error(UNREAD));
        const of = { model: m.name, from: m.file };
        return askShown(of, () => omc.op<{ text: string; messages?: Message[] }>("instantiate_model", of)).then((r) => {
          if (!r.text) throw new Error(r.messages?.[0]?.text ?? "omc could not flatten this model");
          return r.text;
        });
      },
      simulate(stop, inputs = {}, solver, onStage, of = shownOf(), more = {}) {
        if (!of) return Promise.reject(new Error("no model"));
        if (goneRef.current && goneRef.current.file === current.current?.file)
          return Promise.reject(new Error(locked.current));
        if (current.current?.unread && current.current.file === of.from) return Promise.reject(new Error(UNREAD));
        const { overrides = {}, hand = [], rerun = false } = more;
        const before = stops.current;
        // its name, which Stop says: the server may still be answering the one before
        const job = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        jobs.current.add(job);
        // a change just made is in the run, and in what is held for it. Taken now: onFile may queue the job itself
        const changes = changingNow.current && shows(of) ? trackQueue.tail() : undefined;
        const start = () =>
          onFile(of, async () => {
            if (stops.current !== before) throw new Error("cancelled"); // while its file was loaded
            const asked = !omc.down;
            // ahead of the run, which omc takes one call after another. A drawn icon isn't in omc's class yet
            if (dirtyNow.current && !live && !drawn.current && shows(of))
              heldForRun.current = {
                of,
                token: omc.op<{ token?: string }>("prepare_save", { ...of, calls: calls() }).then(
                  (kept) => kept.token ?? "",
                  () => "",
                ),
              };
            const answer = omc.op<Awaited<ReturnType<Actions["simulate"]>>>(
              "simulate",
              {
                ...of,
                job,
                stop,
                inputs,
                ...(solver && forOmc(solver)),
                ...(Object.keys(overrides).length ? { overrides } : {}),
                ...(hand.length ? { hand } : {}),
                ...(rerun ? { rerun } : {}),
              },
              onStage && ((stage, _, said, time) => onStage(stage, said, time)),
            );
            return answer.catch((e: Error) => {
              // a shared hub's page lost its line with the run under way (its right was changed, the network went): the
              // run goes on at the server, which says how once the line is back
              throw asked && omc.down ? Object.assign(e, { goesOn: true }) : e;
            });
          });
        const run = (changes ? changes.then(start) : start()).finally(() => {
          jobs.current.delete(job);
          if (!jobs.current.size) heldForRun.current = null;
        });
        // its answer isn't kept
        runs.current = Promise.allSettled([runs.current, run]).then(() => undefined);
        return run;
      },
      async cancelSimulate(run) {
        if (run !== undefined) return omc.cancel(run);
        stops.current++;
        // with none here it is this person's, from another window
        if (!jobs.current.size) return omc.cancel();
        await Promise.all([...jobs.current].map((job) => omc.cancel(undefined, job)));
      },
      onSharedRun: (fn) => omc.onRun(fn),
      onSharedLine: (fn) => omc.onLine(fn),
      keptRuns: () =>
        omc
          .read<({ file: string } & KeptRuns)[]>("runs")
          .then((all) => Object.fromEntries(all.map(({ file, ...kept }) => [file, kept]))),
      onKeptRuns: (fn) => omc.onKept(fn),
      runResult: (file, run) => omc.read("run_result", { file, run }),
      runCurves: (file, run, vars, about) => omc.read("run_result", { file, run, vars, about }),
      openRun: ({ root, path }) =>
        openResults(path, { client: resultsService(omc).spool(root.slice("spool:".length)) }),
      runPicture: (file, run, name) => omc.read("run_result", { file, run, vars: [name], points: 54 }),
      removeRuns: async (file, runs, back) =>
        (await omc.once<{ lost: number[] }>("runs_remove", { file, runs, back: !!back })).lost,
      pinRun: async (file, run, pinned) => void (await omc.once("run_pin", { file, run, pinned })),
      buildFresh: (of) => onFile(of, () => omc.op<{ fresh: boolean }>("build_fresh", of)).then((r) => r.fresh),
      async heldInputs(of) {
        const as = current.current;
        await trackQueue.tail(); // an edit on its way goes first, and the model it leaves is asked about then
        if (current.current !== as) throw new Error("edited since");
        return onFile(of, () => omc.op<HeldInputs>("inputs", of));
      },
      readSetup: (of) => onFile(of, () => readSetup((expr) => omc.call(expr, of), of.model)),
      keepSetup(annotations) {
        if (!current.current) return Promise.reject(new Error("no model"));
        return edit((m) => [
          x.classAnnotation(m.name, annotations.experiment),
          x.classAnnotation(m.name, annotations.flags),
        ]);
      },
      async source() {
        const of = shownOf();
        if (!of) return "";
        return String(parseValue(await onFile(of, () => omc.call(`list(${of.model})`, of))));
      },
      dirty: touched,
      unsaved,
      live,
      save: (file, asked, base) => inPlace(() => saveNow.current(file, asked, base)),
      async settle() {
        // this computer's window on a live file: what it typed is in the file before a rename, a move or leaving
        if (!guestPage && typeof live === "object") await saveUnwritten();
        const icon = () => !!drawn.current && drawn.current.model === current.current?.name;
        if (!dirtyNow.current && !icon() && !changingNow.current) return;
        do {
          await save();
          await trackQueue.tail(); // a save written ahead of a change's end leaves it still running
        } while (changingNow.current);
      },
      async saveAs(filePath: string) {
        const m = current.current;
        if (!m) return false;
        const target = filePath.trim();
        if (!target) return false;
        // while a run holds omc, a model with nothing unsaved is copied as its file has it (#1064)
        if (m.file && !live && !dirtyNow.current && !drawn.current && !changingNow.current) {
          const content = await omc.readFile(m.file);
          const got = await omc.once<{ written: boolean }>("save_typed", { file: target, save_as: true, content });
          if (got.written) {
            readLater({ model: m.name, from: m.file }, target, (e) => setNotice({ text: e.message, failed: true }));
            return true;
          }
        }
        // Save as goes anywhere but the example (the server refuses that): a copy of the model the user keeps
        await enqueue(async () => {
          await write(m, target, true);
          await refresh();
          say(`Saved ${m.name} to ${target}`);
        });
        return false;
      },
      gone: away,
      lose() {
        const file = current.current?.file;
        if (!file) return;
        isGone(file, goneWords(file, taken.current));
        void lose(file).catch(() => {});
      },
      back,
      binSaid(entry, deleted) {
        const was = goneRef.current;
        if (was?.entry !== entry) return;
        // deleted for good: nothing restores it
        if (deleted) setGone({ file: was.file });
        else if (!binnedText()) back(); // else `follow` joins the file anew first
      },
      async bringBack() {
        const entry = goneRef.current?.entry;
        if (!entry) return;
        await enqueue(() => omc.op("trash_restore", { entry }));
        if (!binnedText()) back(); // else `follow` joins the file anew first
        await follow();
      },
      lastText() {
        const m = current.current;
        if (!m) return "";
        // what showed as its live text closed is newer than what was read of it
        const disk =
          (m.file && closedWith(m.file)) ?? (onDisk.current.file === m.file ? onDisk.current.text : undefined);
        const text = texts.current.get(m);
        if (disk !== undefined && (!dirtyNow.current || !text)) return disk;
        // with something unsaved here: the class as it was last listed, in its package
        return `${disk?.match(/^\s*within\b[^;]*;\s*/)?.[0] ?? ""}${text ?? ""}\n`;
      },
      restore(shown) {
        setModel(shown);
        setDirty(false);
        setDrawn(null);
        setSelection([]);
        say(`Opened ${shown.name}`);
        void follow(); // its file may have changed while another model showed
      },
      shown: () => current.current,
      close() {
        setModel(null);
        setDirty(false);
        setDrawn(null);
        setSelection([]);
      },
      changedText: () => changed.current,
      async again() {
        await enqueue(async () => {
          await reload();
          await refresh();
        });
      },
      ready,
      async newModel(name: string, file?: string, letGo?: () => Promise<boolean>) {
        const raw = name.trim();
        if (!raw) return;
        const target = file?.trim() || (raw.endsWith(".mo") ? raw : `${raw}.mo`);
        await writable(); // a bare name lands in the workspace: the example
        const show = (m: StudioModel, named: string) => {
          setModel(m);
          setDirty(false);
          setDrawn(null);
          setSelection([]);
          say(`Created model ${named}`);
        };
        const next = await enqueue(async () => {
          const opened = await omc.op<{ file: string; model: string }>("open", { file: target, new: true });
          const m = await read(omc, opened.model, opened.file);
          if (!letGo) show(m, opened.model);
          return { m, named: opened.model };
        });
        if (letGo && (await letGo())) show(next.m, next.named);
      },
      createClass(spec) {
        return writable().then(() => enqueue(() => omc.op<{ file: string; model: string }>("create_class", spec)));
      },
      newPackage(parent, name, within) {
        return writable().then(() =>
          enqueue(() => omc.op<{ path: string; name: string }>("new_package", { parent, name, within })),
        );
      },
      duplicateClass(spec) {
        return writable().then(() => enqueue(() => omc.op<{ file: string; model: string }>("duplicate_class", spec)));
      },
      classUses(spec) {
        return omc.op<ClassUses>("class_uses", spec);
      },
      renameClass(spec) {
        return writable().then(() => enqueue(() => omc.op<Renamed>("rename_class", spec)));
      },
      deleteClass(spec) {
        return writable().then(() => enqueue(() => omc.op<Trashed>("delete_class", spec)));
      },
      deletePackage(spec) {
        return writable().then(() => enqueue(() => omc.op<Trashed>("delete_package", spec)));
      },
      deleteFile(file) {
        return writable().then(() => enqueue(() => omc.op<Trashed>("delete_file", { file })));
      },
      added() {
        return omc.op<void>("added");
      },
      trashList() {
        return omc.op<{ list: TrashItem[]; keep: number | null }>("trash_list");
      },
      trashRestore(id) {
        return writable().then(() =>
          enqueue(() =>
            omc.op<{ path: string; kind: "file" | "folder"; file: string }>("trash_restore", { entry: id }),
          ),
        );
      },
      trashDelete(id) {
        return writable().then(() => enqueue(() => omc.op<void>("trash_delete", { entry: id })));
      },
      trashEmpty() {
        return writable().then(() => enqueue(() => omc.op<void>("trash_empty")));
      },
      holding,
      moveClass(spec) {
        return writable().then(() => enqueue(() => omc.op<{ file: string; model: string }>("move_class", spec)));
      },
      follow,
      heard,
      fileText() {
        const m = current.current;
        if (!m?.file) return Promise.reject(new Error("the model has no file yet"));
        const file = m.file;
        // after what was asked before and may write it (an edit's save, #418), not after what only asks omc
        return trackQueue.waitChanges().then(() => omc.readFile(file));
      },
      parseText(text) {
        const m = current.current;
        return omc
          .op<{ messages: Message[] }>("parse_text", { text, file: m?.file ?? `${m?.name ?? "model"}.mo` })
          .then((r) => r.messages);
      },
      wrote(file) {
        const its = ownWrites.current.filter((w) => w.file === file);
        ownWrites.current = ownWrites.current.filter((w) => w.file !== file);
        return its;
      },
      saveText(text, base, as, unread) {
        const m = current.current;
        if (!m?.file) return Promise.reject(new Error("the model has no file yet"));
        const into = as ? { file: as, save_as: true } : { file: m.file, base };
        /** Whether the server wrote it without omc, which a run or an export holds, minutes maybe (#1064). Not over a
         *  change of another view that waits for omc itself: that one is written with it, in its turn. */
        const atOnce = async () => {
          if (dirtyNow.current || drawn.current?.model === m.name || changingNow.current) return false;
          const got = await omc
            .once<{ written: boolean }>("save_typed", { ...into, content: text })
            .catch((e: Error) => {
              throw Object.assign(e, { notWritten: true });
            });
          if (got.written) readLater({ model: m.name, from: m.file }, into.file!, unread);
          return got.written;
        };
        const inTurn = () =>
          enqueue(async () => {
            // another view's edit that isn't in the file yet goes there first: the text is then made from an older
            // file and is asked about, where writing it now would drop the edit (#418)
            if (dirtyNow.current || drawn.current?.model === m.name) {
              // Save as leaves the old file as it was saved, and the new one can't hold both
              if (as) {
                const why = "Not saved: the diagram has unsaved changes too. Save first, then Save as";
                throw Object.assign(new Error(why), { notWritten: true });
              }
              await write(m).catch((e: Error) => {
                throw Object.assign(e, { notWritten: true });
              });
            }
            const was = as || m.unread ? null : await catchUp({ model: m.name, from: m.file });
            await omc.op("save", { model: m.name, ...into, content: text }).catch((e: Error) => {
              throw Object.assign(e, { notWritten: true });
            });
            forgetOwn();
            let opened: { file: string; model: string };
            let next: StudioModel;
            try {
              opened = await omc.op<{ file: string; model: string }>("open", { file: into.file });
              next = await read(omc, opened.model, opened.file);
            } catch (e) {
              // Save as has already written the copy; a malformed file can fail only when omc opens it.
              if (as) throw Object.assign(new Error((e as Error).message), { copyWritten: true });
              throw Object.assign(e as Error, { written: true });
            }
            const had = current.current ?? m;
            if (was !== null)
              keepEdited({
                ...{ was, after: null, had: asGraph(had) },
                ...{ sent: [], took: [], anew: true },
              });
            // the parameters typed there are the text's own to undo: equations typed with them may read them
            setModel({ ...had, params: next.params });
            setModel(next, true);
            setDirty(false);
            setSelection([]);
            say(`Saved ${opened.model}`);
          });
        return writable(true)
          .then(atOnce)
          .then((written) => (written ? undefined : inTurn()));
      },
      async openFile(file, content, onStep, letGo) {
        const target = file.trim();
        if (!target) return false;
        const show = (m: StudioModel) => {
          // the file read again in place of what was drawn (Load from disk): one more step, as after Don't save
          const instead = !!drawn.current && historyOf(drawn.current.of) === historyOf(m);
          if (instead) setDrawn(null);
          setModel(m, undefined, instead);
          if (instead) penned(ledger.current.pen.base);
          // read just now, so it is there: a look at it while this window moved the model away and back found it gone
          if (goneRef.current && goneRef.current.file === m.file) back();
          setDirty(false);
          setDrawn(null);
          setSelection([]);
          say(m.unread ? "" : `Opened ${m.name}`);
        };
        const next = await enqueue(async () => {
          const opened = await omc.op<Opened>(
            "open",
            { file: target, unread: true, ...(content ? { content } : {}) },
            (step) => (step === "omc" || step === "library" || step === "file") && onStep?.({ step }),
          );
          const reading = (part?: [number, number]) =>
            onStep?.({ step: "read", model: opened.model, file: opened.file, ...(part ? { part } : {}) });
          reading();
          const m = opened.unread
            ? await unreadModel(omc, opened)
            : await read(omc, opened.model, opened.file, (done, of) => reading([done, of]));
          if (!letGo) show(m);
          return m;
        });
        if (!letGo) return true;
        if (!(await letGo())) return false;
        show(next);
        return true;
      },
      async loadLibrary(lib: string, version?: string) {
        const raw = lib.trim();
        if (!raw) return;
        await enqueue(async () => {
          // a version named is loaded in place of another one of that library
          const named = version ? `, {"${version}"}` : "";
          let ans = await omc.call(`loadModel(${raw}${named})`).catch(() => "false");
          if (ans !== "true") {
            ans = await omc.call(`loadFile("${raw}")`).catch(() => "false");
          }
          if (ans !== "true") {
            const why = (await omc.call("getErrorString()").catch(() => ""))
              .replace(/^"|"$/g, "")
              .replace(/\\n/g, "\n")
              .trim();
            throw new Error(why || `Could not load library ${raw}`);
          }
          say(`Loaded library ${raw}`);
          // parts of it that showed without a picture are read again
          forgetOwn();
          await refresh().catch(() => undefined);
        });
      },
      async renewParts() {
        await enqueue(async () => {
          forgetOwn();
          await refresh().catch(() => undefined);
        });
      },
    }),
    [
      notice,
      say,
      edit,
      omc,
      undo,
      redo,
      canUndo,
      canRedo,
      touched,
      unsaved,
      save,
      inPlace,
      holding,
      ready,
      enqueue,
      change,
      refresh,
      writable,
      setDrawn,
      penned,
      write,
      own,
      onFile,
      askShown,
      shownOf,
      reload,
      follow,
      live,
      setModel,
      textOfModel,
      keepEdited,
      forgetOwn,
      inLive,
      away,
      back,
      isGone,
      lose,
      readLater,
    ],
  );

  return { api, actions, error, stage, reread };
}
