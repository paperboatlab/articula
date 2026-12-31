# Give an input a signal

A model with inputs waits for somebody to drive them: a controller in Simplicial, or a larger model. To try it on its own, give each input a signal for the run. Nothing changes in the model.

![The row of an input with a step, above the card of a run, beside a plot of a rising level.](../../shots/articula-drive-inputs-stimuli-light.webp)

*The inflow steps up, and the level follows.*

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

1. At the top of the **Simulate** panel, `q_in` has a row of its own under **Inputs**. Choose **step** in place of **constant**.
2. Type `0.01` into the field beside it, which is the height of the step, and `50` after **at**.
3. Type `600` as the stop time in the notch and press {kbd}`Enter`.

The tank stays empty until the pump starts at 50 seconds. Then the level rises, fast at first and slower as more water drains: 0.71 m after 100 seconds of pumping, and close to 1 m at the end, where as much flows out as comes in.

## Choose the signal

| Signal | What you give | What the input gets |
| --- | --- | --- |
| **constant** | A value | The same value all the time. Every input begins like this, at its start value or 0. |
| **step** | A height, and after **at** a time | 0 until that time, then the height |
| **ramp** | A slope, and after **at** a time | 0 until that time, then a straight line with that slope |
| **sine** | An amplitude, and after **frequency** a number of hertz | A sine wave around 0 |

A Boolean input is always true, always false, or true from a time on.

The signals belong to the open window, not to the model. Nobody else sees them, and when you open the window again, they are gone. For a signal that belongs to the model, place a source from `Modelica.Blocks.Sources` on the diagram and wire it to the input of the part. To drive a model with values that you measured, [[guides/share/import-data|import a data table]].

An input can be optional, declared with an `if` at its end, such as `RealInput v if useV`. While its condition is false, the model has no such input, and it has no row here. Its signal is kept for the day it comes back.

## Try a board's pins

A model can have a board in it, such as an Arduino Uno from the package `arduino` (`paperboat package install arduino`). It then has a row under **Inputs** for each pin of the board that a wire reaches, and for the pin of each servo. The value of a row says what the board does with the pin:

| Value | The pin |
| --- | --- |
| -1 | Is open: it drives nothing. Every row starts like this |
| 0 to 1 | Drives, from nothing to the full voltage of the board |
| -2 | Is an input with its pull-up |

The row of a servo takes its angle in degrees.

The package brings an example, a motor with a gear on pin D9. Copy it into the folder you are in:

```sh
paperboat example copy arduino/motor-rig --to .
```

1. Open the folder `motor-rig`. The board (1) drives the motor through the wire at D9 (2), and the row `D9` (3) stands at -1.
2. Type `1` into the row and press {kbd}`Ctrl R`.

The motor turns, and its speed, `load.w`, reaches about 18 rad/s. The run also has what the board reads on each wired pin, such as `D9_read`.

> [!note] Picture: articula-drive-inputs-rig
> **Shows:** a model with an Arduino Uno, the input row of its wired pin, and the speed of the motor in the figure.
> **State:** the package `arduino` installed; a copy of the example `arduino/motor-rig`; in **Simulate** set the row `D9` to `1`; {kbd}`Ctrl R`; in the figure take all variables out and add `load.w`.
> **Labels:** 1 the board, 2 the wire at pin 9, 3 the row `D9`.
> **Crop:** the diagram, the figure and the right panel.
> **Alt:** A diagram of an Arduino board wired to a motor, beside a plot of a speed that rises and the input row D9.
> **Caption:** Pin D9 at 1: the motor turns up to 18 rad/s.

Only a board that stands in the model itself has rows, not one inside a part. A [[guides/share/export-a-station|station]] of the model has the same pins as ports.

## See also

- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
