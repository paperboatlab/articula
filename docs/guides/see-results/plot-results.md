# Plot results

When a run ends, a card for it appears in the **Simulate** panel at the right, and its figure opens beside the diagram. The figure has one plot, over it a button for each variable that it shows, and under it a bar with its tools. After the first run Articula has put up to three variables into it. You can put in any variable of the run, over time or one against another.

The examples on this page are two models that come with Articula: a speed controller and a mass on a spring. [[guides/organise/open-examples|Open an example]] shows how to get them.

## Choose the curves

![A plot of two speeds with a button for each, and beside it a list of variables with their last values.](../../shots/articula-plot-results-chips-light.webp)

*The buttons name the curves. The list opened by + has every variable of the run.*

A button over the plot names a variable and shows the colour of its curve. The **×** on it (1) takes the variable out. **+** (2) opens the list of all variables of the run beside the figure, where a tick puts one in. The list is grouped by part, because most variables belong to one.

Run *06 Speed control* and compare the speed of its shaft with the speed it should have:

1. Take out the variables that you don't want with the **×** of their buttons.
2. Press **+**.
3. Type `speed` in the filter (4) and tick `w` under **speed**.
4. Clear the filter, open **setpoint** and tick `y`.

The list stays open while you tick. Each ticked row shows the value at the end of the run, with its unit (5). {kbd}`Esc` or a click beside the list closes it.

![[data/speed.csv]]

The set point jumps to 10 rad/s at half a second. The shaft gets there at 1.8 seconds, goes a little too far, to 10.7, and settles.

Why does it take that long? Press **+** and tick `tau` under **torque** too. The torque stands at 5 N·m, the most that the controller may give, until 1.75 seconds. The shaft can't speed up faster than that.

All curves of one run share the plot and its time. Each unit has an axis of its own, so a speed in rad/s and a torque in N·m both fill the height. When the figure holds [[guides/see-results/compare-runs|several runs]], each variable has a plot of its own.

Articula remembers the variables of each model, so they are there again after the next run, also when you have renamed or moved its file in **Files**.

## Read values

Point at the plot to read the values at that time. The bar under it has the tools:

| Tool | What it does | Key |
| --- | --- | --- |
| **Move** | A drag moves the plot, and the wheel zooms | |
| **Zoom** | A drag draws a box to zoom into, as a drag with {kbd}`Ctrl` does in **Move** | {kbd}`Z` |
| **Fit** | Shows the whole run again, as a double click does | {kbd}`A` |
| **Measure** | Two lines, A and B, which you drag, with the differences between them in time and in value, for example for the period of an oscillation | {kbd}`C` |
| **More** | **Grid** on and off; **Per unit**, with an axis for each unit (**Axis**) or a band of the plot for each (**Lane**); and ways to save the plot | {kbd}`G` for the grid |

The keys work when the plot has the focus, which {kbd}`Tab` gives it.

A plot draws a run from its results file. A long run looks smooth from afar, and as you zoom in you see every row of it.

## Plot one variable against another

Some behaviour shows best without time. For the mass on a spring, *02 Mass-spring-damper*, plot the velocity over the position:

1. Press **+** and choose **x–y** (3) at the head of the list.
2. Tick `x`, then `v`. The first goes across, the second up.

![A plot of velocity over position: a spiral that winds in towards the origin.](../../shots/articula-plot-results-xy-light.webp)

*Velocity over position. The spiral winds in towards the point where the mass is at rest.*

Each turn of the spiral is one swing. Every turn is smaller than the one before, and in the middle the mass would be at rest. The buttons over the plot say which variable is on which axis. To change one, take it out with its **×** and tick another. **time** in the list goes back to curves over time.

## Keep the plot on a Board

Drag the figure by its head to put the plot on a [[guides/see-results/build-a-board|Board]]. The card there keeps this run, whatever you simulate next.

## Read the figure and the card

The head of the figure names the run and its model, the values that were changed for it, the time it was made and its stop time. Press the card of the run to close the figure, and again to open it. Cards of earlier runs stay under the newest, and [[guides/see-results/compare-runs|Compare runs]] shows how to put several runs into one figure.

## Take the numbers with you

The key **Save the plotted curves (CSV)** at the head of the figure saves the curves of the runs that it shows. [[guides/share/export-results|Export results]] shows what is in the file, and how to save everything a run computed.

**More** under the plot saves the curves too, all of them or only the part that you see, as a CSV file or as a [[guides/share/export-results#save-a-plot-as-a-results-file|results file]], and it saves the plot as a picture: **Picture, PNG**, **Picture, SVG** or **Copy picture** ({kbd}`Ctrl Shift C`). With several runs the figure has a plot for each variable, and **More** under the last of them saves them all.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Choose a variable with +.* | The plot is empty. Press **+** and tick a variable. |
| *Choose two variables: x, then y.* | The plot is set to **x–y** and has fewer than two. Press **+** and tick them, or choose **time** there. |
| A button over the plot is grey and says *not in Run 2* | The run has no variable of that name, most often because the model changed. Click the button and tick the variable that takes its place, or press its **×**. |
| *It stopped before its first row: there is nothing to plot.* | The run failed at its start. [[guides/run/fix-a-stopped-run\|Fix a run that stops]] shows what to do. |
| {kbd}`Z` or {kbd}`C` does nothing | The plot hasn't got the focus. Press {kbd}`Tab` until a frame stands around it, or use the bar. |
| A variable isn't in the list | It is protected, or the **Variable filter** leaves it out. Both are on the **Output** tab of [[guides/run/set-up-a-simulation\|Simulation setup]]. |

## See also

- **Topics:** [[guides/see-results/compare-runs|Compare runs]], [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/share/export-results|Export results]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/results|Results]]
