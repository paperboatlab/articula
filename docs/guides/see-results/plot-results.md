# Plot results

Do this to see how variables change over a run.

## Steps

1. Run the model.
2. In the variables list, tick the variables to plot. Use the filter to find them.
3. Choose **+** to add another plot.
4. To plot one variable against another, choose **x–y**, then tick the x variable and then the y variable.
5. Choose **CSV** to download the series of the plot.

> [!note] Screenshot placeholder: articula-plot-results-xy
> **Shows:** the Simulate panel with two plot tabs, the second an x–y plot.
> **State:** an oscillator simulated twice with different damping; position ticked as x and velocity as y.
> **Label:** 1 the plot tabs and **+**; 2 **time** and **x–y**; 3 the run chips; 4 **CSV**; 5 the variables list with its filter.
> **Crop:** the Simulate panel. Light and dark.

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
