# Run again with other values

Do this to try values without building the model again.

> [!note] Picture: articula-change-parameters-runs
> **Shows:** two runs with different damping, and the changed parameter.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once, then `d` set to 2 under **Parameters** and **Re-simulate** pressed; `x` ticked; the panel on **Plots**.
> **Labels:** 1 the runs, 2 the changed parameter, 3 **Keep in model**.
> **Crop:** the Simulate panel.
> **Alt:** Two oscillations in one plot, the earlier one dashed, and the parameter d below.
> **Caption:** With four times the damping the mass comes to rest sooner. The run before is dashed.

## Steps

1. Run the model once.
2. In the variables list, under **Parameters**, type a new value.
3. Choose **Re-simulate** in the notch.

## What you see

The run starts at once. The earlier run stays on the plot, dashed, if its values differ.

## Variations

- **Go back:** **Revert** returns the fields to the values of the run shown.
- **Keep the value:** choose **Keep in model** next to the parameter to write it into the model.
- The list shows the model's own numeric parameters. Values changed here are for this run only.

## If it doesn't work

- The model is built again when you change the text, the stop or start time, the intervals, the tolerance, an input signal or the result format.

## See also

- [[concepts/runs|Runs]]
