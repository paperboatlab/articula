# Station export

**Station** and **Linear station** in the export dialog write a model as a `.pst` file, which runs in Simplicial. This page says what the file takes along, which parts of Modelica it can hold, and what to do about the others. [[guides/share/export-a-station|Export a station]] shows the steps.

## The two kinds

| Kind | What it is |
| --- | --- |
| **Station** | The whole model, with all that isn't linear and with its events |
| **Linear station** | The model close to an operating point, as four matrices: `der(x) = A*x + B*u` and `y = C*x + D*u`. Its inputs and outputs are counted from their values at that point |

The files go to the folder `stations`. They have the name of the model in small letters with hyphens: `SpeedControl` becomes `speed-control.pst`, or `speed-control-linear.pst`. The station has this name too.

Only a model or a block can be exported. A station needs no input, no output and no parameter: a double pendulum without any of them is a block without pins, and it swings in the 3D scene of Simplicial. A linear station needs at least one state, one input and one output. For a model with one state alone the export says *a linear station needs a state, an input and an output (1, 0, 0)*.

The build runs in a container, so it needs Podman or Docker and no compiler. When it fails, no file is written.

## Options

| Option | For | At first | What it does |
| --- | --- | --- | --- |
| **Save to** | Both | `stations/<name>.pst` | The place of the file, counted from the open folder |
| **Settings in Simplicial** | **Station** | Every public parameter ticked | Which parameters of the model are properties of the station. Unticking one makes it `protected` in the model. What the model sets on its parts is listed too, ticked and grey |
| **Block** | **Station** | As the icon of the model has them | The side and the place of each pin of the block, written into the icon |
| **Parameters** | **Linear station** | None | Other values at the operating point, such as `phi0 = 0.1`. The model keeps its own |
| **At** | **Linear station** | 0 | The time of the operating point, in seconds. An input has its start value there |

## What arrives in Simplicial

This room has an electric heater, which somebody switches on and off:

```modelica
model Heater "A room with an electric heater"
  parameter Real C = 5000 "Heat that the room stores for each degree, in J/K";
  parameter Real G = 100 "Heat that it loses for each degree, in W/K";
  parameter Real tau = C/G "Time constant in s";
  Modelica.Blocks.Interfaces.BooleanInput on "The heater is on";
  Modelica.Blocks.Interfaces.RealOutput T(start = 18, fixed = true) "Temperature in °C";
  Modelica.Blocks.Interfaces.BooleanOutput warm "Warm enough";
equation
  C * der(T) = (if on then 2000 else 0) - G * (T - 10);
  warm = T > 21;
end Heater;
```

In Simplicial it is a block with the input `on` and the outputs `T` and `warm`. The thing behind it has three properties: `C`, `G` and `T_start`.

| In the model | In the station |
| --- | --- |
| `RealInput`, `RealOutput` | An input or output with the same name |
| `BooleanInput`, `BooleanOutput` | The same. An input counts as true when its signal isn't 0, and an output is 0 or 1 |
| An array, such as `RealInput u[2]` | One for each element: `u[1]` and `u[2]` |
| A public parameter of the model, `C`, also one that it inherits | A property with the same name. A Boolean one is 0 or 1 |
| A parameter that follows from others, `tau` | No property. When you change `C`, it follows |
| A value that the model sets on a part, as in `motor(R = 20.8)` | A property, `motor.R`. A computed or `final` one is none, and a matrix, such as the table of a `CombiTimeTable`, keeps its values |
| Any other parameter of a part, also one further inside, such as `motor.winding.R` | No property. [[guides/write/set-parameters\|Join it to a parameter of the model]] to make it one |
| A `protected` parameter | No property |
| A parameter that decides how the model is built: the size of an array, or whether a part is there | No property. It keeps its value: change it in the model and export again |
| A start value, `T(start = 18)` | A property, `T_start`. That of `joint.phi`, inside a part, is `joint_phi_start`. One that is a parameter, `T(start = T0)`, follows it |
| An `assert` | It ends the run, with the message from the model. [A few are left out](#when-a-station-stops) |
| The icon | The face of the block |
| Bodies of `MultiBody` | A scene in 3D. Boxes, spheres and cylinders look as they do in Articula. Pipes, gears and springs become cylinders. The arrows of the `World` are left out |
| A [[guides/see-results/shape-from-a-file\|shape from a file]] | The same shape. The file goes into the station's `meshes/`, with the materials and pictures that it names. A file that isn't there stops the export |

The export names each public parameter that became no property, and says why:

| The export says | What it means |
| --- | --- |
| *parameter tau = C / G is computed, not a prop* | `tau` follows from others. A *prop* is a property |
| *parameter n = 3 is fixed in the station, not a prop: omc evaluates it, as it decides the model's structure (change it in the model and export again)* | OpenModelica, here *omc*, needs the value of `n` to build the model, for example because an array has `n` elements |
| *parameter k = 2 is fixed in the station, not a prop: the station's equations don't read it (change it in the model and export again)* | No equation of the station uses `k`, so a property would change nothing |

A station is made before a signal has reached it. If the model has an `initial equation` section, or a part such as `PID` has one, the station solves these equations with every input at 0. Where they read an input, it solves them again as a run starts, with what is wired to it. The sample at t = 0 can still be the one for inputs at 0, and in a flow with Step blocks the inputs stay at 0 for these equations. The states they decide have no property for their start.

## A model with a board

The block of such a station has a port for each pin that is in use, under the board's name for it, such as `D9` or `A0`, above the model's own inputs and outputs. You wire a flow straight to these ports: [Try a flow against a model](pb:simplicial/guides/run/try-against-a-model#wire-the-flow-to-the-pins) says which value each of them carries.

| On the board | In the station |
| --- | --- |
| A wired pin that drives: **PWM output** or **Digital output** | An input with the pin's name |
| A wired pin that reads: **Analog input**, **Digital input** or **Digital input with pull-up** | An output with the pin's name |
| The pin of a servo | An input for its angle, in degrees |
| The first pin of an encoder | An output with its speed, in rad/s |
| The trigger pin of a distance sensor | An output with its distance, in metres |

What a wired pin does is set on the [[guides/run/drive-inputs#try-a-boards-pins|board's card]]. Simplicial draws the wired pins first on the block and, below a line, the other ports: those of a servo, an encoder or a distance sensor, and the model's own inputs and outputs. Inputs are at the left and outputs at the right, wherever the icon of the model has them. The flow that the station opens with has nothing on the wired pins, so they stay off until you wire them.

The board and the parts on its pins must stand in the model itself. A model has one board, and each pin does one thing: it is wired, or one part names it. Else the export says what is in the way, such as *pin D2 is wired and also set in encoder: use it one way*, and writes no file.

## Library parts in a station

These parts of the Modelica Standard Library were tried, each in a small model. The first column has the last word of the library's name, as in `Modelica.Blocks.Continuous`.

| Library | In a station | Not in a station |
| --- | --- | --- |
| Continuous | `Integrator`, `Derivative`, `FirstOrder`, `PI`, `PID`, `LimPID`, `TransferFunction`, `StateSpace`, `LowpassButterworth`, `CriticalDamping` | `Filter` |
| Nonlinear | `Limiter`, `VariableLimiter`, `SlewRateLimiter`, `DeadZone` | `FixedDelay`, `PadeDelay` |
| Logical | `And`, `Switch`, `GreaterThreshold`, `LessThreshold` | `Hysteresis`, `OnOffController`, `Timer`, `TriggeredTrapezoid` |
| Math | `Gain`, `Feedback`, `Product`, `Sqrt`, `Max`, `MultiSum` | |
| Sources | `Step`, `Ramp`, `Sine`, `ExpSine`, `CombiTimeTable` | `Pulse`, `SawTooth`, `Trapezoid`, `BooleanPulse`, `TimeTable` |
| Tables | `CombiTable1Ds`, `CombiTable2Ds` | |
| Discrete, Noise | | `ZeroOrderHold`, `UniformNoise` |
| Analog | `Resistor`, `Capacitor`, `Inductor`, `RotationalEMF`, `IdealDiode`, `IdealClosingSwitch`, `IdealOpAmp3Pin` | `Diode` of the semiconductors |
| Rotational | `Inertia`, `Damper`, `SpringDamper`, `IdealGear`, `ElastoBacklash` | `BearingFriction`, `Clutch`, `LossyGear` |
| Translational | `Mass`, `SpringDamper`, `ElastoGap`, `MassWithStopAndFriction` | |
| MultiBody | `Revolute`, `Prismatic`, `Universal`, `Planar`, `RevolutePlanarLoopConstraint`, `Body`, `BodyShape`, `BodyBox`, `BodyCylinder`, `PointMass`, `FixedTranslation`, `FixedRotation`, `Spring`, `Damper`, `SpringDamperParallel`, `WorldForce` | |
| HeatTransfer | `HeatCapacitor`, `ThermalConductor`, `Convection`, `BodyRadiation` | |
| StateGraph, Fluid | | `Step`, `OpenTank` |

Three ways around:

- **A body that can turn in every direction**, because it hangs on a spring or on a `Spherical` joint, needs angles as its states. Set `useQuaternions = false` in the body. With a `Spherical` joint, set `enforceStates = true` and `useQuaternions = false` in the joint, and leave the body as it is.
- **A square wave** comes from a `CombiTimeTable` that repeats: `table = [0, 0; 0.5, 0; 0.5, 1; 1, 1]` with `extrapolation = Modelica.Blocks.Types.Extrapolation.Periodic`.
- **A switch with a gap**, as in `Hysteresis`, is one equation: `on = u > 1 or pre(on) and u > 0`, with `Boolean on(start = false, fixed = true)`.

## Closed chains of bodies

A closed chain of bodies, such as a slider-crank or a linkage of four bars, moves in a station as it does in OpenModelica. For many such chains OpenModelica picks other states while the run goes on, and a station can't do that: the export then says *its states change while it runs, and a station keeps the same ones*. Choose the states yourself, with `stateSelect = StateSelect.always` on one joint of the chain and fixed values for its start:

```modelica
  Modelica.Mechanics.MultiBody.Joints.Revolute crank(stateSelect = StateSelect.always,
    phi(start = 1.2, fixed = true), w(start = 12, fixed = true));
```

A linkage that passes through lying flat goes on in the way it was moving, so a parallelogram turns all the way round. Where a chain can't go on, the run ends and says why, for example *the closed chain with the joints j2 and j3 can't go on: it is at a dead point, or it stands still where it lies flat, or it is pulled apart (at 0.4855 s)*.

A linkage that starts exactly flat makes no station. A station starts with its inputs at 0, so what counts is how the linkage lies with those inputs.

## What a station cannot take

The export names what it finds, and writes no file.

| In the model | The message says | What to do |
| --- | --- | --- |
| `sample()`, a clock, or a part that has one | *it uses sample(), a sampled or clocked part* | Leave the sampled part out of the model and build it in the flow |
| A body that can turn in every direction, or a closed chain whose states OpenModelica changes | *its states change while it runs, and a station keeps the same ones* | Choose the states: [for a body](#library-parts-in-a-station), [for a closed chain](#closed-chains-of-bodies) |
| An equation of a whole array, such as `y = solve(A, b)` | *the equation … is of a whole array* | Write one equation for each element. Where only the picture of a part needs it, set `animation = false` in the part |
| `delay()`, `spatialDistribution()` | *it uses delay()* | Put a [Transport Delay](pb:simplicial/reference/blocks/continuous/transport_delay) into the flow |
| An `algorithm` section in a model, or an `initial algorithm` | *it has an algorithm section*, *it has an initial algorithm* | Write equations |
| A function written in Modelica | *calls f()* | If it is one formula, add `annotation(Inline = true)` to the function |
| `floor`, `ceil`, `integer`, `div`, `mod` or `rem` | *it calls floor() outside noEvent()* | Write `noEvent(floor(x))` |
| An equation that has to be solved for its unknown, such as `y^2 + y = u` | *is implicit in y* | Solve it by hand: `y = -0.5 + sqrt(0.25 + u)` |
| An `if` around the equations in a `when` | *assigns no discrete variable* | Put the `if` into the equation: `d = if u > 2 then 1 else 2` |
| `terminate()`, `terminal()`, or `initial()` outside a `when` | *it calls terminate()* | Leave it out |
| More initial equations than there are states to start | *2 initial equations for 1 state not fixed (x)* | Take out those that are too many |
| Fewer initial equations than that | *3 initial equations for 5 states not fixed (…): each of them needs one, or a start value with fixed = true* | Give each of these states an equation or a fixed start value. With a `Spherical` joint, look at the settings [above](#library-parts-in-a-station) |
| A table that is read from a file | *the table t is read from a file* | Put the data into the model, as [[guides/share/import-data\|importing a data table]] does |
| An external function whose C source isn't there, or one with a record, a computed text or several results | *it calls the external function …* | Export an [[guides/share/export-an-fmu\|FMU]] for another program |

## When a station stops

An `assert` in the model, or in a library part of it, ends the run at the moment when its condition no longer holds. The log of Simplicial has its message and the time, such as *the tank overflows (at 0.693147 s)*. When the condition is about parameters alone, the station checks it at its start.

A station leaves out a warning (`AssertionLevel.warning`), an `assert` inside an `if`, and one about the start alone. The export names each of them with its line: *the station doesn't check assert(h > 0.1, …), line 16 of Tank.mo: a station shows no warnings*.

The other messages are about equations that must be solved together, at every step:

| Message | Cause and fix |
| --- | --- |
| *the torn set of equations … is singular at t = …* | At this moment the equations have no single solution, for example when a mechanism is stretched out. Give the model a little friction or elasticity there |
| *the nonlinear torn set of equations … did not converge at t = …* | The search for the solution started too far away. Give the unknowns `start` values close to what you expect |
| *the initial problem for … did not converge at t = 0* | The same at the start: better start values, or `fixed = true` where you know the value |
| *the event iteration at t = … did not settle in 100 rounds* | Two conditions switch each other on and off. Leave a gap between them |

## On the command line

```sh
articula export Tank.mo --model Tank --as station --out stations/tank.pst
```

It says what it is doing, and then what it wrote:

```text
loading Tank.mo…
checking the model…
flattening the model…
writing the station…
building the station…
wrote stations/tank.pst (1120833 bytes)
  ODE: no events, no external functions
  with its station module (station.wasm)
```

The last lines are notes on the station. The parameters that became no property and each `assert` that it leaves out are named here too. [[reference/commands#articula-generate|articula generate]] says more, for example how many events the model has and how its states start. All options: [[reference/commands#articula-export|Commands]].

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]], [[guides/write/choose-the-interface|Choose inputs and outputs]]
- **Concepts:** [[concepts/stations|Stations]]
- **For developers:** [[technical/station-generator|The station generator]]
