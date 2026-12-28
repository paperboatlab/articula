// What a Board of Articula's holds (articula#653): cards of runs. A card dropped from the Simulate panel keeps the runs it
// was made of, one or several compared, with the curves of the plot they were shown in; one without a pin shows the
// newest run of its model instead. A model is told by its file in the folder and its name, as two files may each have one
// of a name; a run by its number and by when it began: numbers begin again when a folder is opened again. Pure: test/boardCards.test.ts runs it without a browser. store.ts reaches the server that keeps the files.
import { shortWhen } from "@paperboatlab/ui";
import type { BoardCards } from "@paperboatlab/ui/board";
import { BoardInvalid, boardFiles, fieldsOf, type KeptCard } from "@paperboatlab/ui/board/file";
import type { KeptRun } from "../omc/omc.ts";
import {
  allNames,
  type Curves,
  choose,
  type Drawn,
  drawn,
  type Kept,
  missing,
  NO_FIGURE,
  type Plot,
  COLOURS,
} from "../simulate/plots.ts";
import { runState, runWords } from "../simulate/runWords.ts";

/** One card. `pinned`: the runs it keeps (`idOf`); absent: it shows its model's newest. */
export type BoardCard = KeptCard & {
  kind: "run";
  model: string;
  /** The model's file, from the folder's top; none for a model without one there. */
  file?: string;
  /** The variables plotted; of an x–y plot, x and y. */
  vars: string[];
  xy?: boolean;
  /** What takes the place of a variable in the runs that lack it: "load.w = rotor.w". */
  also?: string[];
};

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** How a Board of Articula's is read and written. */
export const BOARDS = boardFiles<BoardCard>({
  keys: ["kind", "model", "file", "vars", "xy", "also"],
  read(f) {
    const texts = (key: string) => {
      const v = f.value(key);
      return v === undefined || isTexts(v) ? v : f.fail(`${key} must be a list of names`);
    };
    const card: Omit<BoardCard, keyof KeptCard> = {
      kind: f.oneOf("kind", ["run"]) ?? f.fail("kind is missing"),
      model: f.text("model", true),
      vars: texts("vars") ?? [],
    };
    const file = f.text("file");
    if (file) card.file = file;
    if (f.value("xy") === true) card.xy = true;
    const also = texts("also");
    if (also?.length) card.also = also;
    return card;
  },
});

/** A run as a card names it: "3@2026-12-25T13:28:04.120Z". */
export const idOf = ({ run, at }: Pick<KeptRun, "run" | "at">) => `${run}@${new Date(at).toISOString()}`;
export const pinnedTo = (runs: readonly Pick<KeptRun, "run" | "at">[]) => runs.map(idOf).join(" ");
/** The numbers of the runs a card keeps, and when each began. */
export const runsOf = (pinned: string): { run: number; at: number }[] =>
  pinned.split(" ").map((id) => {
    const cut = id.indexOf("@");
    return { run: Number(id.slice(0, cut)), at: Date.parse(id.slice(cut + 1)) };
  });

/** "Run 3", or "Runs 1, 2". */
export const named = (runs: readonly { run: number }[]) =>
  `${runs.length > 1 ? "Runs" : "Run"} ${runs.map((r) => r.run).join(", ")}`;

/** What is dragged out of the Simulate panel: a run's card, or all those picked with it, and the plot they show.
 *  `model` and `file`: as a card keeps them. */
export type Dragged = { model: string; file?: string; runs: KeptRun[]; plot: Plot };

/** What the server keeps of one model's runs, by the key it keeps them under: the model's file, else its name. */
export type RunLists = Record<string, { model: string; runs: KeptRun[] }>;

/** The key that a card's runs are kept under. A file that was renamed or moved since is found by the model's name, where
 *  one model alone has it. */
export function keyOf({ model, file }: Pick<BoardCard, "model" | "file">, lists: RunLists, root: string): string {
  const own = file ? `${root}/${file}` : model;
  if (lists[own]) return own;
  const named = Object.keys(lists).filter((key) => lists[key].model === model);
  return named.length === 1 ? named[0] : own;
}

export const plotFields = ({ kind, picks, also }: Plot): Pick<BoardCard, "vars" | "xy" | "also"> => {
  const vars = picks.filter(Boolean);
  const instead = vars.flatMap((v) => (also?.[v] ?? []).map((by) => `${v} = ${by}`));
  return { vars, ...(kind === "xy" ? { xy: true } : {}), ...(instead.length ? { also: instead } : {}) };
};

/** The plot a card shows. */
export function plotOf({ vars, xy, also = [] }: Pick<BoardCard, "vars" | "xy" | "also">): Plot {
  const by = (v: string) => also.filter((a) => a.startsWith(`${v} = `)).map((a) => a.slice(v.length + 3));
  const instead = Object.fromEntries(vars.map((v) => [v, by(v)] as const).filter(([, names]) => names.length));
  return { name: "", kind: xy ? "xy" : "time", picks: vars, ...(Object.keys(instead).length ? { also: instead } : {}) };
}

const cardOf = ({ model, file, runs, plot }: Dragged) => ({
  kind: "run" as const,
  model,
  ...(file ? { file } : {}),
  ...plotFields(plot),
  pinned: pinnedTo(runs),
});
const shows = ({ model, file, vars, xy, also, pinned }: Omit<BoardCard, "id" | "size">) =>
  JSON.stringify([model, file ?? "", vars, !!xy, also ?? [], pinned]);

/** What a card is, for the kit's Boards. A drop makes one that keeps its runs. */
export const CARDS: BoardCards<BoardCard, Dragged> = {
  name: (c) => (c.pinned ? named(runsOf(c.pinned)) : "Newest run"),
  from: (c) => c.model,
  drag: {
    type: "application/x-articula-run",
    name: (d) => named(d.runs),
    // several runs have a plot for each variable, one under the other
    size: ({ runs, plot }) => (runs.length > 1 && plot.kind === "time" && plot.picks.length > 1 ? "XL" : "L"),
    card: cardOf,
    // the same runs in the same plot: a second card would show nothing new
    there: (c, d) => shows(c) === shows(cardOf(d)),
  },
};

/** A run as a card shows it and its copy keeps it: its row in the list, and its curves. */
export type RunCopy = Curves &
  Pick<KeptRun, "run" | "at" | "start" | "stop" | "over" | "failure"> & {
    by?: string;
    /** How many times the run has; the copy's curves may have fewer. A copy made by Articula 0.13 doesn't say. */
    rows?: number;
  };
/** What a pinned card keeps beside its Board. */
export type PinnedRuns = { runs: RunCopy[] };

/** Whether a copy is of the runs a card keeps: one put beside the Board by hand may be of others. */
export const isCopyOf = (c: Pick<BoardCard, "pinned">, pin: PinnedRuns) => pinnedTo(pin.runs) === c.pinned;

/** A run of the list with what was read of it. */
export const copyOf = (row: KeptRun, { t, series }: Curves): RunCopy => ({
  run: row.run,
  rows: row.rows,
  at: row.at,
  start: row.start,
  stop: row.stop,
  over: row.over,
  ...(row.failure ? { failure: { kind: row.failure.kind, time: row.failure.time } } : {}),
  ...(row.who ? { by: row.who.name } : {}),
  t,
  series,
});

const isNumbers = (v: unknown): v is (number | null)[] =>
  Array.isArray(v) && v.every((x) => x === null || typeof x === "number");
const isTable = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `v` as a pinned card's copy, or a `BoardInvalid` that says why it is none. */
export function readPinned(v: unknown): PinnedRuns {
  const runs = isTable(v) ? v.runs : undefined;
  if (!Array.isArray(runs) || !runs.length) throw new BoardInvalid("the pinned copy has no runs");
  return {
    runs: runs.map((r, i) => {
      const where = `run ${i + 1} of the pinned copy`;
      if (!isTable(r)) throw new BoardInvalid(`${where} must be a table`);
      const f = fieldsOf(r, where);
      const { t, series, over = {}, failure } = r;
      const sampled = isNumbers(t) && isTable(series);
      if (!sampled || !Object.values(series).every((c) => isNumbers(c) && c.length === t.length))
        return f.fail("its curves must have a number for each time");
      const [at, start, stop] = [r.at, r.start, r.stop];
      if (typeof at !== "number" || typeof start !== "number" || typeof stop !== "number")
        return f.fail("at, start and stop must be numbers");
      const by = f.text("by"),
        rows = f.whole("rows", 0);
      return {
        run: f.whole("run", 1) ?? f.fail("run is missing"),
        at,
        start,
        stop,
        over: isTable(over) ? (over as KeptRun["over"]) : {},
        ...(isTable(failure) ? { failure: failure as KeptRun["failure"] } : {}),
        ...(by ? { by } : {}),
        ...(rows === undefined ? {} : { rows }),
        t: t as number[],
        series: series as Curves["series"],
      };
    }),
  };
}

/** The variables a card needs of a run. */
export const needs = (c: Pick<BoardCard, "vars" | "xy" | "also">) => allNames(plotOf(c));

/** The newest of a model's runs that has something to plot; the server lists the oldest first. */
export const newestOf = (runs: readonly KeptRun[] | undefined) => runs?.filter((r) => r.rows > 0).at(-1);

/** Which variables which runs lack, in a line; "" when they have them all. */
const lackWords = (plot: Plot, runs: Kept[]) =>
  missing(plot, runs)
    .map((m) => `${m.name} is not in ${named(m.runs.map((run) => ({ run })))}`)
    .join(" · ");

/** What a card draws of its runs: the plots, one under the other; its caption; and what it can't draw. A run keeps the
 *  colour of its number, but where it has several variables: then each has its own, as in the figure. */
export function drawnOn(
  card: Pick<BoardCard, "vars" | "xy" | "also" | "model">,
  runs: readonly RunCopy[],
  color: (k: number) => string | undefined,
  person?: string,
): { plots: Drawn[]; detail: string; lacks: string; time: string } {
  const plot = plotOf(card);
  const kept: Kept[] = runs.map((r) => ({
    id: r.run,
    over: r.over,
    t: r.t,
    series: r.series,
    names: Object.keys(r.series),
  }));
  const several = runs.length > 1;
  const words = (r: RunCopy) =>
    runWords({ over: r.over, ...(r.by && r.by !== person ? { mine: false, who: { name: r.by, color: 0 } } : {}) });
  const ended = (r: RunCopy) => [words(r), runState(r)?.says].filter(Boolean).join(" · ");
  const label = new Map(runs.map((r) => [`Run ${r.run}`, [`Run ${r.run}`, ended(r)].filter(Boolean).join(" · ")]));
  // one of several variables has a colour for each, as in the figure
  const one = !several && plot.picks.length === 1 ? (runs[0].run - 1) % COLOURS : 0;
  const figure = choose(
    NO_FIGURE,
    runs.map((r) => r.run),
  );
  const plots = drawn(plot, kept, figure, (k) => color(k + one)).map((d) => ({
    ...d,
    series: d.series.map((s) => ({ ...s, label: label.get(s.label ?? "") ?? s.label })),
  }));
  return {
    plots: plots.filter((d) => d.series.length),
    detail: several ? card.model : ended(runs[0]),
    lacks: lackWords(plot, kept),
    time: shortWhen(runs[runs.length - 1].at, { time: true }),
  };
}
