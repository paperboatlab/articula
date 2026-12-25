# Export results

Take the numbers of a run into a script, a spreadsheet or a report. There are two ways: the curves of one plot, or everything the run computed.

## Save the curves of a plot

Press **CSV** above a plot. For each run you see, the file has a column with the time and one for each curve. The names say which run it was and what was changed for it, for example `time (run 1)`, `T (run 1)`, `time (run 2 · tau=1800)`, `T (run 2 · tau=1800)`. Take this file to compare runs.

## Save everything

1. Press {kbd}`Ctrl E` after a run.
2. Choose **Results**.
3. Press **Export results**.

The file `run.csv` holds the last run: the time in the first column, then every variable of the model and its parts. It goes into a folder of its own, such as `runs/2026-03-14_coffee`, so the next export doesn't write over it. The date is that of UTC, the time in London without summer time.

## Read it in Python

The cup of coffee from [[getting-started|Getting started with Articula]] starts at 90 °C. When can you drink it? With the package `pandas`, the answer takes three lines:

```python
import pandas as pd

run = pd.read_csv("run.csv", index_col="time")
print(run[run["T"] < 60].index[0])
```

It prints `338.4`: the coffee is below 60 °C after five and a half minutes. The rows are 7.2 seconds apart, because a run of an hour has 500 intervals unless you set another number in [[guides/run/set-up-a-simulation|Simulation setup]].

The names of the columns are those of the list in Articula. A variable of a part has the name of the part in front, as in `load.w`. A name with a comma in it stands in quotation marks, `"x[1,2]"`.

The file also goes back into a model, as a signal that plays the run: [[guides/share/import-data|Import parameters and data]].

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| **Results** is grey | The model hasn't run since you opened it. Press {kbd}`Ctrl R` first. |
| A parameter isn't in the file | The file has what changes during the run. Parameters stay the same, and the model holds them. |
| A cell is empty | The variable had no number at that moment, for example the result of a division by zero. |

## See also

- **Topics:** [[guides/see-results/plot-results|Plot results]], [[guides/share/import-data|Import parameters and data]]
- **Reference:** [[reference/results|Results]]
