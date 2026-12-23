# Write a bouncing ball

You write a model with an event and see the event in the plot.

> [!note] Picture: articula-bouncing-ball-plot
> **Shows:** the height of the ball for two runs.
> **State:** `BouncingBall` run with `e` = 0.7, then `e` set to 0.5 under **Parameters** and **Re-simulate** pressed; `h` ticked; the panel on **Plots**.
> **Crop:** 16:10, the plot with its tabs.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, column 2.
> **Alt:** A plot of the height of a bouncing ball for two runs, the earlier one dashed.
> **Caption:** The harder ball is dashed. The softer one comes to rest sooner.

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

## See also

- [[guides/write/edit-as-text|Write a model as text]]
- [[guides/run/change-parameters|Run again with other values]]
- [[reference/modelica-support|Modelica support]]
