# See results

Plot what a run computed, watch it move, and read the equations behind it.

A run leaves a value of every variable at every point in time: of the model's own variables and of those inside its parts, such as the current through a resistor. You pick the ones you want from a list, and Articula plots them over time or against each other. Each run stays as a card, so that you can put several runs into one figure and compare them. A model of moving bodies, built from the MultiBody parts of the Modelica Standard Library, also plays in 3D.

When a result surprises you, the flat model helps: it is the list of all equations that OpenModelica solves, with every part opened up.

> [!note] Picture: articula-see-results-plot
> **Shows:** the diagram of a speed controller, its figure beside it with the set point and the speed, and the card of the run in the Simulate panel.
> **State:** the example 06 Speed control after one run, with `setpoint.y` and `speed.w` in one plot and the card open.
> **Crop:** the whole window below the top bar.
> **Place:** also in `tutorials/index.md`, table *Examples*, 06 Speed control.
> **Alt:** The diagram of a speed controller, a plot of its speed beside it, and the card of the run.
> **Caption:** A speed controller: the diagram, and the speed that follows its set point.

## Topics

### Curves and motion

```toctree hidden
[[guides/see-results/plot-results]]
[[guides/see-results/compare-runs]]
[[guides/see-results/view-in-3d]]
[[guides/see-results/shape-from-a-file]]
```

- [[guides/see-results/plot-results|Plot results]]: choose the curves and read values from them
- [[guides/see-results/compare-runs|Compare runs]]: put several runs into one figure, keep a run and delete one
- [[guides/see-results/view-in-3d|Watch a model in 3D]]: play the motion of a model with moving bodies
- [[guides/see-results/shape-from-a-file|Give a part a shape from a file]]: draw a body from a 3D file

### Equations and pictures

```toctree hidden
[[guides/see-results/read-the-flat-model]]
[[guides/see-results/take-a-screenshot]]
```

- [[guides/see-results/read-the-flat-model|Read the flat model]]: see every equation that OpenModelica solves, in one list
- [[guides/see-results/take-a-screenshot|Take a screenshot]]: make a picture for a report, with numbers and arrows on it

## Examples

| Example | What it shows |
| --- | --- |
| [[tutorials/pendulum\|Build a pendulum in 3D]] | A curve and the motion it stands for |
| [[tutorials/two-tanks\|Make two tanks and a pipe]] | Two levels in one plot |

## Related information

- [[concepts/runs|Runs]]: how a run is made, and which runs are kept
- [[reference/results|Results]]: what a run holds, and the files it can become
- [[guides/share/export-results|Export results]]: take the numbers to Julia, Python or a spreadsheet
