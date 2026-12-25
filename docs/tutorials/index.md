# Tutorials and examples

Worked examples, from an empty folder to a result, and finished models to open and change.

## Tutorials

Each tutorial builds one model step by step and shows what you see on the way. Start with any of them after [[getting-started|Getting started with Articula]].

| ![The diagram of a circuit: a source, a resistor, a capacitor and a ground in a loop.](../shots/articula-rc-circuit-diagram-light.webp) | ![A plot of the height of a bouncing ball for two runs, the earlier one dashed.](../shots/articula-bouncing-ball-plot-light.webp) | ![The diagram of two tanks joined by a pipe.](../shots/articula-two-tanks-diagram-light.webp) |
| --- | --- | --- |
| **[[tutorials/rc-circuit\|Build an RC circuit from parts]]** | **[[tutorials/bouncing-ball\|Write a bouncing ball]]** | **[[tutorials/two-tanks\|Make two tanks and a pipe]]** |
| Place four parts, wire them, and plot how the capacitor charges. | Write a model as text, with an event at each bounce, and compare two balls. | Write a connector, a tank and a pipe, draw their icons, and use them in a diagram. |
| **[[tutorials/pendulum\|Build a pendulum in 3D]]** | **[[tutorials/station-for-simplicial\|Control a model in Simplicial]]** | |
| Put a bar on a joint, let it swing, and slow it down with friction. | Make a tank a block in a flow, and let a controller hold its level. | |

```toctree hidden
[[tutorials/rc-circuit]]
[[tutorials/bouncing-ball]]
[[tutorials/two-tanks]]
[[tutorials/pendulum]]
[[tutorials/station-for-simplicial]]
```

## Examples

These models are finished. Open one, press {kbd}`Ctrl R` and look at the curves; copy it to change it. [[guides/organise/open-examples|Open an example]] shows how.

> [!note] Picture: articula-tutorials-dc-drive-station
> **Shows:** the diagram of a DC drive with an input and two outputs.
> **State:** a copy of Articula's own examples, as the text under the table says; `dc-drive-cpp/modelica/DCDrive.mo` in the **Diagram** view, fitted.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 3, column 1.
> **Alt:** The diagram of a DC drive with an input and two outputs.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-messages
> **Shows:** the Console with an error and the note that belongs to it.
> **State:** the same copy; `messages/MessagesDemo.mo` checked with {kbd}`Ctrl Shift C`; the Console on **Messages**.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 3, column 2.
> **Alt:** An error and a note in the Console, each with the line of the file.
> **Caption:** none, the table has the text.

| ![A plot of an exponential decay.](../shots/articula-tutorials-decay-light.webp) | ![The text of a model and a plot of a damped oscillation.](../shots/articula-run-result-light.webp) | ![A plot of a level that rises and settles.](../shots/articula-tutorials-tank-loop-light.webp) |
| --- | --- | --- |
| **01 First-order decay** | **02 Mass-spring-damper** | **03 Tank loop** |
| The smallest model: one variable, one equation. | A second-order system written as two equations. | A pump fills a tank until the pressure of the water stops it. The model is a package of small parts. |
| ![A plot of two speeds that rise and settle.](../shots/articula-tutorials-dc-motor-light.webp) |  |  |
| **04 DC motor** | **05 Double pendulum** | **06 Speed control** |
| A step of the voltage starts a rotor and its load: electrical and mechanical parts in one model. | Two bodies on two joints, in 3D. | A controller with a limited torque holds a speed. |
| **DC drive as a station** | **Messages** | |
| A motor with its load, and the finished C++ station that Articula made of it for Simplicial. | A model with a mistake in it, to see how an error looks and how a click leads to its line. | |

The last two come with Articula itself and aren't in the list of examples. Copy them into your documents folder, and open the copy with {menu}`File > Open folder…`:

```sh
cp -r ~/.paperboat/apps/articula/examples ~/Documents/articula-examples
```

In **Files** they are `dc-drive-cpp/modelica/DCDrive.mo` and `messages/MessagesDemo.mo`.
