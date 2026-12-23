# Watch a model in 3D

Do this for a model built from `Modelica.Mechanics.MultiBody` parts.

> [!note] Picture: articula-view-in-3d-pendulum
> **Shows:** the 3D view with its controls.
> **State:** the example *05 Double pendulum* copied to a folder `pendulum`, `DoublePendulum` open in the **3D** view; run once, paused at about 1.2 s.
> **Labels:** 1 play and pause, 2 the time, 3 speed and loop, 4 camera, grid and axes, 5 the view cube.
> **Crop:** the 3D view.
> **Alt:** A double pendulum in 3D with a transport bar and a view cube.
> **Caption:** The last run in 3D, paused.

## Steps

1. Run the model, with the result format **mat** and no variable filter.
2. Choose the **3D** view.
3. Choose **Play**.


## What you see

The shapes move as the run computed them.

## Variations

- **Look around:** drag to orbit, right-drag to pan, use the wheel to zoom. {kbd}`F` frames the model, {kbd}`Home` returns. The cube turns the view.
- **Speed and repeat:** choose a speed, or turn on **loop**.

## If it doesn't work

- The view says "Simulate a Modelica.Mechanics.MultiBody model to see it here.": run a multibody model.
- A filtered, CSV or stopped run draws no motion.

## See also

- [[guides/run/set-up-a-simulation|Set up a simulation]]
