# Write a bouncing ball

You drop a ball from a height of one metre and let it bounce until it lies still. The model is a dozen lines of text. It has two equations for the flight and an *event*, a moment at which the speed changes at once.

> [!note] Picture: articula-bouncing-ball-plot
> **Shows:** the height of a bouncing ball for two runs in one figure, each in its own colour.
> **State:** the finished model `BouncingBall` of this page, stop time 3: run with `e` = 0.7, then `e` set to 0.5 and **Re-simulate**, the card of the run before ticked; only the plot of `h`.
> **Crop:** 16:10, the plot with the table of the two values of `e`.
> **Place:** also in `tutorials/index.md`, table *Tutorials*, column 2.
> **Alt:** A plot of the height of a bouncing ball for two runs in two colours.
> **Caption:** The softer ball bounces lower and comes to rest sooner.

## Let the ball fall

1. Open a folder and press {kbd}`Ctrl N`. Type `BouncingBall` and choose **Create**.
2. Choose **Text** at the top right and replace the text with this:

```modelica
model BouncingBall "A ball that falls"
  Real h(start = 1, fixed = true) "Height in m";
  Real v(start = 0, fixed = true) "Speed in m/s, up is positive";
equation
  der(h) = v;
  der(v) = -9.81;
end BouncingBall;
```

3. Press {kbd}`Ctrl S`. The notch says **balanced**.
4. Point at the notch, type `3` in its **stop** field and press {kbd}`Ctrl R`.
5. A figure opens beside the model, with the height `h` and the speed `v`. Untick `v` in the list under the cards of the **Simulate** panel.

`der` is the change with time: the speed is the change of the height, and gravity changes the speed. The ball passes the height 0 after 0.45 seconds and goes on falling, to 43 m below the floor. Nothing in the model speaks of a floor yet.

## Make it bounce

Add a parameter above the two variables, and the bounce at the end of the equations:

```modelica
model BouncingBall "A ball that bounces on the floor"
  parameter Real e = 0.7 "Part of the speed that is left after a bounce";
  Real h(start = 1, fixed = true) "Height in m";
  Real v(start = 0, fixed = true) "Speed in m/s, up is positive";
equation
  der(h) = v;
  der(v) = -9.81;
  when h <= 0 then
    reinit(v, -e * pre(v));
  end when;
end BouncingBall;
```

The lines between `when` and `end when` act at one moment only, the one at which the condition becomes true. There, `reinit` gives `v` a new value: `pre(v)` is the speed just before the bounce, and the ball goes back up with 70 % of it.

Save and run again. The ball bounces at 0.45, 1.08, 1.53, 1.84 and 2.05 seconds, and each time it climbs to about half the height it had before: 49 cm, 24 cm, 12 cm, 6 cm.

Now look at the end of the curve. After 2.57 seconds the ball falls through the floor.

## Let it come to rest

The bounces follow each other faster and faster. At some point one is so short that the ball doesn't get above the floor any more. Then `h <= 0` is true all the time. It never *becomes* true again, so the `when` never acts again, and the ball falls.

A real ball doesn't bounce for ever either. It stays on the floor when the bounce gets too weak. Give the model a variable that says whether the ball is still bouncing:

```modelica
model BouncingBall "A ball that bounces on the floor and comes to rest"
  parameter Real e = 0.7 "Part of the speed that is left after a bounce";
  Real h(start = 1, fixed = true) "Height in m";
  Real v(start = 0, fixed = true) "Speed in m/s, up is positive";
  Boolean flying(start = true, fixed = true) "The ball still bounces";
equation
  der(h) = v;
  der(v) = if flying then -9.81 else 0;
  when h <= 0 then
    flying = -e * pre(v) > 0.05;
    reinit(v, if flying then -e * pre(v) else 0);
  end when;
end BouncingBall;
```

`flying` is true or false, and it changes only in the `when`. If a bounce would be slower than 5 cm/s, it becomes false. From then on the floor carries the ball, and its speed stays zero. In this model the ball lies still after 2.53 seconds.

## Compare two balls

`e` is a parameter, so you can change it without touching the text:

1. Under the cards, click `e` under **Parameters** and change it to `0.5`.
2. Press **Re-simulate** in the notch.
3. Tick the card of the run before, the next one down.

The figure now has both balls, each in its own colour. The softer ball climbs to 25 cm after its first bounce and lies still after 1.34 seconds.

## See also

- **Topics:** [[guides/write/edit-as-text|Write a model as text]], [[guides/run/change-parameters|Run again with other values]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/runs|Runs]] tells how the solver finds an event
- **Tutorials:** [[tutorials/two-tanks|Make two tanks and a pipe]]
