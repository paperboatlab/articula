# Plot results

When a run ends, a card for it appears in the **Simulate** panel at the right, and its figure opens beside the diagram. The list under the cards holds every variable of the model with its last value. Tick the ones you want to see. After the first run Articula has ticked up to three of them for you. You can draw variables over time or one against another, in as many plots as you like.

The examples on this page are two models that come with Articula: a speed controller and a mass on a spring. [[guides/organise/open-examples|Open an example]] shows how to get them.

## Choose the curves

The list is grouped by part, because most variables belong to one. Run *06 Speed control* and compare the speed of its shaft with the speed it should have:

1. Press **+** beside **Plot 1**. The new plot is empty.
2. Type `speed` in the filter above the list and tick `w` under **speed**.
3. Clear the filter, open **setpoint** and tick `y`.

![[data/speed.csv]]

The set point jumps to 10 rad/s at half a second. The shaft gets there at 1.8 seconds, goes a little too far, to 10.7, and settles.

Why does it take that long? Press **+** once more and tick `tau` under **torque**. The torque stands at 5 N·m, the most that the controller may give, until 1.75 seconds. The shaft can't speed up faster than that.

Articula remembers the plots of each model, so they are there again after the next run, also when you have renamed or moved its file in **Files**.

## Read values

Point at a curve to read its value there. The small keys at the plot do the rest:

- **Move and zoom:** drag to move the plot, turn the wheel to zoom, and double-click to see everything again. {kbd}`Z` switches to a rectangle that you draw around the part to enlarge.
- **Measure:** {kbd}`C` puts two lines on the plot, A and B, which you drag. The plot shows the distance between them in time and in value, for example for the period of an oscillation.

A name in the legend hides or shows its curve.

## Plot one variable against another

Some behaviour shows best without time. For the mass on a spring, *02 Mass-spring-damper*, plot the velocity over the position:

1. Press **+** and choose **x–y**.
2. Tick `x`, then `v`. The first goes across, the second up.

> [!note] Picture: articula-plot-results-xy
> **Shows:** the figure of a run with a second plot, **x–y**, that draws the velocity over the position as a spiral, and the pickers for the two axes above it.
> **State:** the example 02 Mass-spring-damper after one run. **+**, **x–y**, then `x` and `v` ticked.
> **Crop:** the figure.
> **Alt:** A plot of velocity over position: a spiral that winds in towards the origin.
> **Caption:** Velocity over position. The spiral winds in towards the point where the mass is at rest.

Each turn of the spiral is one swing. Every turn is smaller than the one before, and in the middle the mass would be at rest. The pickers above the plot change what stands on each axis.

## Read the figure and the card

The head of the figure names the run and its model, the values that were changed for it, the time it was made and its stop time. Press the card of the run to close the figure, and again to open it. Cards of earlier runs stay under the newest, and [[guides/see-results/compare-runs|Compare runs]] shows how to put several runs into one figure.

## Take the numbers with you

The key **Save the plotted curves (CSV)** at the head of the figure saves the curves of the runs that it shows. [[guides/share/export-results|Export results]] shows what is in the file, and how to save everything a run computed.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Simulate (Ctrl R) to see the variables.* | The model hasn't run, or its runs are gone. |
| *Check a variable at the right to plot it.* | The plot is empty. Tick a variable in the list under the cards. |
| A variable isn't in the list | It is protected, or the **Variable filter** leaves it out. Both are on the **Output** tab of [[guides/run/set-up-a-simulation\|Simulation setup]]. |

## See also

- **Topics:** [[guides/see-results/compare-runs|Compare runs]], [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/share/export-results|Export results]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/results|Results]]
