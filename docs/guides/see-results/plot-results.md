# Plot results

Do this to see how variables change over a run.

> [!note] Picture: articula-plot-results-xy
> **Shows:** the velocity over the position: a spiral.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once; **+ New plot**, **x–y**, `x` across and `v` up; the panel on **Plots**.
> **Crop:** the Simulate panel.
> **Alt:** A plot of velocity over position: a spiral that ends at the origin.
> **Caption:** Velocity over position. The spiral ends where the mass comes to rest.

## Steps

1. Run the model.
2. In the variables list, tick the variables to plot. Use the filter to find them.
3. Choose **+** to add another plot.
4. To plot one variable against another, choose **x–y**, then tick the x variable and then the y variable.
5. Choose **CSV** to download the series of the plot.


## What you see

Each ticked variable is a curve. The variables list is grouped by part and shows each final value.

## Variations

- **Compare runs:** the last six runs are kept, each as a chip under the plot. A chip shows or hides that run. A new run shows with the one before when their parameter values differ, which is dashed.
- **Third variable in x–y:** it replaces y.
- **Close a plot:** choose **×**.
- The plots are kept for each model.

## If it doesn't work

- "no results: simulate first": run the model.
- A variable is missing: check the variable filter and the protected-variables option in [[reference/simulation-settings|Simulation settings]].

## See also

- [[guides/share/export-results|Export results]]
- [[reference/results|Results]]
