// The types the page's views share: StudioApi (the open model and every edit on it, which the store in src/store/
// provides and the views use), the model as read back from omc, its parts and wires.
import { createContext, useContext } from "react";
import { type Connectors, type IconDef, type IconPort, type ParamDef } from "@paperboatlab/ui/canvas";
import type { PinoutPicture } from "@paperboatlab/ui/pinout";
import type { Of, OmcClient, OmcStatus } from "../omc/omc.ts";

// A class's own Icon or Diagram graphics, as the server's icon importer sends them (`art`); icon/art.tsx draws them.
export type Rgb = [number, number, number] | null;
export type Xy = [number, number];
export type ArtGraphic = {
  t: "Line" | "Polygon" | "Rectangle" | "Ellipse" | "Text";
  at?: number; // of a model's own Diagram: its place in the list there
  visible?: string;
  origin?: Xy;
  rotation?: number;
  points?: Xy[];
  color?: Rgb;
  lineColor?: Rgb;
  fillColor?: Rgb;
  pattern?: string;
  fillPattern?: string;
  thickness?: number;
  arrow?: [string, string];
  arrowSize?: number;
  smooth?: string;
  extent?: [number, number, number, number];
  radius?: number;
  startAngle?: number;
  endAngle?: number;
  closure?: string;
  text?: string;
  fontSize?: number;
  font?: "mono";
  textColor?: Rgb;
  align?: string;
};
/** One annotation of the class or a base class, in its own coordinate system. */
export type ArtLayer = { extent: [number, number, number, number]; g: ArtGraphic[] };

/** Diagram-layer placement, on the 20px canvas grid. */
export type Placement = { x: number; y: number; rotation: 0 | 90 | 180 | 270; mirror?: boolean };

export type ComponentInst = {
  name: string; // "R1"
  class: string; // "Modelica.Electrical.Analog.Basic.Resistor"
  comment?: string; // the declaration's own: "Pendulum pivot, along the arm"
  dims?: string[]; // an array of parts: R[3] is ["3"]
  held?: Record<string, number>; // array ports' sizes that can't be given, as an imported table's `nout`: how many there are
  condition?: { text: string; on: boolean }; // a conditional part: `if useGround`, and whether it holds now
  each?: string[]; // its modifiers written `each`: "R" for R[3](each R = 10), "r_0.fixed" for r_0(each fixed = true)
  params: Record<string, string>; // modifiers as Modelica text: { R: "10" }
  worth?: Record<string, number>; // what the formulas among them come to, as OpenModelica says: { R: 141.421 }
  defaults?: Record<string, string>; // the class's numeric parameters when unset: { C: "1" }
  words?: Record<string, string>; // its String ones when unset, as written, for the texts of its icon: { a: '"D2"' }
  placement: Placement;
  unplaced?: true; // its class gives it no Placement: the canvas puts it somewhere, and Arrange writes that
  icon?: IconDef; // from the server's icon importer
  art?: ArtLayer[]; // the class's own Icon graphics, drawn by IconArt over the plate
  picture?: PinoutPicture; // a board's own picture, drawn with a port at each pin
  kinds?: Record<string, string[]>; // a board's: what each of its pins can do, as its card lists them (rig.cpp)
  ports: IconPort[];
};

/** An undirected physical connection or a directed causal one: "R1.n" to "L1.p". `points`: its corners, on the canvas's
 *  grid. `line`: its whole Line from the `a` end, in px, as the class has it; none without one, or with one that has an
 *  origin or a turn of its own. */
export type Connection = { a: string; b: string; points?: [number, number][]; line?: [number, number][] };

/** A top-level parameter (a variable). Public ones are the generated object's Station props; private
 * ones are `protected` in the .mo: shared values inside the model, not exported. `written`: a number that the .mo writes
 * another way, `1.50`. */
export type Param = ParamDef & { private?: boolean; modelica?: string; written?: string };

/** A variable the model declares at its top level: a state, an input/output, or a parameter. */
export type ModelVar = {
  name: string;
  /** Short class name: Real, Boolean, SI.Pressure, … */
  type: string;
  /** parameter | constant | continuous | discrete | "" */
  variability: string;
  /** input | output | "" */
  causality: string;
  visibility: "public" | "protected";
  /** The class it extends that declares it; the model's own has none. */
  inherited?: string;
  /** Declared with dimensions: `Real gains[3]`. */
  array?: boolean;
  value?: string;
  comment?: string;
};

/** A top-level causal entry point (+ Input on a port, + Probe on a variable). */
export type EntryPoint = { name: string; kind: "input" | "output"; target: string; unit?: string };

/** Declarations the canvas doesn't draw: `protected` parts are hidden, and so is what comes from a class it extends
 *  (`inherited`, articula#171). */
export type Undrawn = { hidden: number; inherited?: number };

export type StudioModel = {
  name: string; // qualified class name being edited
  file?: string; // the .mo on disk
  /** omc can't read the file, for a typing mistake or as it has no class: nothing here but its text, whose first mistake
   *  is on this line (0: omc names none). */
  unread?: { line: number };
  components: ComponentInst[];
  connections: Connection[];
  params: Param[]; // top-level parameters: the public ones are the generated object's Station props
  /** Every top-level variable, for the Variables tree. Parameters also appear in `params`. */
  vars?: ModelVar[];
  entries: EntryPoint[];
  icon?: IconDef; // the model's own look (Look tab), the generated linked block's view.icon
  /** The coordinate system its icon is written in, [x1, y1, x2, y2]; absent: the usual one of its plate. */
  iconExtent?: [number, number, number, number];
  /** The colours, as written, of the shapes it has from the classes it extends: the icon's first ones. */
  iconBases?: object[];
  connectors: Connectors;
  /** By a bus's path, the signals it has that no wire of the diagram gives it: those its class declares, and those the
   *  part it is on wires inside, with the `end` they go to there; `gives`: they come from it. `bus`: a bus in the bus. */
  buses?: Record<string, Record<string, { end?: string; gives?: true; bus?: true }>>;
  diagram?: ArtLayer[]; // its own Diagram(graphics): a note, a frame, drawn under the parts
  /** The Modelica words of each of them, by its place there; absent where they can't be changed one by one. */
  drawn?: string[];
  undrawn?: Undrawn; // counted from what omc says; absent when everything is drawn as written
  stopTime?: number; // the model's experiment(StopTime) (omc's getSimulationOptions; 1 without one)
};

export type ExportProgress = { stage: "check" | "flatten" | "generate" | "build"; fraction: number };
export type ExportMode = "serve" | "status" | "stop"; // a .pst: the `transfer` op (Export as ▸ Station)
export type ExportResult = {
  path?: "ode";
  reason?: string;
  name?: string;
  port?: number;
  state?: "building" | "running" | "exited" | "stopped";
  /** The station log: new text since `offset` (a build streams its output here). */
  log?: string;
  tail?: string;
  offset?: number;
  /** While building, what `paperboat status` says (pb#332): the stage, seconds since the start, a failure's one line. */
  stage?: "prepare" | "configure" | "compile" | "waiting";
  elapsed?: number;
  error?: string;
  failed?: boolean;
};

export interface StudioApi {
  model: StudioModel;
  selection: string[]; // component names, "R1.n" port paths, or drawingId's for the diagram's graphics
  status: OmcStatus;
  /** An example opened in place (paperboat#75): why nothing can be changed, else undefined. Views show
   *  their edits off; the store refuses them anyway. */
  readOnly?: string;
  omc: OmcClient; // raw omc calls over articula/0 (checkModel for the balance count)
  /** `job` for the shown model, naming its file (`of`): omc has one class of each name, and where another file's was
   *  loaded since, this one's is loaded again first. A `question` is dropped once another model shows; else `job` goes on
   *  with its own, as an export does. */
  onFile<T>(job: (of: Of) => Promise<T>, question?: boolean): Promise<T>;
  select(names: string[]): void;
  /** "R1.R" sets a component modifier; "J" (no dot) sets a top-level parameter's default. */
  setParam(path: string, value: string): Promise<void>;
  /** Several of them, as one edit. */
  setParams(values: [string, string][]): Promise<void>;
  /** `wires`: joined in the same edit (a new part's ports aren't known until omc reads it back: the run notch's Fix);
   *  `mods`: its modifiers. The part comes with them or not at all. */
  addComponent(
    cls: string,
    name: string,
    at: Placement,
    wires?: [string, string][],
    mods?: Record<string, string>,
  ): Promise<void>;
  /** A new top-level parameter `name = value`, public (a Station prop) or private (protected). */
  addVariable(name: string, value: string, isPrivate: boolean): Promise<void>;
  setPrivate(name: string, isPrivate: boolean): Promise<void>;
  /** Renames a top-level parameter and every modifier and binding that reads it. */
  renameVariable(from: string, to: string): Promise<void>;
  /** Refused while a modifier or binding reads it. */
  removeVariable(name: string): Promise<void>;
  /** null when connected, else the words why not (store/wires.ts). */
  connect(a: string, b: string): Promise<string | null>;
  /** + Input on a causal input port, + Probe on a variable or output port. */
  addEntry(kind: "input" | "output", target: string): Promise<void>;
  removeEntry(name: string): Promise<void>;
  /** The icon as drawn and not saved yet (articula#419), else null. */
  iconDraft: IconDef | null;
  /** Draws on the icon: `change` gets the icon as it is drawn by now and gives the next. A save writes it. */
  drawIcon(change: (drawn: IconDef) => IconDef): void;
  /** Writes the model's Icon annotation (Look tab) and saves. */
  setIcon(icon: IconDef): Promise<void>;
  exportStation(
    mode: ExportMode,
    onProgress: (p: ExportProgress) => void,
    port?: number,
    offset?: number,
  ): Promise<ExportResult>;
}

/** Whether a part of the model is a board: its station then has pins by what is wired to the board. */
export const hasBoard = (model: StudioModel) =>
  model.components.some((c) => /^PaperboatHardware\.(?!Parts\.)/.test(c.class));

export const StudioContext = createContext<StudioApi | null>(null);

export function useStudio(): StudioApi {
  const api = useContext(StudioContext);
  if (!api) throw new Error("useStudio outside StudioContext");
  return api;
}
