# Articula overview

Model physical systems, simulate them and see what they do.

Articula is an editor for Modelica, a language for models made of equations. You draw a model from the parts of a library (resistors, springs, pipes, controllers) or write its equations as text, and both show the same file. OpenModelica checks and simulates it. You see the results as curves and, for moving bodies, in 3D. A finished model goes on to the other Paperboat apps: as a station to a Simplicial flow, as matrices to a Julix script, as results to a Malachite note.

> [!note] Picture: articula-overview-window
> **Shows:** The whole window with a double pendulum in the 3D view, the figure with its two joint angles, and the run card.
> **State:** The example **05 Double pendulum** of **Open an example**, run once. The list under the cards has only `revolute1.phi` and `revolute2.phi` ticked. **3D** view, paused at about 1.2 s. **Simulate** panel open with the figure.
> **Crop:** Whole window.
> **Place:** Also the gallery under *Examples* on the tutorials' first page, above **05 Double pendulum**.
> **Alt:** The Articula window with a double pendulum in the 3D view and two curves beside it.
> **Caption:** The example *05 Double pendulum*: the last run in 3D, and the angles of its two joints.

## Topics

| Topic | What you do there |
| --- | --- |
| [[guides/write/index\|Write models]] | Draw a model from parts, write it as text, set its parameters, draw its icon |
| [[guides/run/index\|Run simulations]] | Check a model, run it, drive its inputs, compare runs, find why a run stopped |
| [[guides/see-results/index\|See results]] | Plot variables over time or against each other, watch bodies in 3D, read the flat equations |
| [[guides/organise/index\|Organise models and libraries]] | Open folders and hubs, manage files, install Modelica libraries, make packages |
| [[guides/share/index\|Export and share models]] | Make a station, an FMU, a linear model or a table; bring in parameters and data; work together |
| [[with-other-apps\|Work with other apps]] | Take a model to Simplicial, Julix or Malachite and back |

## Featured examples

| ![The diagram of a circuit: a source, a resistor, a capacitor and a ground in a loop.](shots/articula-rc-circuit-diagram-light.webp) | ![A pendulum in the 3D view, a bar on a joint.](shots/articula-pendulum-view-light.webp) | ![Simplicial with the card of a tank, a flow with a Sum, a PID and the tank, and a graph of a level that settles.](shots/articula-station-for-simplicial-flow-light.webp) |
| --- | --- | --- |
| **[[tutorials/rc-circuit\|Build an RC circuit from parts]]** | **[[tutorials/pendulum\|Build a pendulum in 3D]]** | **[[tutorials/station-for-simplicial\|Control a model in Simplicial]]** |
| Place four parts, wire them, and plot how the capacitor charges. | Put a bar on a joint, let it swing, and slow it down with friction. | Make a tank a block in a flow, and let a controller hold its level. |

## Related information

- [[getting-started|Getting started with Articula]]
- [[concepts/models-and-text|Models and text]]: what a model, a connector and an equation are
- [Paperboat overview](pb:paperboat/index)
