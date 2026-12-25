# Tutorials and examples

Worked examples, from an empty folder to a result, and finished models to open and change.

## Tutorials

Each tutorial builds one model step by step and shows what you see on the way. Start with any of them after [[getting-started|Getting started with Articula]].

| **[[tutorials/rc-circuit\|Build an RC circuit from parts]]** | **[[tutorials/bouncing-ball\|Write a bouncing ball]]** | **[[tutorials/two-tanks\|Make two tanks and a pipe]]** |
| --- | --- | --- |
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

> [!note] Picture: articula-tutorials-decay
> **Shows:** one curve that falls from 1 to 0.
> **State:** the example *01 First-order decay*; run once; only the plot of `x`.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 1, column 1.
> **Alt:** A plot of an exponential decay.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-tank-loop
> **Shows:** the level of a tank that a pump fills.
> **State:** the example *03 Tank loop* copied to a folder `tank-loop`, `Basics.Loop` open; run once; `tank.level` ticked, nothing else; only the plot.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 1, column 3.
> **Alt:** A plot of a level that rises and settles.
> **Caption:** none, the table has the text.

> [!note] Picture: articula-tutorials-dc-motor
> **Shows:** the speeds of a rotor and its load after a step of the voltage.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; run once; `rotor.w` and `load.w` ticked, nothing else; only the plot.
> **Crop:** 16:10, for the gallery.
> **Place:** table *Examples*, row 2, column 1.
> **Alt:** A plot of two speeds that rise and settle.
> **Caption:** none, the table has the text.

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

| **01 First-order decay** | **02 Mass-spring-damper** | **03 Tank loop** |
| --- | --- | --- |
| The smallest model: one variable, one equation. | A second-order system written as two equations. | A pump fills a tank until the pressure of the water stops it. The model is a package of small parts. |
| **04 DC motor** | **05 Double pendulum** | **06 Speed control** |
| A step of the voltage starts a rotor and its load: electrical and mechanical parts in one model. | Two bodies on two joints, in 3D. | A controller with a limited torque holds a speed. |
| **DC drive as a station** | **Messages** | |
| A motor with its load, and the finished C++ station that Articula made of it for Simplicial. | A model with a mistake in it, to see how an error looks and how a click leads to its line. | |

The last two come with Articula itself and aren't in the list of examples. Copy them into your documents folder, and open the copy with {menu}`File > Open folder…`:

```sh
cp -r ~/.paperboat/apps/articula/examples ~/Documents/articula-examples
```

In **Files** they are `dc-drive-cpp/modelica/DCDrive.mo` and `messages/MessagesDemo.mo`.
