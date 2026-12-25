# Linear model export

**Linear model** in the export dialog writes the matrices A, B, C and D of a model as code. They describe the model close to one point, the *operating point*. This page has the options, the names in the file, and what the numbers count from. [[guides/share/export-a-linear-model|Export a linear model]] shows the steps, and designs a controller.

## Options

| Option | Values | At first | What it does |
| --- | --- | --- | --- |
| **Language** | **Julia**, **Python**, **MATLAB**, **Modelica** | **Julia** | The language of the file |
| **Parameters** | `name = number` | None | Other values for parameters, and for the states at the start, such as `phi = 0.1, m = 0.7`. The model keeps its own |
| **At** | Seconds | 0 | How long the model runs before it is made linear |
| **Save to** | A file | In `out` | Where the file goes: `out/<model>-lin.jl` beside the model, or with `.py`, `.m` or `.mo` |

Only a model or a block can be exported. The inputs keep their start values, which are 0 unless the model says otherwise. For a moment later than the start, the model has to run up to it, and the export takes as long as that.

## What the file has

The matrices belong to these two equations, with the states x, the inputs u and the outputs y:

```modelica
der(x) = A*x + B*u;
y = C*x + D*u;
```

| Name | What it is |
| --- | --- |
| `n`, `m`, `p` | The number of states, inputs and outputs |
| `x0`, `u0` | The states and the inputs at the operating point |
| `A`, `B`, `C`, `D` | The matrices |
| `stateVars`, `inputVars`, `outputVars` | The names of the states, inputs and outputs, in the order of the rows and columns |

The names are in the order of the alphabet, which need not be the order in your model. Read them before you use a row or a column. The elements of an array are written `u(1)`, `u(2)`. A Boolean input or output has its row or column too, with zeros.

## Use the file

| Language | What you write |
| --- | --- |
| Julia | `include("out/Pendulum-lin.jl")`, then `n, m, p, x0, u0, A, B, C, D = linearized_model()` |
| Python | `from pendulum_lin import linearized_model`, then `A, B, C, D = linearized_model()[5:9]` |
| MATLAB | `[A, B, C, D, states, inputs, outputs] = pendulum_lin()` |
| Modelica | A part of the class `linearized_model`, with the inputs `u[m]`, the states `x[n]` and the outputs `y[p]` |

In Julia and Python the function returns all names of the table above, in that order. Python and MATLAB can't call a file with a dash in its name: save it as `pendulum_lin.py` or `pendulum_lin.m`.

## What the numbers count from

The matrices say how the model moves away from the operating point. So x is the difference between the states and `x0`, and u the difference between the inputs and `u0`. For the arm that stands upright both are zero, and the difference is the angle itself. For a tank that is made linear at a level of 1 m, an x of 0.1 means 1.1 m.

The Modelica file starts with x at `x0`. Give it the difference with which you want to begin:

```modelica
model Compare "The arm and its linear model, both leaning by 0.1 rad"
  Pendulum arm(phi(start = 0.1), tau = 0);
  linearized_model lin(x0 = {0.1, 0}, u = {0});
end Compare;
```

![[data/linear-arm.csv]]

*The arm of the example and its linear model fall together at first.*

After 0.6 seconds the arm leans by 0.91 rad, and the linear model says 0.93. Further away from the operating point the two part.

## On the command line

```sh
articula export Pendulum.mo --model Pendulum --as linear --set phi=0.1 --at 0.5 \
  --lang python --out pendulum_lin.py
```

```text
loading Pendulum.mo…
linearizing…
wrote pendulum_lin.py (567 bytes)
```

[[reference/commands|Commands]] has all options.

## See also

- **Topics:** [[guides/share/export-a-linear-model|Export a linear model]], [[guides/share/import-data|Import parameters and data]]
- **Reference:** [[reference/export-station|Station export]], for the linear model as a block in Simplicial
