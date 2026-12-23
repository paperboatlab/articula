# Results

What a run gives you.

## In the window

| Item | Meaning |
| --- | --- |
| Variables list | Every result variable, grouped by part, with its final value |
| Parameters | The model's numeric parameters, at the top of the list |
| Plots | Time or x–y plots of ticked variables |
| Run chips | The last six runs of the model |
| 3D | The shapes of a multibody run (mat format, no filter, run not stopped) |
| Stopped card | The time, the message and the line, when a run stops |

## Files

| File | Where it is made | Content |
| --- | --- | --- |
| `<model>-<plot name>.csv` | **CSV** on a plot; downloaded | The series of the shown runs |
| `runs/<date>_<model>/run.csv` | **Results** export | Time, then every variable of the last run; empty where there is no value |

The date is in UTC.

## See also

- [[guides/see-results/plot-results|Plot results]]
- [[guides/share/export-results|Export results]]
