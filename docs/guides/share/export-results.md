# Export results

Take the numbers of a run into a script, a spreadsheet or a report. There are two ways: the curves of a figure, or everything a run computed.

## Save the curves of a figure

Press **Save the plotted curves (CSV)** at the head of the figure. It saves the curves that the figure shows, with every row of the run. For each run in the figure, the file has a column with the time and one for each curve. A column has the variable's name, then the run and what was changed for it, for example `time (Run 1) (s)`, `T (Run 1)`, `time (Run 2 · tau=1800) (s)`, `T (Run 2 · tau=1800)`. The unit comes last, as in `load.w (Run 1) (rad/s)`, where the variable has one. Take this file to compare runs.

## Save a plot as a results file

Press **More** under the plot and choose **Results (.pbr), all…**, or **Results (.pbr), visible range…** for the part that you see. The file has the plotted variables of one run, the first in the figure, and goes to the downloads of the browser.

> [!tip]
> Put the file beside a note in Malachite and write `![[coffee.pbr]]` there. The note then [draws the plot](pb:malachite/guides/see-results/show-a-results-file), which you can zoom into and measure in.

## Save everything

1. Press the card of the run you want. With no figure open, Articula takes the newest run.
2. Press {kbd}`Ctrl E` and choose **Results**. The dialog says which run it writes, as in *From Run 3*.
3. Press **Export results**.

The file `run.csv` holds that run: the time in the first column, `t (s)`, then every variable of the model and its parts, with its unit in brackets, as in `load.w (rad/s)`. A variable for which the run says no unit has its name alone. It goes into a folder of its own, such as `runs/2026-03-14_coffee`, so the next export doesn't write over it. The date is that of UTC, the time in London without summer time.

## Read it in Python

The cup of coffee from [[getting-started|Getting started with Articula]] starts at 90 °C. When can you drink it? With the package `pandas`, the answer takes three lines:

```python
import pandas as pd

run = pd.read_csv("run.csv", index_col="t (s)")
print(run[run["T"] < 60].index[0])
```

It prints `338.4`: the coffee is below 60 °C after five and a half minutes. The rows are 7.2 seconds apart, because a run of an hour has 500 intervals unless you set another number in [[guides/run/set-up-a-simulation|Simulation setup]].

The names of the columns are those of the variables in Articula. A variable of a part has the name of the part in front, as in `load.w`. A name with a comma in it stands in quotation marks, `"x[1,2]"`. The coffee's `T` has no unit: the model says °C in its description only.

The file also goes back into a model, as a signal that plays the run: [[guides/share/import-data|Import parameters and data]].

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| **Results** is grey: *simulate first* | The model has no run. Press {kbd}`Ctrl R` first. |
| A parameter isn't in the file | The file has what changes during the run. Parameters stay the same, and the model holds them. |
| A cell is empty | The variable had no number at that moment, for example the result of a division by zero. |

## See also

- **Topics:** [[guides/see-results/compare-runs|Compare runs]], [[guides/see-results/plot-results|Plot results]], [[guides/share/import-data|Import parameters and data]]
- **Reference:** [[reference/results|Results]]
