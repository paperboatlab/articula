# Watch a multibody model in 3D

Do this for a model built from `Modelica.Mechanics.MultiBody` parts.

## Steps

1. Run the model, with the result format **mat** and no variable filter.
2. Choose the **3D** view.
3. Choose **Play**.

> [!note] Screenshot placeholder: articula-view-in-3d-pendulum
> **Shows:** the 3D view.
> **State:** a double pendulum simulated, paused part way.
> **Label:** 1 Play; 2 the time slider; 3 Speed; 4 loop; 5 the floor grid and world axes keys; 6 the view cube.
> **Crop:** whole window 1440x900. Light and dark.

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
