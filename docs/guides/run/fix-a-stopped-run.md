# Fix a stopped run

A run can end before its stop time, or not start at all. Its card then says so, for example *failed at 30.2 s*, and its figure says why, above the plots. If the run had begun, the curves show what happened until then. Most stopped runs have one of three causes: a limit that the model sets itself, a value that an equation can't take, or a start that doesn't fit. This page shows an example of each, and one of a run that never ends.

> [!note] Picture: articula-fix-a-stopped-run-card
> **Shows:** the figure of a stopped run: *failed at 30.2 s* in its head, the message of the model with its line, the three keys, and the level up to the stop.
> **State:** the model `Tank` of *A limit of the model* below, run to 100 s; the figure open.
> **Crop:** the figure.
> **Alt:** A figure that says that the simulation stopped, with the message of the model, three keys and a rising line.
> **Caption:** The figure says when the run stopped and why. Its first key plots the variables of the condition.

## Read the message

The line at the head of the figure says when the run stopped, and the box below it what OpenModelica or the model has to say. The keys below the box take you to the cause:

| Key | What it does |
| --- | --- |
| **Plot h to 30.2 s** | Plots the variables that the message speaks of, up to the stop |
| **Open line 8** | Opens the text at the line that stopped the run |
| **Show the log** | Shows everything OpenModelica said during the run |

## A limit of the model

This is the tank in the picture. It is filled, and its wall is 2 m high:

```modelica
model Tank "A tank that fills"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real h_max = 2 "Height of the wall in m";
  parameter Real q_in = 0.05 "Flow in, in m3/s";
  Real h(start = 0.5, fixed = true) "Level in m";
equation
  A * der(h) = q_in;
  assert(h <= h_max, "The tank overflows");
end Tank;
```

Run it to 100 seconds. The figure says *Simulation stopped at t = 30.2 s: The tank overflows*. The words are those of the `assert` in the last equation. An assert states a condition under which the model is valid, and stops the run when it isn't met. So nothing is wrong with the solver: the model tells you that its tank is too small, or that it has no drain. Give it a drain, one parameter and one term in the equation:

```modelica
  parameter Real k = 0.04 "Size of the drain";
  …
  A * der(h) = q_in - k * sqrt(h);
```

The tank no longer overflows. With a stop time of 500 seconds you see the level settle at 1.56 m.

Many library parts have asserts of their own. When **Open line** leads into a library, look at the values that your model gives to that part.

## A value that an equation can't take

A second tank has no inflow and runs empty:

```modelica
model Drain "A tank that runs empty"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real k = 0.04 "Size of the hole";
  Real h(start = 1, fixed = true) "Level in m";
equation
  A * der(h) = -k * sqrt(h);
end Drain;
```

Run it to 100 seconds too. It stops at 50, when the last water leaves, and the figure has the reason: *Argument of sqrt(h) was … should be >= 0*. The solver tried a step past the end, met a level a little below zero, and there is no square root of that. It tried shorter and shorter steps, and gave up.

The equation holds only while there is water. Say what happens without it:

```modelica
  A * der(h) = -k * sqrt(max(h, 0));
```

Now the level reaches zero at 50 seconds and stays there until the stop time. Look out for the same trap with a logarithm, a division by something that passes through zero, and a power whose exponent isn't a whole number.

## A start that doesn't fit

*Initialization failed* means that OpenModelica found no state in which all equations hold at the start time. Give the first tank `start = -0.5`, and its drain can't compute a flow. The card says *failed at 0 s*, the figure says *Initialization failed: Model error: Argument of sqrt(h) was -0.5 should be >= 0*, and there are no curves.

Check the start values of the variables that have a `der()`. Each of them needs one value to start from, with `fixed = true`. Two parts that are joined share one: two warm bodies in contact have the same temperature, so only one of them can fix it. When both do, OpenModelica refuses the model with *alias variables with conflicting fixed start values*.

## A run that never ends

This heater is on below 20 degrees and off above:

```modelica
model Thermostat "A heater that keeps a room at 20 degrees"
  Real T(start = 15, fixed = true) "Temperature in degrees Celsius";
  Boolean on = T < 20 "The heater is on";
equation
  der(T) = if on then 0.5 else -0.5;
end Thermostat;
```

Run it to 60 seconds. The card counts how far the run is, and stays a little past 10 of 60 seconds for as long as you wait. Meanwhile the top of the **Simulate** panel shows what the model says: *Chattering detected around time 10.000000008..10.000001592 …*, and at its end the condition that switches, *The zero-crossing was: T < 20.0*. The room reaches 20 degrees after ten seconds. There the heater goes off, the room is colder at once, the heater goes on again. The solver stops at each switch, and gets no further. Press **Stop** in the notch. The card says *stopping…* and after a while *stopped at 10.029 s*, and its figure has the curves up to there. The message stays in {menu}`Model > Messages`.

Leave a gap between the two switches:

```modelica
  Boolean on(start = true, fixed = true) "The heater is on";
equation
  on = T < 19.5 or pre(on) and T < 20.5;
```

`pre(on)` is the value just before. Now the heater goes off at 20.5 degrees and on again at 19.5, and the run is done in a moment.

## When the message doesn't say enough

Open {menu}`Model > Simulation setup…`, choose **Initialization**, **Solver steps** or **Nonlinear systems** under **Log** on the last tab, and run again. The log then says which variable the solver worked on when it gave up.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Circular Equalities Detected* or *index Reduction … failed* | The model is balanced but has no single solution. The usual case is a circuit without a `Ground`: nothing says what its voltages are measured from. Add one. |
| *Too few equations* or *Too many equations* | The model can't be built: [[guides/run/check-a-model\|Check a model]]. |
| *OpenModelica stopped before it was done* | It crashed or ran out of memory. Run the model again. When it ends the same way, close other programs, or simulate a shorter time or fewer output intervals. |

## See also

- **Topics:** [[guides/run/set-up-a-simulation|Set up a simulation]], [[tutorials/bouncing-ball|Write a bouncing ball]], where a ball falls through the floor and gets repaired
- **Concepts:** [[concepts/runs|Runs]], [[concepts/balance|Balanced models]]
- **Reference:** [[reference/messages|Messages]]
