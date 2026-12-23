# Simulate a model

Do this to compute how the model behaves over time.

> [!note] Picture: articula-simulate-done
> **Shows:** the notch open after a run.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once; the notch open.
> **Labels:** 1 **Simulate**, 2 the stop time, 3 the solver, 4 the balance, 5 the **⋯** menu.
> **Crop:** the notch, and the plot beside it.
> **Place:** Also in `reference/interface.md`, section *The notch*.
> **Alt:** The open notch with Simulate, the stop time and the solver, beside a plot.
> **Caption:** The notch after a run: the time it took, and the keys for the next one.

## Steps

1. Open a model or a block.
2. Set the stop time in the notch.
3. Press {kbd}`Ctrl R`.

## What you see

A status line shows "compiling" and then "simulating" with the time passed, and at the end "completed in" so many ms. The plot shows up to three variables. The variables list holds every result.

## Variations

- **Stop a run:** choose **Stop**, or press {kbd}`Ctrl C` with nothing selected.
- **Several models open:** choose the one to run in the notch.
- **Only source, or only plots:** choose **Source only**, **Source and plots** or **Plots only** in {menu}`View`.
- **A run over five minutes** is ended: Articula limits each OpenModelica call to 5 minutes.

## If it doesn't work

- See [[guides/run/fix-a-stopped-run|Find why a run stopped]].
- "stop time must be above 0": give a stop time.

## See also

- [[guides/run/set-up-a-simulation|Set up a simulation]]
- [[guides/see-results/plot-results|Plot results]]
