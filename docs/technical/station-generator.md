# The station generator

The station generator turns a Modelica model into a C++ program, which Paperboat then compiles into a station. This page says what becomes of each part of a model, how the program solves the equations, and where to change it. What a user needs to know is in [[reference/export-station|Station export]].

## A model and its program

Here is a tank with a pump and a drain:

```modelica
model Tank "A tank with a pump and a drain"
  parameter Real A = 0.5 "Area of the base in m2";
  parameter Real k = 0.01 "Size of the drain";
  Modelica.Blocks.Interfaces.RealInput q_in "Flow from the pump in m3/s";
  Modelica.Blocks.Interfaces.RealOutput h(start = 0, fixed = true) "Level in m";
equation
  A * der(h) = q_in - k * sqrt(max(h, 0));
end Tank;
```

`articula generate Tank.mo --model Tank` writes its program into the folder `tank-cpp`. The heart of it is one function in `domain/model.cpp`. It goes through the equations once, in the order in which OpenModelica solves them:

```cpp
Vars eval(double t, const State& x, const Values& in, const Params& p_) {
  Vars v;
  v.q_in = get_or(in, "q_in");
  v.der_h = ((v.q_in - (p_.k * std::sqrt(std::max(x[0], 0.0)))) / p_.A);
  return v;
}
```

`x` holds the states, `in` the inputs and `p_` the parameters. The derivatives, the outputs, the events and the shapes all come from what `eval` returns. {menu}`View > C++` shows this file for the open model.

## From the model to the files

1. OpenModelica checks the model. One that has errors goes no further.
2. A model with parts of `MultiBody` is built once and started, to find its [shapes](#shapes).
3. Parameters that OpenModelica would build into the equations are marked, so that they stay parameters: [Properties and names](#properties-and-names).
4. OpenModelica writes the equations in solving order (`dumpXMLDAE` at the stage `backEnd`). The flat model (`instantiateModel`) gives what is missing there: the initial equations, and all branches of a `when`.
5. The C sources of external functions are looked up and copied.
6. The icon and the connectors are read, and the files are written.

Only what the station reads is written: the equations behind its states, its events, its start, its outputs, its shapes and its asserts. The others are left out, such as those for the arrows of the `World`.

What the program can't hold ends the export with a reason: [[reference/export-station#what-a-station-cannot-take|What a station cannot take]]. The folder has these files:

| File | What is in it | When you generate again |
| --- | --- | --- |
| `domain/model.cpp`, `model.hpp` | The equations of the model, in the namespace `model` | Written again |
| `model.json` | The model's numbers, names, icon and connectors, which the program reads when it starts | Written again |
| `domain/externals/` | The C of the external functions | Emptied and written again |
| `main.cpp`, `CMakeLists.txt` | The program around the model | Written again |
| `modelica/<Model>.mo` | The model as text | Written again |
| `station.toml`, `descriptor.toml`, `README.md` | The name of the station, the flow it opens with, some words on it | Kept, with your changes. The view of the station follows when the model gets shapes or loses them, and a note names each wire in `descriptor.toml` whose port the model no longer has |
| `build-wasm/` | The compiled module | Removed, so that an old module never goes with new sources |

## The model class

The program holds the model as the class `Station`, derived from `paperboat::NumericModel`. Every model has the same names for its files and its class, and what tells it apart stands in `model.json`. A change of numbers, names or the icon alone leaves the C++ as it was, so Paperboat has nothing to compile. In a run, Simplicial's solver takes the steps, for the model and the blocks around it together, and calls these functions:

| Function | What it gives |
| --- | --- |
| `derivatives(t, x, in)` | The derivatives of the states, at each stage of the solver |
| `outputs(t, x, in)` | The outputs of the block, at the time and the state that the run passes. So a trial step that the solver throws away leaves no trace in them |
| `feedthrough()` | Whether an output depends on an input at the same moment. If it does, `outputs` gets the inputs, and the block counts in an algebraic loop. If not, a controller can close a loop around it |
| `states()` | The name and unit of each state, in OpenModelica's order, which isn't always the order in the model |
| `linear()` | The matrices A, B, C and D, only in a **Linear station**. They are read from its properties, so a changed `A[1,1]` changes them too |
| `read()` | The outputs from the state alone, at t = 0 and without inputs, for the end of a run or a log |
| `events()`, `on_event()`, `discrete_states()` | Only in a model with [events](#events): the functions that announce an event, what happens at one, and the names of the discrete state |
| `entities()` | The [shapes](#shapes), where they are now |

An output has *feedthrough* when it reads an input through the equations. One that equals a state, or a state times a parameter, has none. In a set of equations that are solved together, each unknown reads all that the set reads. A value that is held between events isn't an input. For a linear station, the matrix D decides.

In a [step flow](pb:simplicial/guides/write/write-a-step-flow) the model takes one step of its own at each tick of the clock, and its outputs are those at the end of the step.

[C++ API](pb:simplicial/reference/cpp-api) describes the classes that a station can derive from.

## A model with a board

For a model with a board, the generator first wraps it in a class with a port at each pin that is in use, `<Model>__articula_rig`, and goes on with that class. A port has the name of its pin. A wired pin gives one port, the way its kind goes, which is `PaperboatHardware.Kind`:

| Kind | Port | In the run |
| --- | --- | --- |
| `pwm_out` | Input | The share of the time that the pin is on |
| `digital_out` | Input | On above 0.5 |
| `analog_in` | Output | The voltage, as the board's converter reads it, from 0 to 1 |
| `digital_in` | Output | 1 above half the board's voltage |
| `pullup_in` | Output | The same, with the pull-up on |

Without a setting, an analog pin is `analog_in`, a PWM pin `pwm_out` and any other `digital_in`. `server/src/rig.cpp` says which port each pin gets. `PaperboatHardware` holds boards only, so all else in a rig is ordinary Modelica.

The port of a wired pin says its kind, as `pin` in the description of the block and in `model.json`, so Simplicial knows which pins the station uses. A station with such a port asks in `station.toml` and `CMakeLists.txt` for an engine of Simplicial that knows pins. Its block draws the wired pins first, hollow, then a line and the other ports, each with its name. The flow that the station opens with wires nothing to a pin that is an input.

A rig with states reads its pins as a board does, from what drove them in the step before. So a loop through a controller is never an algebraic one. An input of the model that an output reads directly is still read in its own step, and so from t = 0.

A PWM output switches. `server/modelica/PaperboatHardware/package.mo` turns the pin on at the start of each period and off after its share of it, at the frequency that the board file gives for the pin in `pwm_hz`, as `analogWrite` does. Each switching is an [event](#events). Without `pwm_hz` the pin gives the mean voltage.

## Equations that are solved together

Most equations give one unknown from values that are already known. Some need each other. In this divider, the current `i` depends on the voltage `v`, and `v` on `i`:

```modelica
  u - v = R1 * i;
  v = R2 * i + x;
```

OpenModelica hands them over as one *torn set*. The program solves the set each time it goes through the equations:

```cpp
  // the torn set of equations 1, 2, linear in i v
  double torn_1_a[] = {(-(1.0 * p_.R1)), (-1.0), (-(1.0 * p_.R2)), 1.0};
  double torn_1_b[] = {-(v.u), -((-x[0]))};
  solve_torn(torn_1_a, torn_1_b, 2, "the torn set of equations 1, 2", t);
```

| | Linear set | Nonlinear set |
| --- | --- | --- |
| Which one | Each unknown is only added, subtracted, or multiplied or divided by something without an unknown of the set | An unknown stands in a function, a power or an `if`, or two are multiplied |
| How | Gaussian elimination with partial pivoting | Newton's method with damping. The derivatives are worked out from the equations when the program is written |
| Where it starts | It needs no start | At the `start` value of each unknown, or at 0 |
| When it is done | After one pass | When a full step moves no unknown by more than 1e-12 of its size |
| When it fails | A pivot is 0, not a number, or at most 1e-12 of the largest coefficient in its equation | After 50 steps, or when its matrix is singular |

The size counts as 1 for an unknown close to 0. A step that doesn't make the largest error smaller is halved, up to ten times. When a full step of 1e-8 or less doesn't make it smaller either, only the rounding of the computer is left, and the search is done. An error that isn't a number never counts as smaller. The limit for a pivot is measured in each equation by itself, so one with small units isn't taken for a singular one.

Outside closed chains of bodies, the search begins at the `start` values at every pass, and not at the last solution. So the same time, state, inputs and parameters always give the same result to the last digit, whatever was computed before. The price is that a start value far from the solution can fail where a better one works, as in OpenModelica.

When a set fails, the run stops, and its log says one of these:

```text
the torn set of equations 15, 14 is singular at t = 0.5
the nonlinear torn set of equations 3, 1, 2 did not converge at t = 0.5
in 50 iterations (|r| = 0.12)
```

A nonlinear set that calls a function the generator can't differentiate stops the export.

### Closed chains of bodies

In a closed chain of bodies, such as a linkage of four bars, some sets only say where the parts are, and they hold for more than one way to lie. So the station goes on from the last place that it had the chain in. That place belongs to its discrete state, and a saved state gives the same run again. Each step from the place is halved until no unknown moves further than 0.5 rad or m. When even the smallest step is too far, when the chain is at a dead point, or when it stands still where it lies flat, the run stops and names the chain by its joints. Through a place where it lies flat it goes on in the way it was moving.

## The start

| The state | Where it starts |
| --- | --- |
| Its `start` is a number | At the property `<state>_start`, whether it says `fixed = true` or not |
| Its `start` is a parameter or a formula | At that value, so it follows the parameter |
| An `initial equation` sets it | Where the equation puts it. The search for that place begins at the `start` value, which becomes no property |

The station solves the initial equations when it is made, with the same Newton's method, at t = 0. No signal has reached it at that moment, so every input counts as 0. Where the equations read an input, directly, through other equations or through the discrete state, the station has one more event, which is due at the start. It solves them again with the inputs of the run, from the same start values, and finds the discrete state at what they give. With every input at 0 there is no event.

**A station can still differ from OpenModelica** in two places. With `der(x) = u - x`, the initial equation `der(x) = 0` and an input `u` of 1, OpenModelica starts at x = 1. The station has x = 1 from its event on; where the run records the sample at t = 0 before it takes that event, the sample is x = 0. In a flow with Step blocks a station steps itself and has no events, so its initial equations keep every input at 0.

A model with initial equations needs one for each state that isn't fixed. With more or fewer, or with an `initial algorithm`, it can't be a station. These points decide what counts:

- A variable with `fixed = true` that isn't a state is held at its `start` value like an initial equation. That happens to the position of a mass when OpenModelica has taken the stretch of a spring as the state.
- Where equations are missing, OpenModelica mostly holds states at their `start` values itself. Such a state counts as fixed.
- An `assert` or `terminate` in the section is a check and doesn't count.
- `homotopy(actual, simplified)` stands for `actual`.

The derivatives for this search are differences, one unknown after the other, so that the same properties always give the same start. If the search fails, the run ends at once with *the initial problem for … did not converge at t = 0*.

## Events

A comparison such as `T > high`, in Modelica a *relation*, keeps its value between two events. So the equations have no jump inside a step of the solver. This is the part of a thermostat that switches:

```modelica
  when T > high then
    heating = false;
  elsewhen T < low then
    heating = true;
  end when;
```

For each relation the program gives Simplicial a function that changes its sign when the relation changes:

```cpp
  return {
      (x[0]) - (p_.low),  // T < low
      (x[0]) - (p_.high)  // T > high
  };
```

Then this happens:

1. Simplicial finds the moment at which one of them changes its sign, and ends the step there.
2. The relation takes the side to which it has crossed. It keeps that side until a `reinit` or an equation of a `when` moves what it compares, and is computed like any other from then on. So a `when` that resets what it waits for fires again, as in a sawtooth.
3. The program computes the relations and the discrete variables from the equations, round after round, until none of them changes. This is Modelica's *event iteration*. In it, `pre(v)` is the value from the round before, also for `edge(v)` and `change(v)`.
4. In the round in which the condition of a `when` becomes true, its equations run. Of `when` and its `elsewhen` branches, the first one that becomes true runs. A `reinit` sets its state when the round is over, and `pre(x)` in it is the value before the event.
5. After 100 rounds without an end the run stops with *the event iteration at t = … did not settle in 100 rounds*.

The discrete variables and the relations are the *discrete state* of the station. The solver doesn't see it, and `states()` doesn't list it. A discrete variable that a `when` sets holds its value until the next event.

A station is made before any input is there. At the first step of a run it computes its relations and discrete variables again, with the inputs as they are.

An input can also jump between two steps of a run, so that no function changes its sign inside a step. The station then reports the change at the next step. A Boolean, Integer or enumeration input that the model watches, in a `when` or with `pre()`, `edge()` or `change()`, is held as a discrete variable, and a change of it is an event of its own. A signal that changes and changes back within one step is not seen.

| In the model | What the station does |
| --- | --- |
| A condition that is true from the start | Its `when` runs when the condition becomes true again, as in OpenModelica. Only `when initial()` runs at the start |
| `when {a, b}` | Runs when one of them becomes true |
| Several equations in one branch | Each reads the new values of the others, so they run in that order. A loop among them is refused |
| `assert` in a `when` | Is checked where the branch runs. When it doesn't hold, the run ends |
| `noEvent`, `smooth` | No event. The relation inside is computed as it is |
| A relation inside a nonlinear set | No event either, since the search tries values on both sides. OpenModelica makes one, so `articula generate` names the relation in a note. `pre(v)` keeps the held value |
| A relation on a state, the time or a `Real` input, with its two sides equal | It keeps its value until they differ |
| A relation that changes only at events, such as one on an `Integer` input or a discrete variable, with its two sides equal | It is computed as written |

Simplicial sees an event when a function reaches or passes 0, and none when it leaves a 0 that no event has put there. So the program reports a function that is 0 with the sign that fits the value of its relation. `v > 0` with a `v` that starts at 0 then turns when `v` leaves 0. And `time >= 1`, with steps of 0.25 s, turns at the start of the step after 1 s, at most 1e-12 s late.

### Asserts

Any other `assert` is an event of its own. Its function is 1 while the condition holds, so the run ends at the moment when it no longer does. The log then has the message of the model and the time: *the tank overflows (at 0.693147 s)*. A condition about parameters alone is checked once, when the station is made from its properties.

These are left out, and the export names each with its line in the model:

- a warning, `AssertionLevel.warning`,
- an `assert` inside an `if`,
- one about the start alone, in an `initial equation` section,
- one that reads something the station doesn't have, such as a parameter that is a `String`.

One inside a `for` is checked for every turn of the loop, because OpenModelica writes the loop out.

## External functions

A function with `external "C"` runs in the station too, compiled from its source. This one is in a package `Ext`:

```modelica
function twice
  input Real x;
  output Real y;
  external "C" y = ext_twice(x)
    annotation(Include = "#include \"ext_twice.h\"", Library = "ext_twice");
end twice;
```

The station gets its C and one file that calls it:

```text
domain/externals/Ext/include/ext_twice.h
domain/externals/Ext/lib/ext_twice.c
domain/externals/model_externals.c
```

### Where the C comes from

| In the annotation | What is copied |
| --- | --- |
| `Include` | Its text, and every file that it includes with `#include "…"`. It is looked for beside the file that includes it, and in `IncludeDirectory`, which is `modelica://<Library>/Resources/Include` when nothing is said |
| `Library = "name"` | `name.c` from `SourceDirectory`, from `Resources/Source` or from `Resources/C-Sources`, with what it includes |
| `Library = "m"` | Nothing. The mathematics of C is there already |
| A `Library` of the Modelica Standard Library | All files that belong to it. For `ModelicaStandardTables` these are `ModelicaStandardTables.c` and `ModelicaStandardTablesUsertab.c`, for `ModelicaExternalC` they are `ModelicaFFT.c`, `ModelicaInternal.c`, `ModelicaRandom.c` and `ModelicaStrings.c` |

The files go to `include` or `lib` in a folder with the name of the library, and their `#include` lines point to the copies. A `.c` file that another file includes is called `.c.inc`, so that it isn't compiled a second time.

A station has no files, no clock and no number of a process. So the C of the Modelica Standard Library is compiled with the switches that it has for such a place: `NO_FILE_SYSTEM`, `NO_TIME`, `NO_PID` and `DUMMY_FUNCTION_USERTAB`. `ModelicaIO`, `ModelicaMatIO` and `zlib` only read and write files. They aren't copied, and a function of theirs is refused.

### How a function is called

`model_externals.c` has a small function for each external one. It passes the values as Modelica's specification says:

| In Modelica | In C |
| --- | --- |
| `Real` | `double` |
| `Integer`, `Boolean`, an enumeration | `int` |
| `String` | `const char*` |
| An array | A pointer to its elements, row by row: `const double*` or `const int*`. `size(a, 1)` is a `size_t` |
| An external object | `void*` |
| An output that is named in the call | A pointer |

Everything here is compiled as C, so it may use what C++ doesn't know. `ModelicaMessage` and `ModelicaWarning` write to the log of the station, and `ModelicaError` ends the run with its text. A library that includes `ModelicaUtilities.h` and doesn't bring it gets Articula's.

An array must be a parameter, or be written out as `{a, b}` or `[a, b; c, d]`. A `String` must be a text in quotation marks, or a parameter bound to one. The export refuses a function and says why when

- its library comes only as a binary, without `name.c` in the folders above,
- its C includes a file from outside the folders of its library, because the station has only what was copied,
- it takes a record or a text that is computed, or gives an array, a text or more than one result,
- it isn't written in C, as with `external "FORTRAN 77"`,
- its call passes a formula instead of an input, an output or a size.

### External objects and tables

An `ExternalObject`, such as the data of a table, is made once, when the station is made from its properties. Its destructor runs when the station goes. Every function that gets the object gets the same pointer, so its C can remember something between two calls.

`CombiTimeTable`, `CombiTable1Ds`, `CombiTable1Dv` and `CombiTable2Ds` run the C of the Modelica Standard Library in this way. So a station reads between and beyond their points as OpenModelica does. The table must be in the model. One that is read from a file is refused.

A `CombiTimeTable` finds its next point in a `when` with two conditions, `when {time >= pre(nextTimeEvent), initial()}`. This is a relation like any other. The step of the solver ends where the time reaches the point, to within 1e-12 s, so a jump in the table lies between two steps. If such an event fails, the table gets back what it remembered before.

## Shapes

The bodies and joints of `MultiBody` move in Simplicial as they do in Articula's own 3D view. The list of the shapes comes from OpenModelica's animation (`-d=visxml`). For each one, the program computes 24 values from the variables of the model: how it is turned, where it is, and its size.

- Boxes, spheres and cylinders are drawn as they are. Cones, pipes, gears and springs become cylinders of the same length and width, and a shape from a CAD file its box.
- They are drawn at the time and with the inputs that the run has reached.
- A value that the equations don't have counts as 0, and `articula generate` names it in a note.
- The arrows and letters of the `World` are left out.
- The camera starts where it sees all shapes at their first position.

A model without shapes has no scene.

## Properties and names

The name of a station is the name of the model in small letters with hyphens: `MotorMSD` becomes `motor-msd`. The program calls itself by the same name, so Simplicial opens a flow that was saved with the station without a question.

A `parameter Real` of the model becomes a property of the station's object, in the code a *prop*. So does a value that the model sets on a part, in the part's declaration or in an `extends`, under the name `part.parameter`. What depends on it follows when somebody changes it. That needs some care, because OpenModelica builds a parameter into the equations when it decides how the model is put together. It does the same with every parameter that this one is computed from. `LimPID` is an example: it compares its limit `yMax` with its start value in an `if`. In a model with `yMax = umax`, the parameter `umax` would be gone.

So the generator works on a copy of the model, `<Model>__articula_station`, in which these parameters have the mark `annotation(Evaluate = false)`. The copy is in OpenModelica's memory only and goes at the end of the export, also when you cancel it. Your model and its file stay as they are.

Some parameters can't be kept. That is so for one that decides whether a part exists, and for every `Integer` or `Boolean` one that shapes the model. They are fixed, and the export says so, as `articula generate` does here:

```text
note: parameter n = 3 is fixed in the station, not a prop: omc evaluates it, as it
decides the model's structure (change it in the model and export again)
```

## The module

For a `.pst` file, the export calls `paperboat module build` on the folder. It compiles `main.cpp` and `domain` to WebAssembly in Paperboat's build image, which is downloaded the first time, and puts `station.wasm` into `build-wasm`. That needs Podman or Docker, and no compiler. Simplicial runs this module, and Julix does too, through JulixBase.jl.

What the build says is shown during the export. If it fails, the export ends with Paperboat's reason and writes no `.pst`. Each export works in a temporary folder of its own, which goes when it ends.

`PACKAGE.json` in the `.pst` describes the module:

| Key | What it is |
| --- | --- |
| `path` | Its place in the file, `station.wasm` |
| `sha256` | Its checksum. A module with another one isn't unpacked |
| `abi` | The version of the interface between a module and the program that runs it |
| `build_image`, `build_digest` | The image that built it |
| `sources` | A checksum of the C++ and C it was built from |

[Write a station](pb:paperboat/develop/stations) and [Station modules](pb:simplicial/technical/station-modules) have the rest.

## Change the generator

All of it is in `server/src/generate.cpp`:

| Where | What it does |
| --- | --- |
| `generate()` | Goes through the [steps](#from-the-model-to-the-files) above |
| `parse_dae()` | Reads the equations that OpenModelica has written |
| `SpecBuilder` | Makes the description of a station from them: properties, inputs, outputs, states, sets and events |
| `Translator` | Turns one Modelica expression into C++ |
| `find_c()` | Finds the C of external functions |
| `multibody_shapes()` | Finds the shapes and places the camera |
| `ode_cpp()` | Writes `domain/model.cpp` |

A quick way to work on it is to write a small model, call `articula generate`, and read the file it gives. The tests are in `server/tests/generate_test.cpp`, for names, expressions and what is refused, and in `server/tests/station_test.cpp`, which compiles stations and runs them. This runs the second kind:

```sh
npm run build:server
scripts/sandbox.sh -- server/build/articula_tests "[station]"
```

They need `paperboatd`, CMake, Ninja and Simplicial's C++ library, whose place is in the variable `Paperboat_DIR`. A test that misses something is skipped and says what.

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]]
- **Concepts:** [[concepts/stations|Stations]], [[concepts/balance|Balanced models]]
- **Reference:** [[reference/export-station|Station export]], [[reference/commands|Commands]]
- **For developers:** [[technical/architecture|Architecture]], [C++ API](pb:simplicial/reference/cpp-api)
