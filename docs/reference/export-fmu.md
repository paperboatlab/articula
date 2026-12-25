# FMU export

**FMU** in the export dialog builds the model as a *functional mock-up unit*, one file that other simulation programs can run. This page has the options, what is in the file, and which of its values another program can set. [[guides/share/export-an-fmu|Export an FMU]] shows the steps.

## Options

| Option | Values | At first | What it does |
| --- | --- | --- | --- |
| **Kind** | **Co-simulation**, **Model exchange** | **Co-simulation** | Who solves the equations: the FMU, or the program that runs it |
| **Solver** | **CVODE**, **Euler** | **CVODE** | The solver inside a co-simulation FMU |
| **Save to** | A file | In `out` | Where the FMU goes: `out/<model>.fmu` beside the model, unless you name another place. The name starts with a letter and has only letters, digits and `_` |

The file follows version 2.0 of FMI, the only one that OpenModelica writes. Only a model or a block can be exported. Building takes some seconds for a small model, and minutes for one with thousands of equations.

## The two solvers

**CVODE** chooses its own steps between two steps of the program that runs the FMU. **Euler** takes exactly one, so its result depends on that program. The table has the speed of the load in *04 DC motor* after half a second:

| Step of the program | With CVODE | With Euler |
| --- | --- | --- |
| 0.001 s | 16.75 rad/s | 16.78 rad/s |
| 0.01 s | 16.75 rad/s | 16.98 rad/s |
| 0.05 s | 16.75 rad/s | −22,177 rad/s |

The shaft of this motor settles within a few hundredths of a second. A step of 0.05 s is too long for it, and the error of Euler grows with every step.

## What is in the file

An FMU is a zip archive:

| Name | What it is |
| --- | --- |
| `modelDescription.xml` | All variables of the model, with descriptions, units and start values |
| `binaries` | The model as a program for Linux. It runs without OpenModelica |
| `sources` | The same program in C, for programs that build it for Windows or a Mac |
| `resources` | The solver you chose |
| `documentation` | The description of the model, if it has one |

## What another program can set and read

| In the model | In the FMU |
| --- | --- |
| A parameter with a number, such as `J_load` or `source.V` | Can be set before the run |
| A parameter that follows from others, such as `load.J` | Can be read, and follows them |
| A parameter that decides how the model is built, such as `useHeatPort` | Can be read |
| A start value, such as that of `load.w` | Can be set before the run |
| An input, an output | An input, an output |
| Any other variable | Can be read |

A state that is itself an output, such as the level `h` of a tank, has its start value under another name: `_D_outputAlias_h`.

## In Python, with an input that changes

This script runs the tank from [[tutorials/station-for-simplicial|Control a model in Simplicial]] with a pump that stops after a minute:

```python
import numpy as np
from fmpy import simulate_fmu

pump = np.array([(0, 0.02), (60, 0.02), (60, 0.0), (120, 0.0)],
                dtype=[("time", float), ("q_in", float)])
run = simulate_fmu("Tank.fmu", stop_time=120, output_interval=1, input=pump, output=["h"])
print(f"{run['h'][60]:.2f} m after a minute, {run['h'][-1]:.2f} m at the end")
```

```text
1.39 m after a minute, 0.33 m at the end
```

![[data/pumped.csv]]

*The level while the pump runs, and after it has stopped.*

The column `q_in` has the name of the input. Between two rows the value runs in a straight line, and two rows with the same time make a jump.

## In Julia

The package FMI.jl runs FMUs in Julia. This script gives the motor of *04 DC motor* three loads:

```julia
using FMI

fmu = loadFMU("DCMotor.fmu")
for J in [0.05, 0.1, 0.2]
    run = simulate(fmu, (0.0, 2.0); parameters = Dict("J_load" => J), recordValues = ["load.w"])
    speed = run.values.saveval[end][1]
    println("J = $J kg m2: $(round(speed; digits = 1)) rad/s after 2 s")
end
unloadFMU(fmu)
```

```text
J = 0.05 kg m2: 20.0 rad/s after 2 s
J = 0.1 kg m2: 19.9 rad/s after 2 s
J = 0.2 kg m2: 18.2 rad/s after 2 s
```

## On the command line

```sh
articula export Tank.mo --model Tank --as fmu --out out/Tank.fmu
```

```text
wrote out/Tank.fmu (1328286 bytes)
```

`--type me` makes a model exchange FMU, `--solver euler` takes the other solver. [[reference/commands|Commands]] has all options.

## See also

- **Topics:** [[guides/share/export-an-fmu|Export an FMU]], [[guides/write/choose-the-interface|Choose inputs and outputs]]
- **Reference:** [[reference/export-station|Station export]], for a model that runs in Simplicial
