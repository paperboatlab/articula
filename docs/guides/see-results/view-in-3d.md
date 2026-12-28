# Watch a model in 3D

When a model is built from the **MultiBody** parts of the Modelica Standard Library, Articula draws its bodies in space and plays the last run, or the run whose card you press. You see at once whether a joint turns the right way or a body hangs where it should.

![A double pendulum in 3D with a transport bar and a view cube.](../../shots/articula-view-in-3d-pendulum-light.webp)

*The last run in 3D, paused.*

## Play a run

1. Open a model with MultiBody parts, for example *05 Double pendulum* ([[guides/organise/open-examples|Open an example]]).
2. Press {kbd}`Ctrl R` to simulate it.
3. Choose **3D** at the top right of the model.

The motion starts by itself: the two arms fall from the horizontal and swing, again and again. {kbd}`Space` stops and starts them (1). Drag the slider (2) to go to a moment, or press the key beside **Play** to go on step by step. **Speed** (3) plays the motion at half, double or five times its real speed.

## Look around

Drag to turn the view, drag with the right button to move it, and turn the wheel to zoom. The view opens so that the whole motion fits into it. {kbd}`F` takes you back there, and so does the key with the house below the cube. A click on a side of the cube (5) turns the view to that side.

**Persp** makes near things larger, as the eye sees them; press it for **Iso**, where parallel lines stay parallel (4). **Grid** shows the floor. **Axes** shows the directions of the world: x in red, y in green, z in blue. In the Modelica Standard Library y points up, and gravity pulls the other way.

## What is drawn

Each part tells what it looks like: a `BodyBox` is a box, a `BodyCylinder` a cylinder, a joint a short cylinder around its axis. Their sizes and colours are parameters of the part, under **Animation** in its dialog. Pipes, gears and springs are drawn as cylinders. A shape that names a 3D file is drawn from that file: [[guides/see-results/shape-from-a-file|Give a part a shape from a file]].

[[tutorials/pendulum|Build a pendulum in 3D]] starts from an empty model. When you export a model as a [[guides/share/export-a-station|station]], its bodies move in the 3D scene of Simplicial too.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Simulate a Modelica.Mechanics.MultiBody model to see it here.* | The model hasn't run yet, or has no such parts. A turning shaft from `Mechanics.Rotational` has an angle, but no place in space. |
| *3D view unavailable* | The browser can't use the graphics card. Turn on hardware acceleration in its settings, or update the graphics driver. |
| The view stays empty after a run | The run must reach its end, with the format **mat** and no variable filter. Both are on the **Output** tab of [[guides/run/set-up-a-simulation\|Simulation setup]]. |

## See also

- **Tutorials:** [[tutorials/pendulum|Build a pendulum in 3D]]
- **Topics:** [[guides/see-results/shape-from-a-file|Give a part a shape from a file]], [[guides/see-results/plot-results|Plot results]], [[guides/see-results/take-a-screenshot|Take a screenshot]]
