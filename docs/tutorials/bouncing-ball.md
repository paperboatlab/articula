# A bouncing ball

You write a model with an event and see the event in the plot.

## Write the model

1. Press {kbd}`Ctrl N`, name the model `Ball` and choose **Create**.
2. Open the Text view and replace the text with:

```modelica
model Ball
  "A ball that bounces on the floor."
  parameter Real e = 0.8 "Coefficient of restitution";
  parameter Real g = 9.81 "Gravity";
  Real h(start = 1, fixed = true) "Height";
  Real v(start = 0, fixed = true) "Velocity";
equation
  der(h) = v;
  der(v) = -g;
  when h <= 0 then
    reinit(v, -e * pre(v));
  end when;
end Ball;
```

3. Press {kbd}`Ctrl S`, then {kbd}`Ctrl Shift C`.

## Simulate

1. Set the stop time in the notch to `2`.
2. Press {kbd}`Ctrl R`.
3. In the variables list, tick `h`.

The plot shows the ball falling, then bouncing lower each time. The first bounce is at about 0.45 s.

4. Set `e` to `0.5` under **Parameters** and choose **Re-simulate**.

The new bounces are lower. The earlier run stays on the plot, dashed.

> [!note] Screenshot placeholder: articula-tutorial-ball-plot
> **Shows:** the plot of `h` for two runs.
> **State:** `Ball` run with `e = 0.8` and re-simulated with `e = 0.5`, stop time 2 s.
> **Label:** 1 the earlier run, dashed; 2 the new run; 3 the run chips.
> **Crop:** the Simulate panel. Light and dark.

## See also

- [[guides/write/edit-as-text|Write a model as text]]
- [[guides/run/change-parameters|Change parameters and run again]]
- [[reference/modelica-support|Modelica support]]
