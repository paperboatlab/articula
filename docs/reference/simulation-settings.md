# Simulation settings

**Simulation setup**, from the solver chip in the notch or {menu}`Model > Simulation setup…`. **Done** keeps them; **Defaults** resets them; **Simulate** runs.

## Solvers

| Name in the dialog | Kind |
| --- | --- |
| DASSL (default) | Implicit, for stiff systems and DAEs |
| IDA | Implicit (SUNDIALS) |
| CVODE | SUNDIALS |
| GBODE | Adaptive |
| Runge–Kutta 4 | Fixed step |
| Heun (RK2) | Fixed step |
| Euler | Fixed step, explicit |
| Implicit Euler | Fixed step |
| Trapezoid | Fixed step |

## General

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| Tolerance | above 0, below 1 | 1e-6 | For DASSL, IDA, CVODE and GBODE |
| Output intervals | 1 to 1,000,000 | 500 | Points in the result |
| Start time | seconds | 0 | Must be before the stop time |
| Stop time (in the notch) | above 0 | the model's `experiment(StopTime)`, else 1 | End of the run |

## Output

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| Format | mat, csv | mat | mat keeps the parameters; csv does not |
| Variable filter | regular expression | all | Which variables to keep |
| Protected variables | on, off | off | Keep protected variables |
| Equidistant grid | on, off | on | Points at equal steps |
| Values at events | on, off | on | Keep the values at events |

## Simulation flags

| Name | Values | Meaning |
| --- | --- | --- |
| Initialization | symbolic, none | `-iim` |
| Override | `name=number`, separated by commas | Values for every run |
| More flags | `-name` or `-name=value`, separated by spaces | Other runtime flags. `-r`, `-override` and `-s` are refused |
| Log (-lv) | Statistics, Initialization, Solver steps, Nonlinear systems | Extra log output |

## Keep in the model

On by default, off for examples. **Done** writes what changed as `experiment(StartTime, StopTime, Tolerance, Interval)` and `__OpenModelica_simulationFlags(…)`, and they are read back when the model opens. Off, the setup is kept for the model in your browser.

## Input signals

| Signal | Values |
| --- | --- |
| constant | value (default 0) |
| step | height, start time |
| ramp | slope, start time |
| sine | amplitude, frequency in Hz |

A Boolean input is constant true or false, or true from a time on.

## Limits

A run is ended after 5 minutes.

## See also

- [[guides/run/set-up-a-simulation|Set up a simulation]]
- [[concepts/runs|Runs]]
