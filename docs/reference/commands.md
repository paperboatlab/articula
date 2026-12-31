# Commands

Every command of Articula, as its menus have them, and the commands for a terminal. {kbd}`Ctrl K` searches the menus too, also by other words: type `validate`, and it offers **Check**. A command that can't run now is grey, and says what is missing.

```reference commands
```

## What some of them do

| Command | What it does |
| --- | --- |
| **Model › Load a library…** | Loads a library by its name or its `package.mo`, for this window: [[guides/organise/manage-libraries\|Install Modelica libraries]] |
| **Model › Export as** | Opens the export dialog on one of its kinds: [[guides/share/index\|Export and share models]] |
| **Model › Import** | Brings in **Parameters**, a **Data table** or **A, B, C, D matrices**: [[guides/share/import-data\|Import parameters and data]] |
| **Model › Show the flat model** | Shows all equations of the model in the **Text** view: [[guides/see-results/read-the-flat-model\|Read the flat model]] |
| **Model › Messages** | Shows what the last check and the last run said |
| **View › Simulate and check** | Opens the notch, with the keys for a check and a run |
| **View › C++** | Shows the program that a station is made of, in the **Text** view |
| **View › Variables** | Opens the **Variables** side of the right panel, with the parameters, inputs and outputs: [[guides/write/choose-the-interface\|Choose inputs and outputs]] |
| **View › Board** | Shows the Board in place of the model: [[guides/see-results/build-a-board\|Build a Board of results]] |
| **View › Light**, **Dark**, **System** | Choose the colours of all Paperboat apps |
| **Make a package from these…** | Puts the files that you have selected into a package: [[guides/organise/make-a-package\|Make a package]] |

## In every Paperboat app

These commands are in Articula's menus too, and they do the same in every app.

| Command | Keys | What it does |
| --- | --- | --- |
| **File › New model** | {kbd}`Ctrl N` | Makes an empty model |
| **File › Open file…** | {kbd}`Ctrl O` | Opens a model, with the folder around it |
| **File › Open folder…** | {kbd}`Ctrl Shift O` | Opens a folder with everything in it |
| **File › Open recent** | | Opens what you had open before |
| **File › Connect to a hub…** | | Opens one of your hubs. Needs Malachite |
| **File › Save** | {kbd}`Ctrl S` | Writes the model to its file |
| **File › Save as…** | {kbd}`Ctrl Shift S` | Saves a copy, and goes on in it |
| **File › Close file** | {kbd}`Ctrl W` | Closes the model |
| **File › Close folder** | | Goes back to the Start page |
| **File › Settings…** | {kbd}`Ctrl ,` | Opens the [[reference/settings\|settings]] |
| **Edit › Editor keys: Standard**, **Vim**, **Helix** | | Choose the keys of the text editor |
| **View › Show files** | {kbd}`Ctrl Shift E` | Puts the keyboard into **Files** |
| **View › Switch app…** | {kbd}`Alt A` | Goes to another app on the same folder |
| **View › Focus mode** | {kbd}`Ctrl Shift F` | Folds all panels away, and brings them back |
| **View › Screenshot and annotate…** | | Takes a picture of the window to draw on |
| **View › Screenshot the window to the clipboard** | | Copies a picture of the window |
| **View › Retake the last screenshot** | | Takes it again, with your marks |
| **Help › Search…** | {kbd}`Ctrl K` | Opens the search |
| **Help › Articula docs** | {kbd}`F1` | Opens this guide in a window over your work: [[reference/interface#help\|Help]] |
| **Help › Help…** | | Opens what the authors wrote about the classes of the libraries |

In a hub, **Close folder** is called **Close hub**.

## Only in the search

| Command | What it does |
| --- | --- |
| **Keep open** | Keeps the tab of a file that you only looked at |
| **Open example:** and its name | Opens an example of Articula or of your packages |
| The name of a part, such as `resistor` | Places the part on the diagram |

## In a terminal

The command `paperboat` starts and stops Articula without a window. The first of these lines copies an example into the folder you are in, and the second opens the copy:

```sh
paperboat example copy modelica/01-decay --to .
paperboat app open articula 01-decay
```

```text
/home/mei/tries/01-decay
started articula-30502 on /home/mei/tries/01-decay · http://127.0.0.1:30502/
```

`articula-30502` is the name of the session. With it, `paperboat session stop articula-30502` ends this one and no other.

These are the commands you need most for Articula:

| Command | What it does |
| --- | --- |
| `paperboat app install articula` | Installs Articula, and the OpenModelica that it works with |
| `paperboat app update articula` | Installs its newest version |
| `paperboat app open articula` | Opens Articula on the folder you are in |
| `paperboat app stop articula` | Stops Articula and its sessions |
| `paperboat example list --app articula` | Lists the examples |
| `paperboat package install modelica-standard-library` | Installs the Modelica Standard Library |

The Paperboat guide has [every command](pb:paperboat/reference/commands), with its options.

## The command articula

Checks, runs and exports also work without a window, for example in a script. The command for this is a part of the app. The shell doesn't find it by itself, so give it a short name first:

```sh
alias articula=~/.local/share/paperboat/apps/articula/bin/articula
```

In this table, `< >` marks what you fill in, and `[ ]` what you can leave out.

| Command | What it does |
| --- | --- |
| `articula check <file> [--model <name>]` | [Counts the equations and variables](#articula-check) of a model |
| `articula simulate <file or folder> [--model <name>]` | [Runs a model](#articula-simulate) and writes its results |
| `articula export <file> --model <name> --as <kind>` | [Writes the model for another program](#articula-export) |
| `articula export --from-pst <station>` | [Makes a station again](#a-station-from-an-old-one) from the model inside it |
| `articula generate <file> [--model <name>]` | [Writes the program of a station](#articula-generate) into a folder |
| `articula icon <class>` | Prints the icon and the connectors of a class as JSON |
| `articula [<folder>]` | [Serves Articula to a browser](#articula-and-a-folder) |
| `articula help`, `articula --version` | Lists the commands; prints the version |

For a class in a package, name the file of the class, and the class with the name of its package:

```text
$ articula export Tanks/TwoTanks.mo --model Tanks.TwoTanks --as flat
loading TwoTanks.mo…
flattening…
wrote TwoTanks.flat.mo (1241 bytes)
```

A command ends with the exit code 0 when it is done, 1 when it failed, and 2 when it wasn't written correctly.

### articula check

```text
$ articula check Coffee.mo
Check of Coffee completed successfully.
Class Coffee has 1 equation(s) and 1 variable(s).
1 of these are trivial equation(s).
```

A mistake in the model gives its place and the exit code 1:

```text
$ articula check Coffee.mo
cannot load /home/mei/Coffee.mo: [/home/mei/Coffee.mo:7:1-7:10:writable] Error:
Expected token of type SEMICOLON, got 'Coffee' of type END_IDENT
```

Line 7 is the first one that OpenModelica couldn't make sense of; the semicolon is missing at the end of line 6.

A model with too few or too many equations ends with the exit code 1 as well, and the first line has the count:

```text
$ articula check Coffee.mo
Coffee can't be simulated: it has 1 equation(s) for 2 variable(s)
Check of Coffee completed successfully.
Class Coffee has 1 equation(s) and 2 variable(s).
1 of these are trivial equation(s).
```

A part with connectors of `MultiBody` passes with fewer equations, because the rest comes from what it is wired to. So does a connector, which has none of its own.

### articula simulate

A run in a terminal takes the settings that the model brings with it, in its `experiment` annotation and its simulation flags, as in the window:

```text
$ articula simulate Coffee.mo --csv run.csv
loading Coffee.mo…
simulating Coffee…
wrote run.csv…
$ head -3 run.csv
t (s),T,der(T)
0,90,-0.116666666666667
7.2,89.1650149157513,-0.115275024859586
```

| Option | What it does |
| --- | --- |
| `--csv <file>` | Writes a table: the time, then a column for each variable, with its unit in the heading |
| `--json` | Writes JSON to the normal output, such as `{"time":[…],"T":[…]}`, with `null` where there is no number. It is what you get without `--csv` |
| `--vars <names>` | Writes only these variables, as in `T,der(T)` |
| `--model <name>` | Names the model, when the file or the folder has more than one |

The lines that say what is going on go to the error output, as with an export. The exit code is 1 when the model can't be built or its run stops early, and what was calculated until then is written all the same. A name under `--vars` that the run doesn't have is refused: *error: the run has no variable nothing*.

### articula export

| `--as` | What you get | The file |
| --- | --- | --- |
| `station` | [[reference/export-station\|A station]] | `Tank.pst` |
| `linear-station` | [[reference/export-station#the-two-kinds\|A linear station]] | `Tank.pst` |
| `linear` | [[reference/export-linear-model\|A linear model]] | `Tank.jl`, `.py`, `.m` or `.mo` |
| `fmu` | [[reference/export-fmu\|An FMU]] | `Tank.fmu` |
| `flat` | [[reference/export-equations\|The flat model]] | `Tank.flat.mo` |
| `equations` | [[reference/export-equations\|The equations as XML]] | `Tank.xml` |

These options go with every kind:

| Option | What it does |
| --- | --- |
| `--out <file>` | Names the file. Without it, the file has the model's name and goes into the folder you are in |
| `--replace` | Writes over a file that is there. Without it, the file stays, and the command fails |

These go with some kinds only:

| Option | For | What you give |
| --- | --- | --- |
| `--set <values>` | Both linear kinds | Values for parameters, as in `a=1,b=2`, or `R[1,2]=5` for one element of a matrix |
| `--at <seconds>` | Both linear kinds | A moment of the run. Without it, the start |
| `--lang <name>` | `linear` | `julia`, `python`, `matlab` or `modelica`. Without it, `julia` |
| `--fmi <version>` | `fmu` | The version of the standard. `2.0` is the only one, and what you get without it |
| `--type <type>` | `fmu` | `cs` for co-simulation, or `me` for model exchange. Without it, `cs` |
| `--solver <name>` | `fmu` | `cvode` or `euler`. Without it, `cvode` |
| `--stage <name>` | `equations` | `flat`, `optimiser` or `backEnd`. Without it, `backEnd` |

`--set` and `--at` choose the operating point, the state in which the model is made linear. This line writes the pendulum, half a second after it was let go, for Python:

```text
$ articula export Pendulum.mo --model Pendulum --as linear --set phi=0.1 --at 0.5 --lang python
loading Pendulum.mo…
linearizing…
wrote Pendulum.py (567 bytes)
```

An export says what it is doing, because building a station takes a while. These lines go to the error output, and the answer goes to the normal one, so a script reads the answer alone.

The dialog **Export** shows the line for what you have chosen in it, ready to copy.

### A station from an old one

`articula export --from-pst tank.pst` builds the station again with the Articula you have now. It takes the model from inside the file, and keeps the old station as `tank.old.pst`. With `--out` you name another file instead. When `tank.old.pst` is there from an earlier time, add `--replace`: the old station is then kept as `tank.old-2.pst`.

### articula generate

```text
$ articula generate Tank.mo --model Tank
Tank -> tank-cpp/ (ODE: no events, no external functions)
  wrote CMakeLists.txt
  wrote main.cpp
  wrote model.json
  wrote domain/model.hpp
  wrote domain/model.cpp
  wrote modelica/Tank.mo
  wrote station.toml
  wrote descriptor.toml
  wrote README.md
next: paperboat build tank-cpp && paperboat run tank-cpp
```

The folder has the program of the station, in C++, and `model.json` with the numbers, names and icon of the model. It is for those who want to read the station or to change it. `--out <folder>` puts it elsewhere.

A line that begins with `note:` names something the station does differently, for example a parameter that became no property. When you run the command again, it keeps your changes in `station.toml`, `descriptor.toml` and `README.md`.

### articula and a folder

```text
$ articula ~/models --port 32099
Articula server (articula/0) on ws://localhost:32099  app: http://localhost:32099/
opens /home/mei/models
```

Open the second address in a browser. Without `--port`, Articula takes the port 30472, or the first free one from 30500 to 30599. {kbd}`Ctrl C` ends it.

## See also

- **Topics:** [[guides/run/check-a-model|Check a model]], [[guides/share/index|Export and share models]]
- **Reference:** [[reference/shortcuts|Keyboard shortcuts]], [Commands of `paperboat`](pb:paperboat/reference/commands)
