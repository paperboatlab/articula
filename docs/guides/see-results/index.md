# See results

Plot what a run computed, watch it move, and read the equations behind it.

A run leaves a value of every variable at every point in time: of the model's own variables and of those inside its parts, such as the current through a resistor. You pick the ones you want from a list, and Articula plots them over time or against each other. It keeps the last six runs of a model, so you can compare them in one plot. A model of moving bodies, built from the MultiBody parts of the Modelica Standard Library, also plays in 3D.

When a result surprises you, the flat model helps: it is the list of all equations that OpenModelica solves, with every part opened up.

> [!note] Picture: articula-see-results-plot
> **Shows:** a control loop: its diagram, and speed and torque over time.
> **State:** the example *06 Speed control* copied to a folder `speed`, `SpeedControl` open in the **Diagram** view; run once; two plots: `setpoint.y` with `speed.w`, and `torque.tau`; the first one in front; the panel on **Plots**.
> **Crop:** 16:10, the diagram and the Simulate panel.
> **Place:** Also in `tutorials/index.md`, table *Examples*, row 2, column 3.
> **Alt:** The diagram of a speed controller and a plot of its speed.
> **Caption:** A speed controller: the diagram, and the speed that follows its set point.

## Topics

### Curves and motion

```toctree hidden
[[guides/see-results/plot-results]]
[[guides/see-results/view-in-3d]]
```

- [[guides/see-results/plot-results|Plot results]]: choose the curves, read values from them and compare runs
- [[guides/see-results/view-in-3d|Watch a model in 3D]]: play the motion of a model with moving bodies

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

- [[concepts/runs|Runs]]: which runs are kept
- [[reference/results|Results]]: what a run holds, and the files it can become
- [[guides/share/export-results|Export results]]: take the numbers to Julia, Python or a spreadsheet
