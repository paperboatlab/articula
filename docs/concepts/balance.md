# Balanced models

A model can run when it has as many equations as unknowns. Articula calls such a model **balanced** and shows the count in the notch while you work. This page explains what is counted, so that you find the missing equation yourself.

## Count a small model

Water runs into a tank and leaves it through a hole:

```modelica
model Tank "A tank with a hole in its floor"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real k = 0.04 "Size of the hole";
  Real h(start = 1, fixed = true) "Level in m";
  Real q_in "Flow in, in m3/s";
  Real q_out "Flow out, in m3/s";
equation
  A * der(h) = q_in - q_out;
  q_in = 0.05;
  q_out = k * sqrt(h);
end Tank;
```

The unknowns are the variables: `h`, `q_in` and `q_out`. Parameters don't count, because they have a value. Three unknowns, three equations: the model is balanced.

Each unknown needs one equation that settles it. The last line settles `q_out`, the one before it `q_in`, and the first one says how `h` changes. Without the last line, nobody says how fast the water leaves. The model is then **under-determined by 1**. With a second line for `q_out`, such as `q_out = 0.02`, two equations contradict each other. That model is **unbalanced**, and OpenModelica refuses to build it: *Too many equations, over-determined system*.

The start value of `h` isn't one of the three. It is needed once, at the beginning, and it belongs to the derivative: a variable with `der` starts somewhere, and the equations take it from there.

## Count a part with connectors

A physical connector brings two unknowns, for example a voltage and a current. Only one of the two is the part's own business. The rule for a part you write is: **one equation for each connector, and one for each variable of its own.**

The pipe from the tutorial [[tutorials/two-tanks|Make two tanks and a pipe]] has two connectors, `a` and `b`, with a pressure `p` and a flow `q` each. So it needs two equations:

```modelica
equation
  a.q = (a.p - b.p) / R;
  a.q + b.q = 0;
```

The first one is the law of the pipe. The second says that what goes in comes out. The two that are still missing come from the wires at its ends. A connector alone has no equations, so the notch says **not checked** when you open one.

## Open ends

A connector without a wire is allowed in Modelica. Its flow is zero: no current leaves an open pin, no torque acts on the free end of a shaft. That counts as its equation, so the model stays balanced.

Often it is right, and sometimes a wire was forgotten. So the notch names an open connector, and offers a part to close it: a ground for a pin, a fixed point for a shaft.

An input for a signal has no such rule. Inside a model, something has to be wired to it. An input of the model you simulate gets its value from you: [[guides/run/drive-inputs|Give an input a signal]].

## Balanced isn't always enough

The count tells whether there are enough equations, not whether they are the right ones. In an electrical circuit without a ground, every law speaks of voltage *differences*. Nothing says how high the whole circuit lies above earth. The count is right, the check passes, and the simulation fails as soon as OpenModelica tries to solve the equations. [[guides/run/fix-a-stopped-run|Fix a stopped run]] shows what it says then, and what helps.

For bodies in space, from `Mechanics.MultiBody`, OpenModelica counts in another way. A frame carries more numbers than a body has ways to move, and in a closed chain of bodies some equations say the same thing twice. OpenModelica takes them out by itself.

## See also

- **Topics:** [[guides/run/check-a-model|Check a model]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/messages|Messages]]
