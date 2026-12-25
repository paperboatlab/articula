# Simulate a model

A simulation computes every variable of a model from a start time to a stop time. You get the curves in a plot at the right, and all other results in the list below it.

> [!note] Picture: articula-simulate-done
> **Shows:** the notch open after a run.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once; the notch open.
> **Labels:** 1 **Simulate**, 2 the stop time, 3 the solver, 4 the balance, 5 the **⋮** menu.
> **Crop:** the notch, and the plot beside it.
> **Place:** Also in `reference/interface.md`, section *The notch*, after its first paragraph.
> **Alt:** The open notch with Simulate, the stop time and the solver, beside a plot.
> **Caption:** The notch after a run, ready for the next one. The line above the plot says how long this run took.

## Run a model

1. Open the model and point at the notch at its foot. The notch opens.
2. Type the stop time in seconds (2).
3. Press **Simulate** (1), or {kbd}`Ctrl R` from anywhere.

A line above the plot says *compiling…*, then *simulating…* with the time that has passed, and at the end how long the run took. When the model has something to say meanwhile, its last line stands below, and all of it in **Messages**. The first run plots up to three variables; tick others in the list to add them. [[guides/see-results/plot-results|Plot results]] shows how.

The mass in the picture hangs on a spring and is let go 10 cm from rest. After five seconds it still swings 3 cm to each side, after ten seconds less than 1 cm.

When a model says how long it wants to run, the notch starts with that time. Otherwise it starts with 1 second.

The solver beside it (3) opens the [[guides/run/set-up-a-simulation|simulation setup]]. The two numbers (4) count the equations and the unknowns of the model: when they differ, it can't run. The menu **⋮** (5) has **Check model**, which names what is missing, and **Export station…** to use the model [[guides/share/export-a-station|in Simplicial]].

## Know what takes the time

Nearly all of a first run goes into building a program from the model: a second or two for a small one, much longer for one with thousands of equations. The run itself takes a fraction of a second for most models. When you only change a number, the build can be left out: [[guides/run/change-parameters|Run again with other values]].

A run may take as long as it needs. **Stop** in the notch ends it at any time, and so does {kbd}`Ctrl C` when nothing is selected. It also ends when you close the window or load it again; in a shared hub it goes on. When a small model runs for minutes, it may [[guides/run/fix-a-stopped-run#a-run-that-never-ends|never end]].

## Choose what runs

Only a model or a block can be simulated. A connector, a record, a function or a package has no behaviour of its own. When several models are open in tabs, the notch has a list, and runs the one you choose. Two models of the same name stand there with their folders, such as *Tank (one)* and *Tank (two)*. Each has its own runs, plots and setup.

In a hub that you share, one model runs at a time and everyone sees the result: [[guides/share/work-in-a-shared-hub|Work in a shared hub]].

## Make room for the plot

{menu}`View > Plots only` gives the whole right side to the plots, **Source only** to the equations, and **Source and plots** shows both. Drag the edge of the panel to make it wider.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Too few equations, under-determined system* | The model isn't balanced. [[guides/run/check-a-model\|Check a model]] shows how to find the missing equation. |
| The curve ends before the stop time | The run stopped early: [[guides/run/fix-a-stopped-run\|Fix a stopped run]]. |
| The curve has corners | The result has too few points. Raise the number of output intervals: [[guides/run/set-up-a-simulation\|Set up a simulation]]. |

## See also

- **Topics:** [[guides/run/drive-inputs|Give an input a signal]], [[guides/run/set-up-a-simulation|Set up a simulation]]
- **Concepts:** [[concepts/runs|Runs]]
