# Tutorials and examples

Worked examples, from an empty folder to a result, and finished models to open and change.

## Tutorials

Each tutorial builds one model step by step and shows what you see on the way. Start with any of them after [[getting-started|Getting started with Articula]].

> [!note] Picture: articula-tutorials-rc-circuit
> **Shows:** the diagram of a circuit: source, resistor, capacitor and ground in a loop.
> **State:** the finished model `RC` of the tutorial *Build an RC circuit from parts* in the **Diagram** view, fitted, nothing selected.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Tutorials*, column 1. Also in `index.md`, table *Featured examples*, column 1.
> **Alt:** The diagram of an RC circuit.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-bouncing-ball
> **Shows:** the height of a ball that bounces, for two runs.
> **State:** the finished model `BouncingBall` of the tutorial *Write a bouncing ball*: run with `e` = 0.7, then re-simulated with 0.5; only the plot of `h`.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Tutorials*, column 2.
> **Alt:** A plot of a ball's height, bouncing lower each time.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-two-tanks
> **Shows:** two tanks joined by a pipe, with icons drawn in the Icon view.
> **State:** the finished model `Tanks.TwoTanks` of the tutorial *Make two tanks and a pipe* in the **Diagram** view, fitted, nothing selected.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Tutorials*, column 3.
> **Alt:** The diagram of two tanks joined by a pipe.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-pendulum
> **Shows:** a pendulum in 3D, swinging.
> **State:** the finished model `Pendulum` of the tutorial *Build a pendulum in 3D* in the **3D** view, paused at an angle to the side; without the transport bar.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Tutorials*, second row, column 1. Also in `index.md`, table *Featured examples*, column 2.
> **Alt:** A pendulum in the 3D view.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-station
> **Shows:** a flow in Simplicial: a set point, a PID, the tank as a station, and a scope.
> **State:** the finished flow of the tutorial *Control a model in Simplicial*, after a run.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Tutorials*, second row, column 2. Also in `index.md`, table *Featured examples*, column 3.
> **Alt:** A flow with a tank station between a PID and a scope.
> **Caption:** none, the table has the text.

| **[[tutorials/rc-circuit\|Build an RC circuit from parts]]** | **[[tutorials/bouncing-ball\|Write a bouncing ball]]** | **[[tutorials/two-tanks\|Make two tanks and a pipe]]** |
| --- | --- | --- |
| Place four parts, wire them, and plot how the capacitor charges. | Write a model as text, with an event at each bounce, and compare two balls. | Write a connector, a tank and a pipe, draw their icons, and use them in a diagram. |
| **[[tutorials/pendulum\|Build a pendulum in 3D]]** | **[[tutorials/station-for-simplicial\|Control a model in Simplicial]]** | |
| Put a body on a joint, let it swing, and hang a second one on it. | Make a tank a block in a flow, and let a controller hold its level. | |

```toctree
[[tutorials/rc-circuit]]
[[tutorials/bouncing-ball]]
[[tutorials/two-tanks]]
[[tutorials/pendulum]]
[[tutorials/station-for-simplicial]]
```

## Examples

These models are finished. Open one, press {kbd}`Ctrl R` and look at the curves; copy it to change it. [[guides/organise/open-examples|Open an example]] shows how.

> [!note] Picture: articula-tutorials-decay
> **Shows:** one curve that falls from 1 to 0.
> **State:** the example *01 First-order decay*, run once; only the plot of `x`.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 1, column 1.
> **Alt:** A plot of an exponential decay.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-mass-spring-damper
> **Shows:** a damped oscillation: position and velocity.
> **State:** the example *02 Mass-spring-damper*, run once; only the plot, `x` and `v` ticked.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 1, column 2.
> **Alt:** A plot of a damped oscillation.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-tank-loop
> **Shows:** a source, a pump and a tank, wired.
> **State:** the example *03 Tank loop*, `Basics.Loop` in the **Diagram** view, fitted.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 1, column 3.
> **Alt:** The diagram of a source, a pump and a tank.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-dc-motor
> **Shows:** the diagram of a DC motor.
> **State:** the example *04 DC motor*, `DCMotor` in the **Diagram** view, fitted.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 2, column 1.
> **Alt:** The diagram of a DC motor with its shaft and load.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-double-pendulum
> **Shows:** two bodies on two joints in 3D.
> **State:** the example *05 Double pendulum*, run once; the **3D** view paused at about 1.2 s; without the transport bar.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 2, column 2.
> **Alt:** A double pendulum in the 3D view.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-speed-control
> **Shows:** the speed of a shaft that settles at its set point.
> **State:** the example *06 Speed control*, run once; only the plot, `speed.w` and `setpoint.y` ticked.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 2, column 3.
> **Alt:** A plot of a speed that rises to its set point.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-dc-drive-station
> **Shows:** the diagram of a DC drive with an input and two outputs.
> **State:** Articula's own example `dc-drive-cpp`, `modelica/DCDrive.mo` in the **Diagram** view, fitted.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 3, column 1.
> **Alt:** The diagram of a DC drive with an input and two outputs.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-messages
> **Shows:** the Console with an error, two warnings and an info card.
> **State:** Articula's own example `messages`, `MessagesDemo` checked with {kbd}`Ctrl Shift C`; the Console on **Messages**.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 3, column 2.
> **Alt:** Cards with an error, two warnings and a note in the Console.
> **Caption:** none, the table has the text.

| **01 First-order decay** | **02 Mass-spring-damper** | **03 Tank loop** |
| --- | --- | --- |
| The smallest model: one variable, one equation. | A second-order system written as two equations. | A package of its own, with a connector, a record, a function and a block. |
| **04 DC motor** | **05 Double pendulum** | **06 Speed control** |
| Electrical and mechanical parts in one model. | Two bodies on two joints, in 3D. | A controller with a limited torque holds a speed. |
| **DC drive as a station** | **Messages** | |
| The motor as a C++ station for Simplicial. | A model with mistakes in it, to see the error, warning and info cards. | |
