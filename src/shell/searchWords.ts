// What people search Articula's commands by: other words for each (4 to 8, of at most 24 letters) and one sentence that
// says what it does. The commands the kit makes (File, Editor keys, Focus mode, screenshots) have the kit's words, and
// so have the library's parts (@paperboatlab/ui/modelica). test/searchWords.test.ts holds the words people typed in a
// study, each with the row it must find.
import type { Command } from "@paperboatlab/ui";

type Words = { description: string; alias: string[] };
const words = (description: string, ...alias: string[]): Words => ({ description, alias });

/** By a command's id, or by an entry's of Export as and Import. */
export const COMMAND_WORDS: Readonly<Record<string, Words>> = {
  "file.new": words("An empty model.", "create", "blank model", "empty model", "new file"),
  "file.new-class": words(
    "A model, block, function or record of your own.",
    "function",
    "record",
    "block",
    "connector",
  ),
  "file.new-package": words(
    "A folder of your own classes, with one name.",
    "new library",
    "group classes",
    "folder",
    "namespace",
  ),
  "file.load-library": words(
    "Opens a library from a file, for this window.",
    "open library",
    "import library",
    "package.mo",
    "add folder",
  ),
  "file.export": words(
    "Writes the model for another program: an FMU, a station, code.",
    "fmu",
    "fmi",
    "station",
    "share",
    "save as fmu",
    "co-simulation",
  ),
  "export-station": words("The model as it is, for Simplicial's flows.", "pst", "simplicial", "plant", "nonlinear"),
  "export-linear-station": words(
    "The model about one operating point, for Simplicial.",
    "linearize",
    "state space",
    "pst",
    "small signal",
  ),
  "export-linear": words("A, B, C and D as code.", "linearize", "state space", "matlab", "julia"),
  "export-fmu": words("For any FMI tool, or Julia's FMI.jl.", "fmi", "co-simulation", "model exchange", "generate fmu"),
  "export-flat": words("Every equation in one class.", "flatten", "one file", "expanded", "modelica"),
  "export-equations": words("The equations as they are solved, for other tools.", "xml", "system", "dae", "ode"),
  "export-results": words("The last simulation as a table.", "csv", "save data", "curves", "excel"),
  "import-parameters": words("Sets the model's parameters from a file.", "toml", "json", "values", "load settings"),
  "import-table": words("A block that plays a measured run back.", "csv", "data", "measurement", "time series"),
  "import-linear": words("A gain or a state-space block from a file.", "controller", "state space", "lqr", "toml"),
  "import-fmu": words("A block that runs an FMU.", "fmi", "co-simulation", "external model", "foreign model"),
  undo: words("Takes back the last change.", "back", "revert", "take back", "oops"),
  redo: words("Makes the change again that Undo took back.", "again", "forward", "repeat", "do over"),
  "model.check": words(
    "Counts equations and unknowns, and lists what is wrong.",
    "validate",
    "verify",
    "find errors",
    "test model",
    "compile",
    "balanced",
  ),
  "model.flat": words(
    "Every equation of the model, written out.",
    "equations",
    "flatten",
    "all equations",
    "expanded equations",
  ),
  "model.messages": words("What Check and the last run said.", "errors", "warnings", "problems", "output"),
  simulate: words("Checks the model, then runs it.", "run model", "start", "play", "solve", "go"),
  "cancel-simulate": words("Ends the running simulation.", "stop", "abort run", "end", "kill"),
  solver: words(
    "Stop time, solver and accuracy.",
    "solver settings",
    "tolerance",
    "stop time",
    "duration",
    "experiment setup",
    "step size",
    "options",
  ),
  libraries: words(
    "More parts to install.",
    "install",
    "packages",
    "more components",
    "msl",
    "add library",
    "modelica library",
  ),
  runtimes: words("The programs that check and run your models.", "containers", "podman", "engines", "openmodelica"),
  rail: words(
    "Shows or hides the files and the library, at the left.",
    "sidebar",
    "file tree",
    "explorer",
    "left panel",
  ),
  side: words("Shows or hides the source and the plots, at the right.", "right panel", "plots", "code", "results"),
  console: words("What Articula and your runs have said.", "messages", "output", "log", "errors", "terminal"),
  notch: words("Shows the Simulate and Check keys under the diagram.", "run buttons", "toolbar", "player", "run menu"),
  "stage-diagram": words("The parts and their connections.", "drawing", "schematic", "canvas", "circuit"),
  "stage-icon": words("How the model looks as a part of another.", "symbol", "picture", "draw icon", "appearance"),
  "stage-3d": words("The model in space, moving as it ran.", "animation", "view", "scene", "multibody"),
  "stage-text": words("The model as Modelica text.", "code", "modelica text", "source", "edit text"),
  flat: words("Every equation of the model, beside the diagram.", "equations", "flattened", "all equations", "source"),
  cpp: words("The code the model becomes for a station.", "code", "c++", "generated code", "source"),
  "focus-code": words("The source, without the plots.", "hide plots", "code only", "text", "one card"),
  "focus-split": words("The source over the plots.", "split view", "both", "side by side", "two cards"),
  "focus-scopes": words(
    "The curves of the last run, and nothing else.",
    "plot view",
    "results window",
    "show curves",
    "graphs",
    "figures",
  ),
  sheet: words("The model's inputs, outputs and parameters.", "ports", "connectors", "inputs and outputs", "signature"),
  "theme-light": words("The light theme, in every app.", "theme", "light mode", "bright", "white"),
  "theme-dark": words("The dark theme, in every app.", "theme", "dark mode", "night mode", "black", "colors"),
  "theme-system": words("Light or dark, as the computer is.", "theme", "automatic theme", "default", "follow"),
  help: words("The guide of this app, and every class's documentation.", "docs", "manual", "documentation", "tutorial"),
  "help.shortcuts": words("Every key of this app, in a list.", "hotkeys", "keys", "key bindings", "shortcut list"),
  about: words("The version, the license and the people.", "version", "license", "credits", "info"),
  "package.make": words(
    "One file with all of this, for someone else to install.",
    "share",
    "bundle",
    "zip",
    "distribute",
  ),
};

/** The commands with their words; the words a command came with go after them. */
export const withWords = (commands: Command[]): Command[] =>
  commands.map((c) => {
    const w = COMMAND_WORDS[c.id];
    return w ? { ...c, alias: [...w.alias, ...(c.alias ?? [])], description: w.description } : c;
  });
