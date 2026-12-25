# Results

What a run gives you: the list of variables, the runs that Articula keeps, and the two files that take the numbers elsewhere. [[guides/see-results/plot-results|Plot results]] shows how to work with them.

## The list of variables

After a run, the list under the plot has every variable of the model. A tick plots it, and the number at the right is its value at the end of the run.

| In the list | What it is |
| --- | --- |
| `T` | A variable of the model itself |
| **load** `w` | The variable `w` of the part `load`. The full name is `load.w`. The number beside the part says how many variables it has |
| `der(T)` | How fast `T` changes, per second |
| `x[2]` | The second element of an array |
| A value of 0 or 1 | A Boolean: 1 is true |
| **Parameters** | The numbers you can change for the next run. [[guides/run/change-parameters\|Run again with other values]] shows how |

**Filter variables** finds a name by its parts. With several words, a name must have all of them: `arm w` finds `arm.w` and `lowerArm.w_rel`.

Three things are left out of a result:

- Protected variables, unless **Protected variables** is on in the [[reference/simulation-settings#output|Simulation setup]]
- What doesn't match the **Variable filter** there
- With the format **csv**, whatever stays constant because of a parameter

## The rows

A result has one row for each output interval, and one for the start: with 500 intervals that is 501. An event adds two rows with the same time. The first has the values just before it, the second those just after, so a jump is drawn as a jump. The last moment can stand there twice as well. When a run stops early, the rows end there.

## The runs

The last six runs of a model are kept for as long as the window is open. Each has a chip under the plot:

| On the chip | What it says |
| --- | --- |
| `run 1` | The first run since you opened the model |
| `run 2 · tau=600` | A run with another value of the parameter `tau` |
| `run 3 · Ada` | In a shared hub, a run that Ada started |

| In a plot | How it looks |
| --- | --- |
| The newest run | Solid lines |
| Earlier runs | Dashed, thinner lines. The legend says *the run before*, or the number of the run |
| Over time | Each variable has its own colour, the same in all runs |
| **x–y** | Each run has its own colour |

After a new run you see that run, and with it the one before if it had other parameter values. A click on a chip shows or hides a run.

## The two files

| | Curves of a plot | All results |
| --- | --- | --- |
| How | **CSV** above the plot | {kbd}`Ctrl E`, **Results** |
| File | `Coffee-plot1.csv` | `runs/2026-03-14_coffee/run.csv` |
| Goes to | The downloads of the browser | The open folder |
| Has | The curves you see, of every run that is shown | Every variable of the last run |

Both are text with commas between the columns and a line with the names at the top. Numbers have a decimal point. A name with a comma in it stands in quotation marks, such as `"x[1,2]"`. An empty cell means that there was no number at that moment.

The file of a plot has a column with the time for each run, because two runs need not have the same rows. This one has two runs of the coffee from [[getting-started|Getting started with Articula]]:

```text
time (run 1),T (run 1),time (run 2 · tau=600),T (run 2 · tau=600)
0,90,0,90
7.2,89.7205590456525,7.2,89.1650149157513
14.4,89.4422323758129,14.4,88.339969526608
```

For an **x–y** plot there are two columns for each run, the one across and the one up, without the time.

The file `run.csv` begins with the column `time`. The date in the name of its folder is that of UTC, the time in London without summer time. [[guides/share/export-results|Export results]] reads the file with Python.

## The motion in 3D

A model with MultiBody parts keeps the place of every body, and the **3D** view plays it. This needs a run that reached its end, with the format **mat** and an empty **Variable filter**.

## See also

- **Topics:** [[guides/see-results/plot-results|Plot results]], [[guides/share/export-results|Export results]], [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
