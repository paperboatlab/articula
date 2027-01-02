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

Every input of the model has such a row: a connector such as `RealInput`, a plain `input Real u`, and one that the model inherits.

An input can be optional, declared with an `if` at its end, such as `RealInput v if useV`. While its condition is false, the model has no such input, and it has no row here. Its signal is kept for the day it comes back.

## Try a board's pins

A model can have a board in it, such as an Arduino Uno from the package `arduino` (`paperboat package install arduino`). Each pin of the board that a wire reaches does one thing. Click the board, and choose it for each pin under **Pins in use**, where each choice has a small drawing. On the diagram, such a pin is an arrow: into the board where it reads, and out of it where it drives.

| The pin is | In a run of Articula |
| --- | --- |
| **PWM output** | A row under **Inputs**: the share of the time that the pin is on, from 0 to 1 |
| **Digital output** | A row under **Inputs**: on above 0.5, off otherwise |
| **Analog input** | A result with the pin's name: from 0, at 0 V, to 1, at the board's highest voltage |
| **Digital input** | A result with the pin's name: 1 while the pin is high |
| **Digital input with pull-up** | The same, with the board's pull-up on: 1 until a switch to ground closes, then 0. A flow in Simplicial gets 1 while the switch is closed |

The list of a pin offers what that pin can do. A pin that you don't set reads a voltage if it is an analog pin, drives if it is a PWM pin, and else reads a level. A row starts at 0, which holds the pin low. The rest of a rig, such as a motor, its switches and its sensors, you build around the board from parts of the Modelica Standard Library. `PaperboatHardware` holds boards only: a model that names another part of it, such as `PaperboatHardware.Parts.Driver`, doesn't check until you build that part yourself.

A **PWM output** switches on and off as often as the board's file says for the pin, as the real board does, so a motor behind a switch follows the share. The run records a point at each switching, so a long run takes longer and its results are larger. Where the file doesn't say how often, the pin gives its mean voltage all the time, which a bridge of switches takes as off up to half and as full above it.

The package brings an example: a small motor with a propeller, which two pins, `D9` and `D10`, drive through two switches. A potentiometer on `A0` asks for a current, and a sensor on `A1` measures it. Copy it into the folder you are in:

```sh
paperboat example copy arduino/motor-rig --to .
```

1. Open the folder `motor-rig` and the model `MotorRig`. The board (1) drives the motor from `D9` (2) and `D10`. Under **Inputs** stand the rows `D9` (3) and `D10`, and `angle` and `load`, which are inputs of the model.
2. Type `1` into the row `D9` and press {kbd}`Ctrl R`.

The propeller turns, and its speed, `speed`, reaches about 385 rad/s. With `0.5` in the row it reaches about 240 rad/s.

![A diagram of a motor rig with an Arduino board, beside a plot of a speed that rises and the input row D9.](../../shots/articula-drive-inputs-rig-light.webp)

*Pin D9 at 1: the propeller turns up to 385 rad/s.*

Only a board that stands in the model itself has rows, not one inside a part. A [[guides/share/export-a-station#export-a-model-with-a-board|station]] of the model has the same pins on its block.

## See also

- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
