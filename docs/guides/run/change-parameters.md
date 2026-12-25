# Run again with other values

After a first run you can try other parameter values without building the model again. The second run starts at once, and the plot keeps the first beside it, so you see what the change did.

> [!note] Picture: articula-change-parameters-runs
> **Shows:** two runs with different damping, and the changed parameter.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once, then `d` set to 2 under **Parameters** and **Re-simulate** pressed; `x` ticked; the panel on **Plots**.
> **Labels:** 1 the runs, 2 the changed parameter, 3 **Keep in model**.
> **Crop:** the Simulate panel.
> **Alt:** Two oscillations in one plot, the earlier one dashed, and the parameter d below.
> **Caption:** With four times the damping the mass comes to rest sooner. The run before is dashed.

## Try a value

Run the example *02 Mass-spring-damper* once. Then give it four times the damping:

1. In the list below the plot, click `d` under **Parameters** (2).
2. Type `2` in place of `0.5` and press {kbd}`Enter`.
3. Press **Re-simulate** in the notch.

Both runs are in the plot, the new one solid and the earlier one dashed (1). With the stronger damper the mass has come to rest after five seconds; before, it was still 3 cm away.

Change as many parameters as you like before a run. The notch counts them, as in *Re-simulate · 2 changed*. **Revert**, the arrow that turns back, takes the fields back to the values of the run you see.

## Keep a value, or leave it

A value you type here is for the runs only, and the model keeps its own. Click the parameter again to decide between them: **Keep in model** (3) writes the new value into the model's text, and **The model's 0.5** goes back.

The list holds the numbers at the top of the model. To change a value inside a part this way, [[guides/write/set-parameters|join it to a parameter of the model]] first.

## Compare several runs

Articula keeps the last six runs of a model. Each has a chip under the plot with what was changed for it, such as *run 2 · d=2*. A click on a chip shows or hides that run.

## When the model is built again

Some changes go deeper than a number, and the next run builds the program again. That is so when you change the text or the diagram, the start or stop time, the number of output intervals, the tolerance, the signal of an input, or what the result holds. **Re-simulate** notices this by itself.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Tanks ran without n = 4* | OpenModelica can't change this value in a program that is built, and the line below the message says why: it sets the size of an array, it is final, or it is worked out from other values. The curves are still those of the model's own value. Press **Keep in model**, then {kbd}`Ctrl R`: the model is built with the new one. |
| *steps takes a whole number, not 2.5* | The parameter is an Integer. Type a whole number. |

## See also

- **Topics:** [[guides/see-results/plot-results|Plot results]], [[guides/share/import-data|Import parameters and data]] to set many values from a file
- **Concepts:** [[concepts/runs|Runs]]
