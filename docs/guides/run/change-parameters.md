# Run again with other values

After a first run you can try other parameter values. Most of them need no new build, so the second run starts at once. The first stays as a card, so you can put the two into one figure and see what the change did.

![A figure with two swinging curves for each of two variables, a table with the two values of d, the parameters and two run cards.](../../shots/articula-change-parameters-runs-light.webp)

*With four times the damping the mass comes to rest sooner.*

## Try a value

Run the example *02 Mass-spring-damper* once. Then give it four times the damping:

1. In the **Simulate** panel, find the row `d` under **Parameters** (2). A row has the name of the parameter, the part that it is given to and its value.
2. Click the value, type `2` in place of `0.5` and press {kbd}`Enter`. The row now shows `0.5` struck through beside your `2`, and the heading says *1 changed*.
3. Press **Re-simulate** in the notch, at the foot of the diagram.
4. Tick the card of *Run 1* (1).

The figure now has both runs, each in its own colour. With the stronger damper the mass has come to rest after five seconds; before, it was still 3 cm away.

Change as many parameters as you like before a run. The notch counts them, as in *Re-simulate · 2 changed*. **Revert**, the arrow that turns back, takes the fields back to the values of the run you see.

## Keep a value, or leave it

A value you type here is for the runs only, and the model keeps its own. To decide between them, right-click the row, or press {kbd}`Menu` in its field: **Keep in model** writes your value into the model's text, and **The model's 0.5** goes back. Where the [[guides/run/set-up-a-simulation|simulation setup]] gives the parameter a value of its own, the second key says **The setup's**. An example can't be changed, so **Keep in model** is refused there: [[guides/organise/open-examples#copy-it-to-change-it|copy the example]] first.

The rows are the numbers at the top of the model. To change a value inside a part this way, [[guides/write/set-parameters|join it to a parameter of the model]] first.

## Change a size

A parameter can set the size of an array, such as the number of tanks in a row. OpenModelica fixes a size when it builds the program. Type the value as any other, and **Re-simulate** builds the model again with it, for that run only. Hold the pointer on the key first, and it says so: *Builds the model again with n=5: a change of n takes a build*.

The card of the run says `n = 5`, and the model's file stays as it is. An export and a station keep the file's own value.

## Go on from an earlier run

Each card says what you changed for its run. Press the card of an earlier run, then {kbd}`Ctrl R`: the new run takes the values that you had set for that one. [[guides/see-results/compare-runs|Compare runs]] shows what more the cards do.

## When the model is built again

Some changes go deeper than a number, and the next run builds the program again. That is so when you change a size, the text or the diagram, the start or stop time, the number of output intervals, the tolerance, the signal of an input, or what the result holds. **Re-simulate** notices this by itself.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Tank ran without A = 2* | A run can't take this value, and the line below the message says why, for example that it is final or worked out from other values. The curves are those of the model's own value. To use yours, change it in the model: right-click the row and choose **Keep in model**, then press {kbd}`Ctrl R`. |
| *steps takes a whole number, not 2.5* | The parameter is an Integer. Type a whole number. |

## See also

- **Topics:** [[guides/see-results/compare-runs|Compare runs]], [[guides/share/import-data|Import parameters and data]] to set many values from a file
- **Concepts:** [[concepts/runs|Runs]]
