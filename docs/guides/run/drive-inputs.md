# Give an input a signal

A model with inputs waits for somebody to drive them: a controller in Simplicial, or a larger model. To try it on its own, give each input a signal for the run. Nothing changes in the model.

> [!note] Picture: articula-drive-inputs-stimuli
> **Shows:** the row of the input `q_in` with a step at the top of the Simulate panel, the card of the run below it, and the figure with the level that rises.
> **State:** the model `Tank` of this page: **step** with height 0.01 at t 50, stop time 600, run once; `h` alone plotted.
> **Crop:** the figure and the Simulate panel.
> **Alt:** The row of an input with a step, above the card of a run, beside a plot of a rising level.
> **Caption:** The inflow steps up, and the level follows.

## Step an input

This tank has the inflow `q_in` as its input:

```modelica
model Tank "A tank with a pump and a drain"
  parameter Real A = 0.5 "Area of the base in m2";
  parameter Real k = 0.01 "Size of the drain";
  Modelica.Blocks.Interfaces.RealInput q_in "Flow from the pump in m3/s";
  Modelica.Blocks.Interfaces.RealOutput h(start = 0, fixed = true) "Level in m";
equation
  A * der(h) = q_in - k * sqrt(max(h, 0));
end Tank;
```

1. At the top of the **Simulate** panel, `q_in` has a row of its own. Choose **step**.
2. Type `0.01` as the **height** and `50` after **at t**.
3. Type `600` as the stop time in the notch and press {kbd}`Enter`.

The tank stays empty until the pump starts at 50 seconds. Then the level rises, fast at first and slower as more water drains: 0.71 m after 100 seconds of pumping, and close to 1 m at the end, where as much flows out as comes in.

## Choose the signal

| Signal | What you give | What the input gets |
| --- | --- | --- |
| **constant** | A value | The same value all the time. Every input begins like this, at its start value or 0. |
| **step** | A height and a time | 0 until that time, then the height |
| **ramp** | A slope and a time | 0 until that time, then a straight line upwards |
| **sine** | An amplitude and a frequency in Hz | A sine wave around 0 |

A Boolean input is always true, always false, or true from a time on.

The signals belong to the open window, not to the model. Nobody else sees them, and when you open the window again, they are gone. For a signal that belongs to the model, place a source from `Modelica.Blocks.Sources` on the diagram and wire it to the input of the part. To drive a model with values that you measured, [[guides/share/import-data|import a data table]].

An input can be optional, declared with an `if` at its end, such as `RealInput v if useV`. While its condition is false, the model has no such input, and it has no row here. Its signal is kept for the day it comes back.

## See also

- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
