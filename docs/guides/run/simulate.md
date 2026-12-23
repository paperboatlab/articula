# Simulate

Do this to compute how the model behaves over time.

## Steps

1. Open a model or a block.
2. Set the stop time in the notch.
3. Press {kbd}`Ctrl R`.

## What you see

A status line shows "compiling" and then "simulating" with the time passed, and at the end "completed in" so many ms. The plot shows up to three variables. The variables list holds every result.

> [!note] Screenshot placeholder: articula-simulate-done
> **Shows:** the window after a run.
> **State:** a mass–spring–damper simulated to 5 s.
> **Label:** 1 Simulate; 2 the model to run; 3 the stop time; 4 the solver chip; 5 the balance; 6 the plot; 7 the variables list.
> **Crop:** whole window 1440x900. Light and dark.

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
