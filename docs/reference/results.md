# Results

What a run gives you: the list of variables, the runs that Articula keeps, and the two files that take the numbers elsewhere. [[guides/see-results/plot-results|Plot results]] shows how to work with them.

## The list of variables

**+** over the plot opens the list of the run's variables. It has every variable that the run computed. A tick plots it, and the number at the right is its value at the end of the run, with its unit. Parameters aren't in the list, since they don't change during a run.

| In the list | What it is |
| --- | --- |
| `T` | A variable of the model itself |
| **load** `w` | The variable `w` of the part `load`. The full name is `load.w`. The number beside the part says how many variables it has |
| `der(T)` | How fast `T` changes, per second |
| `x[2]` | The second element of an array |
| A value of 0 or 1 | A Boolean: 1 is true |

The filter at the head of the list finds a name by its parts. With several words, a name must have all of them: `arm w` finds `arm.w` and `lowerArm.w_rel`. In a run with more than 200 variables, the parts are folded until you type.

Three things are left out of a result:

- Protected variables, unless **Protected variables** is on in the [[reference/simulation-settings#output|Simulation setup]]
- What doesn't match the **Variable filter** there
- With the format **csv**, whatever stays constant because of a parameter

## The rows

A result has one row for each output interval, and one for the start: with 500 intervals that is 501. An event adds two rows with the same time. The first has the values just before it, the second those just after, so a jump is drawn as a jump. The last moment can stand there twice as well. When a run stops early, the rows end there.

A plot draws a run from its results file and shows every row as you zoom in. The two CSV files have every row.

## The runs

Every run is a card in the **Simulate** panel, grouped by model, the pinned ones first and then the newest.

| On the card | What it says |
| --- | --- |
| A small picture | The curve of the run |
| `Run 2` | The number of the run. A number isn't used again when a run is deleted |
| `tau = 1800` | The values that were changed for the run |
| `Tomas · tau = 1800` | In a shared hub, who started the run, when it wasn't you |
| A time | When it ran |
| *stopped at 267.2 s*, *failed at 30.2 s* | The run didn't reach its stop time. Its curves end there |
| *1.2 of 2 s* | The run is going on |

The line *model changed* between two cards says that the text or the diagram of the model changed in between.

| On a card | What it does |
| --- | --- |
| A click | Opens the figure of the run, and closes it again |
| The tick, or {kbd}`Ctrl` and a click | Puts the run into the open figure, or takes it out |
| {kbd}`Shift` and a click | Puts all runs from the open one to this one into the figure |
| The pin | Keeps the run with the folder, or lets it go. The cards of an example have none |
| × | Deletes the run. **Undo** brings it back |

The newest 20 runs of each model are kept until you open another folder or close Articula, and pinned runs besides. A new run is shown alone, except for pinned runs that are in the open figure. [[guides/see-results/compare-runs|Compare runs]] shows how to put several into one figure.

| In a figure with several runs | How it looks |
| --- | --- |
| The table at the head of the figure | A column for each run, a row for each parameter that differs |
| Over time | A plot for each variable, with a curve for every run, and one bar of tools under the last |
| Colours | Each run has its own, the same on its card and in the table. From the seventh run on the colours come again, dashed |

## The two files

| | Curves of a plot | All results |
| --- | --- | --- |
| How | **Save the plotted curves (CSV)** at the head of the figure | {kbd}`Ctrl E`, **Results** |
| File | `Coffee-run1-2.csv`, with the numbers of the runs | `runs/2026-03-14_coffee/run.csv` |
| Goes to | The downloads of the browser | The open folder |
| Has | The curves of the plot, for every run in the figure | Every variable of the open run, or else of the newest |
| Names a column | `name (Run 1) (unit)`, the time as `time (Run 1) (s)`, or `name (Run 1)` alone where the run says no unit; an element of an array as `x[1]` | `t (s)` for the time, then `name (unit)`, or the name alone where the run says no unit; an element of an array as `x[1]` |

Both are text with commas between the columns and a line with the names at the top. Numbers have a decimal point. A name with a comma in it stands in quotation marks, such as `"x[1,2]"`. An empty cell means that there was no number at that moment.

The file of a plot has a column with the time for each run, because two runs need not have the same rows. A run that lacks a variable, or has it in another unit, has no column for it. This one has two runs of the coffee from [[getting-started|Getting started with Articula]]:

```text
time (Run 1) (s),T (Run 1),time (Run 2 · tau=1800) (s),T (Run 2 · tau=1800)
0,90,0,90
7.2,89.1650149157513,7.2,89.7205590456525
14.4,88.339969526608,14.4,89.4422323758129
```

For an **x–y** plot there are two columns for each run, the one across and the one up, without the time.

**More** under the plot writes the same CSV file, of the whole run or of the part that you see, and a [[guides/share/export-results#save-a-plot-as-a-results-file|results file]], `.pbr`, of one run.

The file `run.csv` begins with the column `t (s)`. The date in the name of its folder is that of UTC, the time in London without summer time. [[guides/share/export-results|Export results]] reads the file with Python.

## The motion in 3D

A model with MultiBody parts keeps the place of every body, and the **3D** view plays it. This needs a run that reached its end, with the format **mat** and an empty **Variable filter**.

## See also

- **Topics:** [[guides/see-results/plot-results|Plot results]], [[guides/see-results/compare-runs|Compare runs]], [[guides/share/export-results|Export results]], [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
