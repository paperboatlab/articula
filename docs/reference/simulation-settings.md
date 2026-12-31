# Simulation settings

Every setting of a run: what it does, which values it takes, and what it is at first. {menu}`Model > Simulation setup…` opens them, and so does the solver in the notch. Each model has a setup of its own, also when two have the same name.

In the dialog, **Reset** puts one value back and **Defaults** all of them. **Simulate** closes the dialog and runs the model.

## Solvers

A solver is the method that steps through time. The dialog sorts them into three groups. An **implicit** solver works out each step from the state at its end: that costs more, but on a stiff model it can take far longer steps. An **adaptive** solver chooses its steps itself, as DASSL, IDA and CVODE do too. With a **fixed step**, each output interval is one step.

The last column is an example: the error in the position of the mass in *02 Mass-spring-damper* after ten seconds, with the tolerance 1e-6 and 500 output intervals.

| Solver | Steps | Order | Good for | Error |
| --- | --- | --- | --- | --- |
| **DASSL** | Its own | Up to 5 | Almost every model. Articula starts with it | 0.1 % |
| **IDA** | Its own | Up to 5 | Large models | 0.1 % |
| **CVODE** | Its own | Up to 5 | Comparing with an FMU, which uses it too | Below 0.01 % |
| **Implicit Euler** | One per interval | 1 | Stiff models that need steps of one length | 63 % |
| **Trapezoid** | One per interval | 2 | Oscillations, which it doesn't damp | 0.3 % |
| **GBODE** | Its own | 4 | Models that run smoothly | 0.01 % |
| **Runge–Kutta 4** | One per interval | 4 | Steps of one length, with a small error | Below 0.01 % |
| **Heun (RK2)** | One per interval | 2 | Steps of one length, with half the work of Runge–Kutta 4 | 0.5 % |
| **Euler** | One per interval | 1 | Comparing with a program that uses it too | 168 % |

The order says how fast the error shrinks with the steps. Halve the steps, and the error falls to a half with order 1, to a quarter with order 2, and to a sixteenth with order 4.

## General

| Setting | Values | At first | What it does |
| --- | --- | --- | --- |
| **Tolerance** | Above 0, below 1 | 1e-6 | The error that a solver may make in one step, relative to the value. Only for solvers that choose their own steps |
| **Output intervals** | 1 to 1,000,000 | 500 | The points of the result: one more than there are intervals. A solver with one step per interval takes as many steps |
| **Start time** | Seconds, before the stop time | 0 | Where the run begins |
| **stop**, in the notch | Seconds, above 0 | 1 | Where the run ends |

A model can bring its own values for these four in an [annotation](#keep-in-the-model). They then stand in the place of the usual ones.

## Output

| Setting | At first | What it does |
| --- | --- | --- |
| **Format** | **mat** | **mat** keeps everything. **csv** leaves out the parameters and what stays constant because of them |
| **Variable filter** | Empty: all | Keeps the variables whose whole name matches a [regular expression](https://en.wikipedia.org/wiki/Regular_expression). `x` keeps only `x`, and `x\|load\..*` also everything in the part `load` |
| **Protected variables** | Off | Adds the variables that a class keeps to itself |
| **Equidistant grid** | On | One point for each output interval. Off, one for each step of the solver, so that there are more where much happens |
| **Values at events** | On | Two more points for each event, just before and just after it. Without them a jump looks like a slope |

After a run with a filter or with **csv**, the [[guides/see-results/view-in-3d|3D view]] doesn't move.

## Simulation flags

These go to the program that OpenModelica builds from the model.

| Setting | Values | What it does |
| --- | --- | --- |
| **Initialization** | **symbolic**, **none** | **symbolic** finds a state in which all equations hold. **none** takes the start values as they stand |
| **Override** | `d=2, k=20` | Gives parameters other values in every run of this setup. The model keeps its own. One element of an array or a matrix goes by its name, as in `R[1,2]=5` |
| **More flags** | `-name` or `-name=value` | Any other option of the program, with spaces between them |
| **Log** | **Statistics**, **Initialization**, **Solver steps**, **Nonlinear systems** | Writes down more about the run, in **Messages**. When a run stops, its figure has the log too, behind **Show the log** |

Two options that help now and then:

| Under **More flags** | What it does |
| --- | --- |
| `-maxStepSize=0.1` | No step is longer than 0.1 s. For [[guides/run/set-up-a-simulation#catch-a-short-pulse\|a short pulse]] that DASSL or GBODE steps over |
| `-gbm=dopri45` | GBODE takes another method of its family, here the one by Dormand and Prince |

The field turns red when you type a flag that the setup sets itself, and says so: *-s=ida is the setup's own: set it there*. A run refuses it, and it isn't kept in the model. That is so for `-s`, `-r` and `-override`, and for `-gbm` with a solver that takes one step per interval.

While an **Override** isn't a number, nothing of the setup is written into the model, and the model keeps the setup it has: *Not kept in the model: the override k=2\*3 isn't a number.*

## Keep in the model

With **Keep in the model** on, closing the dialog, or **Simulate**, writes what you changed into the model's text, and {kbd}`Ctrl S` saves it. Whoever opens the model gets the same setup, in Articula and in OMEdit. This setup has the solver Runge–Kutta 4 and a stronger damper:

```modelica
annotation(experiment(StartTime = 0, StopTime = 10, Tolerance = 1e-6, Interval = 0.02),
  __OpenModelica_simulationFlags(s = "gbode", override = "d=2",
    gbm = "rungekutta", gbctrl = "const"));
```

| Setting | In the text |
| --- | --- |
| **Start time**, **stop**, **Tolerance** | `StartTime`, `StopTime`, `Tolerance` |
| **Output intervals** | `Interval`, the time between two points. Ten seconds in 500 intervals make 0.02 s |
| The solver | `s`, such as `dassl`. With `gbctrl = "const"`, `gbode` stands for a solver that takes one step per interval: `gbm` is then `rungekutta`, `heun`, `impl_euler` or `trapezoid` |
| **Protected variables** on | `emit_protected` |
| **Equidistant grid** off | `noEquidistantTimeGrid` |
| **Values at events** off | `noEventEmit` |
| **Variable filter** | `variableFilter`. A model that has `".*"` there has no filter |
| **Initialization**, **Override**, **Log** | `iim`, `override`, `lv` |
| **More flags** | Any other name |

Off, the setup stays in your browser and goes before the one in the model. It goes along when you rename or move the file in **Files**; a copy starts without it. That is always so for an example, which can't be changed. **Format** stays in the browser in any case.

## Input signals

A model with inputs has a row for each of them at the top of the **Simulate** panel. [[guides/run/drive-inputs|Give an input a signal]] shows how to use them.

| Signal | You give | The input is |
| --- | --- | --- |
| **constant** | A value | That value, from start to end |
| **step** | A height, and **at** a time | 0, and from that time on the height |
| **ramp** | A slope, and **at** a time | 0, and from that time on the slope times the seconds that have passed since |
| **sine** | An amplitude, and a **frequency** in Hz | amplitude · sin(2π · frequency · time) |

A Boolean input is true with any constant but 0. With **step** or **ramp** it turns true at the time after **at**. An input without a signal keeps its start value, or 0.

## Limits

| What | Limit |
| --- | --- |
| The time a run may take | None. It ends at the stop time of the model, when you press **Stop**, or when you close its window. In a shared hub it goes on without you |
| Output intervals | 1 to 1,000,000, from the dialog or from the model's `experiment` |
| Rows of a run that a kept card of a [[guides/see-results/build-a-board\|Board]] holds | 10,001, spread evenly over a longer run. A line over its plot says how many it shows, as in *10,001 of 200,001 times shown* |
| Runs that are kept | The newest 20 of each model, until you open another folder or close Articula. Pinned runs stay with the folder and don't count |
| Runs at the same time | One. In a shared hub one for everybody |

## See also

- **Topics:** [[guides/run/set-up-a-simulation|Set up a simulation]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/results|Results]]
