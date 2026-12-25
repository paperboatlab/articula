# Export an FMU

An FMU is a model in one file that other simulation programs can run. Export one when a colleague works in another program, or when you want to run a model many times from a script.

FMU stands for *functional mock-up unit*. The standard behind it, FMI, is read by many programs, among them Simulink, Dymola and packages for Python and Julia. Articula writes its version 2.0.

## Export the file

1. Open the model, for example *04 DC motor* ([[guides/organise/open-examples|Open an example]]).
2. Press {kbd}`Ctrl E` and choose **FMU**.
3. Press **Export FMU**.

The file is `out/DCMotor.fmu`, in the folder of the model. For an example, which is read-only, the dialog shows a place in your documents folder.

## Run it in Python

The package `fmpy` runs FMUs in Python. Install it with `pip install fmpy`. This script runs the motor with three loads and measures how long each one takes to reach 18 rad/s:

```python
from fmpy import simulate_fmu

for J in [0.05, 0.1, 0.2]:
    run = simulate_fmu("DCMotor.fmu", stop_time=5, output_interval=0.01,
                       start_values={"J_load": J}, output=["load.w"])
    fast = run["load.w"] > 18
    print(f"J = {J} kg m2: 18 rad/s after {run['time'][fast][0]:.2f} s")
```

Among some lines about the solver it prints:

```text
J = 0.05 kg m2: 18 rad/s after 0.58 s
J = 0.1 kg m2: 18 rad/s after 1.02 s
J = 0.2 kg m2: 18 rad/s after 1.94 s
```

Plotted, the three runs look like this:

![[data/loads.csv]]

*The speed of the load after the voltage is switched on. The heavier the load, the longer it takes.*

The names are those of the model: `J_load` is one of its parameters, `load.w` the speed of the part `load`. You can set every parameter that has a number in the model, also one of a part, such as `source.V`. [[reference/export-fmu#what-another-program-can-set-and-read|FMU export]] has the full list.

## Choose the kind

The dialog starts with **Co-simulation**, which most programs take. Change it when the other program asks for something else.

| Setting | What it means |
| --- | --- |
| **Co-simulation** | The FMU brings its own solver. The other program says how far to go and gets the values there. |
| **Model exchange** | The FMU gives its equations, and the solver of the other program solves them together with its own. |
| **CVODE** or **Euler** | The solver inside a co-simulation FMU. CVODE chooses its steps to keep the error small. Euler takes one step for each step of the other program. |

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The other program says the FMU isn't made for its platform | Paperboat runs OpenModelica under Linux in a container, on every computer, so the FMU holds a program for Linux. It also holds the C source, from which some programs build their own. |
| *buildModelFMU failed*, and the log speaks of a file `…_FMU.h` | The name of the file has a hyphen, a space or another special character. Take letters, digits and `_` only, as in `pump_2.fmu`. |
| You want the model in Simplicial | [[guides/share/export-a-station\|Export a station]] instead. |

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]], [[guides/write/choose-the-interface|Choose inputs and outputs]]
- **Reference:** [[reference/export-fmu|FMU export]]
